/* Layar HP Android di laptop. HP datang lewat kabel USB (src/aoa.c) atau jaringan
 * (WebSocket terenkripsi, src/server.c); gambarnya H.264 yang diteruskan apa adanya
 * ke jendela penampil di laptop ini (web/hp.js), jadi program ini hampir tidak
 * bekerja. Klik dan ketikan dari jendela itu dikembalikan ke HP: lewat USB sebagai
 * layar sentuh dan keyboard HID, lewat jaringan sebagai pesan untuk aplikasinya.
 * SPDX-License-Identifier: MIT
 */
#include <string.h>

#include "bahasa.h"
#include "berkas.h"
#include "crypto.h"
#include "hp.h"
#include "jendela.h"
#ifndef G_OS_WIN32
#include "aoa.h"
#endif

/* Nomor berkas dari halaman penampil selalu di bawah ini (lihat src/berkas.c). */
#define NOMOR_SENDIRI 0x40000000u

typedef struct {
    Hp *hp;
    SoupWebsocketConnection *conn;
    guint32 kirim;              /* nomor berkas yang sedang dikirim halaman ini; 0 = tidak ada */
    gsize belum;                /* byte pesan V yang belum dikabarkan sampai */
} Penonton;

/* Dari mana HP yang sedang dilayani datang. HP yang hanya mengisi daya boleh tetap
 * tertancap selama HP lain (atau HP yang sama) tersambung lewat jaringan. */
typedef enum { JALUR_TIDAK, JALUR_USB, JALUR_JARINGAN } Jalur;

struct _Hp {
    App *app;
#ifndef G_OS_WIN32
    Aoa *aoa;
#endif
    Jalur jalur;
    gboolean tancap, hid;       /* ada HP di kabel; bisa dikendalikan sebagai HID */
    char *nama_usb;
    Client *jaringan;
    gboolean kenal;             /* sudah menerima I pada sambungan ini */
    char *nama;
    int w, h, putar, sdk;       /* sdk: versi Android, 0 bila belum diketahui */
    gboolean layar, kontrol;
    GBytes *info, *konfig;      /* pesan I dan K terakhir, untuk penonton yang baru datang */
    Berkas *berkas;

    GPtrArray *penonton;
    int lw, lh;
    char rahasia[33], karcis[33];
    gboolean pakai_jendela;
    Jendela *jendela;
    guint sepi_timer, tempel_timer;
#ifndef G_OS_WIN32
    gboolean alt;               /* Alt sedang ditahan untuk daftar aplikasi Android 13 */
    guint alt_timer;
    int ketuk_x, ketuk_y;
#endif
};

static gboolean lewat_hid(Hp *hp)
{
    return hp->jalur == JALUR_USB && hp->hid;
}

static const char *lewat(Hp *hp)
{
    return hp->jalur == JALUR_USB ? "usb" : hp->jaringan ? server_client_jalur(hp->jaringan) : "wifi";
}

static void kabar(Hp *hp, const char *keadaan)
{
    tsunagu_event("hp", "state", keadaan, "nama", hp->nama ? hp->nama : "",
                  "lewat", lewat(hp),
                  "kontrol", lewat_hid(hp) || hp->kontrol ? "yes" : "no", NULL);
}

/* ---------- mengirim ---------- */

static void ke_hp(Hp *hp, guint8 jenis, const void *isi, gsize n)
{
#ifndef G_OS_WIN32
    if (hp->jalur == JALUR_USB) {
        aoa_kirim(hp->aoa, jenis, isi, n);
        return;
    }
#endif
    if (hp->jalur != JALUR_JARINGAN)
        return;
    guint8 *b = g_malloc(1 + n);
    b[0] = jenis;
    if (n)
        memcpy(b + 1, isi, n);
    server_client_kirim(hp->jaringan, b, 1 + n);
    g_free(b);
}

static void on_penonton_tutup(SoupWebsocketConnection *conn, gpointer data);

