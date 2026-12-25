/* Kirim dan terima berkas lewat sambungan yang sama dengan gambar dan kendali,
 * jadi enkripsi dan izin perangkatnya ikut berlaku. Berkas yang masuk disimpan
 * di Unduhan/Tsunagu-Pad.
 *
 * Isi pesan sesudah 'F': operasi (1 byte), nomor (4 byte, little-endian), lalu
 *   1 tawar   {"nama","ukuran"}      pengirim
 *   2 isi     byte berkas            pengirim
 *   3 habis                          pengirim
 *   4 terima  jumlah byte (8 byte)   penerima; pengirim paling jauh JENDELA di depan
 *   5 selesai {"nama"}               penerima
 *   6 gagal   sebab                  penerima
 *   7 batal                          pengirim
 *
 * Menulis ke disk dilakukan thread sendiri: disk yang tersendat tidak boleh ikut
 * menahan gambar layar. SPDX-License-Identifier: MIT
 */
#include <gio/gio.h>
#include <glib/gstdio.h>
#include <json-glib/json-glib.h>
#include <string.h>

#include "berkas.h"
#include "tsunagupad.h"

#define POTONG  (60 * 1024)
#define JENDELA (1024 * 1024)
#define LAPOR   (256 * 1024)
#define MAKS_SEKALIGUS 8
/* Nomor kiriman dari program ini; halaman penampil HP memakai nomor di bawahnya. */
#define NOMOR_AWAL 0x40000000u

enum { TAWAR = 1, ISI, HABIS, TERIMA, SELESAI, GAGAL, BATAL };

struct _Berkas {
    gint ref;
    gboolean tutup;
    char *dari;
    BerkasKirim kirim;
    gpointer user;
    GHashTable *masuk;      /* nomor -> Masuk */
    GHashTable *keluar;     /* nomor -> Keluar */
    guint32 nomor;
};

typedef struct {
    gint ref;               /* satu untuk tabel masuk, satu untuk thread penulisnya */
    Berkas *b;
    guint32 id;
    char *nama;
    GAsyncQueue *antre;     /* GBytes; kosong = habis */
    gint batal;
} Masuk;

typedef struct {
    Berkas *b;
    guint32 id;
    char *nama;
    GInputStream *in;
    guint64 terkirim, diterima;
    gboolean boleh, habis;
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

/* Hanya nama berkasnya: tanpa folder, tanpa titik di depan, tanpa karakter dan
 * nama yang ditolak Windows. */
char *berkas_nama_aman(const char *nama)
{
    char *s = g_utf8_make_valid(nama ? nama : "", -1);
    for (char *p = s; *p; p++)
        if ((guchar) *p < 0x20 || *p == 0x7f || strchr("\\/:*?\"<>|", *p))
            *p = '_';
    char *awal = s;
    while (*awal == '.' || *awal == ' ')
        awal++;
    gsize len = strlen(awal);
    if (len > 180) {                /* sisakan akhirannya */
        awal = g_utf8_find_next_char(awal + len - 180, NULL);
        len = strlen(awal);
    }
    while (len && (awal[len - 1] == ' ' || awal[len - 1] == '.'))
        awal[--len] = '\0';
    char *hasil = g_strdup(len ? awal : "berkas");
    g_free(s);
    static const char *const dilarang[] = { "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4",
                                            "lpt1", "lpt2", "lpt3", "lpt4", "desktop.ini" };
    char *pokok = g_ascii_strdown(hasil, strcspn(hasil, "."));
    for (guint i = 0; i < G_N_ELEMENTS(dilarang); i++)
        if (g_str_equal(pokok, dilarang[i]) || g_ascii_strcasecmp(hasil, dilarang[i]) == 0) {
            char *baru = g_strconcat("_", hasil, NULL);
            g_free(hasil);
            hasil = baru;
            break;
        }
    g_free(pokok);
    return hasil;
}

/* Memindahkan berkas sementara ke nama yang belum dipakai; tidak pernah menimpa. */
char *berkas_simpan(const char *sementara, const char *folder, const char *nama, GError **error)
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
    g_set_error_literal(error, G_IO_ERROR, G_IO_ERROR_EXISTS, "Nama berkas sudah terpakai");
    return NULL;
}

void berkas_kabar(const char *path, const char *dari)
{
    char *nama = g_path_get_basename(path);
    tsunagu_event("berkas", "state", "diterima", "nama", nama, "path", path, "dari", dari ? dari : "", NULL);
    g_free(nama);
}

