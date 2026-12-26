/* Berkas dari HP, iPad, atau LocalSend tidak langsung masuk folder Unduhan. Ia ditahan
 * di folder terpisah dengan nama acak tanpa akhiran, hanya bisa dibaca pemiliknya, dan
 * tidak dibuka program apa pun. Pengguna melihat isinya di jendela yang tidak punya
 * jaringan (web/tinjau.js), lalu menyimpan atau membuangnya.
 *
 * Bila ClamAV terpasang, isinya sekalian dipindai. Di Windows antivirus yang terpasang
 * memeriksanya saat disimpan (win_tandai_unduhan). SPDX-License-Identifier: MIT
 */
#include <gio/gio.h>
#include <glib/gstdio.h>
#include <string.h>

#include "berkas.h"
#include "crypto.h"
#include "jendela.h"
#include "tinjau.h"
#ifdef G_OS_WIN32
#include <windows.h>
#include <shellapi.h>
#include "win/win.h"
#else
#include <signal.h>
#include <sys/prctl.h>
#endif

#define POTONG       (2 * 1024 * 1024)      /* paling banyak yang dikirim untuk satu permintaan */
#define MAKS_PINDAI  (100 * 1024 * 1024)    /* batas bawaan ClamAV; di atas itu isinya tidak dibaca */
#define BATAS_PINDAI 180

typedef struct {
    char *id, *nama, *dari;
    char *pindai;           /* "" belum | jalan | bersih | besar | gagal | virus NAMA */
    guint64 ukuran;
    gint64 waktu;
    gboolean sibuk;         /* sedang disimpan atau dibuang */
} Tahanan;

static App *aplikasi;
static GPtrArray *tahanan;                  /* terlama dulu; hanya disentuh thread utama */
static Jendela *jendela;
static SoupWebsocketConnection *halaman;
static char kunci[33], kunci_isi[33], karcis[33];
static guint sepi_timer;

gboolean tinjau_aktif(void)
{
    return aplikasi != NULL;
}

char *tinjau_folder(void)
{
    char *dir = g_build_filename(g_get_user_data_dir(), "tsunagupad", "karantina", NULL);
    g_mkdir_with_parents(dir, 0700);
    return dir;
}

static void tahanan_free(gpointer data)
{
    Tahanan *b = data;
    g_free(b->id);
    g_free(b->nama);
    g_free(b->dari);
    g_free(b->pindai);
    g_free(b);
}

static Tahanan *cari(const char *id)
{
    for (guint i = 0; id && tahanan && i < tahanan->len; i++)
        if (g_str_equal(((Tahanan *) tahanan->pdata[i])->id, id))
            return tahanan->pdata[i];
    return NULL;
}

static char *letak(const char *id, const char *akhiran)
{
    char *folder = tinjau_folder(), *nama = g_strconcat(id, akhiran, NULL);
    char *path = g_build_filename(folder, nama, NULL);
    g_free(nama);
    g_free(folder);
    return path;
}

/* ---------- catatan di disk ---------- */

/* Catatannya ditulis lebih dulu, jadi isi yang ada selalu punya nama. */
char *tinjau_tahan(const char *sementara, const char *nama, const char *dari, guint64 ukuran, GError **error)
{
    char id[33];
    acak_hex(id);
    JsonObject *o = json_object_new();
    json_object_set_string_member(o, "nama", nama);
    json_object_set_string_member(o, "dari", dari ? dari : "");
    json_object_set_int_member(o, "ukuran", (gint64) ukuran);
    json_object_set_int_member(o, "waktu", g_get_real_time() / G_USEC_PER_SEC);
    JsonNode *n = json_node_new(JSON_NODE_OBJECT);
    json_node_take_object(n, o);
    char *t = json_to_string(n, FALSE), *catatan = letak(id, ".json"), *isi = letak(id, "");
    json_node_unref(n);
    gboolean ok = g_file_set_contents_full(catatan, t, -1, G_FILE_SET_CONTENTS_CONSISTENT, 0600, error);
    if (ok && g_rename(sementara, isi) != 0) {
        g_set_error_literal(error, G_IO_ERROR, G_IO_ERROR_FAILED, "Berkas tidak bisa ditahan untuk ditinjau");
        g_unlink(catatan);
        ok = FALSE;
    }
    g_free(isi);
    g_free(catatan);
    g_free(t);
    return ok ? g_strdup(id) : NULL;
}

