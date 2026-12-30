/* Web server kecil: menyajikan halaman iPad dan kanal WebSocket
 * (signaling WebRTC + event sentuh/Pencil/keyboard).
 *
 * Keamanan (lihat juga src/crypto.c):
 *   - kode akses tidak pernah lewat jaringan; iPad membuktikannya lewat
 *     challenge-response, lalu semua pesan dienkripsi dan diautentikasi;
 *   - hanya alamat jaringan lokal, link-local, dan Tailscale yang dilayani,
 *     kecuali dijalankan dengan --allow-public;
 *   - percobaan kode yang salah dibatasi per alamat;
 *   - WebSocket dari halaman situs lain (Origin berbeda) ditolak;
 *   - header HTTP mencegah halaman dibingkai situs lain dan membatasi skrip
 *     hanya dari server ini;
 *   - perangkat baru (walau kode aksesnya benar, mis. orang lain memindai QR
 *     yang tampil di layar) harus diizinkan dulu di komputer lewat jendela
 *     panel GNOME. Perangkat yang sudah diizinkan menyimpan rahasia sendiri dan
 *     membuktikannya setiap sambung tanpa mengirim rahasia itu lagi.
 *
 * SPDX-License-Identifier: MIT
 */
#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <netinet/in.h>
#include <netinet/tcp.h>
#endif
#include <stdio.h>
#include <glib/gstdio.h>
#include <string.h>

#include "bahasa.h"
#include "berkas.h"
#include "cari.h"
#include "crypto.h"
#include "hp.h"
#include "ipad.h"
#include "jetson.h"
#include "kabel.h"
#include "localsend.h"
#include "tinjau.h"
#include "tsunagupad.h"

/* Percobaan kode akses yang salah: setelah AUTH_MAX_FAILS dalam AUTH_WINDOW
 * detik, alamat itu harus menunggu AUTH_LOCK detik. */
#define AUTH_MAX_FAILS 5
#define AUTH_WINDOW    60
#define AUTH_LOCK      60
/* SDP jawaban Safari sekitar 3-6 KB; batas ini jauh di atasnya. */
#define MAX_MESSAGE    (256 * 1024)
/* Gambar utuh dari layar HP bisa lebih besar; baru berlaku sesudah HP-nya dikenal. */
#define MAX_MESSAGE_HP (8 * 1024 * 1024)

struct _Client {
    App *app;
    SoupWebsocketConnection *conn;
    char *addr;
    gboolean authed;
    gboolean presentasi;    /* mode presentasi: tanpa video, hanya tombol slide */
    gboolean punya_jam;     /* selisih jam HP dan laptop sudah diketahui */
    gint64 beda_jam;        /* jam laptop - jam HP (ms), diukur saat hello */
    gboolean pratinjau;     /* mode presentasi meminta video pratinjau */
    gboolean menunggu;      /* perangkat baru, menunggu izin di komputer */
    char pid[65];           /* sidik perangkat: hex SHA-256 rahasianya */
    char *nama;             /* nama perangkat untuk jendela izin */
    guint8 rahasia[32];
    gboolean punya_rahasia;
    gboolean ditanya;       /* pertanyaannya sudah sampai di panel */
    guint izin_timeout;
    gint64 tombol_waktu[8];  /* waktu (ms) tombol slide terakhir, untuk batas kecepatan */
    guint tombol_ke;
    gint64 klik_terakhir;    /* klik mouse terakhir dari mode presentasi (ms) */
    guint auth_timeout;
    guint hidup_timer;
    guint diam;              /* denyut berturut-turut tanpa kabar apa pun dari sana */
    gboolean usb;            /* datang lewat kabel USB-C yang ditancapkan ke mesin ini */
    const char *jalur;       /* penanda untuk panel dan layar perangkat: lihat tsunagu_jalur */
    gboolean bisa_kabel;     /* sambungannya cukup lega untuk jalur kabel */
    gboolean kabel;          /* halaman memilih jalur kabel */
    char tiket[33];          /* sekali pakai, untuk membuka /aliran */
    SoupWebsocketConnection *kabel_conn;
    gboolean hp;             /* aplikasi Android yang menampilkan layarnya di sini */
    gboolean hanya_berkas;   /* halaman atau menu Bagikan yang hanya memindahkan berkas */
    gboolean masuk;          /* kode dan izinnya sudah beres */
    Berkas *berkas;
    guint8 server_nonce[NONCE_LEN];
    guint8 client_nonce[NONCE_LEN];
    Channel channel;
};

static void lanjut_masuk(Client *c);

typedef struct {
    guint fails;
    gint64 first;           /* awal jendela hitungan (µs, monotonic) */
    gint64 locked_until;
} AuthRecord;

static GHashTable *auth_records;   /* alamat -> AuthRecord */

/* ---------- contekan presentasi, dicadangkan di laptop ----------
 * Disimpan di ~/.config/tsunagupad/contekan.txt (+ contekan.waktu, milidetik)
 * supaya contekan tetap ada walau alamat laptop berganti (hotspot lain berarti
 * origin lain, dan localStorage HP tidak ikut). */

#define CONTEKAN_MAKS (1024 * 1024)

/* Harus sama dengan VERSI di web/presentasi.js; halaman yang berbeda memuat ulang sendiri. */
#define VERSI_WEB_PRESENTASI "presentasi-26"

static char *contekan_path(const char *name)
{
    return g_build_filename(g_get_user_config_dir(), "tsunagupad", name, NULL);
}

static const char *content_type(const char *path)
{
    static const struct { const char *ext, *type; } types[] = {
        { ".html", "text/html; charset=utf-8" },
        { ".js", "text/javascript; charset=utf-8" },
        { ".css", "text/css; charset=utf-8" },
        { ".json", "application/json" },
        { ".webmanifest", "application/manifest+json" },
        { ".svg", "image/svg+xml" },
        { ".png", "image/png" },
        { ".apk", "application/vnd.android.package-archive" },
    };
    for (guint i = 0; i < G_N_ELEMENTS(types); i++)
        if (g_str_has_suffix(path, types[i].ext))
            return types[i].type;
    return "application/octet-stream";
}

/* ---------- siapa yang boleh menyambung ---------- */

/* Loopback, jaringan privat (RFC 1918), link-local, CGNAT 100.64/10 yang
 * dipakai Tailscale, dan padanannya di IPv6 (ULA, link-local, alamat IPv4
 * yang dibungkus IPv6). */
gboolean server_alamat_lokal(GSocketAddress *sa)
{
    if (!G_IS_INET_SOCKET_ADDRESS(sa))
        return FALSE;
    GInetAddress *ia = g_inet_socket_address_get_address(G_INET_SOCKET_ADDRESS(sa));
    if (g_inet_address_get_is_loopback(ia) || g_inet_address_get_is_link_local(ia))
        return TRUE;
    const guint8 *b = g_inet_address_to_bytes(ia);
    gsize n = g_inet_address_get_native_size(ia);
    if (n == 16) {
        if ((b[0] & 0xfe) == 0xfc)
            return TRUE;                    /* fc00::/7, ULA (termasuk Tailscale IPv6) */
        static const guint8 mapped[12] = { 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff };
        if (memcmp(b, mapped, 12) != 0)
            return FALSE;
        b += 12;                            /* ::ffff:a.b.c.d */
    } else if (n != 4) {
        return FALSE;
    }
    return b[0] == 10 || b[0] == 127 ||
           (b[0] == 172 && (b[1] & 0xf0) == 16) ||
           (b[0] == 192 && b[1] == 168) ||
           (b[0] == 169 && b[1] == 254) ||
           (b[0] == 100 && (b[1] & 0xc0) == 64);
}

static gboolean client_allowed(App *app, SoupServerMessage *msg)
{
    return app->allow_public || server_alamat_lokal(soup_server_message_get_remote_address(msg));
}

/* WebSocket hanya dari halaman yang disajikan server ini sendiri. Safari
 * selalu mengirim Origin; klien tanpa Origin (alat baris perintah) tetap
 * harus lolos kode akses. */
static gboolean origin_ok(SoupServerMessage *msg)
{
    SoupMessageHeaders *h = soup_server_message_get_request_headers(msg);
    const char *origin = soup_message_headers_get_one(h, "Origin");
    const char *host = soup_message_headers_get_one(h, "Host");
    if (!origin)
        return TRUE;
    if (!host)
        return FALSE;
    const char *rest = g_str_has_prefix(origin, "http://") ? origin + 7 :
                       g_str_has_prefix(origin, "https://") ? origin + 8 : NULL;
    return rest && g_ascii_strcasecmp(rest, host) == 0;
}

/* Lewat kabel USB-C yang ditancapkan ke mesin ini (Jetson). */
static gboolean lewat_usb(App *app, SoupServerMessage *msg)
{
    return !app->no_cable && kabel_dari_usb(soup_server_message_get_local_address(msg),
                                            soup_server_message_get_remote_address(msg));
}

static const char *jalur_dari(SoupServerMessage *msg)
{
    GSocketAddress *sa = soup_server_message_get_local_address(msg);
    if (!G_IS_INET_SOCKET_ADDRESS(sa))
        return "wifi";
    char *t = g_inet_address_to_string(g_inet_socket_address_get_address(G_INET_SOCKET_ADDRESS(sa)));
    const char *jalur = tsunagu_jalur(g_str_has_prefix(t, "::ffff:") ? t + 7 : t);
    g_free(t);
    return jalur;
}

const char *server_client_jalur(Client *c)
{
    return c->jalur;
}

static gboolean dari_mesin_ini(SoupServerMessage *msg)
{
    GSocketAddress *sa = soup_server_message_get_remote_address(msg);
    return G_IS_INET_SOCKET_ADDRESS(sa) &&
           g_inet_address_get_is_loopback(g_inet_socket_address_get_address(G_INET_SOCKET_ADDRESS(sa)));
}

/* Host berupa alamat IP, bukan nama. Situs jahat bisa mengarahkan namanya
 * sendiri ke alamat ini (DNS rebinding), tetapi tidak bisa memalsukan Host. */
static gboolean host_alamat_ip(SoupServerMessage *msg)
{
    const char *host = soup_message_headers_get_one(soup_server_message_get_request_headers(msg), "Host");
    if (!host)
        return FALSE;
    char *h = g_strndup(host, strcspn(host, ":"));
    gboolean ya = g_hostname_is_ip_address(h);
    g_free(h);
    return ya;
}

static gboolean auth_locked(const char *addr)
{
    if (!auth_records)
        return FALSE;
    AuthRecord *r = g_hash_table_lookup(auth_records, addr);
    return r && r->locked_until > g_get_monotonic_time();
}

static gboolean auth_basi(gpointer addr, gpointer record, gpointer now)
{
    AuthRecord *r = record;
    return *(gint64 *) now - r->first > AUTH_WINDOW * G_USEC_PER_SEC && r->locked_until < *(gint64 *) now;
}

static void auth_failed(const char *addr)
{
    if (!auth_records)
        auth_records = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, g_free);
    gint64 now = g_get_monotonic_time();
    AuthRecord *r = g_hash_table_lookup(auth_records, addr);
    if (!r) {
        g_hash_table_foreach_remove(auth_records, auth_basi, &now);
        r = g_new0(AuthRecord, 1);
        g_hash_table_insert(auth_records, g_strdup(addr), r);
    }
    if (now - r->first > AUTH_WINDOW * G_USEC_PER_SEC) {
        r->first = now;
        r->fails = 0;
    }
    if (++r->fails >= AUTH_MAX_FAILS) {
        r->locked_until = now + AUTH_LOCK * G_USEC_PER_SEC;
        r->fails = 0;
        r->first = now;
        tsunagu_event("client", "state", "locked", "addr", addr, NULL);
    }
}