static void ke_penonton(Hp *hp, guint8 jenis, GBytes *isi)
{
    if (!hp->penonton->len)
        return;
    gsize n;
    const void *d = g_bytes_get_data(isi, &n);
    guint8 *b = g_malloc(1 + n);
    b[0] = jenis;
    if (n)
        memcpy(b + 1, d, n);
    GBytes *p = g_bytes_new_take(b, 1 + n);
    Penonton *beku = NULL;
    for (guint i = 0; i < hp->penonton->len; i++) {
        Penonton *w = hp->penonton->pdata[i];
        if (soup_websocket_connection_get_state(w->conn) == SOUP_WEBSOCKET_STATE_OPEN)
            soup_websocket_connection_send_message(w->conn, SOUP_WEBSOCKET_DATA_BINARY, p);
        if (jenis == 'V' && (w->belum += n) > MAKS_TUNGGAKAN)
            beku = w;
    }
    g_bytes_unref(p);
    if (beku)
        on_penonton_tutup(beku->conn, beku);
}

/* Keadaan sambungan untuk halaman penampil. */
static void kirim_keadaan(Hp *hp, Penonton *satu)
{
    char *t = g_strdup_printf("{\"t\":\"keadaan\",\"usb\":%s,\"hid\":%s,\"kontrol\":%s,\"layar\":%s,\"lewat\":\"%s\",\"kunci\":\"%s\"}",
                              hp->jalur == JALUR_USB ? "true" : "false", lewat_hid(hp) ? "true" : "false",
                              lewat_hid(hp) || hp->kontrol ? "true" : "false", hp->layar ? "true" : "false",
                              lewat(hp), hp->rahasia);
    for (guint i = 0; i < hp->penonton->len; i++) {
        Penonton *w = hp->penonton->pdata[i];
        if ((!satu || satu == w) && soup_websocket_connection_get_state(w->conn) == SOUP_WEBSOCKET_STATE_OPEN)
            soup_websocket_connection_send_text(w->conn, t);
    }
    g_free(t);
}

static void kirim_minta(Hp *hp)
{
    JsonObject *o = json_object_new();
    json_object_set_string_member(o, "nama", g_get_host_name());
    json_object_set_int_member(o, "lw", hp->lw);
    json_object_set_int_member(o, "lh", hp->lh);
    json_object_set_int_member(o, "fps", 60);
    json_object_set_int_member(o, "maks", hp->jalur == JALUR_USB ? 20000 : 10000);
    JsonNode *n = json_node_new(JSON_NODE_OBJECT);
    json_node_take_object(n, o);
    char *t = json_to_string(n, FALSE);
    ke_hp(hp, 'M', t, strlen(t));
    g_free(t);
    json_node_unref(n);
}

/* ---------- jendela ---------- */

static gboolean sepi(gpointer data);
static void penonton_lepas(Hp *hp, Penonton *w);

static void jendela_selesai(gpointer data)
{
    Hp *hp = data;      /* ditutup pengguna, atau browsernya tidak bisa jalan */
    jendela_tutup(g_steal_pointer(&hp->jendela));
    if (!hp->penonton->len && !hp->sepi_timer)
        hp->sepi_timer = g_timeout_add(1500, sepi, hp);
}

/* Halaman di jendela itu bukan penonton lagi, walau browsernya belum selesai menutup; kuncinya
 * diganti supaya tidak bisa kembali. Tanpa ini jendela berikutnya dikira tidak perlu dibuka. */
static void jendela_lepas(Hp *hp)
{
    if (!hp->jendela)
        return;
    jendela_tutup(g_steal_pointer(&hp->jendela));
    while (hp->penonton->len)
        penonton_lepas(hp, hp->penonton->pdata[0]);
    acak_hex(hp->rahasia);
}

