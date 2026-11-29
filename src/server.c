/* Web server kecil: menyajikan halaman iPad dan kanal WebSocket
 * (signaling WebRTC + event sentuh/Pencil/keyboard).
 * SPDX-License-Identifier: MIT
 */
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <string.h>

#include "tsunagupad.h"

struct _Client {
    App *app;
    SoupWebsocketConnection *conn;
    char *addr;
    gboolean authed;
    gboolean presentasi;    /* mode presentasi: tanpa video, hanya tombol slide */
    gboolean punya_jam;     /* selisih jam HP dan laptop sudah diketahui */
    gint64 beda_jam;        /* jam laptop - jam HP (ms), diukur saat hello */
    guint auth_timeout;
};

/* ---------- contekan presentasi, dicadangkan di laptop ----------
 * Disimpan di ~/.config/tsunagupad/contekan.txt (+ contekan.waktu, milidetik)
 * supaya contekan tetap ada walau alamat laptop berganti (hotspot lain berarti
 * origin lain, dan localStorage HP tidak ikut). */

#define CONTEKAN_MAKS (1024 * 1024)

/* Harus sama dengan VERSI di web/presentasi.js; halaman yang berbeda memuat ulang sendiri. */
#define VERSI_WEB_PRESENTASI "presentasi-13"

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
    };
    for (guint i = 0; i < G_N_ELEMENTS(types); i++)
        if (g_str_has_suffix(path, types[i].ext))
            return types[i].type;
    return "application/octet-stream";
}

