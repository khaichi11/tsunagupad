/* Berkas lewat protokol terbuka LocalSend (https://github.com/localsend/protocol),
 * sehingga iPad, iPhone, HP, dan komputer lain bisa mengirim dari menu Bagikan
 * seperti AirDrop atau Quick Share. Keduanya sendiri tertutup: Apple dan Google
 * tidak menyediakan cara resmi untuk memakainya dari Linux.
 *
 *   UDP 224.0.0.167:53317   saling mengumumkan nama
 *   HTTPS port 53317        tawaran berkas, lalu isinya
 *
 * Tiap perangkat dikenali dari sidik sertifikatnya. Tawaran pertama dari sebuah
 * perangkat selalu ditanyakan; sesudah diterima, perangkat itu tidak ditanyakan lagi
 * sampai "Lupakan perangkat". Berkas hanya disimpan, tidak pernah dibuka sendiri.
 * SPDX-License-Identifier: MIT
 */
#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#include <mstcpip.h>
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <sys/socket.h>
#endif

#include <gio/gio.h>
#include <glib/gstdio.h>
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <openssl/x509.h>
#include <string.h>

#include "berkas.h"
#include "crypto.h"
#include "localsend.h"

#define GRUP "224.0.0.167"
#define PORT 53317
#define API "/api/localsend/v2/"
#define VERSI "2.1"
#define MAKS_JSON (8 * 1024 * 1024)
#define MAKS_BERKAS 5000
#define SIDIK_TAMU "tsunagu-sidik"
#define BATAS_JAWAB 60              /* detik menunggu jawaban pengguna */
#define BATAS_DIAM (90 * G_USEC_PER_SEC)
#define JENDELA (1024 * 1024)       /* pengirim paling jauh sekian byte di depan disk */
#define SEGAR (120 * G_USEC_PER_SEC)  /* perangkat yang terakhir terlihat lebih lama dari ini dianggap pergi */

typedef struct {
    char *alias, *sidik, *ip;
    guint16 port;
    gboolean https;
    gint64 terlihat, dibalas;
} Perangkat;

typedef struct {
    char *nama, *token, *sha256;
    guint64 ukuran;
    gboolean selesai;
} Item;

/* Satu tawaran masuk; dipegang tabel dan setiap unggahan yang sedang jalan. */
typedef struct {
    Localsend *l;
    char id[33];
    char *ip, *alias, *sidik, *teks;
    GHashTable *item;               /* fileId -> Item */
    SoupServerMessage *menunggu;    /* permintaan yang ditahan sampai pengguna menjawab */
    gulong putus_id;
    guint timer, sisa;              /* detik sampai pertanyaannya dianggap ditolak */
    guint jalan;
    gboolean mati;
    gint64 terakhir;
} Sesi;

/* Satu berkas yang sedang masuk; dipegang permintaannya dan penulisnya. */
typedef struct {
    gint ref;
    Sesi *s;
    Item *it;
    SoupServerMessage *m;           /* NULL: pengirimnya sudah pergi */
    Penulis *p;                     /* NULL: tidak ada lagi yang perlu ditulis */
    guint64 masuk, tertulis;
    gboolean ditahan;
    guint status;                   /* hasil penulisnya; 0: belum selesai */
} Unggah;

typedef struct {
    Localsend *l;
    GPtrArray *path;
    Perangkat *ke;
    char *sesi;
    JsonObject *token;
    guint i;
} Kiriman;

struct _Localsend {
    App *app;
    char *alias, *sidik;
    GTlsCertificate *cert;
    SoupServer *server;
    SoupSession *klien;
    guint16 port;
    GSocket *udp;
    GSource *udp_src;
    guint timer;
    GHashTable *alamat;             /* alamat IPv4 lokal yang sudah ikut grup */
    GHashTable *perangkat;          /* sidik -> Perangkat */
    Sesi *sesi;
    GPtrArray *antre;               /* path yang menunggu dikirim */
    guint antre_timer;
    Kiriman *kirim;
    Perangkat *calon;               /* belum dikenal: menunggu pengguna memastikan itu miliknya */
    char calon_id[33];
    guint calon_timer;
    GCancellable *batal;
};

/* ---------- perangkat yang pernah diterima ---------- */

static char *config_path(const char *nama)
{
    char *dir = g_build_filename(g_get_user_config_dir(), "tsunagupad", NULL);
    g_mkdir_with_parents(dir, 0700);
    char *p = g_build_filename(dir, nama, NULL);
    g_free(dir);
    return p;
}

static JsonObject *tepercaya_muat(void)
{
    char *path = config_path("localsend.json");
    JsonParser *p = json_parser_new();
    JsonObject *o = NULL;
    if (json_parser_load_from_file(p, path, NULL)) {
        JsonNode *r = json_parser_get_root(p);
        if (r && JSON_NODE_HOLDS_OBJECT(r))
            o = json_object_ref(json_node_get_object(r));
    }
    g_object_unref(p);
    g_free(path);
    return o ? o : json_object_new();
}

static gboolean dipercaya(const char *sidik)
{
    if (!sidik)
        return FALSE;
    JsonObject *o = tepercaya_muat();
    gboolean ya = json_object_has_member(o, sidik);
    json_object_unref(o);
    return ya;
}

static void percayai(const char *sidik, const char *alias)
{
    JsonObject *o = tepercaya_muat();
    json_object_set_string_member(o, sidik, alias);
    JsonNode *n = json_node_new(JSON_NODE_OBJECT);
    json_node_take_object(n, o);
    char *t = json_to_string(n, TRUE);
    char *path = config_path("localsend.json");
    g_file_set_contents_full(path, t, -1, G_FILE_SET_CONTENTS_CONSISTENT, 0600, NULL);
    g_free(path);
    g_free(t);
    json_node_unref(n);
}

void localsend_lupakan(void)
{
    char *path = config_path("localsend.json");
    g_unlink(path);
    g_free(path);
}

/* ---------- sertifikat ---------- */

static char *sidik_sertifikat(GTlsCertificate *c)
{
    if (!c)
        return NULL;
    GByteArray *der = NULL;
    g_object_get(c, "certificate", &der, NULL);
    if (!der)
        return NULL;
    char *h = g_compute_checksum_for_data(G_CHECKSUM_SHA256, der->data, der->len);
    char *besar = g_ascii_strup(h, -1);
    g_free(h);
    g_byte_array_unref(der);
    return besar;
}