static Tahanan *baca_catatan(const char *id)
{
    char *catatan = letak(id, ".json"), *isi = letak(id, "");
    Tahanan *b = NULL;
    GStatBuf st;
    JsonParser *p = json_parser_new_immutable();
    if (g_file_test(isi, G_FILE_TEST_IS_REGULAR) && g_stat(isi, &st) == 0 && json_parser_load_from_file(p, catatan, NULL)) {
        JsonNode *r = json_parser_get_root(p);
        JsonObject *o = r && JSON_NODE_HOLDS_OBJECT(r) ? json_node_get_object(r) : NULL;
        b = g_new0(Tahanan, 1);
        b->id = g_strdup(id);
        b->nama = berkas_nama_aman(o ? json_object_get_string_member_with_default(o, "nama", "") : "");
        b->dari = g_strdup(o ? json_object_get_string_member_with_default(o, "dari", "") : "");
        b->waktu = o ? json_object_get_int_member_with_default(o, "waktu", 0) : 0;
        b->ukuran = (guint64) st.st_size;
        b->pindai = g_strdup("");
    } else if (!g_file_test(isi, G_FILE_TEST_EXISTS)) {
        g_unlink(catatan);
    }
    g_object_unref(p);
    g_free(isi);
    g_free(catatan);
    return b;
}

static gint urut(gconstpointer a, gconstpointer b)
{
    const Tahanan *x = *(Tahanan *const *) a, *y = *(Tahanan *const *) b;
    return x->waktu < y->waktu ? -1 : x->waktu > y->waktu;
}

static void muat(void)
{
    char *folder = tinjau_folder();
    GDir *d = g_dir_open(folder, 0, NULL);
    const char *n;
    while (d && (n = g_dir_read_name(d))) {
        if (strlen(n) != 37 || !g_str_has_suffix(n, ".json") || strspn(n, "0123456789abcdef") != 32)
            continue;
        char *id = g_strndup(n, 32);
        Tahanan *b = baca_catatan(id);
        if (b)
            g_ptr_array_add(tahanan, b);
        g_free(id);
    }
    if (d)
        g_dir_close(d);
    g_ptr_array_sort(tahanan, urut);
    g_free(folder);
}

/* ---------- halaman ---------- */

static void kirim(JsonObject *o)
{
    JsonNode *n = json_node_new(JSON_NODE_OBJECT);
    json_node_take_object(n, o);
    if (halaman && soup_websocket_connection_get_state(halaman) == SOUP_WEBSOCKET_STATE_OPEN) {
        char *t = json_to_string(n, FALSE);
        soup_websocket_connection_send_text(halaman, t);
        g_free(t);
    }
    json_node_unref(n);
}

#ifndef G_OS_WIN32
static char *pemindai;
#endif

/* Pemindaian berjalan sekali untuk banyak berkas; yang datang sesudahnya menunggu giliran. */
static gboolean belum_dipindai(const Tahanan *b)
{
#ifndef G_OS_WIN32
    if (pemindai && !*b->pindai)
        return TRUE;
#endif
    return g_str_equal(b->pindai, "jalan");
}

static void kirim_daftar(void)
{
    if (!halaman)
        return;
    JsonArray *a = json_array_new();
    for (guint i = 0; i < tahanan->len; i++) {
        Tahanan *b = tahanan->pdata[i];
        JsonObject *o = json_object_new();
        json_object_set_string_member(o, "id", b->id);
        json_object_set_string_member(o, "nama", b->nama);
        json_object_set_string_member(o, "dari", b->dari);
        json_object_set_int_member(o, "ukuran", (gint64) b->ukuran);
        json_object_set_int_member(o, "waktu", b->waktu);
        json_object_set_string_member(o, "pindai", belum_dipindai(b) ? "jalan" : b->pindai);
        json_object_set_boolean_member(o, "sibuk", b->sibuk);
        json_array_add_object_element(a, o);
    }
    JsonObject *o = json_object_new();
    json_object_set_string_member(o, "t", "daftar");
    json_object_set_string_member(o, "kunci", kunci);
    json_object_set_string_member(o, "isi", kunci_isi);
#ifdef G_OS_WIN32
    json_object_set_string_member(o, "pemindai", "windows");
#else
    json_object_set_string_member(o, "pemindai", pemindai ? "clamav" : "");
#endif
    json_object_set_array_member(o, "berkas", a);
    kirim(o);
}