static void auth_succeeded(const char *addr)
{
    if (auth_records)
        g_hash_table_remove(auth_records, addr);
}

/* ---------- HTTP ---------- */

/* bingkai = TRUE: halaman ini menampilkan PDF yang sudah ia ambil sendiri (web/tinjau.js). */
static void security_headers(SoupServerMessage *msg, gboolean bingkai)
{
    SoupMessageHeaders *h = soup_server_message_get_response_headers(msg);
    const char *host = soup_message_headers_get_one(soup_server_message_get_request_headers(msg), "Host");
    /* Host dipakai di CSP hanya bila isinya nama/alamat dan port biasa. */
    gboolean host_ok = host && *host && strlen(host) < 128;
    for (const char *p = host; host_ok && *p; p++)
        host_ok = g_ascii_isalnum(*p) || strchr(".-:[]", *p);
    char *csp = g_strdup_printf(
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; "
        "media-src 'self' blob:; frame-src %s; connect-src 'self'%s%s; frame-ancestors 'none'; "
        "base-uri 'none'; form-action 'none'; object-src 'none'",
        bingkai ? "blob:" : "'none'", host_ok ? " ws://" : "", host_ok ? host : "");
    soup_message_headers_replace(h, "Content-Security-Policy", csp);
    soup_message_headers_replace(h, "X-Content-Type-Options", "nosniff");
    soup_message_headers_replace(h, "X-Frame-Options", "DENY");
    soup_message_headers_replace(h, "Referrer-Policy", "no-referrer");
    soup_message_headers_replace(h, "Cross-Origin-Opener-Policy", "same-origin");
    soup_message_headers_replace(h, "Cross-Origin-Resource-Policy", "same-origin");
    soup_message_headers_replace(h, "Cache-Control", "no-store");
    g_free(csp);
}

static void http_handler(SoupServer *server, SoupServerMessage *msg, const char *path,
                         GHashTable *query, gpointer user_data)
{
    App *app = user_data;
    const char *method = soup_server_message_get_method(msg);

    security_headers(msg, g_strcmp0(path, "/tinjau.html") == 0);
    if (!client_allowed(app, msg)) {
        soup_server_message_set_status(msg, SOUP_STATUS_FORBIDDEN, NULL);
        return;
    }
    if (g_strcmp0(method, "GET") != 0 && g_strcmp0(method, "HEAD") != 0) {
        soup_server_message_set_status(msg, SOUP_STATUS_METHOD_NOT_ALLOWED, NULL);
        return;
    }
    if (g_strcmp0(path, "/") == 0)
        path = app->hp ? "/pasang.html" : "/index.html";
    if (strstr(path, "..") || strchr(path, '\\') || strchr(path, ':')) {
        soup_server_message_set_status(msg, SOUP_STATUS_FORBIDDEN, NULL);
        return;
    }

    if (g_str_has_prefix(path, "/tinjau/")) {
        if (tinjau_aktif() && dari_mesin_ini(msg) && host_alamat_ip(msg) && origin_ok(msg))
            tinjau_isi(msg, path + strlen("/tinjau/"), query);
        else
            soup_server_message_set_status(msg, SOUP_STATUS_NOT_FOUND, NULL);
        return;
    }

    /* Kabel USB-C setara kabel HDMI: yang memegang ujungnya boleh melihat layar
     * tanpa memindai QR. Kodenya hanya dijawab lewat kabel itu, dan halaman situs
     * lain tidak bisa membacanya (tanpa izin CORS, Host harus alamat IP). */
    if (g_strcmp0(path, "/kabel.json") == 0) {
        const char *situs = soup_message_headers_get_one(soup_server_message_get_request_headers(msg),
                                                         "Sec-Fetch-Site");
        if (lewat_usb(app, msg) && host_alamat_ip(msg) && origin_ok(msg) &&
            (!situs || g_str_equal(situs, "same-origin") || g_str_equal(situs, "none"))) {
            char *isi = g_strdup_printf("{\"k\":\"%s\"}", app->token);
            soup_server_message_set_response(msg, "application/json", SOUP_MEMORY_TAKE, isi, strlen(isi));
            soup_server_message_set_status(msg, SOUP_STATUS_OK, NULL);
        } else {
            soup_server_message_set_status(msg, SOUP_STATUS_NOT_FOUND, NULL);
        }
        return;
    }

    /* Tombol pintasan boleh diatur pengguna di ~/.config/tsunagupad/shortcuts.json;
     * bila tidak ada, dipakai berkas bawaan dari folder web. */
    char *file = NULL;
    if (g_strcmp0(path, "/shortcuts.json") == 0) {
        file = g_build_filename(g_get_user_config_dir(), "tsunagupad", "shortcuts.json", NULL);
        if (!g_file_test(file, G_FILE_TEST_EXISTS))
            g_clear_pointer(&file, g_free);
    }
    if (!file)
        file = g_build_filename(app->web_dir, path, NULL);
    char *data = NULL;
    gsize len = 0;
    gboolean found = g_file_test(file, G_FILE_TEST_IS_REGULAR) &&
                     g_file_get_contents(file, &data, &len, NULL);
    g_free(file);
    if (!found) {
        soup_server_message_set_status(msg, SOUP_STATUS_NOT_FOUND, NULL);
        return;
    }

#ifdef G_OS_WIN32
    /* Halaman yang sama dipakai untuk Ubuntu dan Windows; nama sistemnya
     * diganti di sini supaya tulisan di iPad menyebut komputer yang benar. */
    if (g_str_equal(path, "/index.html") || g_str_equal(path, "/manifest.webmanifest") ||
        g_str_equal(path, "/pasang.html")) {
        char **parts = g_strsplit(data, "Ubuntu", -1);
        g_free(data);
        data = g_strjoinv("Windows", parts);
        len = strlen(data);
        g_strfreev(parts);
    }
#endif

    if (g_str_equal(path, "/pasang.html")) {
        char *nama = g_markup_escape_text(g_get_host_name(), -1);
        char *airplay = g_markup_escape_text(app->nama_airplay ? app->nama_airplay : "", -1);
        GString *h = g_string_new_len(data, (gssize) len);
        g_free(data);
        g_string_replace(h, "@LAPTOP@", nama, 0);
        g_string_replace(h, "@AIRPLAY@", airplay, 0);
        g_free(nama);
        g_free(airplay);
        len = h->len;
        data = g_string_free(h, FALSE);
    }

    soup_server_message_set_response(msg, content_type(path), SOUP_MEMORY_TAKE, data, len);
    soup_server_message_set_status(msg, SOUP_STATUS_OK, NULL);
}

/* ---------- WebSocket ---------- */

/* Yang sudah mulai menutup, dari sini atau dari halamannya, tidak ditutup lagi. */
static void tutup_ws(SoupWebsocketConnection *k, gushort kode, const char *sebab)
{
    if (soup_websocket_connection_get_state(k) == SOUP_WEBSOCKET_STATE_OPEN)
        soup_websocket_connection_close(k, kode, sebab);
}

static void send_text_plain(Client *c, const char *text)
{
    if (soup_websocket_connection_get_state(c->conn) == SOUP_WEBSOCKET_STATE_OPEN)
        soup_websocket_connection_send_text(c->conn, text);
}

/* Setelah lolos kode akses semua pesan dikirim terenkripsi. Sebelum itu
 * hanya tantangan dan pesan galat yang lewat apa adanya. */
static void send_builder(Client *c, JsonBuilder *b)
{
    if (soup_websocket_connection_get_state(c->conn) != SOUP_WEBSOCKET_STATE_OPEN)
        return;
    JsonNode *root = json_builder_get_root(b);
    char *text = json_to_string(root, FALSE);
    if (c->authed) {
        GBytes *frame = channel_seal(&c->channel, text, strlen(text));
        soup_websocket_connection_send_message(c->conn, SOUP_WEBSOCKET_DATA_BINARY, frame);
        g_bytes_unref(frame);
    } else {
        soup_websocket_connection_send_text(c->conn, text);
    }
    g_free(text);
    json_node_unref(root);
}

void server_client_kirim(Client *c, const guint8 *d, gsize n)
{
    if (!c->authed || soup_websocket_connection_get_state(c->conn) != SOUP_WEBSOCKET_STATE_OPEN)
        return;
    GBytes *frame = channel_seal(&c->channel, d, n);
    soup_websocket_connection_send_message(c->conn, SOUP_WEBSOCKET_DATA_BINARY, frame);
    g_bytes_unref(frame);
}

void server_send(App *app, JsonBuilder *b)
{
    if (app->client)
        send_builder(app->client, b);
}

const char *server_client_addr(App *app)
{
    return app->client ? app->client->addr : NULL;
}

static void send_simple(Client *c, const char *type, const char *key, const char *value)
{
    JsonBuilder *b = json_builder_new();
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "type");
    json_builder_add_string_value(b, type);
    if (key) {
        json_builder_set_member_name(b, key);
        json_builder_add_string_value(b, value);
    }
    json_builder_end_object(b);
    send_builder(c, b);
    g_object_unref(b);
}

gboolean server_client_kabel(App *app)
{
    return app->client && app->client->kabel;
}

void server_send_kabel(GBytes *pesan, gpointer data)
{
    App *app = data;
    SoupWebsocketConnection *k = app->client ? app->client->kabel_conn : NULL;
    if (k && soup_websocket_connection_get_state(k) == SOUP_WEBSOCKET_STATE_OPEN)
        soup_websocket_connection_send_message(k, SOUP_WEBSOCKET_DATA_BINARY, pesan);
}

static void kabel_lepas(Client *c)
{
    if (!c->kabel_conn)
        return;
    SoupWebsocketConnection *k = c->kabel_conn;
    c->kabel_conn = NULL;
    g_signal_handlers_disconnect_by_data(k, c);
    tutup_ws(k, 1000, "done");
    g_object_unref(k);
}

/* Coretan di atas semua jendela laptop milik HP yang menggambarnya. HP yang putus sebentar
 * mengirimnya lagi begitu kembali; yang tidak kembali tidak meninggalkannya di layar. */
#define CORETAN_SISA 5      /* detik */
static gboolean coretan_ada;
static guint coretan_timer;

static gboolean coretan_hapus(gpointer data)
{
    coretan_timer = 0;
    coretan_ada = FALSE;
    tsunagu_event("gambar", "aksi", "hapus", NULL);
    return G_SOURCE_REMOVE;
}

/* Lepas klien aktif: hentikan stream dan lepaskan tombol yang masih ditekan. */
static void drop_active(App *app)
{
    Client *c = app->client;
    if (!c)
        return;
    app->client = NULL;
    if (coretan_ada && !coretan_timer)
        coretan_timer = g_timeout_add_seconds(CORETAN_SISA, coretan_hapus, NULL);
    idle_inhibit_set(FALSE);
    share_stop(app);
    kabel_lepas(c);
    input_release_all(app->input);
    tsunagu_event("client", "state", "disconnected", "addr", c->addr, NULL);
}