/* Sertifikat bertanda tangan sendiri, sama seperti yang dibuat aplikasi LocalSend. */
static char *buat_pem(void)
{
    char *hasil = NULL;
    EVP_PKEY *k = EVP_RSA_gen(2048);
    X509 *x = X509_new();
    BIO *b = BIO_new(BIO_s_mem());
    guint8 seri[8];
    if (!k || !x || !b || !secure_random(seri, sizeof seri))
        goto akhir;
    guint64 nomor = 0;
    memcpy(&nomor, seri, 8);
    ASN1_INTEGER_set_uint64(X509_get_serialNumber(x), nomor >> 1);
    X509_set_version(x, X509_VERSION_3);
    /* Jam laptop dan HP bisa berbeda; mulai berlakunya dibuat jauh ke belakang. */
    X509_gmtime_adj(X509_getm_notBefore(x), -365L * 86400);
    X509_time_adj_ex(X509_getm_notAfter(x), 365 * 30, 0, NULL);
    X509_NAME *n = X509_NAME_new();
    X509_NAME_add_entry_by_txt(n, "CN", MBSTRING_ASC, (const unsigned char *) "Tsunagu-Pad", -1, -1, 0);
    X509_set_subject_name(x, n);
    X509_set_issuer_name(x, n);
    X509_NAME_free(n);
    X509_set_pubkey(x, k);
    if (!X509_sign(x, k, EVP_sha256()) || !PEM_write_bio_PKCS8PrivateKey(b, k, NULL, NULL, 0, NULL, NULL) ||
        !PEM_write_bio_X509(b, x))
        goto akhir;
    char *d;
    long len = BIO_get_mem_data(b, &d);
    hasil = g_strndup(d, len);
akhir:
    BIO_free(b);
    X509_free(x);
    EVP_PKEY_free(k);
    return hasil;
}

static GTlsCertificate *sertifikat(GError **error)
{
    char *path = config_path("localsend.pem"), *pem = NULL;
    GTlsCertificate *c = NULL;
    if (g_file_get_contents(path, &pem, NULL, NULL))
        c = g_tls_certificate_new_from_pem(pem, -1, NULL);
    if (!c) {
        g_free(pem);
        pem = buat_pem();
        if (!pem)
            g_set_error_literal(error, G_IO_ERROR, G_IO_ERROR_FAILED, "Sertifikat tidak bisa dibuat");
        else if ((c = g_tls_certificate_new_from_pem(pem, -1, error)))
            g_file_set_contents_full(path, pem, -1, G_FILE_SET_CONTENTS_CONSISTENT, 0600, NULL);
    }
    g_free(pem);
    g_free(path);
    return c;
}

/* ---------- perkenalan ---------- */

static JsonObject *info_kita(Localsend *l, gboolean lengkap)
{
    JsonObject *o = json_object_new();
    json_object_set_string_member(o, "alias", l->alias);
    json_object_set_string_member(o, "version", VERSI);
#ifdef G_OS_WIN32
    json_object_set_string_member(o, "deviceModel", "Windows");
#else
    json_object_set_string_member(o, "deviceModel", "Ubuntu");
#endif
    json_object_set_string_member(o, "deviceType", "desktop");
    json_object_set_string_member(o, "fingerprint", l->sidik);
    json_object_set_boolean_member(o, "download", FALSE);
    if (lengkap) {
        json_object_set_int_member(o, "port", l->port);
        json_object_set_string_member(o, "protocol", "https");
    }
    return o;
}

static char *objek_teks(JsonObject *o)      /* mengambil alih o */
{
    JsonNode *n = json_node_new(JSON_NODE_OBJECT);
    json_node_take_object(n, o);
    char *t = json_to_string(n, FALSE);
    json_node_unref(n);
    return t;
}

static void perangkat_free(gpointer data)
{
    Perangkat *p = data;
    if (!p)
        return;
    g_free(p->alias);
    g_free(p->sidik);
    g_free(p->ip);
    g_free(p);
}

static char *nama_rapi(const char *s)
{
    char *t = g_utf8_make_valid(s && *s ? s : "Perangkat", -1);
    if (g_utf8_strlen(t, -1) > 60)
        *g_utf8_offset_to_pointer(t, 60) = '\0';
    for (char *p = t; *p; p++)
        if ((guchar) *p < 0x20 || *p == 0x7f)
            *p = ' ';
    return t;
}

static char *ip_dari(GSocketAddress *sa)
{
    if (!G_IS_INET_SOCKET_ADDRESS(sa) || !server_alamat_lokal(sa))
        return NULL;
    char *s = g_inet_address_to_string(g_inet_socket_address_get_address(G_INET_SOCKET_ADDRESS(sa)));
    if (g_str_has_prefix(s, "::ffff:"))
        memmove(s, s + 7, strlen(s + 7) + 1);
    return s;
}

static const char *teks_dari(JsonObject *o, const char *kunci)
{
    JsonNode *n = json_object_get_member(o, kunci);
    return n && JSON_NODE_HOLDS_VALUE(n) && json_node_get_value_type(n) == G_TYPE_STRING ? json_node_get_string(n) : NULL;
}

/* Mencatat perangkat yang memperkenalkan diri. */
static Perangkat *catat(Localsend *l, JsonObject *o, const char *ip)
{
    const char *sidik = teks_dari(o, "fingerprint"), *proto = teks_dari(o, "protocol");
    gint64 port = json_object_get_int_member_with_default(o, "port", PORT);
    if (!sidik || !*sidik || strlen(sidik) > 256 || port < 1 || port > 65535 || g_ascii_strcasecmp(sidik, l->sidik) == 0)
        return NULL;
    gboolean https = g_strcmp0(proto, "http") != 0;
    char *kunci = g_ascii_strup(sidik, -1);
    Perangkat *p = g_hash_table_lookup(l->perangkat, kunci);
    if (p && p->https && !https) {
        g_free(kunci);              /* sidiknya milik perangkat lain: tanpa sertifikat siapa pun bisa mengakuinya */
        return NULL;
    }
    if (!p) {
        if (g_hash_table_size(l->perangkat) >= 64)
            g_hash_table_remove_all(l->perangkat);
        p = g_new0(Perangkat, 1);
        p->sidik = g_strdup(kunci);
        g_hash_table_insert(l->perangkat, g_strdup(kunci), p);
    }
    g_free(kunci);
    g_free(p->alias);
    g_free(p->ip);
    p->alias = nama_rapi(teks_dari(o, "alias"));
    p->ip = g_strdup(ip);
    p->port = (guint16) port;
    p->https = https;
    p->terlihat = g_get_monotonic_time();
    return p;
}

static void bebas(gpointer data, GClosure *c)
{
    g_free(data);
}

static gboolean cocok(SoupMessage *m, GTlsCertificate *c, GTlsCertificateFlags e, gpointer data)
{
    char *s = sidik_sertifikat(c);
    gboolean ya = s && g_ascii_strcasecmp(s, data) == 0;
    g_free(s);
    return ya;
}

/* Permintaan ke perangkat lain; sertifikatnya harus persis yang diumumkannya. */
static SoupMessage *pesan_baru(Localsend *l, const Perangkat *p, const char *jalur)
{
    char *url = g_strdup_printf("%s://%s:%u" API "%s", p->https ? "https" : "http", p->ip, p->port, jalur);
    SoupMessage *m = soup_message_new("POST", url);
    g_free(url);
    if (m && p->https) {
        soup_message_set_tls_client_certificate(m, l->cert);
        g_signal_connect_data(m, "accept-certificate", G_CALLBACK(cocok), g_strdup(p->sidik), bebas, 0);
    }
    return m;
}