static void http_handler(SoupServer *server, SoupServerMessage *msg, const char *path,
                         GHashTable *query, gpointer user_data)
{
    App *app = user_data;
    const char *method = soup_server_message_get_method(msg);

    if (g_strcmp0(method, "GET") != 0 && g_strcmp0(method, "HEAD") != 0) {
        soup_server_message_set_status(msg, SOUP_STATUS_METHOD_NOT_ALLOWED, NULL);
        return;
    }
    if (g_strcmp0(path, "/") == 0)
        path = "/index.html";
    if (strstr(path, "..")) {
        soup_server_message_set_status(msg, SOUP_STATUS_FORBIDDEN, NULL);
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
    gboolean found = g_file_get_contents(file, &data, &len, NULL);
    g_free(file);
    if (!found) {
        soup_server_message_set_status(msg, SOUP_STATUS_NOT_FOUND, NULL);
        return;
    }

    SoupMessageHeaders *h = soup_server_message_get_response_headers(msg);
    soup_message_headers_replace(h, "Cache-Control", "no-cache");
    soup_server_message_set_response(msg, content_type(path), SOUP_MEMORY_TAKE, data, len);
    soup_server_message_set_status(msg, SOUP_STATUS_OK, NULL);
}

static void send_builder(Client *c, JsonBuilder *b)
{
    if (soup_websocket_connection_get_state(c->conn) != SOUP_WEBSOCKET_STATE_OPEN)
        return;
    JsonNode *root = json_builder_get_root(b);
    char *text = json_to_string(root, FALSE);
    soup_websocket_connection_send_text(c->conn, text);
    g_free(text);
    json_node_unref(root);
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

/* Lepas klien aktif: hentikan stream dan lepaskan tombol yang masih ditekan. */
static void drop_active(App *app)
{
    Client *c = app->client;
    if (!c)
        return;
    app->client = NULL;
    idle_inhibit_set(FALSE);
    share_stop(app);
    input_release_all(app->input);
    tsunagu_event("client", "state", "disconnected", "addr", c->addr, NULL);
}

static void client_free(Client *c)
{
    if (c->auth_timeout)
        g_source_remove(c->auth_timeout);
    g_signal_handlers_disconnect_by_data(c->conn, c);
    g_object_unref(c->conn);
    g_free(c->addr);
    g_free(c);
}

static gboolean token_ok(const char *given, const char *expected)
{
    gsize a = strlen(given), b = strlen(expected);
    guint8 diff = a != b;
    for (gsize i = 0; i < a && i < b; i++)
        diff |= given[i] ^ expected[i];
    return diff == 0;
}

static void send_contekan(Client *c)
{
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
    g_ascii_dtostr(waktu, sizeof waktu, json_object_get_double_member_with_default(o, "t", 0));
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
    gint64 t = (gint64) json_object_get_double_member_with_default(o, "t", 0);
    gint64 umur = now - (t + c->beda_jam);
    JsonArray *arr = json_object_has_member(o, "kode") ? json_object_get_array_member(o, "kode") : NULL;
    const char *target = json_object_get_string_member_with_default(o, "target", NULL);
    const char *hasil;

    if (json_object_get_boolean_member_with_default(o, "urut", FALSE))
        hasil = "usang";    /* halaman lama yang mengetik nomor slide; di Canva angka menyalakan timer */
    else if (!c->punya_jam || umur > TOMBOL_BASI_MS)
        hasil = "basi";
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
            tsunagu_event("fokus", "target", target, NULL);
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

    int sx = app->rx, sy = app->ry, sw = app->rw, sh = app->rh;
    if (app->portal)
        portal_geometry(app->portal, &sx, &sy, &sw, &sh);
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
    tsunagu_event("gambar", "aksi", aksi, "x", x, "y", y, "warna", warna, "tebal", tebal, NULL);
}

static void handle_hello(Client *c, JsonObject *o)
{
    App *app = c->app;
    const char *token = json_object_get_string_member_with_default(o, "token", "");
    const char *mode = json_object_get_string_member_with_default(o, "mode", "");

    if (!token || !token_ok(token, app->token)) {
        send_simple(c, "error", "message", "Kode akses salah. Scan ulang QR dari panel Tsunagu-Pad.");
        tsunagu_event("client", "state", "rejected", "addr", c->addr, NULL);
        soup_websocket_connection_close(c->conn, 4001, "token");
        return;
    }

    c->authed = TRUE;
    c->presentasi = g_strcmp0(mode, "presentasi") == 0;
    if (json_object_has_member(o, "jam")) {
        c->beda_jam = g_get_real_time() / 1000 - (gint64) json_object_get_double_member_with_default(o, "jam", 0);
        c->punya_jam = TRUE;
    }
    if (c->auth_timeout) {
        g_source_remove(c->auth_timeout);
        c->auth_timeout = 0;
    }

    /* Hanya satu iPad sekaligus; yang baru menggantikan yang lama. */
    if (app->client) {
        Client *old = app->client;
        drop_active(app);
        send_simple(old, "error", "message", "Diambil alih perangkat lain.");
        soup_websocket_connection_close(old->conn, 4000, "replaced");
    }
    app->client = c;
    idle_inhibit_set(TRUE);
    tsunagu_event("client", "state", "connected", "addr", c->addr, NULL);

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
    json_builder_add_string_value(b, app->enc_name);
    json_builder_set_member_name(b, "input");
    json_builder_add_boolean_value(b, app->input != NULL);
    json_builder_set_member_name(b, "second");
    json_builder_add_boolean_value(b, app->virtmon != NULL);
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
        /* Tanpa video, kecuali HP meminta pratinjau layar laptop (gambar kecil di
         * atas contekan untuk mengecek slide yang sedang tampil). */
        if (!json_object_get_boolean_member_with_default(o, "pratinjau", FALSE))
            return;
    }

    GError *err = NULL;
    if (!share_start(app, &err)) {
        send_simple(c, "error", "message", err->message);
        tsunagu_event("error", "message", err->message, NULL);
        g_error_free(err);
    }
}

static void handle_message(Client *c, JsonObject *o)
{
    App *app = c->app;
    const char *type = json_object_get_string_member_with_default(o, "type", "");
    if (!type)
        return;

    if (!c->authed) {
        if (g_str_equal(type, "hello"))
            handle_hello(c, o);
        return;
    }
    if (app->client != c)
        return;

    if (g_str_equal(type, "answer")) {
        const char *sdp = json_object_get_string_member_with_default(o, "sdp", NULL);
        if (sdp && g_getenv("TSUNAGUPAD_DEBUG"))
            g_printerr("answer SDP:\n%s\n", sdp);
        if (sdp)
            share_on_answer(app, sdp);
    } else if (g_str_equal(type, "ice")) {
        const char *cand = json_object_get_string_member_with_default(o, "candidate", NULL);
        if (cand && *cand)
            share_on_ice(app, json_object_get_int_member_with_default(o, "sdpMLineIndex", 0), cand);
    } else if (g_str_equal(type, "gambar")) {
        handle_gambar(c, o);
    } else if (g_str_equal(type, "tombol")) {
        handle_tombol(c, o);
    } else if (g_str_equal(type, "contekan")) {
        save_contekan(o);
    } else if (g_str_equal(type, "keyframe")) {
        share_keyframe(app);
    } else if (g_str_equal(type, "ping")) {
        JsonBuilder *b = json_builder_new();
        json_builder_begin_object(b);
        json_builder_set_member_name(b, "type");
        json_builder_add_string_value(b, "pong");
        json_builder_set_member_name(b, "t");
        json_builder_add_double_value(b, json_object_get_double_member_with_default(o, "t", 0));
        json_builder_end_object(b);
        send_builder(c, b);
        g_object_unref(b);
    } else if (g_str_equal(type, "stats")) {
        char *fps = g_strdup_printf("%.0f", json_object_get_double_member_with_default(o, "fps", 0));
        char *delay = g_strdup_printf("%.0f", json_object_get_double_member_with_default(o, "delay", 0));
        tsunagu_event("stats", "fps", fps, "delay", delay, NULL);
        g_free(fps);
        g_free(delay);
    } else if (app->input) {
        input_handle(app->input, o);
    }
}

static void on_message(SoupWebsocketConnection *conn, gint type, GBytes *bytes, gpointer user_data)
{
    if (type != SOUP_WEBSOCKET_DATA_TEXT)
        return;

    gsize len;
    const char *data = g_bytes_get_data(bytes, &len);
    JsonParser *parser = json_parser_new_immutable();
    if (json_parser_load_from_data(parser, data, len, NULL)) {
        JsonNode *root = json_parser_get_root(parser);
        if (root && JSON_NODE_HOLDS_OBJECT(root))
            handle_message(user_data, json_node_get_object(root));
    }
    g_object_unref(parser);
}

static void on_closed(SoupWebsocketConnection *conn, gpointer user_data)
{
    Client *c = user_data;
    if (c->app->client == c)
        drop_active(c->app);
    client_free(c);
}

static gboolean auth_expired(gpointer user_data)
{
    Client *c = user_data;
    c->auth_timeout = 0;
    soup_websocket_connection_close(c->conn, 4001, "timeout");
    return G_SOURCE_REMOVE;
}

static void ws_handler(SoupServer *server, SoupServerMessage *msg, const char *path,
                       SoupWebsocketConnection *conn, gpointer user_data)
{
    Client *c = g_new0(Client, 1);
    c->app = user_data;
    c->conn = g_object_ref(conn);
    c->addr = g_strdup(soup_server_message_get_remote_host(msg));

    /* Matikan algoritma Nagle: event Pencil harus langsung terkirim. */
    GSocket *sock = soup_server_message_get_socket(msg);
    if (sock)
        g_socket_set_option(sock, IPPROTO_TCP, TCP_NODELAY, 1, NULL);

    soup_websocket_connection_set_keepalive_interval(conn, 5);
    g_signal_connect(conn, "message", G_CALLBACK(on_message), c);
    g_signal_connect(conn, "closed", G_CALLBACK(on_closed), c);
    c->auth_timeout = g_timeout_add_seconds(15, auth_expired, c);
}

gboolean server_start(App *app, GError **error)
{
    app->server = soup_server_new("server-header", "Tsunagu-Pad", NULL);
    soup_server_add_websocket_handler(app->server, "/ws", NULL, NULL, ws_handler, app, NULL);
    soup_server_add_handler(app->server, NULL, http_handler, app, NULL);
    return soup_server_listen_all(app->server, app->port, 0, error);
}

void server_stop(App *app)
{
    if (!app->server)
        return;
    if (app->client) {
        Client *c = app->client;
        drop_active(app);
        soup_websocket_connection_close(c->conn, 1001, "server stop");
    }
    soup_server_disconnect(app->server);
    g_clear_object(&app->server);
}