static void kabar_berkas(const char *keadaan, const char *nama, const char *dari, const char *path, const char *galat)
{
    char jumlah[16];
    g_snprintf(jumlah, sizeof jumlah, "%u", tahanan->len);
    tsunagu_event("berkas", "state", keadaan, "nama", nama, "dari", dari ? dari : "", "path", path ? path : "",
                  "jumlah", jumlah, galat ? "message" : NULL, galat, NULL);
}

/* ---------- memindai dengan ClamAV ---------- */

#ifndef G_OS_WIN32
static GCancellable *pemindaian;
static gboolean ada_yang_pergi;             /* berkas dibuang selagi dipindai */

static void pindai_lanjut(void);

static void pindai_catat(Tahanan *b, const char *hasil)
{
    g_free(b->pindai);
    b->pindai = g_strdup(hasil);
}

/* Baris keluarannya "JALUR: NAMA FOUND"; jalurnya selalu folder karantina dan id. */
static void pindai_selesai(GObject *sumber, GAsyncResult *hasil, gpointer data)
{
    GSubprocess *proses = G_SUBPROCESS(sumber);
    char *teks = NULL;
    gboolean ok = g_subprocess_communicate_utf8_finish(proses, hasil, &teks, NULL, NULL);
    int kode = ok && g_subprocess_get_if_exited(proses) ? g_subprocess_get_exit_status(proses) : -1;
    if (!ok)
        g_subprocess_force_exit(proses);
    g_clear_object(&pemindaian);
    if (!tahanan) {                         /* program sedang berhenti */
        g_free(teks);
        return;
    }
    char **baris = g_strsplit(teks ? teks : "", "\n", -1);
    int kena = 0;
    for (int i = 0; baris[i]; i++) {
        char *titik = g_strrstr(baris[i], ": ");
        if (!titik || !g_str_has_suffix(baris[i], " FOUND"))
            continue;
        *titik = '\0';
        char *id = g_path_get_basename(baris[i]);
        Tahanan *b = cari(id);
        titik[strlen(titik + 2) + 2 - 6] = '\0';
        kena++;
        if (b) {
            char *virus = g_strdup_printf("virus %s", titik + 2);
            pindai_catat(b, virus);
            g_free(virus);
        }
        g_free(id);
    }
    g_strfreev(baris);
    g_free(teks);
    /* Berkas yang hilang di tengah jalan membuat pemindainya melapor galat; sisanya diulang. */
    const char *putusan = kode == 0 || (kode == 1 && kena) ? "bersih" : ada_yang_pergi ? "" : "gagal";
    ada_yang_pergi = FALSE;
    for (guint i = 0; i < tahanan->len; i++) {
        Tahanan *b = tahanan->pdata[i];
        if (g_str_equal(b->pindai, "jalan"))
            pindai_catat(b, putusan);
    }
    pindai_lanjut();
    kirim_daftar();
}

static void ikut_mati(gpointer data)
{
    prctl(PR_SET_PDEATHSIG, SIGTERM);
}

static gboolean pindai_habis(gpointer data)
{
    g_cancellable_cancel(data);
    return G_SOURCE_REMOVE;
}