static void isi_json(SoupMessage *m, JsonObject *o)
{
    char *t = objek_teks(o);
    GBytes *b = g_bytes_new_take(t, strlen(t));
    soup_message_set_request_body_from_bytes(m, "application/json", b);
    g_bytes_unref(b);
}

static void balasan_selesai(GObject *o, GAsyncResult *r, gpointer data)
{
    GBytes *b = soup_session_send_and_read_finish(SOUP_SESSION(o), r, NULL);
    if (b)
        g_bytes_unref(b);
}

static void balas(Localsend *l, Perangkat *p)
{
    gint64 kini = g_get_monotonic_time();
    if (p->dibalas && kini - p->dibalas < G_USEC_PER_SEC)
        return;
    p->dibalas = kini;
    SoupMessage *m = pesan_baru(l, p, "register");
    if (!m)
        return;
    isi_json(m, info_kita(l, TRUE));
    soup_session_send_and_read_async(l->klien, m, G_PRIORITY_DEFAULT, l->batal, balasan_selesai, NULL);
    g_object_unref(m);
}

static gboolean udp_masuk(GSocket *s, GIOCondition c, gpointer data)
{
    Localsend *l = data;
    char buf[8192];
    GSocketAddress *dari = NULL;
    gssize n = g_socket_receive_from(s, &dari, buf, sizeof buf, NULL, NULL);
    char *ip = dari ? ip_dari(dari) : NULL;
    if (n > 0 && ip) {
        JsonParser *p = json_parser_new_immutable();
        JsonObject *o = tsunagu_json(p, buf, (gsize) n);
        if (o) {
            Perangkat *d = catat(l, o, ip);
            if (d && (json_object_get_boolean_member_with_default(o, "announce", FALSE) ||
                      json_object_get_boolean_member_with_default(o, "announcement", FALSE)))
                balas(l, d);
        }
        g_object_unref(p);
    }
    g_free(ip);
    g_clear_object(&dari);
    return G_SOURCE_CONTINUE;
}

/* Mengumumkan diri di semua jaringan; hanya_baru: di jaringan yang baru muncul saja. */
static void umumkan(Localsend *l, gboolean hanya_baru)
{
    if (!l->udp)
        return;
    JsonObject *o = info_kita(l, TRUE);
    json_object_set_boolean_member(o, "announce", TRUE);
    char *t = objek_teks(o);
    GHashTable *kini = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, NULL);
    GPtrArray *alamat = tsunagu_alamat();
    int fd = g_socket_get_fd(l->udp);
    struct sockaddr_in ke = { .sin_family = AF_INET, .sin_port = htons(PORT) };
    ke.sin_addr.s_addr = inet_addr(GRUP);
    for (guint i = 0; i < alamat->len; i++) {
        const char *ip = alamat->pdata[i];
        gboolean baru = !g_hash_table_contains(l->alamat, ip);
        g_hash_table_add(kini, g_strdup(ip));
        struct in_addr lokal = { .s_addr = inet_addr(ip) };
        if (baru) {
            struct ip_mreq m = { .imr_multiaddr = ke.sin_addr, .imr_interface = lokal };
            setsockopt(fd, IPPROTO_IP, IP_ADD_MEMBERSHIP, (const char *) &m, sizeof m);
        }
        if (baru || !hanya_baru) {
            setsockopt(fd, IPPROTO_IP, IP_MULTICAST_IF, (const char *) &lokal, sizeof lokal);
            sendto(fd, t, strlen(t), 0, (struct sockaddr *) &ke, sizeof ke);
        }
    }
    g_ptr_array_unref(alamat);
    g_hash_table_destroy(l->alamat);
    l->alamat = kini;
    g_free(t);
}

static gboolean jaringan_dicek(gpointer data)
{
    umumkan(data, TRUE);
    return G_SOURCE_CONTINUE;
}

/* ---------- tawaran masuk ---------- */

static void item_free(gpointer data)
{
    Item *i = data;
    g_free(i->nama);
    g_free(i->token);
    g_free(i->sha256);
    g_free(i);
}

static void sesi_kosongkan(gpointer data)
{
    Sesi *s = data;
    g_hash_table_destroy(s->item);
    g_free(s->ip);
    g_free(s->alias);
    g_free(s->sidik);
    g_free(s->teks);
}

static void sesi_unref(Sesi *s)
{
    g_rc_box_release_full(s, sesi_kosongkan);
}

/* Menjawab permintaan yang ditahan. */
static void lepas_tahanan(Sesi *s, guint status)
{
    if (s->timer) {
        g_source_remove(s->timer);
        s->timer = 0;
    }
    SoupServerMessage *m = g_steal_pointer(&s->menunggu);
    if (!m)
        return;
    g_signal_handler_disconnect(m, s->putus_id);
    server_tanya_selesai(s->id);
    if (status) {
        soup_server_message_set_status(m, status, NULL);
        soup_server_message_unpause(m);
    }
    g_object_unref(m);
}

static void sesi_tutup(Sesi *s)
{
    if (s->mati)
        return;
    s->mati = TRUE;
    lepas_tahanan(s, SOUP_STATUS_FORBIDDEN);
    if (s->l->sesi == s)
        s->l->sesi = NULL;
    sesi_unref(s);
}

static void token_acak(char out[33])
{
    guint8 b[16];
    if (!secure_random(b, sizeof b))
        g_error("Angka acak tidak tersedia");
    for (guint i = 0; i < sizeof b; i++)
        g_snprintf(out + 2 * i, 3, "%02x", b[i]);
}

/* Isi jawaban 200 untuk tawaran yang diterima. */
static void jawab_terima(Sesi *s, SoupServerMessage *m)
{
    JsonObject *o = json_object_new(), *f = json_object_new();
    GHashTableIter it;
    gpointer k, v;
    g_hash_table_iter_init(&it, s->item);
    while (g_hash_table_iter_next(&it, &k, &v))
        json_object_set_string_member(f, k, ((Item *) v)->token);
    json_object_set_string_member(o, "sessionId", s->id);
    json_object_set_object_member(o, "files", f);
    char *t = objek_teks(o);
    soup_server_message_set_response(m, "application/json", SOUP_MEMORY_TAKE, t, strlen(t));
    soup_server_message_set_status(m, SOUP_STATUS_OK, NULL);
    s->terakhir = g_get_monotonic_time();
}

static void terima(Sesi *s, SoupServerMessage *m)
{
    if (s->teks) {                  /* pesan teks: cukup ke papan klip, tidak ada yang diunggah */
        tsunagu_klip(s->teks);
        soup_server_message_set_status(m, SOUP_STATUS_NO_CONTENT, NULL);
        /* libsoup menutup sambungan sesudah 204 tanpa memberitahukannya. */
        soup_message_headers_replace(soup_server_message_get_response_headers(m), "Connection", "close");
        return;
    }
    jawab_terima(s, m);
}

static void calon_dijawab(Localsend *l, gboolean ya);