static gboolean izin_lepas(Client *c);

/* Sambungan yang bisa menerima berkas, yang terbaru di belakang. */
static GPtrArray *penerima_berkas;

static void client_free(Client *c)
{
    if (izin_lepas(c))
        server_tanya_selesai(c->pid);
    kabel_lepas(c);
    if (penerima_berkas)
        g_ptr_array_remove(penerima_berkas, c);
    berkas_free(c->berkas);
    if (c->auth_timeout)
        g_source_remove(c->auth_timeout);
    if (c->hidup_timer)
        g_source_remove(c->hidup_timer);
    g_free(c->nama);
    memset(c->rahasia, 0, sizeof c->rahasia);
    g_signal_handlers_disconnect_by_data(c->conn, c);
    g_object_unref(c->conn);
    g_free(c->addr);
    memset(&c->channel, 0, sizeof c->channel);
    g_free(c);
}

static gboolean decode_b64(const char *text, guint8 *out, gsize want)
{
    if (!text || strlen(text) > 128)
        return FALSE;
    gsize len = 0;
    guchar *raw = g_base64_decode(text, &len);
    gboolean ok = raw && len == want;
    if (ok)
        memcpy(out, raw, want);
    g_free(raw);
    return ok;
}

static void reject(Client *c, const char *message, gushort code, const char *reason)
{
    send_simple(c, "error", "message", message);
    tutup_ws(c->conn, code, reason);
}

void server_client_tolak(Client *c, const char *message)
{
    reject(c, message, 4000, "replaced");
}

/* ---------- berkas ---------- */

static void kirim_berkas_klien(const guint8 *d, gsize n, gpointer data)
{
    server_client_kirim(data, d, n);
}

static Berkas *berkas_klien(Client *c)
{
    if (!c->berkas)
        c->berkas = berkas_new(c->nama && *c->nama ? c->nama : c->addr, kirim_berkas_klien, c);
    return c->berkas;
}

static void berkas_hasil(const char *nama, const char *galat, gpointer data)
{
    tsunagu_event("berkas", "state", galat ? "gagal" : "terkirim", "nama", nama, "message", galat ? galat : "", NULL);
}

/* Berkas dari laptop ini ke perangkat yang sedang tersambung, atau lewat LocalSend. Nama berkas
 * di Linux boleh bukan UTF-8; yang seperti itu datang sebagai alamat file://. */
gboolean server_kirim_berkas(App *app, const char *berkas, GError **error)
{
    char *path = g_str_has_prefix(berkas, "file://") ? g_filename_from_uri(berkas, NULL, error) : g_strdup(berkas);
    gboolean ok = FALSE;
    if (!path)
        return FALSE;
    if (hp_tersambung(app->hp)) {
        ok = hp_kirim_berkas(app->hp, path, error);
    } else if (penerima_berkas && penerima_berkas->len) {
        Client *c = penerima_berkas->pdata[penerima_berkas->len - 1];
        ok = berkas_kirim(berkas_klien(c), path, berkas_hasil, NULL, error);
    } else {
        ok = localsend_kirim(app->localsend, path, error);
    }
    g_free(path);
    return ok;
}

/* Jam HP dalam ms. Angka yang tidak masuk akal dijepit: selisihnya tetap muat, dan yang disimpan
 * tetap JSON yang bisa dibaca lagi. */
static gint64 jam_hp(JsonObject *o, const char *nama)
{
    return (gint64) CLAMP(json_object_get_double_member_with_default(o, nama, 0), 0.0, 1e15);
}

/* ---------- gambar contekan ----------
 * Gambar panduan (grafik bernomor, dll.) disimpan di ~/.config/tsunagupad/gambar/
 * sebagai NAMA.jpg / NAMA.png, dengan indeks.json { nama: waktu ms }. Gambar hanya
 * lewat kanal terenkripsi, tidak pernah disajikan lewat HTTP biasa. */

#define GAMBAR_MAKS (200 * 1024)

static gboolean nama_gambar_aman(const char *n)
{
    if (!n || !*n || strlen(n) > 40)
        return FALSE;
    for (const char *p = n; *p; p++)
        if (!g_ascii_isalnum(*p) && *p != '_' && *p != '-')
            return FALSE;
    return TRUE;
}

static char *gambar_dir(void)
{
    return g_build_filename(g_get_user_config_dir(), "tsunagupad", "gambar", NULL);
}

static JsonObject *gambar_indeks_muat(JsonParser *parser)
{
    char *dir = gambar_dir();
    char *path = g_build_filename(dir, "indeks.json", NULL);
    JsonObject *o = NULL;
    if (json_parser_load_from_file(parser, path, NULL)) {
        JsonNode *root = json_parser_get_root(parser);
        if (root && JSON_NODE_HOLDS_OBJECT(root))
            o = json_node_get_object(root);
    }
    g_free(path);
    g_free(dir);
    return o;
}

static void send_gambar_indeks(Client *c)
{
    JsonParser *parser = json_parser_new();
    JsonObject *idx = gambar_indeks_muat(parser);
    JsonBuilder *b = json_builder_new();
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "type");
    json_builder_add_string_value(b, "gambar_indeks");
    json_builder_set_member_name(b, "daftar");
    json_builder_begin_object(b);
    if (idx) {
        GList *keys = json_object_get_members(idx);
        for (GList *k = keys; k; k = k->next) {
            if (!nama_gambar_aman(k->data))
                continue;
            json_builder_set_member_name(b, k->data);
            json_builder_add_double_value(b, json_object_get_double_member_with_default(idx, k->data, 0));
        }
        g_list_free(keys);
    }
    json_builder_end_object(b);
    json_builder_end_object(b);
    send_builder(c, b);
    g_object_unref(b);
    g_object_unref(parser);
}

static void send_gambar(Client *c, JsonObject *o)
{
    const char *nama = json_object_get_string_member_with_default(o, "nama", NULL);
    if (!nama_gambar_aman(nama))
        return;
    char *dir = gambar_dir();
    static const char *ext[] = { "jpg", "png" };
    for (guint i = 0; i < G_N_ELEMENTS(ext); i++) {
        char *file = g_strdup_printf("%s.%s", nama, ext[i]);
        char *path = g_build_filename(dir, file, NULL);
        char *data = NULL;
        gsize len = 0;
        if (g_file_get_contents(path, &data, &len, NULL) && len <= GAMBAR_MAKS) {
            JsonParser *parser = json_parser_new();
            JsonObject *idx = gambar_indeks_muat(parser);
            char *b64 = g_base64_encode((const guchar *) data, len);
            char *uri = g_strdup_printf("data:image/%s;base64,%s", i == 0 ? "jpeg" : "png", b64);
            JsonBuilder *b = json_builder_new();
            json_builder_begin_object(b);
            json_builder_set_member_name(b, "type");
            json_builder_add_string_value(b, "gambar_data");
            json_builder_set_member_name(b, "nama");
            json_builder_add_string_value(b, nama);
            json_builder_set_member_name(b, "data");
            json_builder_add_string_value(b, uri);
            json_builder_set_member_name(b, "t");
            json_builder_add_double_value(b, idx ? json_object_get_double_member_with_default(idx, nama, 0) : 0);
            json_builder_end_object(b);
            send_builder(c, b);
            g_object_unref(b);
            g_free(uri);
            g_free(b64);
            g_object_unref(parser);
            i = G_N_ELEMENTS(ext);
        }
        g_free(data);
        g_free(path);
        g_free(file);
    }
    g_free(dir);
}

static void save_gambar(JsonObject *o)
{
    const char *nama = json_object_get_string_member_with_default(o, "nama", NULL);
    const char *uri = json_object_get_string_member_with_default(o, "data", NULL);
    if (!nama_gambar_aman(nama) || !uri)
        return;
    const char *ext = NULL;
    if (g_str_has_prefix(uri, "data:image/jpeg;base64,"))
        ext = "jpg";
    else if (g_str_has_prefix(uri, "data:image/png;base64,"))
        ext = "png";
    if (!ext)
        return;
    gsize len = 0;
    guchar *raw = g_base64_decode(strchr(uri, ',') + 1, &len);
    /* Hanya JPEG atau PNG sungguhan, dan tidak terlalu besar. */
    gboolean ok = raw && len > 8 && len <= GAMBAR_MAKS &&
                  ((ext[0] == 'j' && raw[0] == 0xFF && raw[1] == 0xD8) ||
                   (ext[0] == 'p' && memcmp(raw, "\x89PNG", 4) == 0));
    char *dir = gambar_dir();
    if (ok) {
        g_mkdir_with_parents(dir, 0700);
        /* Yang lama baru dibuang sesudah yang baru benar-benar tersimpan. */
        char *path = g_strdup_printf("%s/%s.%s", dir, nama, ext);
        char *lama = g_strdup_printf("%s/%s.%s", dir, nama, ext[0] == 'j' ? "png" : "jpg");
        ok = g_file_set_contents_full(path, (const char *) raw, len, G_FILE_SET_CONTENTS_CONSISTENT, 0600, NULL);
        if (ok)
            g_remove(lama);
        g_free(path);
        g_free(lama);
    }
    if (ok) {
        JsonParser *parser = json_parser_new();
        JsonObject *idx = gambar_indeks_muat(parser);
        JsonBuilder *b = json_builder_new();
        json_builder_begin_object(b);
        if (idx) {
            GList *keys = json_object_get_members(idx);
            for (GList *k = keys; k; k = k->next) {
                if (g_strcmp0(k->data, nama) == 0 || !nama_gambar_aman(k->data))
                    continue;
                json_builder_set_member_name(b, k->data);
                json_builder_add_double_value(b, json_object_get_double_member_with_default(idx, k->data, 0));
            }
            g_list_free(keys);
        }
        json_builder_set_member_name(b, nama);
        json_builder_add_double_value(b, jam_hp(o, "t"));
        json_builder_end_object(b);
        JsonNode *root = json_builder_get_root(b);
        char *text = json_to_string(root, TRUE);
        char *ipath = g_build_filename(dir, "indeks.json", NULL);
        g_file_set_contents_full(ipath, text, -1, G_FILE_SET_CONTENTS_CONSISTENT, 0600, NULL);
        g_free(ipath);
        g_free(text);
        json_node_unref(root);
        g_object_unref(b);
        g_object_unref(parser);
    }
    g_free(dir);
    g_free(raw);
}

/* Semua versi contekan disimpan sebagai satu JSON (contekan_versi.json); isinya
 * tidak ditafsirkan di sini, hanya dicek ukurannya dan bahwa itu JSON objek. */
#define VERSI_MAKS (240 * 1024)

static gboolean send_contekan_versi(Client *c)
{
    char *pd = contekan_path("contekan_versi.json"), *pw = contekan_path("contekan_versi.waktu");
    char *data = NULL, *waktu = NULL;
    gboolean ada = g_file_get_contents(pd, &data, NULL, NULL) && g_utf8_validate(data, -1, NULL);
    if (ada) {
        g_file_get_contents(pw, &waktu, NULL, NULL);
        JsonBuilder *b = json_builder_new();
        json_builder_begin_object(b);
        json_builder_set_member_name(b, "type");
        json_builder_add_string_value(b, "contekan_versi");
        json_builder_set_member_name(b, "data");
        json_builder_add_string_value(b, data);
        json_builder_set_member_name(b, "t");
        json_builder_add_double_value(b, waktu ? g_ascii_strtod(waktu, NULL) : 0);
        json_builder_end_object(b);
        send_builder(c, b);
        g_object_unref(b);
    }
    g_free(data);
    g_free(waktu);
    g_free(pd);
    g_free(pw);
    return ada;
}