/* Sekali jalan untuk semua yang belum: memuat basis datanya makan belasan detik. */
static void pindai_lanjut(void)
{
    if (pemindaian || !pemindai)
        return;
    GPtrArray *a = g_ptr_array_new_with_free_func(g_free);
    g_ptr_array_add(a, g_strdup(pemindai));
    if (g_str_has_suffix(pemindai, "clamdscan"))
        g_ptr_array_add(a, g_strdup("--fdpass"));
    g_ptr_array_add(a, g_strdup("--no-summary"));
    g_ptr_array_add(a, g_strdup("--infected"));
    guint awal = a->len;
    for (guint i = 0; i < tahanan->len && a->len < awal + 500; i++) {
        Tahanan *b = tahanan->pdata[i];
        if (*b->pindai || b->sibuk)
            continue;
        pindai_catat(b, b->ukuran > MAKS_PINDAI ? "besar" : "jalan");
        if (b->ukuran <= MAKS_PINDAI)
            g_ptr_array_add(a, letak(b->id, ""));
    }
    if (a->len > awal) {
        g_ptr_array_add(a, NULL);
        GSubprocessLauncher *l = g_subprocess_launcher_new(G_SUBPROCESS_FLAGS_STDOUT_PIPE | G_SUBPROCESS_FLAGS_STDERR_SILENCE);
        g_subprocess_launcher_set_child_setup(l, ikut_mati, NULL, NULL);
        GSubprocess *p = g_subprocess_launcher_spawnv(l, (const char *const *) a->pdata, NULL);
        g_object_unref(l);
        if (p) {
            pemindaian = g_cancellable_new();
            GSource *batas = g_timeout_source_new_seconds(BATAS_PINDAI);
            g_source_set_callback(batas, pindai_habis, g_object_ref(pemindaian), g_object_unref);
            g_source_attach(batas, NULL);
            g_source_unref(batas);
            g_subprocess_communicate_utf8_async(p, NULL, pemindaian, pindai_selesai, NULL);
            g_object_unref(p);
        } else {
            for (guint i = 0; i < tahanan->len; i++)
                if (belum_dipindai(tahanan->pdata[i]))
                    pindai_catat(tahanan->pdata[i], "gagal");
        }
    }
    g_ptr_array_unref(a);
}

static char *cari_pemindai(void)
{
    char *p = g_file_test("/run/clamav/clamd.ctl", G_FILE_TEST_EXISTS) ? g_find_program_in_path("clamdscan") : NULL;
    return p ? p : g_find_program_in_path("clamscan");
}
#else
static void pindai_lanjut(void)
{
}
#endif

/* ---------- menyimpan dan membuang ---------- */

typedef struct {
    char *id, *nama;
    gboolean simpan;
} Tugas;

static void tugas_free(gpointer data)
{
    Tugas *t = data;
    g_free(t->id);
    g_free(t->nama);
    g_free(t);
}

static void tugas_jalan(GTask *task, gpointer sumber, gpointer data, GCancellable *c)
{
    Tugas *t = data;
    GError *e = NULL;
    char *isi = letak(t->id, ""), *catatan = letak(t->id, ".json"), *path = NULL;
    if (t->simpan)
        path = berkas_simpan(isi, t->nama, &e);
    else if (g_unlink(isi) != 0 && g_file_test(isi, G_FILE_TEST_EXISTS))
        g_set_error_literal(&e, G_IO_ERROR, G_IO_ERROR_FAILED, "Berkas tidak bisa dihapus");
    if (!e || !g_file_test(isi, G_FILE_TEST_EXISTS))
        g_unlink(catatan);
    g_free(catatan);
    g_free(isi);
    if (e)
        g_task_return_error(task, e);
    else
        g_task_return_pointer(task, path, g_free);
}

static void tugas_selesai(GObject *sumber, GAsyncResult *hasil, gpointer data)
{
    Tugas *t = g_task_get_task_data(G_TASK(hasil));
    GError *e = NULL;
    char *path = g_task_propagate_pointer(G_TASK(hasil), &e);
    Tahanan *b = cari(t->id);
    if (b) {
        char *dari = g_strdup(b->dari), *isi = letak(b->id, "");
        b->sibuk = FALSE;
        if (!e || !g_file_test(isi, G_FILE_TEST_EXISTS)) {
#ifndef G_OS_WIN32
            ada_yang_pergi |= g_str_equal(b->pindai, "jalan");
#endif
            g_ptr_array_remove(tahanan, b);
        } else {
            pindai_lanjut();
        }
        /* Yang gagal juga dikabarkan: berkasnya mungkin sudah tidak ada, mis. dihapus antivirus,
         * jadi hitungan di panel ikut turun. Sebabnya ditulis di jendelanya bila masih terbuka. */
        kabar_berkas(!e ? (t->simpan ? "disimpan" : "dibuang") : halaman ? "menunggu" : "gagal", t->nama, dari, path,
                     e && !halaman ? e->message : NULL);
        JsonObject *o = json_object_new();
        char *nama = path ? g_path_get_basename(path) : g_strdup(t->nama);
        json_object_set_string_member(o, "t", "hasil");
        json_object_set_string_member(o, "id", t->id);
        json_object_set_string_member(o, "nama", nama);
        json_object_set_boolean_member(o, "simpan", t->simpan);
        json_object_set_string_member(o, "galat", e ? e->message : "");
        kirim(o);
        kirim_daftar();
        g_free(nama);
        g_free(isi);
        g_free(dari);
    }
    g_clear_error(&e);
    g_free(path);
}