void localsend_jawab(Localsend *l, const char *id, gboolean ya)
{
    if (l && l->calon && g_strcmp0(l->calon_id, id) == 0) {
        calon_dijawab(l, ya);
        return;
    }
    Sesi *s = l ? l->sesi : NULL;
    if (!s || !s->menunggu || g_strcmp0(s->id, id) != 0)
        return;
    if (!ya) {
        sesi_tutup(s);
        return;
    }
    if (s->sidik)
        percayai(s->sidik, s->alias);
    SoupServerMessage *m = g_object_ref(s->menunggu);
    lepas_tahanan(s, 0);
    terima(s, m);
    soup_server_message_unpause(m);
    g_object_unref(m);
    if (s->teks)
        sesi_tutup(s);
}

/* Pengirimnya sudah menutup sambungannya. libsoup tidak melihatnya selama permintaannya
 * ditahan, padahal begitulah aplikasi LocalSend membatalkan kiriman yang belum dijawab. */
static gboolean ditinggal(SoupServerMessage *m)
{
    GSocket *s = soup_server_message_get_socket(m);
    if (!s)
        return TRUE;
#ifdef G_OS_WIN32
    TCP_INFO_v0 info;
    DWORD versi = 0, n;
    return WSAIoctl(g_socket_get_fd(s), SIO_TCP_INFO, &versi, sizeof versi, &info, sizeof info, &n, NULL, NULL) == 0 &&
           info.State != TCPSTATE_ESTABLISHED;
#else
    struct tcp_info info;
    socklen_t n = sizeof info;
    return getsockopt(g_socket_get_fd(s), IPPROTO_TCP, TCP_INFO, &info, &n) == 0 && info.tcpi_state != TCP_ESTABLISHED;
#endif
}

static gboolean jawab_tunggu(gpointer data)
{
    Sesi *s = data;
    if (--s->sisa && !ditinggal(s->menunggu))
        return G_SOURCE_CONTINUE;
    s->timer = 0;
    sesi_tutup(s);
    return G_SOURCE_REMOVE;
}

static void penanya_pergi(SoupServerMessage *m, gpointer data)
{
    Sesi *s = data;
    lepas_tahanan(s, 0);
    sesi_tutup(s);
}

static JsonObject *isi_objek(SoupServerMessage *m, JsonParser *p)
{
    SoupMessageBody *b = soup_server_message_get_request_body(m);
    GBytes *d = soup_message_body_flatten(b);
    gsize n;
    const char *t = g_bytes_get_data(d, &n);
    JsonObject *o = tsunagu_json(p, t, n);
    g_bytes_unref(d);
    return o;
}

static JsonObject *anggota_objek(JsonObject *o, const char *kunci)
{
    JsonNode *n = o ? json_object_get_member(o, kunci) : NULL;
    return n && JSON_NODE_HOLDS_OBJECT(n) ? json_node_get_object(n) : NULL;
}

static void tawaran(Localsend *l, SoupServerMessage *m, const char *ip)
{
    JsonParser *p = json_parser_new_immutable();
    JsonObject *o = isi_objek(m, p), *info = anggota_objek(o, "info"), *files = anggota_objek(o, "files");
    if (!info || !files || !json_object_get_size(files) || json_object_get_size(files) > MAKS_BERKAS) {
        soup_server_message_set_status(m, SOUP_STATUS_BAD_REQUEST, NULL);
        g_object_unref(p);
        return;
    }
    if (l->sesi) {
        /* Perangkat yang sama memulai lagi: kirimannya yang tadi sudah ditinggalkan. */
        gboolean sama = g_strcmp0(l->sesi->ip, ip) == 0 && !l->sesi->jalan;
        if (!sama && (l->sesi->menunggu || l->sesi->jalan || g_get_monotonic_time() - l->sesi->terakhir < BATAS_DIAM)) {
            soup_server_message_set_status(m, SOUP_STATUS_CONFLICT, NULL);
            g_object_unref(p);
            return;
        }
        sesi_tutup(l->sesi);
    }

    Sesi *s = g_rc_box_new0(Sesi);
    s->l = l;
    token_acak(s->id);
    s->ip = g_strdup(ip);
    s->alias = nama_rapi(teks_dari(info, "alias"));
    GSocket *soket = soup_server_message_get_socket(m);
    s->sidik = soket ? g_strdup(g_object_get_data(G_OBJECT(soket), SIDIK_TAMU)) : NULL;
    s->item = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, item_free);
    s->terakhir = g_get_monotonic_time();

    guint64 total = 0;
    char *contoh = NULL;
    GList *kunci = json_object_get_members(files);
    for (GList *k = kunci; k; k = k->next) {
        JsonObject *f = anggota_objek(files, k->data);
        if (!f)
            continue;
        Item *it = g_new0(Item, 1);
        char acak[33];
        token_acak(acak);
        it->token = g_strdup(acak);
        it->nama = berkas_nama_aman(teks_dari(f, "fileName"));
        it->ukuran = (guint64) MAX(0, json_object_get_int_member_with_default(f, "size", 0));
        it->sha256 = g_strdup(teks_dari(f, "sha256"));
        total = MIN(total + it->ukuran, (guint64) G_MAXINT64);
        if (!contoh)
            contoh = g_strdup(it->nama);
        const char *jenis = teks_dari(f, "fileType"), *isi = teks_dari(f, "preview");
        if (json_object_get_size(files) == 1 && isi && *isi && jenis && g_str_has_prefix(jenis, "text"))
            s->teks = g_strdup(isi);
        g_hash_table_insert(s->item, g_strdup(k->data), it);
    }
    g_list_free(kunci);
    g_object_unref(p);

    guint n = g_hash_table_size(s->item);
    if (!n || !berkas_muat(total)) {
        if (n)
            tsunagu_event("berkas", "state", "gagal", "message", "Ruang penyimpanan laptop tidak cukup", "dari", s->alias, NULL);
        soup_server_message_set_status(m, n ? SOUP_STATUS_INTERNAL_SERVER_ERROR : SOUP_STATUS_BAD_REQUEST, NULL);
        sesi_unref(s);
    } else if (dipercaya(s->sidik)) {
        l->sesi = s;
        terima(s, m);
        if (s->teks)
            sesi_tutup(s);
    } else {
        l->sesi = s;
        s->menunggu = g_object_ref(m);
        s->putus_id = g_signal_connect(m, "disconnected", G_CALLBACK(penanya_pergi), s);
        s->sisa = BATAS_JAWAB;
        s->timer = g_timeout_add_seconds(1, jawab_tunggu, s);
        soup_server_message_pause(m);
        char *ukuran = g_format_size(total);
        char *isi = s->teks ? g_strdup("teks untuk papan klip") :
                    n == 1 ? g_strdup_printf("%s (%s)", contoh, ukuran) : g_strdup_printf("%u berkas (%s)", n, ukuran);
        server_minta_kiriman(s->id, s->alias, isi);
        g_free(isi);
        g_free(ukuran);
    }
    g_free(contoh);
}

