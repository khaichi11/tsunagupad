/* Kirim dan terima berkas lewat sambungan yang sama dengan gambar dan kendali,
 * jadi enkripsi dan izin perangkatnya ikut berlaku. Berkas yang masuk disimpan
 * di Unduhan/Tsunagu-Pad, atau ditahan dulu untuk ditinjau (src/tinjau.c).
 *
 * Isi pesan sesudah 'F': operasi (1 byte), nomor (4 byte, little-endian), lalu
 *   1 tawar   {"nama","ukuran"}      pengirim
 *   2 isi     byte berkas            pengirim
 *   3 habis                          pengirim
 *   4 terima  jumlah byte (8 byte)   penerima; pengirim paling jauh JENDELA di depan
 *   5 selesai {"nama","ditinjau"}    penerima
 *   6 gagal   sebab                  penerima
 *   7 batal                          pengirim
 *
 * Disk dibaca dan ditulis di luar thread utama: disk yang tersendat tidak boleh ikut
 * menahan gambar layar. SPDX-License-Identifier: MIT
 */
#include <gio/gio.h>
#include <glib/gstdio.h>
#include <json-glib/json-glib.h>
#include <string.h>

#include "bahasa.h"
#include "berkas.h"
#include "tinjau.h"
#include "tsunagupad.h"
#ifdef G_OS_WIN32
#include "win/win.h"
#endif

#define POTONG  (60 * 1024)
#define JENDELA (1024 * 1024)
#define LAPOR   (256 * 1024)
#define MAKS_SEKALIGUS 8
#define MAKS_THREAD 32
/* Nomor kiriman dari program ini; halaman penampil HP memakai nomor di bawahnya. */
#define NOMOR_AWAL 0x40000000u

enum { TAWAR = 1, ISI, HABIS, TERIMA, SELESAI, GAGAL, BATAL };

struct _Berkas {
    gint ref;
    gboolean tutup;
    char *dari;
    BerkasKirim kirim;
    gpointer user;
    GHashTable *masuk;      /* nomor -> Penulis */
    GHashTable *keluar;     /* nomor -> Keluar */
    guint32 nomor;
};

typedef struct {
    Berkas *b;
    guint32 id;
    Penulis *p;             /* hanya untuk dicocokkan dengan isi tabel masuk */
} Masuk;

typedef struct {
    Berkas *b;              /* NULL: kirimannya sudah berakhir selagi disk masih dibaca */
    guint32 id;
    char *nama;
    GInputStream *in;
    guint8 *isi;
    guint64 terkirim, diterima;
    gboolean boleh, habis, membaca;
    BerkasHasil hasil;
    gpointer user;
} Keluar;

static Berkas *berkas_ref(Berkas *b)
{
    g_atomic_int_inc(&b->ref);
    return b;
}

static void berkas_unref(Berkas *b)
{
    if (!g_atomic_int_dec_and_test(&b->ref))
        return;
    g_hash_table_destroy(b->masuk);
    g_hash_table_destroy(b->keluar);
    g_free(b->dari);
    g_free(b);
}

static void kirim(Berkas *b, guint8 op, guint32 id, const void *isi, gsize n)
{
    if (b->tutup)
        return;
    guint8 *p = g_malloc(6 + n);
    p[0] = 'F';
    p[1] = op;
    guint32 le = GUINT32_TO_LE(id);
    memcpy(p + 2, &le, 4);
    if (n)
        memcpy(p + 6, isi, n);
    b->kirim(p, 6 + n, b->user);
    g_free(p);
}

static void kirim_json(Berkas *b, guint8 op, guint32 id, const char *nama, gint64 ukuran)
{
    JsonObject *o = json_object_new();
    json_object_set_string_member(o, "nama", nama);
    if (ukuran >= 0)
        json_object_set_int_member(o, "ukuran", ukuran);
    if (op == SELESAI)
        json_object_set_boolean_member(o, "ditinjau", tinjau_aktif());
    JsonNode *n = json_node_new(JSON_NODE_OBJECT);
    json_node_take_object(n, o);
    char *t = json_to_string(n, FALSE);
    kirim(b, op, id, t, strlen(t));
    g_free(t);
    json_node_unref(n);
}