void hp_jendela(Hp *hp)
{
    if (!hp->layar || !hp->pakai_jendela || hp->penonton->len || (hp->jendela && !hp->sepi_timer))
        return;
    if (hp->sepi_timer)             /* halamannya baru saja ditutup */
        g_source_remove(hp->sepi_timer);
    hp->sepi_timer = 0;
    jendela_lepas(hp);
    acak_hex(hp->karcis);
    char *url = g_strdup_printf("http://127.0.0.1:%u/hp.html#%s", hp->app->port, hp->karcis);
    GError *e = NULL;
    /* Jendelanya sebentuk layar HP, supaya tidak ada garis hitam di samping gambarnya. Bilah judul
     * dan bilah tombol (web/hp.css), kira-kira 80, tidak ikut perbandingan itu. */
    int l = 420, t = 860;
    if (hp->w > 0 && hp->h > 0) {
        double skala = MIN(780.0 / hp->h, 1200.0 / hp->w);
        l = MAX(320, (int) (hp->w * skala));
        t = (int) (hp->h * skala) + 80;
    }
    hp->jendela = jendela_buka(url, "hp", l, t, NULL, jendela_selesai, hp, &e);
    if (!hp->jendela) {
        tsunagu_event("error", "message", e->message, NULL);
        g_error_free(e);
    }
    g_free(url);
}

/* ---------- keyboard dan sentuhan lewat USB (HID) ---------- */

#ifndef G_OS_WIN32
/* Tata letak AS, sama dengan bawaan Android untuk keyboard fisik. */
static gboolean huruf_ke_usage(gunichar c, guint8 *usage, gboolean *shift)
{
    static const char biasa[] = "1234567890", geser[] = "!@#$%^&*()";
    static const struct { char a, b; guint8 u; } lain[] = {
        { '-', '_', 0x2D }, { '=', '+', 0x2E }, { '[', '{', 0x2F }, { ']', '}', 0x30 }, { '\\', '|', 0x31 },
        { ';', ':', 0x33 }, { '\'', '"', 0x34 }, { '`', '~', 0x35 }, { ',', '<', 0x36 }, { '.', '>', 0x37 },
        { '/', '?', 0x38 }, { ' ', ' ', 0x2C }, { '\n', '\n', 0x28 }, { '\t', '\t', 0x2B },
    };
    *shift = FALSE;
    if (c >= 'a' && c <= 'z') {
        *usage = (guint8) (4 + c - 'a');
        return TRUE;
    }
    if (c >= 'A' && c <= 'Z') {
        *usage = (guint8) (4 + c - 'A');
        *shift = TRUE;
        return TRUE;
    }
    if (c == 0 || c > 126)
        return FALSE;
    const char *p;
    if ((p = strchr(biasa, (int) c)) || (p = strchr(geser, (int) c))) {
        *shift = !strchr(biasa, (int) c);
        *usage = (guint8) (0x1E + (p - (*shift ? geser : biasa)));
        return TRUE;
    }
    for (guint i = 0; i < G_N_ELEMENTS(lain); i++)
        if (c == (guchar) lain[i].a || c == (guchar) lain[i].b) {
            *usage = lain[i].u;
            *shift = c != (guchar) lain[i].a;
            return TRUE;
        }
    return FALSE;
}

static void ketuk(Hp *hp, guint8 mod, guint8 usage)
{
    if (mod)
        aoa_papan(hp->aoa, mod, TRUE);
    aoa_papan(hp->aoa, usage, TRUE);
    aoa_papan(hp->aoa, usage, FALSE);
    if (mod)
        aoa_papan(hp->aoa, mod, FALSE);
}

static gboolean tempel(gpointer data)
{
    Hp *hp = data;
    hp->tempel_timer = 0;
    if (lewat_hid(hp))
        ketuk(hp, 0xE0, 0x19);      /* Ctrl+V */
    return G_SOURCE_REMOVE;
}