/* ---------- isi berkas masuk ---------- */

static void unggah_unref(gpointer data)
{
    Unggah *u = data;
    if (--u->ref)
        return;
    sesi_unref(u->s);
    g_free(u);
}

static void unggah_akhiri(Unggah *u, gboolean lengkap)
{
    if (u->p)
        penulis_akhir(g_steal_pointer(&u->p), lengkap);
}

/* Permintaan berhenti dibaca sampai penulisnya menyusul atau selesai. */
static void unggah_tahan(Unggah *u)
{
    u->ditahan = TRUE;
    soup_server_message_pause(u->m);
}

static void unggah_kabar(TulisKabar apa, guint64 n, const char *teks, gpointer data)
{
    Unggah *u = data;
    Sesi *s = u->s;
    if (apa == TULIS_MAJU) {
        u->tertulis = n;
    } else if (apa == TULIS_JADI) {
        u->status = SOUP_STATUS_OK;
        u->it->selesai = TRUE;
        gboolean lengkap = TRUE;
        GHashTableIter it;
        gpointer v;
        g_hash_table_iter_init(&it, s->item);
        while (g_hash_table_iter_next(&it, NULL, &v))
            lengkap = lengkap && ((Item *) v)->selesai;
        if (lengkap)
            sesi_tutup(s);
    } else {
        u->status = apa == TULIS_RUSAK ? SOUP_STATUS_UNPROCESSABLE_ENTITY : SOUP_STATUS_INTERNAL_SERVER_ERROR;
        tsunagu_event("berkas", "state", "gagal", "message", teks, "dari", s->alias, NULL);
    }
    /* Tanpa u->p isinya sudah lengkap diterima dan yang ditunggu tinggal hasilnya. */
    gboolean lanjut = u->status || (u->p && u->masuk - u->tertulis <= JENDELA);
    if (!u->m || !u->ditahan || !lanjut)
        return;
    u->ditahan = FALSE;
    if (!u->p)
        soup_server_message_set_status(u->m, u->status, NULL);
    soup_server_message_unpause(u->m);
}

static void unggah_putus(SoupServerMessage *m, gpointer data)
{
    Unggah *u = data;
    u->m = NULL;
    unggah_akhiri(u, FALSE);
}

static void unggah_pergi(gpointer data, GClosure *c)
{
    Unggah *u = data;
    unggah_putus(NULL, u);
    u->s->jalan--;
    u->s->terakhir = g_get_monotonic_time();
    unggah_unref(u);
}

static void unggah_isi(SoupServerMessage *m, GBytes *b, gpointer data)
{
    Unggah *u = data;
    if (u->s->mati)
        unggah_akhiri(u, FALSE);
    if (!u->p || !u->m || u->status)
        return;
    penulis_isi(u->p, b);
    u->masuk += g_bytes_get_size(b);
    if (u->masuk - u->tertulis > JENDELA)
        unggah_tahan(u);
}

static void unggah_habis(SoupServerMessage *m, gpointer data)
{
    Unggah *u = data;
    if (u->status || u->s->mati) {
        soup_server_message_set_status(m, u->status ? u->status : SOUP_STATUS_FORBIDDEN, NULL);
        unggah_akhiri(u, FALSE);
    } else {
        unggah_akhiri(u, TRUE);
        unggah_tahan(u);
    }
}

static void unggah(Localsend *l, SoupServerMessage *m, GHashTable *q, const char *ip)
{
    Sesi *s = l->sesi;
    const char *sid = q ? g_hash_table_lookup(q, "sessionId") : NULL, *fid = q ? g_hash_table_lookup(q, "fileId") : NULL;
    const char *tok = q ? g_hash_table_lookup(q, "token") : NULL;
    soup_message_body_set_accumulate(soup_server_message_get_request_body(m), FALSE);
    if (!sid || !fid || !tok) {
        soup_server_message_set_status(m, SOUP_STATUS_BAD_REQUEST, NULL);
        return;
    }
    Item *it = s && !s->menunggu && strlen(sid) == 32 && equal_time((const guint8 *) sid, (const guint8 *) s->id, 32) &&
               g_str_equal(s->ip, ip) ? g_hash_table_lookup(s->item, fid) : NULL;
    if (!it || it->selesai || strlen(tok) != 32 || !equal_time((const guint8 *) tok, (const guint8 *) it->token, 32)) {
        soup_server_message_set_status(m, SOUP_STATUS_FORBIDDEN, NULL);
        return;
    }
    Unggah *u = g_new0(Unggah, 1);
    u->ref = 2;
    u->s = g_rc_box_acquire(s);
    s->jalan++;
    u->it = it;
    u->m = m;
    u->p = penulis_new(it->nama, s->alias, it->sha256 && strlen(it->sha256) == 64 ? it->sha256 : NULL, unggah_kabar, u, unggah_unref);
    g_signal_connect(m, "got-chunk", G_CALLBACK(unggah_isi), u);
    g_signal_connect(m, "disconnected", G_CALLBACK(unggah_putus), u);
    g_signal_connect_data(m, "got-body", G_CALLBACK(unggah_habis), u, unggah_pergi, 0);
}

/* ---------- server ---------- */

/* Sidiknya disimpan di soket: untuk permintaan kedua dan seterusnya di sambungan yang sama,
 * libsoup tidak memberikan sertifikatnya lagi. */
static gboolean sertifikat_tamu(SoupServerMessage *m, GTlsCertificate *c, GTlsCertificateFlags e, gpointer data)
{
    GSocket *s = soup_server_message_get_socket(m);
    if (s)
        g_object_set_data_full(G_OBJECT(s), SIDIK_TAMU, sidik_sertifikat(c), g_free);
    return TRUE;        /* bertanda tangan sendiri; yang dipakai sidiknya */
}

static void permintaan_mulai(SoupServer *server, SoupServerMessage *m, gpointer data)
{
    g_signal_connect(m, "accept-certificate", G_CALLBACK(sertifikat_tamu), NULL);
}

static void terlalu_besar(SoupServerMessage *m, GBytes *b, gpointer data)
{
    gsize *n = data;
    *n += g_bytes_get_size(b);
    if (*n > MAKS_JSON) {
        soup_message_body_set_accumulate(soup_server_message_get_request_body(m), FALSE);
        soup_message_body_truncate(soup_server_message_get_request_body(m));
        soup_server_message_set_status(m, SOUP_STATUS_REQUEST_ENTITY_TOO_LARGE, NULL);
    }
}

static void sebelum_isi(SoupServer *server, SoupServerMessage *m, const char *path, GHashTable *q, gpointer data)
{
    char *ip = ip_dari(soup_server_message_get_remote_address(m));
    if (!ip) {
        soup_message_body_set_accumulate(soup_server_message_get_request_body(m), FALSE);
        soup_server_message_set_status(m, SOUP_STATUS_FORBIDDEN, NULL);
    } else if (g_strcmp0(path, API "upload") == 0 && g_strcmp0(soup_server_message_get_method(m), "POST") == 0) {
        unggah(data, m, q, ip);
    } else {
        g_signal_connect_data(m, "got-chunk", G_CALLBACK(terlalu_besar), g_new0(gsize, 1), bebas, 0);
    }
    g_free(ip);
}