/* ---------- nama dan tempat menyimpan ---------- */

char *berkas_folder(void)
{
    const char *unduh = g_get_user_special_dir(G_USER_DIRECTORY_DOWNLOAD);
    char *dir = unduh ? g_build_filename(unduh, "Tsunagu-Pad", NULL)
                      : g_build_filename(g_get_home_dir(), "Downloads", "Tsunagu-Pad", NULL);
    g_mkdir_with_parents(dir, 0755);
    return dir;
}

static char *folder_tulis(void)
{
    return tinjau_aktif() ? tinjau_folder() : berkas_folder();
}

gboolean berkas_muat(guint64 ukuran)
{
    char *folder = folder_tulis();
    GFile *f = g_file_new_for_path(folder);
    GFileInfo *fs = g_file_query_filesystem_info(f, G_FILE_ATTRIBUTE_FILESYSTEM_FREE, NULL, NULL);
    guint64 bebas = fs ? g_file_info_get_attribute_uint64(fs, G_FILE_ATTRIBUTE_FILESYSTEM_FREE) : 0;
    g_clear_object(&fs);
    g_object_unref(f);
    g_free(folder);
    return !bebas || ukuran <= bebas;
}

/* Hanya nama berkasnya: tanpa folder, tanpa titik di depan, tanpa karakter dan
 * nama yang ditolak Windows, dan tanpa pembalik arah tulisan yang bisa membuat
 * "fotogpj.exe" tampak seperti "fotoexe.jpg". */
char *berkas_nama_aman(const char *nama)
{
    char *s = g_utf8_make_valid(nama ? nama : "", -1), *isi = s;
    for (char *p = s; *p;) {
        gunichar c = g_utf8_get_char(p);
        char *lanjut = g_utf8_next_char(p);
        if (tsunagu_tanda_arah(c))
            *isi++ = '_';
        else
            while (p < lanjut)
                *isi++ = *p++;
        p = lanjut;
    }
    *isi = '\0';
    for (char *p = s; *p; p++)
        if ((guchar) *p < 0x20 || *p == 0x7f || strchr("\\/:*?\"<>|", *p))
            *p = '_';
    gsize len = strlen(s);
    /* Yang terlalu panjang dipotong dari depan supaya akhirannya tetap ada. */
    char *awal = len > 180 ? g_utf8_find_next_char(s + len - 180, NULL) : s;
    while (*awal == '.' || *awal == ' ')
        awal++;
    len = strlen(awal);
    while (len && (awal[len - 1] == ' ' || awal[len - 1] == '.'))
        awal[--len] = '\0';
    char *hasil = g_strdup(len ? awal : "berkas");
    g_free(s);
    /* Nama perangkat keras di Windows, dengan akhiran apa pun, dan pengatur tampilan folder. */
    static const char *const dilarang[] = { "con", "prn", "aux", "nul", "conin$", "conout$", NULL };
    char *pokok = g_ascii_strdown(hasil, strcspn(hasil, "."));
    g_strchomp(pokok);
    const char *nomor = g_str_has_prefix(pokok, "com") || g_str_has_prefix(pokok, "lpt") ? pokok + 3 : "";
    if (g_strv_contains(dilarang, pokok) || g_ascii_strcasecmp(hasil, "desktop.ini") == 0 ||
        (g_ascii_isdigit(*nomor) && !nomor[1]) || g_str_equal(nomor, "¹") || g_str_equal(nomor, "²") || g_str_equal(nomor, "³")) {
        char *baru = g_strconcat("_", hasil, NULL);
        g_free(hasil);
        hasil = baru;
    }
    g_free(pokok);
    return hasil;
}