static void save_contekan_versi(JsonObject *o)
{
    const char *data = json_object_get_string_member_with_default(o, "data", NULL);
    if (!data || strlen(data) > VERSI_MAKS || !g_utf8_validate(data, -1, NULL))
        return;
    JsonParser *cek = json_parser_new();
    gboolean ok = tsunagu_json(cek, data, strlen(data)) != NULL;
    g_object_unref(cek);
    if (!ok)
        return;
    char *dir = g_build_filename(g_get_user_config_dir(), "tsunagupad", NULL);
    g_mkdir_with_parents(dir, 0700);
    char *pd = contekan_path("contekan_versi.json"), *pw = contekan_path("contekan_versi.waktu");
    char waktu[G_ASCII_DTOSTR_BUF_SIZE];
    g_ascii_dtostr(waktu, sizeof waktu, jam_hp(o, "t"));
    g_file_set_contents_full(pd, data, -1, G_FILE_SET_CONTENTS_CONSISTENT, 0600, NULL);
    g_file_set_contents_full(pw, waktu, -1, G_FILE_SET_CONTENTS_CONSISTENT, 0600, NULL);
    g_free(pd);
    g_free(pw);
    g_free(dir);
}

static void send_contekan(Client *c)
{
    if (send_contekan_versi(c))
        return;
    char *pt = contekan_path("contekan.txt"), *pw = contekan_path("contekan.waktu");
    char *text = NULL, *waktu = NULL;
    if (g_file_get_contents(pt, &text, NULL, NULL) && g_utf8_validate(text, -1, NULL)) {
        g_file_get_contents(pw, &waktu, NULL, NULL);
        JsonBuilder *b = json_builder_new();
        json_builder_begin_object(b);
        json_builder_set_member_name(b, "type");
        json_builder_add_string_value(b, "contekan");
        json_builder_set_member_name(b, "text");
        json_builder_add_string_value(b, text);
        json_builder_set_member_name(b, "t");
        json_builder_add_double_value(b, waktu ? g_ascii_strtod(waktu, NULL) : 0);
        json_builder_end_object(b);
        send_builder(c, b);
        g_object_unref(b);
    }
    g_free(text);
    g_free(waktu);
    g_free(pt);
    g_free(pw);
}

static void save_contekan(JsonObject *o)
{
    const char *text = json_object_get_string_member_with_default(o, "text", NULL);
    if (!text || strlen(text) > CONTEKAN_MAKS || !g_utf8_validate(text, -1, NULL))
        return;
    char *dir = g_build_filename(g_get_user_config_dir(), "tsunagupad", NULL);
    g_mkdir_with_parents(dir, 0700);
    char *pt = contekan_path("contekan.txt"), *pw = contekan_path("contekan.waktu");
    char waktu[G_ASCII_DTOSTR_BUF_SIZE];
    g_ascii_dtostr(waktu, sizeof waktu, jam_hp(o, "t"));
    g_file_set_contents_full(pt, text, -1, G_FILE_SET_CONTENTS_CONSISTENT, 0600, NULL);
    g_file_set_contents_full(pw, waktu, -1, G_FILE_SET_CONTENTS_CONSISTENT, 0600, NULL);
    g_free(dir);
    g_free(pt);
    g_free(pw);
}

/* Tombol dari mode presentasi. Saat layar HP mati, iOS menahan pesan lalu
 * mengirim semuanya sekaligus begitu menyala lagi; tanpa pengecekan, slide
 * melompat beberapa kali. Tombol yang umurnya lebih dari TOMBOL_BASI_MS
 * (dihitung dari jam HP saat ditekan) dibuang, dan setiap tombol dijawab
 * supaya HP tahu slide benar-benar pindah. */
#define TOMBOL_BASI_MS 1500
/* Pengaman kedua (selain di halaman): tombol presentasi paling cepat tiap 250 ms
 * dan paling banyak 6 dalam 3 detik. Lebih dari itu dibuang, supaya tekanan beruntun
 * tidak pernah melompat sampai slide terakhir. */
#define TOMBOL_JEDA_MS 250
#define TOMBOL_JENDELA_MS 3000
#define TOMBOL_MAKS_JENDELA 6

static gboolean tombol_terlalu_cepat(Client *c, gint64 now)
{
    guint n = G_N_ELEMENTS(c->tombol_waktu);
    gint64 terakhir = c->tombol_waktu[(c->tombol_ke + n - 1) % n];
    if (terakhir && now - terakhir < TOMBOL_JEDA_MS)
        return TRUE;
    guint dalam = 0;
    for (guint i = 0; i < n; i++)
        if (c->tombol_waktu[i] && now - c->tombol_waktu[i] < TOMBOL_JENDELA_MS)
            dalam++;
    if (dalam >= TOMBOL_MAKS_JENDELA)
        return TRUE;
    c->tombol_waktu[c->tombol_ke++ % n] = now;
    return FALSE;
}

/* Tekan kombinasi tombol: semua ditekan berurutan, lalu dilepas terbalik (mis. Shift+F5). */
static void suntik_tombol(App *app, char **kode)
{
    if (!app->input || !kode)
        return;
    guint n = g_strv_length(kode);
    for (guint s = 0; s < n * 2; s++) {
        gboolean down = s < n;
        const char *name = kode[down ? s : 2 * n - 1 - s];
        JsonObject *ev = json_object_new();
        json_object_set_string_member(ev, "type", "key");
        json_object_set_string_member(ev, "e", down ? "down" : "up");
        json_object_set_string_member(ev, "code", name);
        json_object_set_string_member(ev, "key", name);
        input_handle(app->input, ev);
        json_object_unref(ev);
    }
}

typedef struct { App *app; char **kode; } TombolTunda;

static gboolean tombol_tunda_jalan(gpointer data)
{
    TombolTunda *td = data;
    suntik_tombol(td->app, td->kode);
    g_strfreev(td->kode);
    g_free(td);
    return G_SOURCE_REMOVE;
}

/* Jendela sasaran (mis. "canva"): panel GNOME diminta mengaktifkan jendela yang
 * judulnya cocok, lalu tombol disuntik sesaat kemudian, sehingga Next tetap ke
 * presentasi walau WhatsApp atau VSCode sedang aktif. */
#define FOKUS_TUNDA_MS 120

static gboolean target_aman(const char *s)
{
    if (!s || !*s || strlen(s) > 80)
        return FALSE;
    for (const char *p = s; *p; p++)
        if ((unsigned char) *p < 0x20 || *p == '"' || *p == '\\')
            return FALSE;
    return TRUE;
}

static void handle_tombol(Client *c, JsonObject *o)
{
    App *app = c->app;
    gint64 now = g_get_real_time() / 1000;
    gint64 umur = now - (jam_hp(o, "t") + c->beda_jam);
    JsonArray *arr = json_object_has_member(o, "kode") ? json_object_get_array_member(o, "kode") : NULL;
    const char *target = json_object_get_string_member_with_default(o, "target", NULL);
    const char *hasil;

    if (json_object_get_boolean_member_with_default(o, "urut", FALSE))
        hasil = "usang";    /* halaman lama yang mengetik nomor slide; di Canva angka menyalakan timer */
    else if (!c->punya_jam || umur > TOMBOL_BASI_MS)
        hasil = "basi";
    else if (tombol_terlalu_cepat(c, now))
        hasil = "terlalu_cepat";
    else if (!app->input || !arr || json_array_get_length(arr) == 0 || json_array_get_length(arr) > 4)
        hasil = "gagal";
    else {
        guint n = json_array_get_length(arr);
        char **kode = g_new0(char *, n + 1);
        for (guint i = 0; i < n; i++) {
            const char *name = json_array_get_string_element(arr, i);
            kode[i] = g_strdup(name ? name : "");
        }
        if (target_aman(target)) {
#ifdef G_OS_WIN32
            win_fokus_jendela(target);
#else
            tsunagu_event("fokus", "target", target, NULL);
#endif
            TombolTunda *td = g_new0(TombolTunda, 1);
            td->app = app;
            td->kode = kode;
            g_timeout_add(FOKUS_TUNDA_MS, tombol_tunda_jalan, td);
        } else {
            suntik_tombol(app, kode);
            g_strfreev(kode);
        }
        hasil = "ok";
    }

    JsonBuilder *b = json_builder_new();
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "type");
    json_builder_add_string_value(b, "tombol");
    json_builder_set_member_name(b, "hasil");
    json_builder_add_string_value(b, hasil);
    json_builder_set_member_name(b, "seq");
    json_builder_add_int_value(b, json_object_get_int_member_with_default(o, "seq", 0));
    json_builder_end_object(b);
    send_builder(c, b);
    g_object_unref(b);
}

/* Letak layar yang dibagikan, dalam piksel layar global. */
static void letak_layar(App *app, int *x, int *y, int *w, int *h)
{
    *x = app->rx;
    *y = app->ry;
    *w = app->rw;
    *h = app->rh;
#ifndef G_OS_WIN32
    if (app->portal)
        portal_geometry(app->portal, x, y, w, h);
    if (app->virtmon)
        virtmon_geometry(app->virtmon, x, y, w, h);
#endif
}

/* Daftar jendela untuk mode presentasi: HP memilih jendela mana yang dibuka, mis. VSCode, lalu
 * menggulirnya. Di Linux panel GNOME yang tahu jendelanya dan menjawab lewat metode DaftarJendela. */
#define DAFTAR_JENDELA_MAKS 65536

static void kirim_daftar_jendela(App *app, const char *json)
{
    if (json && strlen(json) < DAFTAR_JENDELA_MAKS && app->client && app->client->presentasi)
        send_simple(app->client, "jendela", "daftar", json);
}

static void handle_jendela(Client *c, JsonObject *o, gboolean pilih)
{
    int sx, sy, sw, sh;
    gint64 id = json_object_get_int_member_with_default(o, "id", -1);
    gboolean bawa = json_object_get_boolean_member_with_default(o, "bawa", FALSE);
    if (!c->presentasi || (pilih && (id < 0 || !c->app->input)))
        return;
    letak_layar(c->app, &sx, &sy, &sw, &sh);
#ifdef G_OS_WIN32
    if (pilih)
        win_jendela_pilih(id, bawa, sx, sy, sw, sh);
    else {
        char *json = win_jendela_daftar(sx, sy, sw, sh);
        kirim_daftar_jendela(c->app, json);
        g_free(json);
    }
#else
    char x[16], y[16], nomor[24];
    g_snprintf(x, sizeof x, "%d", sx + sw / 2);
    g_snprintf(y, sizeof y, "%d", sy + sh / 2);
    g_snprintf(nomor, sizeof nomor, "%" G_GINT64_FORMAT, id);
    if (pilih)
        tsunagu_event("jendela_pilih", "id", nomor, "bawa", bawa ? "1" : "0", "x", x, "y", y, NULL);
    else
        tsunagu_event("jendela_daftar", "x", x, "y", y, NULL);
#endif
}