/* ---------- menerima ---------- */

typedef struct {
    Berkas *b;
    guint32 id;
    guint8 op;
    guint64 n;
    char *teks, *path;
} Kabar;

static gboolean kabar_jalan(gpointer data)
{
    Kabar *k = data;
    if (k->op == TERIMA) {
        guint64 le = GUINT64_TO_LE(k->n);
        kirim(k->b, TERIMA, k->id, &le, 8);
    } else if (k->op == SELESAI) {
        char *nama = g_path_get_basename(k->path);
        kirim_json(k->b, SELESAI, k->id, nama, -1);
        berkas_kabar(k->path, k->b->dari);
        g_free(nama);
    } else if (k->op == GAGAL) {
        kirim(k->b, GAGAL, k->id, k->teks, strlen(k->teks));
        tsunagu_event("berkas", "state", "gagal", "message", k->teks, "dari", k->b->dari, NULL);
    }
    g_free(k->teks);
    g_free(k->path);
    berkas_unref(k->b);
    g_free(k);
    return G_SOURCE_REMOVE;
}

static void kabari(Masuk *m, guint8 op, guint64 n, const char *teks, const char *path)
{
    Kabar *k = g_new0(Kabar, 1);
    k->b = berkas_ref(m->b);
    k->id = m->id;
    k->op = op;
    k->n = n;
    k->teks = g_strdup(teks);
    k->path = g_strdup(path);
    g_main_context_invoke_full(NULL, G_PRIORITY_DEFAULT, kabar_jalan, k, NULL);
}

static void masuk_unref(Masuk *m)
{
    if (!g_atomic_int_dec_and_test(&m->ref))
        return;
    berkas_unref(m->b);
    g_async_queue_unref(m->antre);
    g_free(m->nama);
    g_free(m);
}

static gpointer masuk_tulis(gpointer data)
{
    Masuk *m = data;
    char *folder = berkas_folder();
    char *acak = g_strdup_printf(".tsunagupad-%08x%08x.part", g_random_int(), g_random_int());
    char *sementara = g_build_filename(folder, acak, NULL);
    GError *e = NULL;
    GFile *f = g_file_new_for_path(sementara);
    GFileOutputStream *out = g_file_create(f, G_FILE_CREATE_PRIVATE, NULL, &e);
    guint64 n = 0, lapor = 0;
    if (out)
        kabari(m, TERIMA, 0, NULL, NULL);
    gboolean lengkap = FALSE;
    while (out && !e) {
        GBytes *isi = g_async_queue_pop(m->antre);
        gsize len;
        const void *d = g_bytes_get_data(isi, &len);
        if (len == 0) {
            g_bytes_unref(isi);
            lengkap = !g_atomic_int_get(&m->batal);
            break;
        }
        if (g_output_stream_write_all(G_OUTPUT_STREAM(out), d, len, NULL, NULL, &e)) {
            n += len;
            if (n - lapor >= LAPOR) {
                lapor = n;
                kabari(m, TERIMA, n, NULL, NULL);
            }
        }
        g_bytes_unref(isi);
    }
    if (out)
        g_output_stream_close(G_OUTPUT_STREAM(out), NULL, e ? NULL : &e);
    char *akhir = lengkap && !e ? berkas_simpan(sementara, folder, m->nama, &e) : NULL;
    if (akhir) {
        g_chmod(akhir, 0644);
        kabari(m, SELESAI, n, NULL, akhir);
    } else {
        g_file_delete(f, NULL, NULL);
        if (e)
            kabari(m, GAGAL, 0, e->message, NULL);
    }
    g_clear_error(&e);
    g_clear_object(&out);
    g_object_unref(f);
    g_free(akhir);
    g_free(sementara);
    g_free(acak);
    g_free(folder);
    masuk_unref(m);
    return NULL;
}