/* Memindahkan berkas sementara ke nama yang belum dipakai; tidak pernah menimpa. */
static char *cari_tempat(const char *sementara, const char *folder, const char *nama, GError **error)
{
    const char *titik = strrchr(nama, '.');
    int pokok = titik && titik != nama ? (int) (titik - nama) : (int) strlen(nama);
    for (int i = 0; i < 10000; i++) {
        char *calon = i ? g_strdup_printf("%.*s (%d)%s", pokok, nama, i, nama + pokok) : g_strdup(nama);
        char *path = g_build_filename(folder, calon, NULL);
        g_free(calon);
        GFile *dari = g_file_new_for_path(sementara), *ke = g_file_new_for_path(path);
        GError *e = NULL;
        gboolean ok = g_file_move(dari, ke, G_FILE_COPY_NONE, NULL, NULL, NULL, &e);
        g_object_unref(dari);
        g_object_unref(ke);
        if (ok)
            return path;
        g_free(path);
        if (!g_error_matches(e, G_IO_ERROR, G_IO_ERROR_EXISTS)) {
            g_propagate_error(error, e);
            return NULL;
        }
        g_error_free(e);
    }
    g_set_error_literal(error, G_IO_ERROR, G_IO_ERROR_EXISTS, _("Nama berkas sudah terpakai"));
    return NULL;
}

static char *pindahkan(const char *sementara, const char *folder, const char *nama, GError **error)
{
    /* Dua berkas bernama sama yang selesai bersamaan tidak boleh memilih tempat yang sama:
     * g_file_move() memeriksa tujuannya dulu, baru memindahkan. */
    static GMutex giliran;
    for (int i = 0;; i++) {
        GError *e = NULL;
        g_mutex_lock(&giliran);
        char *path = cari_tempat(sementara, folder, nama, &e);
        g_mutex_unlock(&giliran);
#ifdef G_OS_WIN32
        /* Antivirus dan pengindeks bisa masih memegang berkas yang baru ditutup. */
        if (i < 5 && g_error_matches(e, G_IO_ERROR, G_IO_ERROR_PERMISSION_DENIED)) {
            g_error_free(e);
            g_usleep(100000 << i);
            continue;
        }
#endif
        if (e)
            g_propagate_error(error, e);
        return path;
    }
}

char *berkas_simpan(const char *sementara, const char *nama, GError **error)
{
    char *folder = berkas_folder();
    char *path = pindahkan(sementara, folder, nama, error);
    g_free(folder);
    if (path)
        g_chmod(path, 0644);
#ifdef G_OS_WIN32
    if (path && !win_tandai_unduhan(path, error))
        g_clear_pointer(&path, g_free);
#endif
    return path;
}

/* ---------- menulis berkas masuk ---------- */

struct _Penulis {
    gint ref;               /* pemiliknya dan thread-nya; hanya diubah di thread utama */
    char *nama, *dari, *sha256;
    gboolean ditahan;       /* ditinjau pengguna dulu */
    GAsyncQueue *antre;     /* GBytes; kosong = habis */
    gint batal;
    gboolean lengkap;
    PenulisKabar kabar;
    gpointer user;
    GDestroyNotify bebas;
};

typedef struct {
    Penulis *p;
    TulisKabar apa;
    guint64 n;
    char *teks;
} Kabar;

static GMutex gembok;
static GCond sepi;
static GPtrArray *hidup;    /* Penulis yang belum selesai di thread-nya */

/* Selalu lewat antrean: g_main_context_invoke() menjalankannya di thread ini juga bila
 * program sedang berhenti. */
static void ke_utama(GSourceFunc f, gpointer data)
{
    GSource *src = g_idle_source_new();
    g_source_set_priority(src, G_PRIORITY_DEFAULT);
    g_source_set_callback(src, f, data, NULL);
    g_source_attach(src, NULL);
    g_source_unref(src);
}

static gboolean kabar_jalan(gpointer data)
{
    Kabar *k = data;
    Penulis *p = k->p;
    if (k->apa == TULIS_JADI) {
        char *nama = p->ditahan ? g_strdup(p->nama) : g_path_get_basename(k->teks);
        p->kabar(k->apa, k->n, nama, p->user);
        if (p->ditahan)
            tinjau_masuk(k->teks, p->nama, p->dari, k->n);
        else
            tsunagu_event("berkas", "state", "diterima", "nama", nama, "path", k->teks, "dari", p->dari, NULL);
        g_free(nama);
    } else {
        p->kabar(k->apa, k->n, k->teks, p->user);
    }
    g_free(k->teks);
    g_free(k);
    return G_SOURCE_REMOVE;
}