static void tugas(const char *id, gboolean simpan)
{
    Tahanan *b = cari(id);
    /* Yang sudah ketahuan bervirus hanya bisa dibuang, apa pun yang diminta halamannya. */
    if (!b || b->sibuk || (simpan && (g_str_has_prefix(b->pindai, "virus") || belum_dipindai(b))))
        return;
    b->sibuk = TRUE;
    Tugas *t = g_new0(Tugas, 1);
    t->id = g_strdup(b->id);
    t->nama = g_strdup(b->nama);
    t->simpan = simpan;
    GTask *task = g_task_new(NULL, NULL, tugas_selesai, NULL);
    g_task_set_task_data(task, t, tugas_free);
    g_task_run_in_thread(task, tugas_jalan);
    g_object_unref(task);
}

static void buka_folder(void)
{
    char *folder = berkas_folder();
#ifdef G_OS_WIN32
    wchar_t *w = win_utf16(folder);
    ShellExecuteW(NULL, L"open", w, NULL, NULL, SW_SHOWNORMAL);
    g_free(w);
#else
    char *uri = g_filename_to_uri(folder, NULL, NULL);
    g_app_info_launch_default_for_uri_async(uri, NULL, NULL, NULL, NULL);
    g_free(uri);
#endif
    g_free(folder);
}

/* ---------- isi berkas untuk pratinjau ---------- */

typedef struct {
    SoupServerMessage *m;       /* NULL: penerimanya sudah pergi */
    char *path;
    const char *jenis;
    goffset awal, panjang, total;
    gulong putus;
} Potongan;

static void potongan_free(gpointer data)
{
    Potongan *p = data;
    g_free(p->path);
    g_free(p);
}

static void potongan_putus(SoupServerMessage *m, gpointer data)
{
    Potongan *p = data;
    g_signal_handler_disconnect(m, p->putus);
    p->m = NULL;
    g_object_unref(m);
}

static void potongan_baca(GTask *task, gpointer sumber, gpointer data, GCancellable *c)
{
    Potongan *p = data;
    GError *e = NULL;
    GFile *f = g_file_new_for_path(p->path);
    GFileInputStream *in = g_file_read(f, NULL, &e);
    guint8 *isi = g_malloc((gsize) p->panjang);
    gsize n = 0;
    gboolean ok = in && g_seekable_seek(G_SEEKABLE(in), p->awal, G_SEEK_SET, NULL, &e) &&
                  g_input_stream_read_all(G_INPUT_STREAM(in), isi, (gsize) p->panjang, &n, NULL, &e);
    g_clear_object(&in);
    g_object_unref(f);
    if (ok)
        g_task_return_pointer(task, g_bytes_new_take(isi, n), (GDestroyNotify) g_bytes_unref);
    else {
        g_free(isi);
        g_task_return_error(task, e);
    }
}

static void potongan_kirim(GObject *sumber, GAsyncResult *hasil, gpointer data)
{
    Potongan *p = g_task_get_task_data(G_TASK(hasil));
    GBytes *isi = g_task_propagate_pointer(G_TASK(hasil), NULL);
    SoupServerMessage *m = p->m;
    if (m) {
        g_signal_handler_disconnect(m, p->putus);
        if (isi && (goffset) g_bytes_get_size(isi) == p->panjang) {
            SoupMessageHeaders *h = soup_server_message_get_response_headers(m);
            soup_message_headers_set_content_type(h, p->jenis, NULL);
            soup_message_headers_set_content_range(h, p->awal, p->awal + p->panjang - 1, p->total);
            soup_message_body_append_bytes(soup_server_message_get_response_body(m), isi);
            soup_server_message_set_status(m, SOUP_STATUS_PARTIAL_CONTENT, NULL);
        } else {
            soup_server_message_set_status(m, SOUP_STATUS_NOT_FOUND, NULL);
        }
        soup_server_message_unpause(m);
        g_object_unref(m);
    }
    if (isi)
        g_bytes_unref(isi);
}