/* Coretan dari HP: koordinat 0..1 pada layar yang dibagikan diubah ke piksel
 * layar global, lalu diteruskan ke panel GNOME (stdout) yang menggambarnya di
 * atas semua jendela. */
static void handle_gambar(Client *c, JsonObject *o)
{
    App *app = c->app;
    const char *aksi = json_object_get_string_member_with_default(o, "aksi", "");
    static const char *boleh[] = { "mulai", "titik", "undo", "hapus" };
    gboolean ok = FALSE;
    for (guint i = 0; i < G_N_ELEMENTS(boleh); i++)
        ok |= g_strcmp0(aksi, boleh[i]) == 0;
    if (!ok)
        return;

    int sx, sy, sw, sh;
    letak_layar(app, &sx, &sy, &sw, &sh);
    double nx = CLAMP(json_object_get_double_member_with_default(o, "x", 0), 0.0, 1.0);
    double ny = CLAMP(json_object_get_double_member_with_default(o, "y", 0), 0.0, 1.0);
    char x[32], y[32], tebal[16], warna[8] = "#ff3b30";
    g_snprintf(x, sizeof x, "%.1f", sx + nx * sw);
    g_snprintf(y, sizeof y, "%.1f", sy + ny * sh);
    g_snprintf(tebal, sizeof tebal, "%d",
               (int) CLAMP(json_object_get_int_member_with_default(o, "tebal", 6), 2, 30));
    const char *w = json_object_get_string_member_with_default(o, "warna", "");
    if (w && strlen(w) == 7 && w[0] == '#' && strspn(w + 1, "0123456789abcdefABCDEF") == 6)
        g_strlcpy(warna, w, sizeof warna);
    if (coretan_timer)
        g_source_remove(coretan_timer);
    coretan_timer = 0;
    coretan_ada = !g_str_equal(aksi, "hapus");
    tsunagu_event("gambar", "aksi", aksi, "x", x, "y", y, "warna", warna, "tebal", tebal, NULL);
}

/* ---------- izin perangkat ----------
 * Daftar perangkat tepercaya disimpan di ~/.config/tsunagupad/perangkat.json
 * sebagai { sidik: rahasia (hex) }. Permintaan izin dikirim sebagai sinyal D-Bus
 * MintaIzin, dijawab panel GNOME lewat metode Jawab. Di Windows (tanpa D-Bus
 * sesi) pemeriksaan ini tidak dipakai. */

#define IZIN_BATAS_DETIK 120
#ifndef G_OS_WIN32
#define IZIN_BUS   "io.github.khaichi11.Tsunagupad"
#define IZIN_PATH  "/io/github/khaichi11/Tsunagupad"
#define IZIN_IFACE "io.github.khaichi11.Tsunagupad.Perangkat"
static GDBusConnection *izin_bus;
static guint izin_owner, izin_reg;
static gboolean izin_milik;   /* nama bus benar-benar dimiliki proses ini */
#endif

static App *izin_app;
static GHashTable *tepercaya;      /* sidik -> rahasia hex */
static GHashTable *menunggu_izin;  /* sidik -> Client* */

/* Linux: selalu (panel GNOME menjawab lewat D-Bus). Windows: bila panel tray
 * menjalankan program ini dengan --izin-stdin; layanan SYSTEM tanpa panel tetap
 * seperti sebelumnya. */
static gboolean izin_aktif(App *app)
{
#ifdef G_OS_WIN32
    return app->izin_stdin;
#else
    (void) app;
    return TRUE;
#endif
}

static char *perangkat_path(void)
{
    return g_build_filename(g_get_user_config_dir(), "tsunagupad", "perangkat.json", NULL);
}

/* Dibaca ulang setiap ada perangkat menyambung, supaya "Lupakan perangkat" dari
 * panel (yang juga menghapus berkasnya) langsung berlaku. */
static void tepercaya_muat(void)
{
    if (tepercaya)
        g_hash_table_destroy(tepercaya);
    tepercaya = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, g_free);
    char *path = perangkat_path();
    JsonParser *parser = json_parser_new();
    if (json_parser_load_from_file(parser, path, NULL)) {
        JsonNode *root = json_parser_get_root(parser);
        if (root && JSON_NODE_HOLDS_OBJECT(root)) {
            JsonObject *o = json_node_get_object(root);
            GList *keys = json_object_get_members(o);
            for (GList *k = keys; k; k = k->next) {
                const char *v = json_object_get_string_member_with_default(o, k->data, NULL);
                if (v && strlen(k->data) == 64 && strlen(v) == 64)
                    g_hash_table_insert(tepercaya, g_strdup(k->data), g_strdup(v));
            }
            g_list_free(keys);
        }
    }
    g_object_unref(parser);
    g_free(path);
}

static void tepercaya_simpan(void)
{
    JsonBuilder *b = json_builder_new();
    json_builder_begin_object(b);
    GHashTableIter it;
    gpointer k, v;
    g_hash_table_iter_init(&it, tepercaya);
    while (g_hash_table_iter_next(&it, &k, &v)) {
        json_builder_set_member_name(b, k);
        json_builder_add_string_value(b, v);
    }
    json_builder_end_object(b);
    JsonNode *root = json_builder_get_root(b);
    char *text = json_to_string(root, TRUE);
    char *dir = g_build_filename(g_get_user_config_dir(), "tsunagupad", NULL);
    g_mkdir_with_parents(dir, 0700);
    char *path = perangkat_path();
    g_file_set_contents_full(path, text, -1, G_FILE_SET_CONTENTS_CONSISTENT, 0600, NULL);
    g_free(path);
    g_free(dir);
    g_free(text);
    json_node_unref(root);
    g_object_unref(b);
}

static gboolean hex_ke_byte(const char *hex, guint8 *out, gsize n)
{
    if (!hex || strlen(hex) != n * 2)
        return FALSE;
    for (gsize i = 0; i < n; i++) {
        int hi = g_ascii_xdigit_value(hex[2 * i]), lo = g_ascii_xdigit_value(hex[2 * i + 1]);
        if (hi < 0 || lo < 0)
            return FALSE;
        out[i] = (guint8) (hi << 4 | lo);
    }
    return TRUE;
}

static void byte_ke_hex(const guint8 *in, gsize n, char *out)
{
    for (gsize i = 0; i < n; i++)
        g_snprintf(out + 2 * i, 3, "%02x", in[i]);
}

/* Bukti perangkat = HMAC(rahasia, "tsunagupad device" 0 nonce-server nonce-iPad). */
static void bukti_perangkat(const guint8 rahasia[32], const guint8 *sn, const guint8 *cn, guint8 out[32])
{
    static const guint8 label[] = "tsunagupad device";
    static const guint8 nol[1] = { 0 };
    const guint8 *parts[] = { label, nol, sn, cn };
    const gsize lens[] = { sizeof label - 1, 1, NONCE_LEN, NONCE_LEN };
    hmac_sha256(rahasia, 32, parts, lens, 4, out);
}

static gboolean perangkat_dipercaya(Client *c, JsonObject *o)
{
    const char *pid = json_object_get_string_member_with_default(o, "pid", NULL);
    guint8 bukti[32], harap[32], rahasia[32];
    if (!pid || strlen(pid) != 64)
        return FALSE;
    tepercaya_muat();
    const char *hex = g_hash_table_lookup(tepercaya, pid);
    if (!hex || !hex_ke_byte(hex, rahasia, 32))
        return FALSE;
    gboolean ok = decode_b64(json_object_get_string_member_with_default(o, "pproof", NULL), bukti, 32);
    if (ok) {
        bukti_perangkat(rahasia, c->server_nonce, c->client_nonce, harap);
        ok = equal_time(bukti, harap, 32);
    }
    memset(rahasia, 0, sizeof rahasia);
    return ok;
}

/* Benar bila di panel masih ada pertanyaannya. */
static gboolean izin_lepas(Client *c)
{
    if (c->izin_timeout) {
        g_source_remove(c->izin_timeout);
        c->izin_timeout = 0;
    }
    if (c->menunggu && menunggu_izin && g_hash_table_lookup(menunggu_izin, c->pid) == c)
        g_hash_table_remove(menunggu_izin, c->pid);
    gboolean ditanya = c->ditanya;
    c->menunggu = c->ditanya = FALSE;
    return ditanya;
}

static gboolean izin_habis(gpointer data)
{
    Client *c = data;
    c->izin_timeout = 0;
    if (izin_lepas(c))
        server_tanya_selesai(c->pid);
    reject(c, _("Tidak ada jawaban izin dari komputer."), 4005, "izin");
    return G_SOURCE_REMOVE;
}

static void izin_minta(Client *c)
{
    c->menunggu = TRUE;
    Client *lama = g_hash_table_lookup(menunggu_izin, c->pid);
    if (lama && lama != c) {
        /* Perangkat yang sama menyambung ulang: pertanyaannya tetap yang itu juga. */
        c->ditanya = izin_lepas(lama);
        tutup_ws(lama->conn, 4005, "izin");
    }
    g_hash_table_insert(menunggu_izin, g_strdup(c->pid), c);
    c->izin_timeout = g_timeout_add_seconds(IZIN_BATAS_DETIK, izin_habis, c);
    send_simple(c, "menunggu_izin", NULL, NULL);
}

/* Baru ditanyakan sesudah kunci perangkatnya datang, supaya jawaban yang cepat tidak
 * mendahuluinya di jaringan yang lambat. */
static void izin_tanya(Client *c)
{
    c->ditanya = TRUE;
    tsunagu_event("izin", "id", c->pid, "nama", c->nama ? c->nama : "", "addr", c->addr, NULL);
#ifndef G_OS_WIN32
    /* Hanya pemilik nama bus yang memancarkan permintaan, karena jawaban panel
     * dikirim ke pemilik nama itu; proses lain (mis. uji) tidak memunculkan jendela. */
    if (izin_bus && izin_milik)
        g_dbus_connection_emit_signal(izin_bus, NULL, IZIN_PATH, IZIN_IFACE, "MintaIzin",
                                      g_variant_new("(sss)", c->pid, c->nama ? c->nama : "", c->addr), NULL);
#endif
}

static void izin_jawab(const char *pid, gboolean izinkan)
{
    Client *c = menunggu_izin ? g_hash_table_lookup(menunggu_izin, pid) : NULL;
    if (!c || !c->punya_rahasia)
        return;
    izin_lepas(c);
    if (!izinkan) {
        reject(c, _("Ditolak di komputer."), 4005, "ditolak");
        tsunagu_event("client", "state", "denied", "addr", c->addr, NULL);
        return;
    }
    char hex[65];
    byte_ke_hex(c->rahasia, 32, hex);
    g_hash_table_insert(tepercaya, g_strdup(c->pid), g_strdup(hex));
    memset(hex, 0, sizeof hex);
    tepercaya_simpan();
    lanjut_masuk(c);
}

static void handle_daftar(Client *c, JsonObject *o)
{
    guint8 rahasia[32], sidik[32];
    if (!decode_b64(json_object_get_string_member_with_default(o, "secret", NULL), rahasia, 32))
        return;
    /* Sidik harus benar-benar turunan rahasia ini. */
    GChecksum *ck = g_checksum_new(G_CHECKSUM_SHA256);
    g_checksum_update(ck, rahasia, 32);
    gsize n = 32;
    g_checksum_get_digest(ck, sidik, &n);
    g_checksum_free(ck);
    char hex[65];
    byte_ke_hex(sidik, 32, hex);
    if (!c->punya_rahasia && g_strcmp0(hex, c->pid) == 0) {
        memcpy(c->rahasia, rahasia, 32);
        c->punya_rahasia = TRUE;
        izin_tanya(c);
    }
    memset(rahasia, 0, sizeof rahasia);
}