static void kabari(Penulis *p, TulisKabar apa, guint64 n, const char *teks)
{
    Kabar *k = g_new0(Kabar, 1);
    k->p = p;
    k->apa = apa;
    k->n = n;
    k->teks = g_strdup(teks);
    ke_utama(kabar_jalan, k);
}

static gboolean penulis_unref(gpointer data)
{
    Penulis *p = data;
    if (--p->ref)
        return G_SOURCE_REMOVE;
    p->bebas(p->user);
    g_async_queue_unref(p->antre);
    g_free(p->nama);
    g_free(p->dari);
    g_free(p->sha256);
    g_free(p);
    return G_SOURCE_REMOVE;
}

/* Sisa kiriman dari program yang berhenti mendadak (listrik mati, crash). */
static gpointer sapu(gpointer folder)
{
    GDir *d = g_dir_open(folder, 0, NULL);
    const char *n;
    while (d && (n = g_dir_read_name(d))) {
        if (!g_str_has_prefix(n, ".tsunagupad-") || !g_str_has_suffix(n, ".part"))
            continue;
        char *path = g_build_filename(folder, n, NULL);
        GStatBuf st;
        if (g_stat(path, &st) == 0 && g_get_real_time() / G_USEC_PER_SEC - st.st_mtime > 24 * 3600)
            g_unlink(path);
        g_free(path);
    }
    if (d)
        g_dir_close(d);
    return NULL;
}

static void penulis_jalan(gpointer data, gpointer tidak_dipakai)
{
    static GOnce sekali = G_ONCE_INIT;
    Penulis *p = data;
    char *folder = p->ditahan ? tinjau_folder() : berkas_folder();
    g_once(&sekali, sapu, folder);
    char *acak = g_strdup_printf(".tsunagupad-%08x%08x.part", g_random_int(), g_random_int());
    char *sementara = g_build_filename(folder, acak, NULL);
    GError *e = NULL;
    GFile *f = g_file_new_for_path(sementara);
    GFileOutputStream *out = g_file_create(f, G_FILE_CREATE_PRIVATE, NULL, &e);
    GChecksum *hash = p->sha256 ? g_checksum_new(G_CHECKSUM_SHA256) : NULL;
    guint64 n = 0, lapor = 0;
    if (out)
        kabari(p, TULIS_MAJU, 0, NULL);
    gboolean lengkap = FALSE;
    while (out && !e) {
        GBytes *isi = g_async_queue_pop(p->antre);
        gsize len;
        const void *d = g_bytes_get_data(isi, &len);
        if (len == 0 || g_atomic_int_get(&p->batal)) {
            g_bytes_unref(isi);
            lengkap = !g_atomic_int_get(&p->batal);
            break;
        }
        if (g_output_stream_write_all(G_OUTPUT_STREAM(out), d, len, NULL, NULL, &e)) {
            n += len;
            if (hash)
                g_checksum_update(hash, d, (gssize) len);
            if (n - lapor >= LAPOR) {
                lapor = n;
                kabari(p, TULIS_MAJU, n, NULL);
            }
        }
        g_bytes_unref(isi);
    }
    if (out)
        g_output_stream_close(G_OUTPUT_STREAM(out), NULL, e ? NULL : &e);
    gboolean rusak = lengkap && !e && hash && g_ascii_strcasecmp(g_checksum_get_string(hash), p->sha256) != 0;
    char *akhir = !lengkap || e || rusak ? NULL :
                  p->ditahan ? tinjau_tahan(sementara, p->nama, p->dari, n, &e) : berkas_simpan(sementara, p->nama, &e);
    if (akhir) {
        kabari(p, TULIS_JADI, n, akhir);
    } else {
        if (out)
            g_unlink(sementara);
        if (rusak)
            kabari(p, TULIS_RUSAK, n, _("Isi berkas rusak di jalan"));
        else if (e)
            kabari(p, TULIS_GAGAL, n, e->message);
    }
    if (hash)
        g_checksum_free(hash);
    g_clear_error(&e);
    g_clear_object(&out);
    g_object_unref(f);
    g_free(akhir);
    g_free(sementara);
    g_free(acak);
    g_free(folder);
    g_mutex_lock(&gembok);
    g_ptr_array_remove_fast(hidup, p);
    g_cond_signal(&sepi);
    g_mutex_unlock(&gembok);
    ke_utama(penulis_unref, p);     /* sesudah semua kabarnya */
}