/* Hanya jenis yang aman diputar di jendela itu; sisanya dikirim sebagai byte biasa dan
 * diolah halamannya sendiri, jadi peramban tidak pernah menjalankan isinya. */
static const char *jenis_isi(const char *t)
{
    static const char *const jenis[][2] = {
        { "mp4", "video/mp4" }, { "webm", "video/webm" }, { "mp3", "audio/mpeg" }, { "m4a", "audio/mp4" },
        { "wav", "audio/wav" }, { "ogg", "audio/ogg" }, { "flac", "audio/flac" },
    };
    for (guint i = 0; t && i < G_N_ELEMENTS(jenis); i++)
        if (g_str_equal(jenis[i][0], t))
            return jenis[i][1];
    return "application/octet-stream";
}

void tinjau_isi(SoupServerMessage *msg, const char *id, GHashTable *query)
{
    const char *k = query ? g_hash_table_lookup(query, "k") : NULL;
    Tahanan *b = k && strlen(k) == 32 && equal_time((const guint8 *) k, (const guint8 *) kunci_isi, 32) ? cari(id) : NULL;
    if (!b) {
        soup_server_message_set_status(msg, SOUP_STATUS_NOT_FOUND, NULL);
        return;
    }
    SoupMessageHeaders *h = soup_server_message_get_response_headers(msg);
    soup_message_headers_replace(h, "Content-Security-Policy", "default-src 'none'; sandbox");
    soup_message_headers_replace(h, "Accept-Ranges", "bytes");
    SoupRange *r = NULL;
    int n = 0;
    goffset total = (goffset) b->ukuran;
    if (!total || !soup_message_headers_get_ranges(soup_server_message_get_request_headers(msg), total, &r, &n) || !n) {
        soup_server_message_set_status(msg, SOUP_STATUS_REQUESTED_RANGE_NOT_SATISFIABLE, NULL);
        return;
    }
    Potongan *p = g_new0(Potongan, 1);
    p->path = letak(b->id, "");
    p->jenis = jenis_isi(g_hash_table_lookup(query, "t"));
    p->total = total;
    p->awal = r[0].start;
    p->panjang = MIN(r[0].end - r[0].start + 1, POTONG);
    soup_message_headers_free_ranges(soup_server_message_get_request_headers(msg), r);
    p->m = g_object_ref(msg);
    p->putus = g_signal_connect(msg, "disconnected", G_CALLBACK(potongan_putus), p);
    soup_server_message_pause(msg);
    GTask *task = g_task_new(NULL, NULL, potongan_kirim, NULL);
    g_task_set_task_data(task, p, potongan_free);
    g_task_run_in_thread(task, potongan_baca);
    g_object_unref(task);
}

/* ---------- jendela ---------- */

static void halaman_lepas(void)
{
    if (!halaman)
        return;
    g_signal_handlers_disconnect_by_data(halaman, &halaman);
    if (soup_websocket_connection_get_state(halaman) == SOUP_WEBSOCKET_STATE_OPEN)
        soup_websocket_connection_close(halaman, 1000, "selesai");
    g_clear_object(&halaman);
}

static gboolean sepi(gpointer data)
{
    sepi_timer = 0;
    if (jendela)
        jendela_tutup(g_steal_pointer(&jendela));
    return G_SOURCE_REMOVE;
}

static void on_tutup(SoupWebsocketConnection *conn, gpointer data)
{
    halaman_lepas();
    if (!sepi_timer)            /* halaman yang dimuat ulang kembali dalam sekejap */
        sepi_timer = g_timeout_add(1500, sepi, NULL);
}

static void sepi_batal(void)
{
    if (sepi_timer)
        g_source_remove(sepi_timer);
    sepi_timer = 0;
}