/* Berkas dari atau ke perangkat LocalSend yang belum dikenal; dijawab lewat JawabKiriman. */
static void minta_jawaban(const char *sinyal, const char *id, const char *siapa, const char *isi)
{
#ifndef G_OS_WIN32
    if (izin_bus && izin_milik)
        g_dbus_connection_emit_signal(izin_bus, NULL, IZIN_PATH, IZIN_IFACE, sinyal,
                                      g_variant_new("(sss)", id, siapa, isi), NULL);
#endif
}

/* Tidak ada lagi yang menunggu jawabannya: waktunya habis, atau perangkatnya sudah pergi. */
void server_tanya_selesai(const char *id)
{
    tsunagu_event("tanya", "state", "selesai", "id", id, NULL);
#ifndef G_OS_WIN32
    if (izin_bus && izin_milik)
        g_dbus_connection_emit_signal(izin_bus, NULL, IZIN_PATH, IZIN_IFACE, "TanyaSelesai", g_variant_new("(s)", id), NULL);
#endif
}

void server_minta_kiriman(const char *id, const char *dari, const char *isi)
{
    tsunagu_event("kiriman", "id", id, "dari", dari, "isi", isi, NULL);
    minta_jawaban("MintaKiriman", id, dari, isi);
}

void server_minta_tujuan(const char *id, const char *ke, const char *isi)
{
    tsunagu_event("tujuan", "id", id, "ke", ke, "isi", isi, NULL);
    minta_jawaban("MintaTujuan", id, ke, isi);
}

static void izin_lupakan(void)
{
    g_hash_table_remove_all(tepercaya);
    tepercaya_simpan();
    localsend_lupakan();
    tsunagu_event("izin", "state", "forgotten", NULL);
}

/* Dari panel: tampilkan lagi jendela HP atau Jetson yang ditutup pengguna. */
static void jendela_lagi(void)
{
    if (izin_app->hp)
        hp_jendela(izin_app->hp);
    jetson_jendela(izin_app->jetson);
}

#ifndef G_OS_WIN32
static void izin_panggil(GDBusConnection *conn, const char *sender, const char *path, const char *iface,
                         const char *method, GVariant *params, GDBusMethodInvocation *inv, gpointer data)
{
    if (g_strcmp0(method, "Jawab") == 0) {
        const char *pid;
        gboolean izinkan;
        g_variant_get(params, "(&sb)", &pid, &izinkan);
        izin_jawab(pid, izinkan);
    } else if (g_strcmp0(method, "LupakanSemua") == 0) {
        izin_lupakan();
    } else if (g_strcmp0(method, "Jendela") == 0) {
        jendela_lagi();
    } else if (g_strcmp0(method, "KendaliIpad") == 0) {
        ipad_mulai(izin_app->ipad);
    } else if (g_strcmp0(method, "Tinjau") == 0) {
        tinjau_buka();
    } else if (g_strcmp0(method, "DaftarJendela") == 0) {
        const char *json;
        g_variant_get(params, "(&s)", &json);
        kirim_daftar_jendela(izin_app, json);
    } else if (g_strcmp0(method, "KirimBerkas") == 0) {
        /* Satu yang gagal, mis. folder yang ikut terpilih, tidak menahan berkas lainnya. */
        const char **daftar;
        GError *galat = NULL;
        g_variant_get(params, "(^a&s)", &daftar);
        for (int i = 0; daftar[i]; i++)
            server_kirim_berkas(izin_app, daftar[i], galat ? NULL : &galat);
        g_free(daftar);
        if (galat) {
            g_dbus_method_invocation_return_dbus_error(inv, IZIN_IFACE ".Gagal", galat->message);
            g_error_free(galat);
            return;
        }
    } else if (g_strcmp0(method, "JawabKiriman") == 0) {
        const char *id;
        gboolean terima;
        g_variant_get(params, "(&sb)", &id, &terima);
        localsend_jawab(izin_app->localsend, id, terima);
    }
    g_dbus_method_invocation_return_value(inv, NULL);
}

static const char izin_xml[] =
    "<node><interface name='" IZIN_IFACE "'>"
    "<method name='Jawab'><arg type='s' name='sidik' direction='in'/><arg type='b' name='izinkan' direction='in'/></method>"
    "<method name='LupakanSemua'/>"
    "<method name='Jendela'/>"
    "<method name='KendaliIpad'/>"
    "<method name='Tinjau'/>"
    "<method name='DaftarJendela'><arg type='s' name='json' direction='in'/></method>"
    "<method name='KirimBerkas'><arg type='as' name='path' direction='in'/></method>"
    "<method name='JawabKiriman'><arg type='s' name='id' direction='in'/><arg type='b' name='terima' direction='in'/></method>"
    "<signal name='MintaIzin'><arg type='s' name='sidik'/><arg type='s' name='nama'/><arg type='s' name='alamat'/></signal>"
    "<signal name='MintaKiriman'><arg type='s' name='id'/><arg type='s' name='dari'/><arg type='s' name='isi'/></signal>"
    "<signal name='MintaTujuan'><arg type='s' name='id'/><arg type='s' name='ke'/><arg type='s' name='isi'/></signal>"
    "<signal name='TanyaSelesai'><arg type='s' name='id'/></signal>"
    "</interface></node>";

static void izin_bus_dapat(GDBusConnection *conn, const char *name, gpointer data)
{
    static const GDBusInterfaceVTable vt = { izin_panggil, NULL, NULL, { 0 } };
    GDBusNodeInfo *info = g_dbus_node_info_new_for_xml(izin_xml, NULL);
    izin_bus = g_object_ref(conn);
    izin_reg = g_dbus_connection_register_object(conn, IZIN_PATH, info->interfaces[0], &vt, NULL, NULL, NULL);
    g_dbus_node_info_unref(info);
}

static void izin_nama_dapat(GDBusConnection *conn, const char *name, gpointer data)
{
    izin_milik = TRUE;
}

static void izin_nama_hilang(GDBusConnection *conn, const char *name, gpointer data)
{
    izin_milik = FALSE;
}

#else
/* Windows: panel tray menulis "izin SIDIK 1|0" atau "lupakan" ke stdin. */
static gboolean izin_baris(gpointer data)
{
    char *line = g_strstrip(data);
    if (g_str_has_prefix(line, "kirim ")) {
        GError *e = NULL;
        if (!server_kirim_berkas(izin_app, line + 6, &e)) {
            tsunagu_event("error", "message", e->message, NULL);
            g_error_free(e);
        }
        g_free(line);
        return G_SOURCE_REMOVE;
    }
    char **w = g_strsplit(line, " ", 3);
    if (w[0] && g_str_equal(w[0], "izin") && w[1] && w[2])
        izin_jawab(w[1], g_str_equal(w[2], "1"));
    else if (w[0] && g_str_equal(w[0], "lupakan"))
        izin_lupakan();
    else if (w[0] && g_str_equal(w[0], "jendela"))
        jendela_lagi();
    else if (w[0] && g_str_equal(w[0], "ipad"))
        ipad_mulai(izin_app->ipad);
    else if (w[0] && g_str_equal(w[0], "tinjau"))
        tinjau_buka();
    else if (w[0] && g_str_equal(w[0], "kiriman") && w[1] && w[2])
        localsend_jawab(izin_app->localsend, w[1], g_str_equal(w[2], "1"));
    g_strfreev(w);
    g_free(line);
    return G_SOURCE_REMOVE;
}

static gpointer izin_baca(gpointer data)
{
    /* Tanpa batas panjang: jalur berkas di Windows bisa lebih dari 4096 byte, dan sisa
     * baris yang terpotong tidak boleh terbaca sebagai perintah sendiri. */
    GString *baris = g_string_new(NULL);
    for (int c; (c = getchar()) != EOF;) {
        if (c != '\n') {
            g_string_append_c(baris, (char) c);
            continue;
        }
        g_idle_add(izin_baris, g_strdup(baris->str));
        g_string_truncate(baris, 0);
    }
    g_string_free(baris, TRUE);
    return NULL;
}
#endif

static void izin_mulai(App *app)
{
    izin_app = app;
    tepercaya_muat();
    menunggu_izin = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, NULL);
#ifndef G_OS_WIN32
    izin_owner = g_bus_own_name(G_BUS_TYPE_SESSION, IZIN_BUS, G_BUS_NAME_OWNER_FLAGS_NONE,
                                izin_bus_dapat, izin_nama_dapat, izin_nama_hilang, NULL, NULL);
#else
    if (app->izin_stdin)
        g_thread_unref(g_thread_new("izin", izin_baca, NULL));
#endif
}

static void izin_berhenti(void)
{
#ifndef G_OS_WIN32
    if (izin_bus && izin_reg)
        g_dbus_connection_unregister_object(izin_bus, izin_reg);
    izin_reg = 0;
    g_clear_object(&izin_bus);
    if (izin_owner)
        g_bus_unown_name(izin_owner);
    izin_owner = 0;
#endif
}

static void handle_hello(Client *c, JsonObject *o)
{
    App *app = c->app;
    guint8 client_nonce[NONCE_LEN], proof[32], expected[32];
    const char *mode = json_object_get_string_member_with_default(o, "mode", "");

    if (json_object_get_int_member_with_default(o, "v", 1) < 2) {
        /* Halaman versi lama mengirim kode akses apa adanya; tidak diterima lagi. */
        reject(c, "Halaman Tsunagu-Pad versi lama. Muat ulang halaman ini.", 4001, "old");
        return;
    }
    gboolean ok = decode_b64(json_object_get_string_member_with_default(o, "nonce", NULL),
                             client_nonce, NONCE_LEN) &&
                  decode_b64(json_object_get_string_member_with_default(o, "proof", NULL),
                             proof, sizeof proof);
    if (ok) {
        channel_proof(app->token, c->server_nonce, client_nonce, expected);
        ok = equal_time(proof, expected, sizeof proof);
    }
    if (!ok) {
        auth_failed(c->addr);
        tsunagu_event("client", "state", "rejected", "addr", c->addr, NULL);
        reject(c, _("Kode akses salah. Scan ulang QR dari panel Tsunagu-Pad."), 4001, "token");
        return;
    }

    auth_succeeded(c->addr);
    memcpy(c->client_nonce, client_nonce, NONCE_LEN);
    channel_init(&c->channel, app->token, c->server_nonce, client_nonce);
    c->authed = TRUE;
    c->presentasi = g_strcmp0(mode, "presentasi") == 0;
    c->hp = g_strcmp0(mode, "hp") == 0;
    c->hanya_berkas = g_strcmp0(mode, "berkas") == 0;
    c->nama = tsunagu_nama(json_object_get_string_member_with_default(o, "nama", NULL), "");
    if (json_object_has_member(o, "jam")) {
        c->beda_jam = g_get_real_time() / 1000 - jam_hp(o, "jam");
        c->punya_jam = TRUE;
    }
    c->pratinjau = json_object_get_boolean_member_with_default(o, "pratinjau", FALSE);
    c->kabel = c->bisa_kabel && !c->presentasi && !c->hp && !c->hanya_berkas &&
               json_object_get_boolean_member_with_default(o, "kabel", FALSE);
    if (c->auth_timeout) {
        g_source_remove(c->auth_timeout);
        c->auth_timeout = 0;
    }

    if (izin_aktif(app) && !c->usb && !perangkat_dipercaya(c, o)) {
        const char *pid = json_object_get_string_member_with_default(o, "pid", NULL);
        guint8 cek[32];
        if (!pid || !hex_ke_byte(pid, cek, 32)) {
            reject(c, "Halaman Tsunagu-Pad versi lama. Muat ulang halaman ini.", 4001, "old");
            return;
        }
        g_strlcpy(c->pid, pid, sizeof c->pid);
        izin_minta(c);
        return;
    }
    lanjut_masuk(c);
}