/* Huruf di luar tata letak AS (é, 日, emoji) dan teks panjang lewat papan klip HP. */
static void ketik(Hp *hp, const char *teks)
{
    gboolean bisa = g_utf8_strlen(teks, -1) <= 64;
    guint8 u;
    gboolean s;
    for (const char *p = teks; *p && bisa; p = g_utf8_next_char(p))
        bisa = huruf_ke_usage(g_utf8_get_char(p), &u, &s);
    if (!bisa) {
        ke_hp(hp, 'C', teks, strlen(teks));
        if (hp->tempel_timer)
            g_source_remove(hp->tempel_timer);
        hp->tempel_timer = g_timeout_add(200, tempel, hp);
        return;
    }
    for (const char *p = teks; *p; p = g_utf8_next_char(p)) {
        huruf_ke_usage(g_utf8_get_char(p), &u, &s);
        ketuk(hp, s ? 0xE1 : 0, u);
    }
}

/* Koordinat layar sekarang -> posisi alami HP. */
static void sentuh_hid(Hp *hp, const guint8 *d)
{
    guint u = d[2] | d[3] << 8, v = d[4] | d[5] << 8, x = u, y = v;
    if (hp->putar == 1) {
        x = 65535 - v;
        y = u;
    } else if (hp->putar == 2) {
        x = 65535 - u;
        y = 65535 - v;
    } else if (hp->putar == 3) {
        x = v;
        y = 65535 - u;
    }
    aoa_sentuh(hp->aoa, d[1], d[0] <= 1, x / 2, y / 2);
}

static gboolean alt_lepas(gpointer data)
{
    Hp *hp = data;
    if (hp->alt_timer)
        g_source_remove(hp->alt_timer);
    hp->alt_timer = 0;
    if (hp->alt)
        aoa_papan(hp->aoa, 0xE2, FALSE);
    hp->alt = FALSE;
    return G_SOURCE_REMOVE;
}

/* Daftar aplikasi terkini. Tombolnya berganti menurut versi Android (Generic.kl): sampai 12
 * "AL Task" (0x1A2), yang sejak 13 berarti laci aplikasi; sejak 14 "AC Show All Windows"
 * (0x29F). Android 13 hanya punya Alt+Tab, dan daftarnya tampil selama Alt ditahan. */
static void terkini(Hp *hp)
{
    if (hp->sdk == 33) {
        aoa_papan(hp->aoa, 0xE2, TRUE);
        ketuk(hp, 0, 0x2B);
        hp->alt = TRUE;
    } else {
        aoa_media(hp->aoa, hp->sdk > 33 ? 0x29F : 0x1A2);
    }
}

/* Melepas Alt membuka aplikasi yang sedang disorot, jadi tunggu sampai daftarnya tertutup
 * karena satu aplikasi diketuk (bukan digeser), atau karena Kembali dan Beranda. */
static void alt_usai(Hp *hp)
{
    if (hp->alt && !hp->alt_timer)
        hp->alt_timer = g_timeout_add(800, alt_lepas, hp);
}

static void alt_ikuti(Hp *hp, const guint8 *d)
{
    int x = d[2] | d[3] << 8, y = d[4] | d[5] << 8;
    if (d[0] == 0) {
        hp->ketuk_x = x;
        hp->ketuk_y = y;
    } else if (d[0] == 2 && ABS(x - hp->ketuk_x) < 1500 && ABS(y - hp->ketuk_y) < 1500) {
        alt_usai(hp);
    }
}