static void on_pesan(SoupWebsocketConnection *conn, gint type, GBytes *bytes, gpointer data)
{
    gsize n;
    const char *d = g_bytes_get_data(bytes, &n);
    JsonParser *p = json_parser_new_immutable();
    JsonObject *o = type == SOUP_WEBSOCKET_DATA_TEXT ? tsunagu_json(p, d, n) : NULL;
    if (o) {
        const char *t = json_object_get_string_member_with_default(o, "t", NULL);
        const char *id = json_object_get_string_member_with_default(o, "id", NULL);
        if (id && (g_strcmp0(t, "simpan") == 0 || g_strcmp0(t, "buang") == 0))
            tugas(id, g_strcmp0(t, "simpan") == 0);
        else if (g_strcmp0(t, "folder") == 0)
            buka_folder();
    }
    g_object_unref(p);
}

gboolean tinjau_kode_halaman(const char *kode)
{
    if (!aplikasi || !kode || strlen(kode) != 32)
        return FALSE;
    if (equal_time((const guint8 *) kode, (const guint8 *) kunci, 32))
        return TRUE;
    /* Karcis di alamat jendela terlihat di daftar proses, jadi hanya berlaku sekali. */
    gboolean ya = *karcis && equal_time((const guint8 *) kode, (const guint8 *) karcis, 32);
    if (ya)
        memset(karcis, 0, sizeof karcis);
    return ya;
}

void tinjau_halaman(SoupWebsocketConnection *conn)
{
    halaman_lepas();
    sepi_batal();
    halaman = g_object_ref(conn);
    jendela_tampil(jendela);
    soup_websocket_connection_set_max_incoming_payload_size(conn, 512);
    g_signal_connect(conn, "message", G_CALLBACK(on_pesan), &halaman);
    g_signal_connect(conn, "closed", G_CALLBACK(on_tutup), &halaman);
    kirim_daftar();
}

static void jendela_selesai(gpointer data)
{
    jendela_tutup(g_steal_pointer(&jendela));
}

void tinjau_buka(void)
{
    if (!aplikasi || halaman || (jendela && !sepi_timer))
        return;
    sepi_batal();
    if (jendela)                /* halamannya baru saja ditutup */
        jendela_tutup(g_steal_pointer(&jendela));
    GError *e = NULL;
    acak_hex(karcis);
    char *url = g_strdup_printf("http://127.0.0.1:%u/tinjau.html#%s", aplikasi->port, karcis);
    /* Isi berkas tidak boleh menghubungi siapa pun selain program ini. */
    jendela = jendela_buka(url, "tinjau", 1040, 720, "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
                           jendela_selesai, NULL, &e);
    if (!jendela) {
        tsunagu_event("error", "message", e->message, NULL);
        g_error_free(e);
    }
    g_free(url);
}

/* ---------- mulai dan berhenti ---------- */

void tinjau_masuk(const char *id, const char *nama, const char *dari, guint64 ukuran)
{
    if (!aplikasi)
        return;                 /* sudah tercatat di disk; muncul lagi saat program dinyalakan */
    Tahanan *b = g_new0(Tahanan, 1);
    b->id = g_strdup(id);
    b->nama = g_strdup(nama);
    b->dari = g_strdup(dari ? dari : "");
    b->ukuran = ukuran;
    b->waktu = g_get_real_time() / G_USEC_PER_SEC;
    b->pindai = g_strdup("");
    g_ptr_array_add(tahanan, b);
    pindai_lanjut();
    kirim_daftar();
    kabar_berkas("ditahan", nama, dari, NULL, NULL);
}

void tinjau_kabari(void)
{
    if (aplikasi && tahanan->len)
        kabar_berkas("menunggu", ((Tahanan *) tahanan->pdata[tahanan->len - 1])->nama, NULL, NULL, NULL);
}

void tinjau_mulai(App *app)
{
    aplikasi = app;
    acak_hex(kunci);
    acak_hex(kunci_isi);
    tahanan = g_ptr_array_new_with_free_func(tahanan_free);
    muat();
#ifndef G_OS_WIN32
    pemindai = cari_pemindai();
#endif
    pindai_lanjut();
}

void tinjau_henti(void)
{
    if (!aplikasi)
        return;
    halaman_lepas();
    sepi_batal();
    if (jendela)
        jendela_tutup(g_steal_pointer(&jendela));
#ifndef G_OS_WIN32
    if (pemindaian)
        g_cancellable_cancel(pemindaian);
    g_clear_pointer(&pemindai, g_free);
#endif
    g_clear_pointer(&tahanan, g_ptr_array_unref);
    aplikasi = NULL;
}