/* Memutus kiriman masuk; thread-nya membereskan sisanya sendiri. */
static void masuk_akhiri(gpointer data)
{
    Masuk *m = data;
    g_atomic_int_set(&m->batal, TRUE);
    g_async_queue_push(m->antre, g_bytes_new_static("", 0));
    masuk_unref(m);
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
    if (json_parser_load_from_data(p, (const char *) d, (gssize) n, NULL)) {
        JsonNode *r = json_parser_get_root(p);
        if (r && JSON_NODE_HOLDS_OBJECT(r)) {
            nama = json_object_get_string_member_with_default(json_node_get_object(r), "nama", NULL);
            ukuran = json_object_get_int_member_with_default(json_node_get_object(r), "ukuran", -1);
        }
    }
    /* Ruang disk dicek di depan supaya kiriman besar tidak gagal di ujung. */
    char *folder = berkas_folder();
    GFile *f = g_file_new_for_path(folder);
    GFileInfo *fs = g_file_query_filesystem_info(f, G_FILE_ATTRIBUTE_FILESYSTEM_FREE, NULL, NULL);
    guint64 bebas = fs ? g_file_info_get_attribute_uint64(fs, G_FILE_ATTRIBUTE_FILESYSTEM_FREE) : G_MAXUINT64;
    g_clear_object(&fs);
    g_object_unref(f);
    g_free(folder);
    if (ukuran > 0 && bebas && (guint64) ukuran > bebas) {
        static const char sesak[] = "Ruang penyimpanan laptop tidak cukup";
        kirim(b, GAGAL, id, sesak, sizeof sesak - 1);
    } else {
        Masuk *m = g_new0(Masuk, 1);
        m->ref = 2;
        m->b = berkas_ref(b);
        m->id = id;
        m->nama = berkas_nama_aman(nama);
        m->antre = g_async_queue_new_full((GDestroyNotify) g_bytes_unref);
        g_hash_table_insert(b->masuk, GUINT_TO_POINTER(id), m);
        g_thread_unref(g_thread_new("berkas", masuk_tulis, m));
    }
    g_object_unref(p);
}

/* ---------- mengirim ---------- */

static void keluar_free(gpointer data)
{
    Keluar *k = data;
    g_clear_object(&k->in);
    g_free(k->nama);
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

/* Mengisi sampai batas jendela; dilanjutkan setiap penerima melapor. */
static void keluar_lanjut(Keluar *k)
{
    guint8 *buf = NULL;
    while (k->boleh && !k->habis && !k->b->tutup && k->terkirim - k->diterima <= JENDELA - POTONG) {
        if (!buf)
            buf = g_malloc(POTONG);
        GError *e = NULL;
        gsize n = 0;
        if (!g_input_stream_read_all(k->in, buf, POTONG, &n, NULL, &e)) {
            g_free(buf);
            kirim(k->b, BATAL, k->id, NULL, 0);
            keluar_akhir(k, e->message);
            g_error_free(e);
            return;
        }
        if (n) {
            kirim(k->b, ISI, k->id, buf, n);
            k->terkirim += n;
        }
        if (n < POTONG) {
            k->habis = TRUE;
            kirim(k->b, HABIS, k->id, NULL, 0);
        }
    }
    g_free(buf);
}

gboolean berkas_kirim(Berkas *b, const char *path, BerkasHasil hasil, gpointer user, GError **error)
{
    GFile *f = g_file_new_for_path(path);
    GFileInfo *info = g_file_query_info(f, G_FILE_ATTRIBUTE_STANDARD_SIZE "," G_FILE_ATTRIBUTE_STANDARD_TYPE,
                                        G_FILE_QUERY_INFO_NONE, NULL, error);
    GFileInputStream *in = NULL;
    if (info && g_file_info_get_file_type(info) != G_FILE_TYPE_REGULAR)
        g_set_error(error, G_IO_ERROR, G_IO_ERROR_NOT_REGULAR_FILE, "%s bukan berkas biasa", path);
    else if (info)
        in = g_file_read(f, NULL, error);
    g_object_unref(f);
    if (!in) {
        g_clear_object(&info);
        return FALSE;
    }
    Keluar *k = g_new0(Keluar, 1);
    k->b = b;
    k->id = NOMOR_AWAL + ++b->nomor;
    k->nama = g_path_get_basename(path);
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
        Masuk *m = g_hash_table_lookup(b->masuk, kunci);
        if (!m)
            return;
        if (op == ISI) {
            if (n)
                g_async_queue_push(m->antre, g_bytes_new(d, n));
            return;
        }
        g_hash_table_steal(b->masuk, kunci);
        if (op == HABIS) {
            g_async_queue_push(m->antre, g_bytes_new_static("", 0));
            masuk_unref(m);
        } else {
            masuk_akhiri(m);
        }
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
            keluar_akhir(k, *t ? t : "Ditolak");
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
    b->masuk = g_hash_table_new_full(NULL, NULL, NULL, masuk_akhiri);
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