static gboolean kendali_hid(Hp *hp, guint8 jenis, const guint8 *d, gsize n)
{
    static const struct { guint8 aksi; guint16 usage; } media[] = {
        { 1, 0x224 }, { 2, 0x223 }, { 10, 0xE9 }, { 11, 0xEA }, { 12, 0x30 },
    };
    if (!lewat_hid(hp))
        return FALSE;
    if (jenis == 'D' || jenis == 'X')
        alt_lepas(hp);
    if (jenis == 'T' && n >= 6) {
        sentuh_hid(hp, d);
        if (hp->alt)
            alt_ikuti(hp, d);
    } else if (jenis == 'G' && n >= 1 && d[0] == 3) {
        if (hp->kontrol)            /* layanan kontrol di HP bisa membukanya di semua versi */
            return FALSE;
        if (hp->alt)
            alt_lepas(hp);
        else
            terkini(hp);
    } else if (jenis == 'G' && n >= 1) {
        for (guint i = 0; i < G_N_ELEMENTS(media); i++)
            if (media[i].aksi == d[0])
                aoa_media(hp->aoa, media[i].usage);
        if (d[0] <= 2)
            alt_usai(hp);
    } else if (jenis == 'D' && n >= 2) {
        aoa_papan(hp->aoa, d[0], d[1] != 0);
    } else if (jenis == 'X') {
        char *t = g_utf8_make_valid((const char *) d, (gssize) n);
        ketik(hp, t);
        g_free(t);
    }
    return TRUE;
}
#endif

/* ---------- penonton ---------- */

static gboolean sepi(gpointer data)
{
    Hp *hp = data;
    hp->sepi_timer = 0;
    if (!hp->penonton->len && hp->layar) {
        jendela_lepas(hp);          /* sebagian browser tetap berjalan sesudah jendelanya ditutup */
        ke_hp(hp, 'P', NULL, 0);
        kabar(hp, "ditutup");
    }
    return G_SOURCE_REMOVE;
}

static void penonton_free(gpointer data)
{
    Penonton *w = data;
    g_signal_handlers_disconnect_by_data(w->conn, w);
    if (soup_websocket_connection_get_state(w->conn) == SOUP_WEBSOCKET_STATE_OPEN)
        soup_websocket_connection_close(w->conn, 1000, "selesai");
    g_object_unref(w->conn);
    g_free(w);
}

static void penonton_lepas(Hp *hp, Penonton *w)
{
    if (w->kirim) {                 /* berkas yang baru separuh jalan */
        guint8 batal[5] = { 7 };
        guint32 id = GUINT32_TO_LE(w->kirim);
        memcpy(batal + 1, &id, 4);
        ke_hp(hp, 'F', batal, sizeof batal);
    }
    g_ptr_array_remove(hp->penonton, w);
#ifndef G_OS_WIN32
    alt_lepas(hp);
    if (hp->tancap && hp->hid)
        aoa_lepas_semua(hp->aoa);
#endif
}

static void on_penonton_tutup(SoupWebsocketConnection *conn, gpointer data)
{
    Penonton *w = data;
    Hp *hp = w->hp;
    penonton_lepas(hp, w);
    /* Halaman yang dimuat ulang kembali dalam sekejap. */
    if (!hp->penonton->len && !hp->sepi_timer)
        hp->sepi_timer = g_timeout_add(1500, sepi, hp);
}

static void on_penonton_pesan(SoupWebsocketConnection *conn, gint type, GBytes *bytes, gpointer data)
{
    Penonton *w = data;
    Hp *hp = w->hp;
    gsize n;
    const guint8 *d = g_bytes_get_data(bytes, &n);
    if (n < 1)
        return;
    if (type == SOUP_WEBSOCKET_DATA_TEXT) {
        /* {"lw":…,"lh":…}: ukuran layar laptop, dikirim sekali saat halaman dibuka */
        JsonParser *p = json_parser_new_immutable();
        JsonObject *o = tsunagu_json(p, (const char *) d, n);
        if (o) {
            hp->lw = (int) CLAMP(json_object_get_int_member_with_default(o, "lw", hp->lw), 640, 7680);
            hp->lh = (int) CLAMP(json_object_get_int_member_with_default(o, "lh", hp->lh), 480, 4320);
            kirim_minta(hp);
            ke_hp(hp, 'R', NULL, 0);
        }
        g_object_unref(p);
        return;
    }
    guint8 jenis = d[0];
    d++;
    n--;
    if (jenis == 'R' || jenis == 'F' || jenis == 'C') {
        if (jenis == 'F' && n >= 5 && (d[0] == 1 || d[0] == 3 || d[0] == 7)) {
            guint32 id;
            memcpy(&id, d + 1, 4);
            w->kirim = d[0] == 1 ? GUINT32_FROM_LE(id) : 0;
        }
        ke_hp(hp, jenis, d, n);
        return;
    }
    if (jenis == 'A')
        w->belum -= MIN(w->belum, KABAR_TERIMA);
    if (!jenis || !strchr("TGXBD", jenis))
        return;
#ifndef G_OS_WIN32
    if (kendali_hid(hp, jenis, d, n))
        return;
#endif
    if (jenis != 'D')
        ke_hp(hp, jenis, d, n);
}