static void mulai_aliran(Client *c)
{
    GError *err = NULL;
    if (!share_start(c->app, &err)) {
        send_simple(c, "error", "message", err->message);
        tsunagu_event("error", "message", err->message, NULL);
        g_error_free(err);
    }
}

/* Bagian kedua masuk: perangkat sudah tepercaya (atau baru saja diizinkan). */
static void lanjut_masuk(Client *c)
{
    App *app = c->app;

    if (c->hp ? !app->hp : app->hp && !c->hanya_berkas) {
        reject(c, app->hp ? _("Komputer ini sedang menampilkan layar HP atau iPad. Ganti modenya di panel Tsunagu-Pad.")
                          : _("Komputer ini sedang membagikan layarnya. Pilih mode HP/iPad ke komputer di panel Tsunagu-Pad."),
               4007, "mode");
        return;
    }
    c->masuk = TRUE;
    if (c->hp || c->hanya_berkas) {
        JsonBuilder *b = json_builder_new();
        json_builder_begin_object(b);
        json_builder_set_member_name(b, "type");
        json_builder_add_string_value(b, "welcome");
        json_builder_set_member_name(b, "nama");
        json_builder_add_string_value(b, g_get_host_name());
        json_builder_set_member_name(b, "lewat");
        json_builder_add_string_value(b, c->jalur);
        json_builder_end_object(b);
        send_builder(c, b);
        g_object_unref(b);
        if (c->hp) {
            server_batas_pesan(c->conn, MAX_MESSAGE_HP);
            hp_jaringan_mulai(app->hp, c, c->nama);
        } else {
            g_ptr_array_add(penerima_berkas, c);
        }
        return;
    }
    if (!c->presentasi)
        g_ptr_array_add(penerima_berkas, c);

    /* Hanya satu iPad sekaligus; yang baru menggantikan yang lama. */
    if (app->client) {
        Client *old = app->client;
        drop_active(app);
        send_simple(old, "error", "message", _("Diambil alih perangkat lain."));
        tutup_ws(old->conn, 4000, "replaced");
    }
    app->client = c;
    idle_inhibit_set(TRUE);
    tsunagu_event("client", "state", "connected", "addr", c->addr, "lewat", c->jalur, NULL);

    JsonBuilder *b = json_builder_new();
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "type");
    json_builder_add_string_value(b, "welcome");
    json_builder_set_member_name(b, "width");
    json_builder_add_int_value(b, app->out_w);
    json_builder_set_member_name(b, "height");
    json_builder_add_int_value(b, app->out_h);
    json_builder_set_member_name(b, "fps");
    json_builder_add_int_value(b, app->fps);
    json_builder_set_member_name(b, "encoder");
    json_builder_add_string_value(b, c->kabel ? "kabel" : app->enc_name);
    json_builder_set_member_name(b, "lewat");
    json_builder_add_string_value(b, c->jalur);
    json_builder_set_member_name(b, "input");
    json_builder_add_boolean_value(b, app->input != NULL);
    json_builder_set_member_name(b, "second");
#ifdef G_OS_WIN32
    json_builder_add_boolean_value(b, app->vdisp != NULL);
#else
    json_builder_add_boolean_value(b, app->virtmon != NULL);
#endif
    json_builder_set_member_name(b, "version");
    json_builder_add_string_value(b, TSUNAGUPAD_VERSION);
    json_builder_set_member_name(b, "presentasi");
    json_builder_add_boolean_value(b, c->presentasi);
    json_builder_set_member_name(b, "versi_web");
    json_builder_add_string_value(b, VERSI_WEB_PRESENTASI);
    json_builder_end_object(b);
    send_builder(c, b);
    g_object_unref(b);

    if (c->presentasi) {
        send_contekan(c);
        send_gambar_indeks(c);
        /* Tanpa video, kecuali HP meminta pratinjau layar laptop (gambar kecil di
         * atas contekan untuk mengecek slide yang sedang tampil). */
        if (!c->pratinjau)
            return;
    }

    if (c->kabel) {
        /* Gambar lewat sambungan kedua yang tidak dienkripsi, karena jalurnya
         * kabel atau mesin ini sendiri. Karcisnya lewat kanal aman ini;
         * alirannya dimulai begitu sambungan itu terbuka. */
        guint8 acak[16];
        if (!secure_random(acak, sizeof acak)) {
            reject(c, _("Angka acak tidak tersedia."), 1011, "random");
            return;
        }
        byte_ke_hex(acak, sizeof acak, c->tiket);
        send_simple(c, "kabel", "tiket", c->tiket);
        return;
    }
    mulai_aliran(c);
}

static void handle_message(Client *c, JsonObject *o)
{
    App *app = c->app;
    const char *type = json_object_get_string_member_with_default(o, "type", "");
    if (!type)
        return;
    if (c->menunggu) {
        if (g_str_equal(type, "daftar"))
            handle_daftar(c, o);
        return;
    }
    if (g_str_equal(type, "ping")) {
        JsonBuilder *b = json_builder_new();
        json_builder_begin_object(b);
        json_builder_set_member_name(b, "type");
        json_builder_add_string_value(b, "pong");
        json_builder_set_member_name(b, "t");
        json_builder_add_double_value(b, CLAMP(json_object_get_double_member_with_default(o, "t", 0), 0.0, 1e15));
        json_builder_end_object(b);
        send_builder(c, b);
        g_object_unref(b);
        return;
    }
    if (app->client != c)
        return;

    if (g_str_equal(type, "answer")) {
        const char *sdp = json_object_get_string_member_with_default(o, "sdp", NULL);
        if (sdp && g_getenv("TSUNAGUPAD_DEBUG"))
            g_printerr("answer SDP:\n%s\n", sdp);
        if (sdp)
            share_on_answer(app, json_object_get_int_member_with_default(o, "n", 0), sdp);
    } else if (g_str_equal(type, "ice")) {
        const char *cand = json_object_get_string_member_with_default(o, "candidate", NULL);
        if (cand && *cand)
            share_on_ice(app, json_object_get_int_member_with_default(o, "n", 0),
                         json_object_get_int_member_with_default(o, "sdpMLineIndex", 0), cand);
    } else if (g_str_equal(type, "gambar")) {
        handle_gambar(c, o);
    } else if (g_str_equal(type, "tombol")) {
        handle_tombol(c, o);
    } else if (g_str_equal(type, "jendela") || g_str_equal(type, "jendela_pilih")) {
        handle_jendela(c, o, g_str_equal(type, "jendela_pilih"));
    } else if (g_str_equal(type, "contekan")) {
        save_contekan(o);
    } else if (g_str_equal(type, "contekan_versi")) {
        save_contekan_versi(o);
    } else if (g_str_equal(type, "gambar_minta")) {
        send_gambar(c, o);
    } else if (g_str_equal(type, "gambar_simpan")) {
        save_gambar(o);
    } else if (g_str_equal(type, "keyframe")) {
        share_keyframe(app);
    } else if (g_str_equal(type, "stats")) {
        char *fps = g_strdup_printf("%.0f", json_object_get_double_member_with_default(o, "fps", 0));
        char *delay = g_strdup_printf("%.0f", json_object_get_double_member_with_default(o, "delay", 0));
        tsunagu_event("stats", "fps", fps, "delay", delay, NULL);
        g_free(fps);
        g_free(delay);
    } else if (app->input) {
        /* Mode presentasi: klik mouse (mode sentuh) paling cepat tiap 300 ms. */
        if (c->presentasi && g_str_equal(type, "mouse") &&
            g_strcmp0(json_object_get_string_member_with_default(o, "e", ""), "down") == 0) {
            gint64 now = g_get_real_time() / 1000;
            if (now - c->klik_terakhir < 300)
                return;
            c->klik_terakhir = now;
        }
        input_handle(app->input, o);
        if (app->kabel)
            kabel_bangun(app->kabel);
    }
}

static void on_message(SoupWebsocketConnection *conn, gint type, GBytes *bytes, gpointer user_data)
{
    Client *c = user_data;
    /* Sambungan yang sudah ditutup dari sini masih bisa mengirim sampai ia menjawab penutupnya:
     * menebak kode akses berkali-kali, misalnya. */
    if (soup_websocket_connection_get_state(conn) != SOUP_WEBSOCKET_STATE_OPEN)
        return;
    gsize len;
    const guint8 *data = g_bytes_get_data(bytes, &len);
    JsonParser *parser = json_parser_new_immutable();
    c->diam = 0;

    if (!c->authed) {
        /* Sebelum lolos hanya satu pesan teks yang berarti: jawaban tantangan. */
        JsonObject *o = type == SOUP_WEBSOCKET_DATA_TEXT ? tsunagu_json(parser, (const char *) data, len) : NULL;
        if (o && g_strcmp0(json_object_get_string_member_with_default(o, "type", ""), "hello") == 0)
            handle_hello(c, o);
        else
            tutup_ws(conn, 4001, "auth");
    } else if (type == SOUP_WEBSOCKET_DATA_BINARY) {
        gsize n = 0;
        guint8 *isi = channel_open(&c->channel, data, len, &n);
        if (!isi) {
            /* Bingkai palsu, terulang, atau rusak: sambungan ini tidak lagi bisa dipercaya. */
            tsunagu_event("warning", "message", _("Pesan dari iPad gagal diverifikasi; sambungan ditutup"), NULL);
            tutup_ws(conn, 4002, "integrity");
        } else {
            /* Pesan JSON selalu diawali '{'; selain itu pesan biner (src/hp.h). */
            JsonObject *o = n && isi[0] == '{' ? tsunagu_json(parser, (const char *) isi, n) : NULL;
            if (o)
                handle_message(c, o);
            else if (c->masuk && c->hp)
                hp_jaringan_pesan(c->app->hp, c, isi, n);
            else if (c->masuk && n > 1 && isi[0] == 'F')
                berkas_pesan(berkas_klien(c), isi + 1, n - 1);
            else if (c->masuk && n > 1 && isi[0] == 'C')
                tsunagu_klip((const char *) isi + 1);
            memset(isi, 0, MIN(n, 4096));
            g_free(isi);
        }
    }
    /* Pesan teks setelah lolos diabaikan: semua pesan sah sudah terenkripsi. */
    g_object_unref(parser);
}

static void on_closed(SoupWebsocketConnection *conn, gpointer user_data)
{
    Client *c = user_data;
    if (c->app->client == c)
        drop_active(c->app);
    if (c->hp && c->app->hp)
        hp_jaringan_putus(c->app->hp, c);
    client_free(c);
}