Penulis *penulis_new(const char *nama, const char *dari, const char *sha256, PenulisKabar kabar, gpointer user,
                     GDestroyNotify bebas)
{
    /* Yang melebihi batas menunggu giliran; pengirimnya tertahan oleh jendelanya. */
    static GThreadPool *kolam;
    if (!kolam)
        kolam = g_thread_pool_new(penulis_jalan, NULL, MAKS_THREAD, FALSE, NULL);
    Penulis *p = g_new0(Penulis, 1);
    p->ref = 2;
    p->nama = berkas_nama_aman(nama);
    p->dari = g_strdup(dari ? dari : "");
    p->ditahan = tinjau_aktif();
    p->sha256 = g_strdup(sha256);
    p->antre = g_async_queue_new_full((GDestroyNotify) g_bytes_unref);
    p->kabar = kabar;
    p->user = user;
    p->bebas = bebas;
    g_mutex_lock(&gembok);
    if (!hidup)
        hidup = g_ptr_array_new();
    g_ptr_array_add(hidup, p);
    g_mutex_unlock(&gembok);
    g_thread_pool_push(kolam, p, NULL);
    return p;
}

void penulis_isi(Penulis *p, GBytes *isi)
{
    if (g_bytes_get_size(isi))
        g_async_queue_push(p->antre, g_bytes_ref(isi));
}

static void penulis_batal(Penulis *p)
{
    g_atomic_int_set(&p->batal, TRUE);
    g_async_queue_push(p->antre, g_bytes_new_static("", 0));
}

void penulis_akhir(Penulis *p, gboolean lengkap)
{
    if (lengkap) {
        p->lengkap = TRUE;
        g_async_queue_push(p->antre, g_bytes_new_static("", 0));
    } else {
        penulis_batal(p);
    }
    penulis_unref(p);
}

void penulis_henti(void)
{
    gint64 batas = g_get_monotonic_time() + 3 * G_USEC_PER_SEC;
    g_mutex_lock(&gembok);
    for (guint i = 0; hidup && i < hidup->len; i++)
        if (!((Penulis *) hidup->pdata[i])->lengkap)
            penulis_batal(hidup->pdata[i]);
    while (hidup && hidup->len && g_cond_wait_until(&sepi, &gembok, batas))
        ;
    g_mutex_unlock(&gembok);
}

/* ---------- menerima ---------- */

static void masuk_free(gpointer data)
{
    Masuk *m = data;
    berkas_unref(m->b);
    g_free(m);
}

static void masuk_kabar(TulisKabar apa, guint64 n, const char *teks, gpointer data)
{
    Masuk *m = data;
    if (apa == TULIS_MAJU) {
        guint64 le = GUINT64_TO_LE(n);
        kirim(m->b, TERIMA, m->id, &le, 8);
    } else if (apa == TULIS_JADI) {
        kirim_json(m->b, SELESAI, m->id, teks, -1);
    } else {
        kirim(m->b, GAGAL, m->id, teks, strlen(teks));
        tsunagu_event("berkas", "state", "gagal", "message", teks, "dari", m->b->dari, NULL);
        if (g_hash_table_lookup(m->b->masuk, GUINT_TO_POINTER(m->id)) == m->p)
            g_hash_table_remove(m->b->masuk, GUINT_TO_POINTER(m->id));
    }
}

static void masuk_buang(gpointer p)
{
    penulis_akhir(p, FALSE);
}