gboolean hp_kode_penonton(Hp *hp, const char *kode)
{
    if (!kode || strlen(kode) != 32)
        return FALSE;
    if (equal_time((const guint8 *) kode, (const guint8 *) hp->rahasia, 32))
        return TRUE;
    /* Karcis di alamat jendela terlihat di daftar proses, jadi hanya berlaku sekali. */
    gboolean ya = *hp->karcis && equal_time((const guint8 *) kode, (const guint8 *) hp->karcis, 32);
    if (ya)
        memset(hp->karcis, 0, sizeof hp->karcis);
    return ya;
}

void hp_penonton(Hp *hp, SoupWebsocketConnection *conn)
{
    Penonton *w = g_new0(Penonton, 1);
    w->hp = hp;
    w->conn = g_object_ref(conn);
    server_batas_pesan(conn, 256 * 1024);
    g_signal_connect(conn, "message", G_CALLBACK(on_penonton_pesan), w);
    g_signal_connect(conn, "closed", G_CALLBACK(on_penonton_tutup), w);
    g_ptr_array_add(hp->penonton, w);
    jendela_tampil(hp->jendela);
    if (hp->sepi_timer) {
        g_source_remove(hp->sepi_timer);
        hp->sepi_timer = 0;
    }
    kirim_keadaan(hp, w);
    if (hp->info)
        ke_penonton(hp, 'I', hp->info);
    if (hp->konfig)
        ke_penonton(hp, 'K', hp->konfig);
    if (hp->layar)
        kabar(hp, "tampil");
}

/* ---------- pesan dari HP ---------- */

static void info_hp(Hp *hp, GBytes *isi)
{
    gsize n;
    const char *d = g_bytes_get_data(isi, &n);
    JsonParser *p = json_parser_new_immutable();
    JsonObject *o = tsunagu_json(p, d, n);
    if (!o) {
        g_object_unref(p);
        return;
    }
    g_free(hp->nama);
    hp->nama = tsunagu_nama(json_object_get_string_member_with_default(o, "nama", NULL), "Android");
    hp->w = (int) json_object_get_int_member_with_default(o, "w", 0);
    hp->h = (int) json_object_get_int_member_with_default(o, "h", 0);
    hp->putar = (int) json_object_get_int_member_with_default(o, "rot", 0) & 3;
    hp->sdk = (int) json_object_get_int_member_with_default(o, "sdk", 0);
    hp->kontrol = json_object_get_boolean_member_with_default(o, "kontrol", FALSE);
    gboolean layar = json_object_get_boolean_member_with_default(o, "layar", FALSE);
    g_object_unref(p);

    g_clear_pointer(&hp->info, g_bytes_unref);
    hp->info = g_bytes_ref(isi);
    gboolean berubah = layar != hp->layar || !hp->kenal;
    hp->layar = layar;
    if (!hp->kenal) {
        hp->kenal = TRUE;
        kirim_minta(hp);
    }
    ke_penonton(hp, 'I', isi);
    kirim_keadaan(hp, NULL);
    if (!layar)
        g_clear_pointer(&hp->konfig, g_bytes_unref);
    if (!berubah)
        return;
    if (layar) {
        hp_jendela(hp);
        kabar(hp, "tampil");
    } else {
        jendela_lepas(hp);
        kabar(hp, "tersambung");
    }
}