/* Ukuran terbesar satu pesan dari sana. libsoup 3.8 menambahkan batas kedua untuk pesan yang
 * dipecah-pecah, bawaannya 128 KB: gambar utuh dari HP yang lebih besar memutus sambungannya. */
void server_batas_pesan(SoupWebsocketConnection *conn, guint64 byte)
{
    soup_websocket_connection_set_max_incoming_payload_size(conn, byte);
    if (g_object_class_find_property(G_OBJECT_GET_CLASS(conn), "max-total-message-size"))
        g_object_set(conn, "max-total-message-size", byte, NULL);
}

/* ---------- sambungan gambar untuk jalur kabel ---------- */

static void on_kabel_pesan(SoupWebsocketConnection *conn, gint type, GBytes *bytes, gpointer user_data)
{
    Client *c = user_data;
    gsize len;
    const char *d = g_bytes_get_data(bytes, &len);
    char angka[16];
    if (type != SOUP_WEBSOCKET_DATA_TEXT || len < 2 || len >= sizeof angka || d[0] != 'a' || !c->app->kabel)
        return;
    memcpy(angka, d + 1, len - 1);
    angka[len - 1] = '\0';
    kabel_ack(c->app->kabel, (guint32) g_ascii_strtoull(angka, NULL, 10));
}

static void on_kabel_tutup(SoupWebsocketConnection *conn, gpointer user_data)
{
    /* Gambar putus berarti halaman harus menyambung ulang seluruhnya. */
    Client *c = user_data;
    kabel_lepas(c);
    tutup_ws(c->conn, 4006, "kabel");
}

static void kabel_handler(SoupServer *server, SoupServerMessage *msg, const char *path,
                          SoupWebsocketConnection *conn, gpointer user_data)
{
    App *app = user_data;
    Client *c = app->client;
    const char *tiket = g_uri_get_query(soup_server_message_get_uri(msg));
    if (!client_allowed(app, msg) || !origin_ok(msg) || !c || !c->kabel || c->kabel_conn || !*c->tiket ||
        !tiket || strlen(tiket) != 32 || !equal_time((const guint8 *) tiket, (const guint8 *) c->tiket, 32)) {
        tutup_ws(conn, 4003, "forbidden");
        return;
    }
    memset(c->tiket, 0, sizeof c->tiket);
    c->kabel_conn = g_object_ref(conn);
    GSocket *sock = soup_server_message_get_socket(msg);
    if (sock)
        g_socket_set_option(sock, IPPROTO_TCP, TCP_NODELAY, 1, NULL);
    server_batas_pesan(conn, 1024);
    soup_websocket_connection_set_keepalive_interval(conn, 5);
    g_signal_connect(conn, "message", G_CALLBACK(on_kabel_pesan), c);
    g_signal_connect(conn, "closed", G_CALLBACK(on_kabel_tutup), c);
    mulai_aliran(c);
}

/* Halaman penampil layar HP di jendela laptop ini sendiri. */
/* Benar bila yang menyambung halaman yang dibuka program ini di komputer ini sendiri. */
static gboolean halaman_sendiri(SoupServerMessage *msg)
{
    GSocket *sock = soup_server_message_get_socket(msg);
    if (sock)
        g_socket_set_option(sock, IPPROTO_TCP, TCP_NODELAY, 1, NULL);
    return dari_mesin_ini(msg) && origin_ok(msg) && host_alamat_ip(msg);
}

static void lihat_handler(SoupServer *server, SoupServerMessage *msg, const char *path,
                          SoupWebsocketConnection *conn, gpointer user_data)
{
    App *app = user_data;
    if (app->hp && halaman_sendiri(msg) && hp_kode_penonton(app->hp, g_uri_get_query(soup_server_message_get_uri(msg))))
        hp_penonton(app->hp, conn);
    else
        tutup_ws(conn, 4003, "forbidden");
}

static void tinjau_handler(SoupServer *server, SoupServerMessage *msg, const char *path,
                           SoupWebsocketConnection *conn, gpointer user_data)
{
    if (halaman_sendiri(msg) && tinjau_kode_halaman(g_uri_get_query(soup_server_message_get_uri(msg))))
        tinjau_halaman(conn);
    else
        tutup_ws(conn, 4003, "forbidden");
}

static void ipad_handler(SoupServer *server, SoupServerMessage *msg, const char *path,
                         SoupWebsocketConnection *conn, gpointer user_data)
{
    App *app = user_data;
    if (app->ipad && halaman_sendiri(msg) && ipad_kode_halaman(app->ipad, g_uri_get_query(soup_server_message_get_uri(msg))))
        ipad_halaman(app->ipad, conn);
    else
        tutup_ws(conn, 4003, "forbidden");
}

/* Perangkat yang hilang begitu saja (Wi-Fi mati, dibawa pergi, baterai habis) tidak pernah
 * menutup sambungannya, dan TCP baru menyerah sesudah belasan menit. Yang dihitung denyut
 * yang tidak dibalas, bukan jam, supaya laptop yang baru bangun dari tidur tidak keliru. */
#define DENYUT_DETIK 5
#define DENYUT_BATAS 4

static void on_pong(SoupWebsocketConnection *conn, GBytes *isi, gpointer user_data)
{
    ((Client *) user_data)->diam = 0;
}

static gboolean periksa_hidup(gpointer user_data)
{
    Client *c = user_data;
    if (++c->diam < DENYUT_BATAS)
        return G_SOURCE_CONTINUE;
    c->hidup_timer = 0;
    /* Pesan penutup tidak akan sampai, jadi tidak ditunggu; soketnya ikut ditutup. */
    on_closed(c->conn, c);
    return G_SOURCE_REMOVE;
}

static gboolean auth_expired(gpointer user_data)
{
    Client *c = user_data;
    c->auth_timeout = 0;
    tutup_ws(c->conn, 4001, "timeout");
    return G_SOURCE_REMOVE;
}

static void ws_handler(SoupServer *server, SoupServerMessage *msg, const char *path,
                       SoupWebsocketConnection *conn, gpointer user_data)
{
    App *app = user_data;
    Client *c = g_new0(Client, 1);
    c->app = app;
    c->conn = g_object_ref(conn);
    /* Kosong bila yang menyambung sudah pergi sebelum sempat dilayani. */
    const char *alamat = soup_server_message_get_remote_host(msg);
    c->addr = g_strdup(alamat ? alamat : "?");

    g_signal_connect(conn, "message", G_CALLBACK(on_message), c);
    g_signal_connect(conn, "closed", G_CALLBACK(on_closed), c);

    if (!client_allowed(app, msg) || !origin_ok(msg)) {
        tsunagu_event("client", "state", "rejected", "addr", c->addr, NULL);
        tutup_ws(conn, 4003, "forbidden");
        return;
    }
    if (auth_locked(c->addr)) {
        reject(c, _("Terlalu banyak percobaan kode akses. Tunggu satu menit."), 4004, "locked");
        return;
    }
    if (!secure_random(c->server_nonce, sizeof c->server_nonce)) {
        tutup_ws(conn, 1011, "random");
        return;
    }

    /* Matikan algoritma Nagle: event Pencil harus langsung terkirim. */
    GSocket *sock = soup_server_message_get_socket(msg);
    if (sock)
        g_socket_set_option(sock, IPPROTO_TCP, TCP_NODELAY, 1, NULL);

    server_batas_pesan(conn, MAX_MESSAGE);
    soup_websocket_connection_set_keepalive_interval(conn, DENYUT_DETIK);
    g_signal_connect(conn, "pong", G_CALLBACK(on_pong), c);
    c->hidup_timer = g_timeout_add_seconds(DENYUT_DETIK, periksa_hidup, c);
    c->auth_timeout = g_timeout_add_seconds(15, auth_expired, c);

    char *nonce = g_base64_encode(c->server_nonce, sizeof c->server_nonce);
    c->usb = lewat_usb(app, msg);
    c->jalur = c->usb ? "usb" : jalur_dari(msg);
    c->bisa_kabel = !app->no_cable && (c->usb || dari_mesin_ini(msg));
    char *challenge = g_strdup_printf("{\"type\":\"challenge\",\"v\":2,\"nonce\":\"%s\"%s}", nonce,
                                      c->bisa_kabel ? ",\"kabel\":true" : "");
    send_text_plain(c, challenge);
    g_free(challenge);
    g_free(nonce);
}

static Cari *pencari;

gboolean server_start(App *app, GError **error)
{
    penerima_berkas = g_ptr_array_new();
    app->server = soup_server_new("server-header", "Tsunagu-Pad", NULL);
    /* Isi pesan sudah terenkripsi atau JPEG: memampatkannya hanya membuang tenaga. */
    soup_server_remove_websocket_extension(app->server, SOUP_TYPE_WEBSOCKET_EXTENSION_DEFLATE);
    soup_server_add_websocket_handler(app->server, "/ws", NULL, NULL, ws_handler, app, NULL);
    soup_server_add_websocket_handler(app->server, "/aliran", NULL, NULL, kabel_handler, app, NULL);
    soup_server_add_websocket_handler(app->server, "/lihat", NULL, NULL, lihat_handler, app, NULL);
    soup_server_add_websocket_handler(app->server, "/tahanan", NULL, NULL, tinjau_handler, app, NULL);
    soup_server_add_websocket_handler(app->server, "/kendali", NULL, NULL, ipad_handler, app, NULL);
    soup_server_add_handler(app->server, NULL, http_handler, app, NULL);
    izin_mulai(app);
    gboolean ok = soup_server_listen_all(app->server, app->port, 0, error);
    /* Mode terima boleh berdampingan dengan mode berbagi yang dinyalakan dari terminal. */
    for (guint i = 0; !ok && app->hp && i < 4; i++)
        if (soup_server_listen_all(app->server, app->port + 10 + i, 0, NULL)) {
            app->port += 10 + i;
            g_clear_error(error);
            ok = TRUE;
        }
    if (ok) {
        pencari = cari_new(app);
    } else if (g_error_matches(*error, G_IO_ERROR, G_IO_ERROR_ADDRESS_IN_USE)) {
        g_clear_error(error);
        g_set_error(error, G_IO_ERROR, G_IO_ERROR_ADDRESS_IN_USE,
                    _("Port %u sedang dipakai program lain. Tutup program itu, lalu nyalakan lagi."), app->port);
    } else if (g_error_matches(*error, G_IO_ERROR, G_IO_ERROR_PERMISSION_DENIED)) {
        g_clear_error(error);
        g_set_error(error, G_IO_ERROR, G_IO_ERROR_PERMISSION_DENIED,
#ifdef G_OS_WIN32
                    /* Kelompok port yang dipesan Hyper-V, WSL, atau Docker; dipilih lagi setiap komputer menyala. */
                    _("Port %u sedang dipesan Windows. Nyalakan ulang komputer, lalu coba lagi."), app->port);
#else
                    _("Port %u hanya boleh dipakai administrator. Pilih port 1024 ke atas."), app->port);
#endif
    }
    return ok;
}

void server_stop(App *app)
{
    if (!app->server)
        return;
    if (app->client) {
        Client *c = app->client;
        drop_active(app);
        tutup_ws(c->conn, 1001, "server stop");
    }
    soup_server_disconnect(app->server);
    g_clear_object(&app->server);
    g_clear_pointer(&pencari, cari_free);
    izin_berhenti();
}