static void jawab_info(Localsend *l, SoupServerMessage *m)
{
    char *t = objek_teks(info_kita(l, FALSE));
    soup_server_message_set_response(m, "application/json", SOUP_MEMORY_TAKE, t, strlen(t));
    soup_server_message_set_status(m, SOUP_STATUS_OK, NULL);
}

static void permintaan(SoupServer *server, SoupServerMessage *m, const char *path, GHashTable *q, gpointer data)
{
    Localsend *l = data;
    gboolean kirim = g_strcmp0(soup_server_message_get_method(m), "POST") == 0;
    char *ip = ip_dari(soup_server_message_get_remote_address(m));
    if (kirim && g_strcmp0(path, API "register") == 0) {
        JsonParser *p = json_parser_new_immutable();
        JsonObject *o = isi_objek(m, p);
        if (o) {
            catat(l, o, ip);
            jawab_info(l, m);
        } else {
            soup_server_message_set_status(m, SOUP_STATUS_BAD_REQUEST, NULL);
        }
        g_object_unref(p);
    } else if (!kirim && g_strcmp0(path, API "info") == 0) {
        jawab_info(l, m);
    } else if (kirim && g_strcmp0(path, API "prepare-upload") == 0) {
        tawaran(l, m, ip);
    } else if (kirim && g_strcmp0(path, API "cancel") == 0) {
        const char *sid = q ? g_hash_table_lookup(q, "sessionId") : NULL;
        /* Selagi menunggu jawaban, pengirim belum tahu nomor sesinya. */
        if (l->sesi && g_strcmp0(l->sesi->ip, ip) == 0 && (l->sesi->menunggu || g_strcmp0(sid, l->sesi->id) == 0))
            sesi_tutup(l->sesi);
        soup_server_message_set_status(m, SOUP_STATUS_OK, NULL);
    } else {
        soup_server_message_set_status(m, SOUP_STATUS_NOT_FOUND, NULL);
    }
    g_free(ip);
}

/* ---------- mengirim ---------- */

static void kiriman_lanjut(Kiriman *k);

static void kiriman_free(Kiriman *k)
{
    if (k->l->kirim == k)
        k->l->kirim = NULL;
    g_ptr_array_unref(k->path);
    perangkat_free(k->ke);
    g_free(k->sesi);
    if (k->token)
        json_object_unref(k->token);
    g_free(k);
}

static void kabar_kirim(const char *path, const char *galat)
{
    char *nama = g_filename_display_basename(path);
    tsunagu_event("berkas", "state", galat ? "gagal" : "terkirim", "nama", nama, "message", galat ? galat : "", NULL);
    g_free(nama);
}

static void kiriman_gagal(Kiriman *k, const char *sebab)
{
    for (guint i = k->i; i < k->path->len; i++)
        kabar_kirim(k->path->pdata[i], sebab);
    kiriman_free(k);
}

static gboolean antre_jalan(gpointer data);

static void antre_lanjut(Localsend *l)
{
    if (l->antre->len && !l->antre_timer && !l->kirim && !l->calon)
        l->antre_timer = g_timeout_add(50, antre_jalan, l);
}

static void unggahan_selesai(GObject *o, GAsyncResult *r, gpointer data)
{
    GError *e = NULL;
    GBytes *b = soup_session_send_and_read_finish(SOUP_SESSION(o), r, &e);
    if (g_error_matches(e, G_IO_ERROR, G_IO_ERROR_CANCELLED)) {
        g_error_free(e);
        return;                     /* programnya sedang ditutup */
    }
    Kiriman *k = data;
    Localsend *l = k->l;
    SoupMessage *m = soup_session_get_async_result_message(SOUP_SESSION(o), r);
    guint status = m ? soup_message_get_status(m) : 0;
    if (b)
        g_bytes_unref(b);
    char *sebab = e ? g_strdup(e->message) : status == 200 || status == 204 ? NULL :
                  g_strdup_printf("%s menjawab %u", k->ke->alias, status);
    g_clear_error(&e);
    kabar_kirim(k->path->pdata[k->i], sebab);
    k->i++;
    if (sebab && status == 0) {
        kiriman_gagal(k, sebab);
        antre_lanjut(l);
    } else {
        kiriman_lanjut(k);
    }
    g_free(sebab);
}

static void kiriman_lanjut(Kiriman *k)
{
    Localsend *l = k->l;
    while (k->i < k->path->len) {
        const char *path = k->path->pdata[k->i];
        char id[16];
        g_snprintf(id, sizeof id, "%u", k->i);
        const char *token = teks_dari(k->token, id);
        GFile *f = g_file_new_for_path(path);
        GError *e = NULL;
        GFileInputStream *in = token ? g_file_read(f, NULL, &e) : NULL;
        GFileInfo *info = in ? g_file_input_stream_query_info(in, G_FILE_ATTRIBUTE_STANDARD_SIZE, NULL, &e) : NULL;
        g_object_unref(f);
        if (!info) {
            kabar_kirim(path, e ? e->message : "Tidak dipilih di perangkat penerima");
            g_clear_error(&e);
            g_clear_object(&in);
            k->i++;
            continue;
        }
        char *s = g_uri_escape_string(k->sesi, NULL, FALSE), *t = g_uri_escape_string(token, NULL, FALSE);
        char *jalur = g_strdup_printf("upload?sessionId=%s&fileId=%s&token=%s", s, id, t);
        SoupMessage *m = pesan_baru(l, k->ke, jalur);
        g_free(jalur);
        g_free(s);
        g_free(t);
        soup_message_set_request_body(m, "application/octet-stream", G_INPUT_STREAM(in), g_file_info_get_size(info));
        g_object_unref(info);
        g_object_unref(in);
        soup_session_send_and_read_async(l->klien, m, G_PRIORITY_DEFAULT, l->batal, unggahan_selesai, k);
        g_object_unref(m);
        return;
    }
    kiriman_free(k);
    antre_lanjut(l);
}