static void tawaran(Berkas *b, guint32 id, const guint8 *d, gsize n)
{
    if (g_hash_table_contains(b->masuk, GUINT_TO_POINTER(id)) || g_hash_table_size(b->masuk) >= MAKS_SEKALIGUS) {
        static const char penuh[] = "Terlalu banyak kiriman sekaligus";
        kirim(b, GAGAL, id, penuh, sizeof penuh - 1);
        return;
    }
    JsonParser *p = json_parser_new_immutable();
    const char *nama = NULL;
    gint64 ukuran = -1;
    JsonObject *o = tsunagu_json(p, (const char *) d, n);
    if (o) {
        nama = json_object_get_string_member_with_default(o, "nama", NULL);
        ukuran = json_object_get_int_member_with_default(o, "ukuran", -1);
    }
    /* Ruang disk dicek di depan supaya kiriman besar tidak gagal di ujung. */
    if (ukuran > 0 && !berkas_muat((guint64) ukuran)) {
        const char *sesak = _("Ruang penyimpanan laptop tidak cukup");
        kirim(b, GAGAL, id, sesak, strlen(sesak));
    } else {
        Masuk *m = g_new0(Masuk, 1);
        m->b = berkas_ref(b);
        m->id = id;
        m->p = penulis_new(nama, b->dari, NULL, masuk_kabar, m, masuk_free);
        g_hash_table_insert(b->masuk, GUINT_TO_POINTER(id), m->p);
    }
    g_object_unref(p);
}

/* ---------- mengirim ---------- */

static void keluar_free(gpointer data)
{
    Keluar *k = data;
    if (k->membaca) {               /* dibebaskan begitu disk selesai membaca */
        k->b = NULL;
        return;
    }
    g_clear_object(&k->in);
    g_free(k->nama);
    g_free(k->isi);
    g_free(k);
}

static void keluar_akhir(Keluar *k, const char *galat)
{
    Berkas *b = k->b;
    g_hash_table_steal(b->keluar, GUINT_TO_POINTER(k->id));
    if (k->hasil)
        k->hasil(k->nama, galat, k->user);
    keluar_free(k);
}

static void keluar_lanjut(Keluar *k);

static void keluar_terbaca(GObject *sumber, GAsyncResult *hasil, gpointer data)
{
    Keluar *k = data;
    GError *e = NULL;
    gsize n = 0;
    g_input_stream_read_all_finish(G_INPUT_STREAM(sumber), hasil, &n, &e);
    /* k->membaca baru dilepas sesudah mengirim: sambungan yang putus di tengahnya tidak
     * boleh membebaskan k. */
    if (k->b && e) {
        kirim(k->b, BATAL, k->id, NULL, 0);
    } else if (k->b) {
        if (n)
            kirim(k->b, ISI, k->id, k->isi, n);
        k->terkirim += n;
        k->habis = n < POTONG;
        if (k->b && k->habis)
            kirim(k->b, HABIS, k->id, NULL, 0);
    }
    k->membaca = FALSE;
    if (!k->b)
        keluar_free(k);
    else if (e)
        keluar_akhir(k, e->message);
    else
        keluar_lanjut(k);
    g_clear_error(&e);
}

/* Mengisi sampai batas jendela; dilanjutkan setiap penerima melapor. */
static void keluar_lanjut(Keluar *k)
{
    if (k->membaca || !k->boleh || k->habis || k->b->tutup || k->terkirim - k->diterima > JENDELA - POTONG)
        return;
    if (!k->isi)
        k->isi = g_malloc(POTONG);
    k->membaca = TRUE;
    g_input_stream_read_all_async(k->in, k->isi, POTONG, G_PRIORITY_DEFAULT, NULL, keluar_terbaca, k);
}

gboolean berkas_ada(const char *path, GError **error)
{
    if (g_file_test(path, G_FILE_TEST_IS_REGULAR))
        return TRUE;
    char *nama = g_filename_display_basename(path);
    g_set_error(error, G_IO_ERROR, G_IO_ERROR_NOT_REGULAR_FILE,
                g_file_test(path, G_FILE_TEST_IS_DIR) ? _("“%s” adalah folder. Pilih berkas di dalamnya.")
                : g_file_test(path, G_FILE_TEST_EXISTS) ? _("“%s” bukan berkas biasa.")
                : _("“%s” tidak ditemukan di komputer ini."), nama);
    g_free(nama);
    return FALSE;
}