/* Sambungan ke HP hilang; siap untuk yang berikutnya. */
static void lepas_hp(Hp *hp, const char *keadaan)
{
    if (hp->jalur != JALUR_TIDAK)
        kabar(hp, keadaan);
    hp->kenal = hp->layar = hp->kontrol = FALSE;
    g_clear_pointer(&hp->info, g_bytes_unref);
    g_clear_pointer(&hp->konfig, g_bytes_unref);
    g_clear_pointer(&hp->berkas, berkas_free);
    if (hp->tempel_timer) {
        g_source_remove(hp->tempel_timer);
        hp->tempel_timer = 0;
    }
#ifndef G_OS_WIN32
    alt_lepas(hp);
#endif
    kirim_keadaan(hp, NULL);
    jendela_lepas(hp);
}

static void pesan_hp(Hp *hp, guint8 jenis, GBytes *isi)
{
    gsize n;
    const guint8 *d = g_bytes_get_data(isi, &n);
    switch (jenis) {
    case 'I':
        info_hp(hp, isi);
        break;
    case 'K':
        if (n < 8)
            break;
        g_clear_pointer(&hp->konfig, g_bytes_unref);
        hp->konfig = g_bytes_ref(isi);
        ke_penonton(hp, 'K', isi);
        break;
    case 'V':
        ke_penonton(hp, 'V', isi);
        break;
    case 'C':
        if (n) {    /* yang kosong tidak menghapus isi papan klip komputer ini */
            char *t = g_utf8_make_valid((const char *) d, (gssize) MIN(n, 1 << 20));
            tsunagu_klip(t);
            g_free(t);
        }
        break;
    case 'F':
        if (n >= 5) {
            guint32 id;
            memcpy(&id, d + 1, 4);
            if (d[0] >= 4 && d[0] <= 6 && GUINT32_FROM_LE(id) < NOMOR_SENDIRI)
                ke_penonton(hp, 'F', isi);      /* jawaban untuk berkas dari halaman penampil */
            else if (hp->berkas)
                berkas_pesan(hp->berkas, d, n);
        }
        break;
    case 'Q':
        lepas_hp(hp, "berhenti");
#ifndef G_OS_WIN32
        /* Kiriman kosong membangunkan aplikasi yang masih menunggu data. */
        if (hp->jalur == JALUR_USB)
            aoa_kirim(hp->aoa, 0, NULL, 0);
#endif
        break;
    default:
        break;
    }
}

static void kirim_f(const guint8 *d, gsize n, gpointer data)
{
    ke_hp(data, d[0], d + 1, n - 1);
}

static void pasang_berkas(Hp *hp)
{
    if (!hp->berkas)
        hp->berkas = berkas_new(hp->nama, kirim_f, hp);
}

/* ---------- lewat jaringan ---------- */

/* Melepas HP yang datang lewat jaringan karena digantikan. */
static void jaringan_ganti(Hp *hp, const char *sebab)
{
    Client *lama = hp->jaringan;
    lepas_hp(hp, "putus");
    hp->jaringan = NULL;
    hp->jalur = JALUR_TIDAK;
    server_client_tolak(lama, sebab);
}

#ifndef G_OS_WIN32
static void ke_kabel(Hp *hp)
{
    hp->jalur = JALUR_USB;
    g_free(hp->nama);
    hp->nama = g_strdup(hp->nama_usb);
    kabar(hp, "tertancap");
}
#endif

void hp_jaringan_mulai(Hp *hp, Client *c, const char *nama)
{
    if (hp->jalur == JALUR_USB && hp->kenal) {
        server_client_tolak(c, _("HP lain sedang tersambung lewat kabel."));
        return;
    }
    if (hp->jaringan)
        jaringan_ganti(hp, _("Diganti perangkat lain."));
    hp->jalur = JALUR_JARINGAN;
    hp->jaringan = c;
    g_free(hp->nama);
    hp->nama = g_strdup(nama && *nama ? nama : "Android");
    kabar(hp, "tersambung");
}