static void tawaran_dijawab(GObject *o, GAsyncResult *r, gpointer data)
{
    GError *e = NULL;
    GBytes *b = soup_session_send_and_read_finish(SOUP_SESSION(o), r, &e);
    if (g_error_matches(e, G_IO_ERROR, G_IO_ERROR_CANCELLED)) {
        g_error_free(e);
        return;
    }
    Kiriman *k = data;
    Localsend *l = k->l;
    SoupMessage *m = soup_session_get_async_result_message(SOUP_SESSION(o), r);
    guint status = m ? soup_message_get_status(m) : 0;
    char *sebab = NULL;
    if (!b)
        sebab = g_strdup(e->message);
    else if (status == 403)
        sebab = g_strdup_printf("Ditolak di %s", k->ke->alias);
    else if (status == 409)
        sebab = g_strdup_printf("%s sedang menerima kiriman lain", k->ke->alias);
    else if (status == 401 || status == 429)
        sebab = g_strdup_printf("%s meminta PIN. Matikan PIN di setelan LocalSend-nya", k->ke->alias);
    else if (status != 200 && status != 204)
        sebab = g_strdup_printf("%s menjawab %u", k->ke->alias, status);
    if (!sebab && status == 200) {
        JsonParser *p = json_parser_new_immutable();
        gsize n;
        const char *t = g_bytes_get_data(b, &n);
        JsonObject *jw = tsunagu_json(p, t, n);
        JsonObject *f = anggota_objek(jw, "files");
        k->sesi = g_strdup(jw ? teks_dari(jw, "sessionId") : NULL);
        k->token = f ? json_object_ref(f) : NULL;
        if (!k->sesi || !k->token)
            sebab = g_strdup("Jawaban perangkat penerima tidak dikenali");
        g_object_unref(p);
    }
    if (b)
        g_bytes_unref(b);
    g_clear_error(&e);
    if (sebab) {
        kiriman_gagal(k, sebab);
        antre_lanjut(l);
    } else if (status == 204) {     /* penerima sudah punya semuanya */
        for (guint i = 0; i < k->path->len; i++)
            kabar_kirim(k->path->pdata[i], NULL);
        kiriman_free(k);
        antre_lanjut(l);
    } else {
        kiriman_lanjut(k);
    }
    g_free(sebab);
}

/* Perangkat tujuan: yang pernah dikenal, atau satu-satunya yang terlihat. Hanya yang
 * memakai enkripsi, sebab cuma sertifikat yang membuktikan sidiknya. */
static Perangkat *pilih_tujuan(Localsend *l, char **sebab)
{
    GHashTableIter it;
    gpointer v;
    Perangkat *kenal = NULL, *ada = NULL, *polos = NULL;
    guint n = 0;
    GString *nama = g_string_new(NULL);
    gint64 kini = g_get_monotonic_time();
    g_hash_table_iter_init(&it, l->perangkat);
    while (g_hash_table_iter_next(&it, NULL, &v)) {
        Perangkat *p = v;
        if (kini - p->terlihat > SEGAR)
            continue;
        if (!p->https) {
            polos = p;
            continue;
        }
        if (dipercaya(p->sidik) && (!kenal || p->terlihat > kenal->terlihat))
            kenal = p;
        ada = p;
        g_string_append_printf(nama, "%s%s", n++ ? ", " : "", p->alias);
    }
    Perangkat *p = kenal ? kenal : n == 1 ? ada : NULL;
    if (!p)
        *sebab = n ? g_strdup_printf("Ada beberapa perangkat LocalSend (%s). Kirim satu berkas dari perangkat tujuan ke "
                                     "laptop ini dulu supaya dikenal.", nama->str) :
                 polos ? g_strdup_printf("LocalSend di %s berjalan tanpa enkripsi. Nyalakan Enkripsi di setelannya, "
                                         "lalu coba lagi.", polos->alias) :
                     g_strdup("Belum ada perangkat yang tersambung. Buka halaman Tsunagu-Pad atau aplikasi LocalSend "
                              "di iPad atau HP, lalu coba lagi.");
    g_string_free(nama, TRUE);
    return p;
}

static void antre_gagal(Localsend *l, const char *sebab)
{
    for (guint i = 0; i < l->antre->len; i++)
        kabar_kirim(l->antre->pdata[i], sebab);
    g_ptr_array_set_size(l->antre, 0);
}

/* Menawarkan seluruh antrean; ke menjadi milik kirimannya. */
static void tawarkan(Localsend *l, Perangkat *ke)
{
    Kiriman *k = g_new0(Kiriman, 1);
    k->l = l;
    k->path = l->antre;
    l->antre = g_ptr_array_new_with_free_func(g_free);
    k->ke = ke;
    l->kirim = k;

    JsonObject *o = json_object_new(), *files = json_object_new();
    for (guint i = 0; i < k->path->len; i++) {
        const char *path = k->path->pdata[i];
        GStatBuf st = { 0 };
        g_stat(path, &st);
        char id[16], *nama = g_filename_display_basename(path);
        g_snprintf(id, sizeof id, "%u", i);
        char *jenis = g_content_type_guess(nama, NULL, 0, NULL), *mime = g_content_type_get_mime_type(jenis);
        JsonObject *f = json_object_new();
        json_object_set_string_member(f, "id", id);
        json_object_set_string_member(f, "fileName", nama);
        json_object_set_int_member(f, "size", st.st_size);
        json_object_set_string_member(f, "fileType", mime ? mime : "application/octet-stream");
        json_object_set_object_member(files, id, f);
        g_free(mime);
        g_free(jenis);
        g_free(nama);
    }
    json_object_set_object_member(o, "info", info_kita(l, TRUE));
    json_object_set_object_member(o, "files", files);
    SoupMessage *m = pesan_baru(l, k->ke, "prepare-upload");
    isi_json(m, o);
    tsunagu_event("berkas", "state", "menawarkan", "ke", k->ke->alias, NULL);
    soup_session_send_and_read_async(l->klien, m, G_PRIORITY_DEFAULT, l->batal, tawaran_dijawab, k);
    g_object_unref(m);
}

static Perangkat *calon_ambil(Localsend *l)
{
    if (l->calon_timer)
        g_source_remove(l->calon_timer);
    l->calon_timer = 0;
    return g_steal_pointer(&l->calon);
}

static void calon_dijawab(Localsend *l, gboolean ya)
{
    Perangkat *p = calon_ambil(l);
    if (ya) {
        percayai(p->sidik, p->alias);
        tawarkan(l, p);
        return;
    }
    antre_gagal(l, "Dibatalkan");
    perangkat_free(p);
}

static gboolean calon_habis(gpointer data)
{
    Localsend *l = data;
    l->calon_timer = 0;
    server_tanya_selesai(l->calon_id);
    Perangkat *p = calon_ambil(l);
    char *sebab = g_strdup_printf("%s belum dikenal, dan pertanyaannya di laptop tidak dijawab", p->alias);
    antre_gagal(l, sebab);
    g_free(sebab);
    perangkat_free(p);
    return G_SOURCE_REMOVE;
}