gboolean berkas_kirim(Berkas *b, const char *path, BerkasHasil hasil, gpointer user, GError **error)
{
    if (!berkas_ada(path, error))
        return FALSE;
    GFile *f = g_file_new_for_path(path);
    GFileInfo *info = g_file_query_info(f, G_FILE_ATTRIBUTE_STANDARD_SIZE, G_FILE_QUERY_INFO_NONE, NULL, error);
    GFileInputStream *in = info ? g_file_read(f, NULL, error) : NULL;
    g_object_unref(f);
    if (!in) {
        g_clear_object(&info);
        return FALSE;
    }
    Keluar *k = g_new0(Keluar, 1);
    k->b = b;
    k->id = NOMOR_AWAL + ++b->nomor;
    k->nama = g_filename_display_basename(path);
    k->in = G_INPUT_STREAM(in);
    k->hasil = hasil;
    k->user = user;
    g_hash_table_insert(b->keluar, GUINT_TO_POINTER(k->id), k);
    kirim_json(b, TAWAR, k->id, k->nama, g_file_info_get_size(info));
    g_object_unref(info);
    return TRUE;
}

/* ---------- pesan ---------- */

void berkas_pesan(Berkas *b, const guint8 *d, gsize n)
{
    if (n < 5)
        return;
    guint8 op = d[0];
    guint32 id;
    memcpy(&id, d + 1, 4);
    id = GUINT32_FROM_LE(id);
    d += 5;
    n -= 5;
    gpointer kunci = GUINT_TO_POINTER(id);

    if (op == TAWAR) {
        tawaran(b, id, d, n);
    } else if (op == ISI || op == HABIS || op == BATAL) {
        Penulis *p = g_hash_table_lookup(b->masuk, kunci);
        if (!p)
            return;
        if (op == ISI) {
            GBytes *isi = g_bytes_new(d, n);
            penulis_isi(p, isi);
            g_bytes_unref(isi);
            return;
        }
        g_hash_table_steal(b->masuk, kunci);
        penulis_akhir(p, op == HABIS);
    } else {
        Keluar *k = g_hash_table_lookup(b->keluar, kunci);
        if (!k)
            return;
        if (op == TERIMA && n >= 8) {
            guint64 v;
            memcpy(&v, d, 8);
            v = GUINT64_FROM_LE(v);
            k->boleh = TRUE;
            k->diterima = CLAMP(v, k->diterima, k->terkirim);
            keluar_lanjut(k);
        } else if (op == SELESAI) {
            keluar_akhir(k, NULL);
        } else if (op == GAGAL) {
            char *t = g_utf8_make_valid((const char *) d, (gssize) MIN(n, 300));
            keluar_akhir(k, *t ? t : _("Ditolak"));
            g_free(t);
        }
    }
}

Berkas *berkas_new(const char *dari, BerkasKirim kirim, gpointer user)
{
    Berkas *b = g_new0(Berkas, 1);
    b->ref = 1;
    b->dari = g_strdup(dari ? dari : "");
    b->kirim = kirim;
    b->user = user;
    b->masuk = g_hash_table_new_full(NULL, NULL, NULL, masuk_buang);
    b->keluar = g_hash_table_new_full(NULL, NULL, NULL, keluar_free);
    return b;
}

void berkas_free(Berkas *b)
{
    if (!b)
        return;
    b->tutup = TRUE;
    g_hash_table_remove_all(b->masuk);
    GHashTableIter it;
    gpointer v;
    GPtrArray *sisa = g_ptr_array_new();
    g_hash_table_iter_init(&it, b->keluar);
    while (g_hash_table_iter_next(&it, NULL, &v))
        g_ptr_array_add(sisa, v);
    for (guint i = 0; i < sisa->len; i++)
        keluar_akhir(sisa->pdata[i], "Sambungan terputus");
    g_ptr_array_unref(sisa);
    berkas_unref(b);
}