void hp_jaringan_pesan(Hp *hp, Client *c, const guint8 *d, gsize n)
{
    if (hp->jaringan != c || n < 1)
        return;
    GBytes *isi = g_bytes_new(d + 1, n - 1);
    pasang_berkas(hp);
    pesan_hp(hp, d[0], isi);
    g_bytes_unref(isi);
}

void hp_jaringan_putus(Hp *hp, Client *c)
{
    if (hp->jaringan != c)
        return;
    lepas_hp(hp, "putus");
    hp->jaringan = NULL;
    hp->jalur = JALUR_TIDAK;
#ifndef G_OS_WIN32
    if (hp->tancap)
        ke_kabel(hp);
#endif
}

/* ---------- lewat kabel ---------- */

#ifndef G_OS_WIN32
static void usb_siap(const char *nama, gboolean hid, gpointer data)
{
    Hp *hp = data;
    hp->tancap = TRUE;
    hp->hid = hid;
    g_free(hp->nama_usb);
    hp->nama_usb = g_strdup(nama);
    if (hp->jalur == JALUR_TIDAK)
        ke_kabel(hp);
}

static void usb_pesan(guint8 jenis, GBytes *isi, gpointer data)
{
    Hp *hp = data;
    if (!hp->tancap)
        return;
    if (hp->jaringan)               /* aplikasinya dibuka lewat kabel, yang lebih baik daripada Wi-Fi */
        jaringan_ganti(hp, _("Pindah ke kabel USB."));
    if (hp->jalur != JALUR_USB)
        ke_kabel(hp);
    pasang_berkas(hp);
    pesan_hp(hp, jenis, isi);
}

static void usb_putus(gpointer data)
{
    Hp *hp = data;
    if (hp->jalur == JALUR_USB) {
        lepas_hp(hp, "dicabut");
        hp->jalur = JALUR_TIDAK;
    }
    hp->tancap = hp->hid = FALSE;
}

static void usb_galat(const char *teks, gpointer data)
{
    tsunagu_event("error", "message", teks, NULL);
}
#endif

/* ---------- umum ---------- */

gboolean hp_tersambung(Hp *hp)
{
    return hp && hp->kenal && hp->berkas;
}

static void berkas_hasil(const char *nama, const char *galat, gpointer data)
{
    tsunagu_event("berkas", "state", galat ? "gagal" : "terkirim", "nama", nama, "message", galat ? galat : "", NULL);
}

gboolean hp_kirim_berkas(Hp *hp, const char *path, GError **error)
{
    return berkas_kirim(hp->berkas, path, berkas_hasil, NULL, error);
}

Hp *hp_new(App *app, gboolean usb, gboolean jendela)
{
    Hp *hp = g_new0(Hp, 1);
    hp->app = app;
    hp->lw = 1920;
    hp->lh = 1080;
    hp->pakai_jendela = jendela;
    hp->penonton = g_ptr_array_new_with_free_func(penonton_free);
    acak_hex(hp->rahasia);
#ifndef G_OS_WIN32
    if (usb) {
        static const AoaCb cb = { usb_siap, usb_pesan, usb_putus, usb_galat };
        GError *e = NULL;
        hp->aoa = aoa_new(&cb, hp, &e);
        if (!hp->aoa) {
            tsunagu_event("warning", "message", e->message, NULL);
            g_error_free(e);
        }
    }
#endif
    return hp;
}

void hp_free(Hp *hp)
{
    if (!hp)
        return;
    lepas_hp(hp, "putus");
    hp->jaringan = NULL;
    hp->jalur = JALUR_TIDAK;
#ifndef G_OS_WIN32
    aoa_free(hp->aoa);
#endif
    if (hp->sepi_timer)
        g_source_remove(hp->sepi_timer);
    g_ptr_array_unref(hp->penonton);
    g_free(hp->nama);
    g_free(hp->nama_usb);
    g_free(hp);
}