static gboolean antre_jalan(gpointer data)
{
    Localsend *l = data;
    l->antre_timer = 0;
    if (l->kirim || l->calon || !l->antre->len)
        return G_SOURCE_REMOVE;
    char *sebab = NULL;
    Perangkat *p = pilih_tujuan(l, &sebab);
    if (!p) {
        antre_gagal(l, sebab);
        g_free(sebab);
        return G_SOURCE_REMOVE;
    }
    Perangkat *ke = g_new0(Perangkat, 1);
    *ke = *p;
    ke->alias = g_strdup(p->alias);
    ke->sidik = g_strdup(p->sidik);
    ke->ip = g_strdup(p->ip);
    if (dipercaya(ke->sidik)) {
        tawarkan(l, ke);
        return G_SOURCE_REMOVE;
    }
    /* Satu-satunya yang terlihat belum tentu milik pengguna: di Wi-Fi kampus itu bisa
     * perangkat siapa saja, dengan nama apa saja. */
    l->calon = ke;
    token_acak(l->calon_id);
    l->calon_timer = g_timeout_add_seconds(BATAS_JAWAB, calon_habis, l);
    char *nama = g_filename_display_basename(l->antre->pdata[0]);
    char *isi = l->antre->len == 1 ? g_strdup(nama) : g_strdup_printf("%s dan %u lainnya", nama, l->antre->len - 1);
    server_minta_tujuan(l->calon_id, ke->alias, isi);
    g_free(isi);
    g_free(nama);
    return G_SOURCE_REMOVE;
}

gboolean localsend_kirim(Localsend *l, const char *path, GError **error)
{
    if (!g_file_test(path, G_FILE_TEST_IS_REGULAR)) {
        g_set_error(error, G_IO_ERROR, G_IO_ERROR_NOT_REGULAR_FILE, "%s bukan berkas biasa", path);
        return FALSE;
    }
    if (!l) {
        g_set_error_literal(error, G_IO_ERROR, G_IO_ERROR_NOT_CONNECTED, "Belum ada perangkat yang tersambung. "
                            "Buka halaman Tsunagu-Pad di iPad atau HP, lalu coba lagi.");
        return FALSE;
    }
    g_ptr_array_add(l->antre, g_strdup(path));
    if (!l->antre_timer && !l->kirim && !l->calon) {
        umumkan(l, FALSE);          /* perangkat yang sedang membuka LocalSend menjawab dalam sekejap */
        l->antre_timer = g_timeout_add(1500, antre_jalan, l);
    }
    return TRUE;
}

/* ---------- awal dan akhir ---------- */

static GSocket *buka_udp(GError **error)
{
    GSocket *s = g_socket_new(G_SOCKET_FAMILY_IPV4, G_SOCKET_TYPE_DATAGRAM, G_SOCKET_PROTOCOL_UDP, error);
    if (!s)
        return NULL;
    GInetAddress *semua = g_inet_address_new_any(G_SOCKET_FAMILY_IPV4);
    GSocketAddress *a = g_inet_socket_address_new(semua, PORT);
    gboolean ok = g_socket_bind(s, a, TRUE, error);
    g_object_unref(a);
    g_object_unref(semua);
    if (!ok)
        g_clear_object(&s);
    else
        g_socket_set_blocking(s, FALSE);
    return s;
}

/* Antrean bawaan GLib hanya 10 sambungan. Windows langsung menolak yang tidak kebagian tempat,
 * padahal pengirim boleh mengunggah semua berkasnya sekaligus. */
static gboolean dengarkan(SoupServer *server, guint16 port, GError **error)
{
    GInetAddress *mana = g_inet_address_new_any(G_SOCKET_FAMILY_IPV4);
    GSocketAddress *a = g_inet_socket_address_new(mana, port);
    GSocket *s = g_socket_new(G_SOCKET_FAMILY_IPV4, G_SOCKET_TYPE_STREAM, G_SOCKET_PROTOCOL_DEFAULT, error);
    if (s)
        g_socket_set_listen_backlog(s, 128);
    gboolean ok = s && g_socket_bind(s, a, TRUE, error) && g_socket_listen(s, error)
        && soup_server_listen_socket(server, s, SOUP_SERVER_LISTEN_HTTPS, error);
    g_clear_object(&s);
    g_object_unref(a);
    g_object_unref(mana);
    return ok;
}

Localsend *localsend_new(App *app, GError **error)
{
    GTlsCertificate *cert = sertifikat(error);
    if (!cert)
        return NULL;
    Localsend *l = g_new0(Localsend, 1);
    l->app = app;
    l->cert = cert;
    l->sidik = sidik_sertifikat(cert);
    l->alias = g_strdup(g_get_host_name());
    l->batal = g_cancellable_new();
    l->antre = g_ptr_array_new_with_free_func(g_free);
    l->alamat = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, NULL);
    l->perangkat = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, perangkat_free);
    /* Alamat jaringan lokal tidak pernah lewat proxy sistem. */
    l->klien = soup_session_new_with_options("proxy-resolver", NULL, "timeout", 120, "idle-timeout", 10, NULL);

    l->server = soup_server_new("server-header", "Tsunagu-Pad", "tls-certificate", cert,
                                "tls-auth-mode", G_TLS_AUTHENTICATION_REQUESTED, NULL);
    g_signal_connect(l->server, "request-started", G_CALLBACK(permintaan_mulai), l);
    soup_server_add_early_handler(l->server, NULL, sebelum_isi, l, NULL);
    soup_server_add_handler(l->server, NULL, permintaan, l, NULL);
    /* Port 53317 bisa sedang dipakai aplikasi LocalSend di laptop ini sendiri. */
    l->port = PORT;
    if (!dengarkan(l->server, PORT, NULL)) {
        if (!dengarkan(l->server, 0, error)) {
            localsend_free(l);
            return NULL;
        }
        GSList *u = soup_server_get_uris(l->server);
        l->port = u ? (guint16) g_uri_get_port(u->data) : 0;
        g_slist_free_full(u, (GDestroyNotify) g_uri_unref);
    }
    GError *e = NULL;
    l->udp = buka_udp(&e);
    if (l->udp) {
        l->udp_src = g_socket_create_source(l->udp, G_IO_IN, NULL);
        g_source_set_callback(l->udp_src, G_SOURCE_FUNC(udp_masuk), l, NULL);
        g_source_attach(l->udp_src, NULL);
        umumkan(l, FALSE);
        l->timer = g_timeout_add_seconds(10, jaringan_dicek, l);
    } else {
        tsunagu_event("warning", "message", e->message, NULL);
        g_error_free(e);
    }
    return l;
}

void localsend_free(Localsend *l)
{
    if (!l)
        return;
    if (l->sesi)
        sesi_tutup(l->sesi);
    if (l->timer)
        g_source_remove(l->timer);
    if (l->antre_timer)
        g_source_remove(l->antre_timer);
    perangkat_free(calon_ambil(l));
    if (l->udp_src) {
        g_source_destroy(l->udp_src);
        g_source_unref(l->udp_src);
    }
    g_cancellable_cancel(l->batal);
    soup_server_disconnect(l->server);
    g_object_unref(l->server);
    /* Jawaban "dibatalkan" harus sempat datang sebelum datanya dibebaskan. */
    while (g_main_context_iteration(NULL, FALSE))
        ;
    if (l->kirim)
        kiriman_free(l->kirim);
    g_object_unref(l->klien);
    g_object_unref(l->batal);
    g_clear_object(&l->udp);
    g_hash_table_destroy(l->alamat);
    g_hash_table_destroy(l->perangkat);
    g_ptr_array_unref(l->antre);
    g_object_unref(l->cert);
    g_free(l->alias);
    g_free(l->sidik);
    g_free(l);
}
