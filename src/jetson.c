/* Jetson lewat kabel USB-C, seperti menancapkan monitor: Jetson muncul sebagai
 * kartu jaringan USB (192.168.55.1), layarnya dibuka di jendela sendiri, dan
 * jendela itu tertutup saat kabel dicabut.
 *
 * Halamannya lewat penerus kecil di 127.0.0.1, bukan langsung ke alamat Jetson:
 * browser hanya mengizinkan halaman menangkap semua tombol (Alt+Tab, Super) di
 * layar penuh bila alamatnya dianggap aman, dan 127.0.0.1 termasuk itu.
 * SPDX-License-Identifier: MIT
 */
#include <gio/gio.h>
#include <string.h>
#ifdef G_OS_WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#include <iphlpapi.h>
#else
#include <arpa/inet.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <netinet/tcp.h>
#endif

#include "bahasa.h"
#include "jendela.h"
#include "jetson.h"

/* Alamat tetap dari NVIDIA untuk port USB-C mode perangkat. */
#define JETSON_IP "192.168.55.1"
#define JETSON_PORT 8765
#define PERIKSA_DETIK 2

struct _Jetson {
    guint timer;
    gboolean pakai_jendela;
    gboolean tertancap, hidup;
    gboolean ditutup;               /* jendelanya ditutup pengguna: jangan dibuka lagi sendiri */
    guint gagal;
    GCancellable *batal;
    gboolean mencoba;
    GSocketService *penerus;
    guint16 port;
    Jendela *jendela;
    char *ip;
    guint16 port_jauh;
};

/* ---------- kabel tertancap? ---------- */

static gboolean kabel_ada(void)
{
    if (g_getenv("TSUNAGUPAD_UJI_JETSON"))      /* IP:PORT pengganti, hanya untuk uji */
        return g_file_test(g_getenv("TSUNAGUPAD_UJI_JETSON_KABEL"), G_FILE_TEST_EXISTS);
    gboolean ya = FALSE;
#ifdef G_OS_WIN32
    ULONG n = 32 * 1024;
    IP_ADAPTER_ADDRESSES *a = g_malloc(n);
    ULONG r = GetAdaptersAddresses(AF_INET, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER,
                                   NULL, a, &n);
    if (r == ERROR_BUFFER_OVERFLOW) {
        a = g_realloc(a, n);
        r = GetAdaptersAddresses(AF_INET, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER,
                                 NULL, a, &n);
    }
    for (IP_ADAPTER_ADDRESSES *i = r == NO_ERROR ? a : NULL; i && !ya; i = i->Next) {
        if (i->OperStatus != IfOperStatusUp)
            continue;
        for (IP_ADAPTER_UNICAST_ADDRESS *u = i->FirstUnicastAddress; u && !ya; u = u->Next) {
            guint32 ip = ntohl(((struct sockaddr_in *) u->Address.lpSockaddr)->sin_addr.s_addr);
            ya = (ip & 0xffffff00) == 0xc0a83700 && (ip & 0xff) != 1;
        }
    }
    g_free(a);
#else
    struct ifaddrs *ifs;
    if (getifaddrs(&ifs) != 0)
        return FALSE;
    for (struct ifaddrs *i = ifs; i && !ya; i = i->ifa_next) {
        if (!i->ifa_addr || i->ifa_addr->sa_family != AF_INET || !(i->ifa_flags & IFF_RUNNING))
            continue;
        guint32 ip = ntohl(((struct sockaddr_in *) i->ifa_addr)->sin_addr.s_addr);
        ya = (ip & 0xffffff00) == 0xc0a83700 && (ip & 0xff) != 1;     /* .1 berarti mesin ini Jetson-nya */
    }
    freeifaddrs(ifs);
#endif
    return ya;
}

/* ---------- penerus 127.0.0.1 -> Jetson ---------- */

typedef struct {
    gint sisa;                      /* dua arah yang masih jalan */
    gboolean halaman;
    GSocketConnection *dekat, *jauh;
} Pasangan;

typedef struct {
    Pasangan *p;
    gboolean permintaan;            /* dari jendelanya ke Jetson */
    GInputStream *in;
    GOutputStream *out;
    guint8 buf[64 * 1024];
} Arah;

/* WebSocket yang masih ada dari jendelanya. Hanya itu yang menandakan halamannya masih terbuka:
 * sambungan bekas mengambil berkas dibiarkan menganggur oleh browser yang tetap berjalan sesudah
 * jendelanya ditutup. */
static guint halaman;

static gboolean minta_websocket(const guint8 *d, gsize n)
{
    if (n < 4 || memcmp(d, "GET ", 4) != 0)
        return FALSE;
    char *t = g_ascii_strdown((const char *) d, (gssize) n);
    gboolean ya = g_strstr_len(t, (gssize) n, "\r\nupgrade: websocket") != NULL;
    g_free(t);
    return ya;
}

static void arah_baca(Arah *a);

static void arah_selesai(Arah *a)
{
    Pasangan *p = a->p;
    /* Satu arah putus berarti sambungannya selesai. Soketnya diputus, belum ditutup: arah
     * lain masih menunggu di soket itu dan harus bangun dulu. */
    g_socket_shutdown(g_socket_connection_get_socket(p->dekat), TRUE, TRUE, NULL);
    g_socket_shutdown(g_socket_connection_get_socket(p->jauh), TRUE, TRUE, NULL);
    g_free(a);
    if (--p->sisa)
        return;
    g_io_stream_close(G_IO_STREAM(p->dekat), NULL, NULL);
    g_io_stream_close(G_IO_STREAM(p->jauh), NULL, NULL);
    g_object_unref(p->dekat);
    g_object_unref(p->jauh);
    if (p->halaman)
        halaman--;
    g_free(p);
}

static void arah_tulis_selesai(GObject *o, GAsyncResult *r, gpointer data)
{
    Arah *a = data;
    gsize n = 0;
    if (!g_output_stream_write_all_finish(G_OUTPUT_STREAM(o), r, &n, NULL))
        arah_selesai(a);
    else
        arah_baca(a);
}

static void arah_baca_selesai(GObject *o, GAsyncResult *r, gpointer data)
{
    Arah *a = data;
    gssize n = g_input_stream_read_finish(G_INPUT_STREAM(o), r, NULL);
    if (n <= 0) {
        arah_selesai(a);
        return;
    }
    if (a->permintaan && !a->p->halaman && minta_websocket(a->buf, (gsize) n)) {
        a->p->halaman = TRUE;
        halaman++;
    }
    g_output_stream_write_all_async(a->out, a->buf, (gsize) n, G_PRIORITY_HIGH, NULL, arah_tulis_selesai, a);
}

static void arah_baca(Arah *a)
{
    g_input_stream_read_async(a->in, a->buf, sizeof a->buf, G_PRIORITY_HIGH, NULL, arah_baca_selesai, a);
}

static void tanpa_tunda(GSocketConnection *c)
{
    g_socket_set_option(g_socket_connection_get_socket(c), IPPROTO_TCP, TCP_NODELAY, 1, NULL);
}

static void jauh_siap(GObject *o, GAsyncResult *r, gpointer data)
{
    GSocketConnection *dekat = data;
    GSocketConnection *jauh = g_socket_client_connect_finish(G_SOCKET_CLIENT(o), r, NULL);
    if (!jauh) {
        g_io_stream_close(G_IO_STREAM(dekat), NULL, NULL);
        g_object_unref(dekat);
        return;
    }
    tanpa_tunda(dekat);
    tanpa_tunda(jauh);
    Pasangan *p = g_new0(Pasangan, 1);
    p->sisa = 2;
    p->dekat = dekat;
    p->jauh = jauh;
    Arah *a = g_new0(Arah, 1), *b = g_new0(Arah, 1);
    a->p = b->p = p;
    a->permintaan = TRUE;
    a->in = g_io_stream_get_input_stream(G_IO_STREAM(dekat));
    a->out = g_io_stream_get_output_stream(G_IO_STREAM(jauh));
    b->in = g_io_stream_get_input_stream(G_IO_STREAM(jauh));
    b->out = g_io_stream_get_output_stream(G_IO_STREAM(dekat));
    arah_baca(a);
    arah_baca(b);
}

static gboolean masuk(GSocketService *s, GSocketConnection *c, GObject *sumber, gpointer data)
{
    Jetson *j = data;
    jendela_tampil(j->jendela);
    GSocketClient *k = g_socket_client_new();
    g_socket_client_set_timeout(k, 0);
    GSocketAddress *al = g_inet_socket_address_new_from_string(j->ip, j->port_jauh);
    g_socket_client_connect_async(k, G_SOCKET_CONNECTABLE(al), NULL, jauh_siap, g_object_ref(c));
    g_object_unref(al);
    g_object_unref(k);
    return TRUE;
}

static gboolean penerus_mulai(Jetson *j)
{
    if (j->penerus)
        return TRUE;
    GSocketService *s = g_socket_service_new();
    GInetAddress *lo = g_inet_address_new_loopback(G_SOCKET_FAMILY_IPV4);
    /* Port tetap bila bisa: kode akses dan setelan halaman tersimpan per alamat. */
    for (guint i = 0; i < 2 && !j->port; i++) {
        GSocketAddress *minta = g_inet_socket_address_new(lo, i ? 0 : 8766), *dapat = NULL;
        if (g_socket_listener_add_address(G_SOCKET_LISTENER(s), minta, G_SOCKET_TYPE_STREAM, G_SOCKET_PROTOCOL_TCP,
                                          NULL, &dapat, NULL)) {
            j->port = g_inet_socket_address_get_port(G_INET_SOCKET_ADDRESS(dapat));
            g_object_unref(dapat);
        }
        g_object_unref(minta);
    }
    g_object_unref(lo);
    if (!j->port) {
        g_object_unref(s);
        return FALSE;
    }
    g_signal_connect(s, "incoming", G_CALLBACK(masuk), j);
    g_socket_service_start(s);
    j->penerus = s;
    return TRUE;
}

static void penerus_henti(Jetson *j)
{
    if (!j->penerus)
        return;
    g_socket_service_stop(j->penerus);
    g_socket_listener_close(G_SOCKET_LISTENER(j->penerus));
    g_clear_object(&j->penerus);
    j->port = 0;
}

/* ---------- jendela ---------- */

static void ditutup(gpointer data)
{
    Jetson *j = data;
    jendela_tutup(g_steal_pointer(&j->jendela));
    j->ditutup = TRUE;
    tsunagu_event("jetson", "state", "ditutup", NULL);
}

static void tampilkan(Jetson *j)
{
    if (!penerus_mulai(j)) {
        tsunagu_event("error", "message", _("Jetson tertancap, tetapi penerusnya tidak bisa dibuka."), NULL);
        return;
    }
    char *url = g_strdup_printf("http://127.0.0.1:%u/", j->port);
    if (j->pakai_jendela && !j->jendela) {
        GError *e = NULL;
        j->jendela = jendela_buka(url, "jetson", 1280, 760, NULL, ditutup, j, &e);
        if (!j->jendela) {
            tsunagu_event("error", "message", e->message, NULL);
            g_error_free(e);
        }
    }
    tsunagu_event("jetson", "state", "tampil", "url", url, NULL);
    g_free(url);
}

void jetson_jendela(Jetson *j)
{
    if (!j || !j->hidup)
        return;
    /* Sebagian browser tetap berjalan sesudah jendelanya ditutup. */
    if (j->jendela && !halaman)
        jendela_tutup(g_steal_pointer(&j->jendela));
    if (!j->jendela) {
        j->ditutup = FALSE;
        tampilkan(j);
    }
}

/* ---------- pengawas ---------- */

static void lepas(Jetson *j, const char *keadaan)
{
    if (j->jendela)
        jendela_tutup(g_steal_pointer(&j->jendela));
    penerus_henti(j);
    j->hidup = FALSE;
    tsunagu_event("jetson", "state", keadaan, NULL);
}

static void dicoba(GObject *o, GAsyncResult *r, gpointer data)
{
    GError *e = NULL;
    GSocketConnection *c = g_socket_client_connect_finish(G_SOCKET_CLIENT(o), r, &e);
    if (g_error_matches(e, G_IO_ERROR, G_IO_ERROR_CANCELLED)) {
        g_error_free(e);
        return;
    }
    Jetson *j = data;
    j->mencoba = FALSE;
    if (c) {
        g_io_stream_close(G_IO_STREAM(c), NULL, NULL);
        g_object_unref(c);
        j->gagal = 0;
        if (!j->hidup && j->tertancap) {
            j->hidup = TRUE;
            if (!j->ditutup)
                tampilkan(j);
        }
        return;
    }
    g_error_free(e);
    if (j->hidup) {
        /* Sesaat tidak menjawab itu wajar (Tsunagu-Pad di Jetson dimulai ulang). */
        if (++j->gagal >= 3) {
            lepas(j, "menunggu");
            j->gagal = 0;
        }
    } else if (++j->gagal == 2) {
        tsunagu_event("jetson", "state", "menunggu", NULL);
    }
}

static gboolean periksa(gpointer data)
{
    Jetson *j = data;
    gboolean ada = kabel_ada();
    if (ada != j->tertancap) {
        j->tertancap = ada;
        j->gagal = 0;
        if (ada) {
            tsunagu_event("jetson", "state", "tertancap", NULL);
        } else {
            j->ditutup = FALSE;
            lepas(j, "dicabut");
        }
    }
    if (ada && !j->mencoba) {
        j->mencoba = TRUE;
        GSocketClient *k = g_socket_client_new();
        g_socket_client_set_timeout(k, 2);
        GSocketAddress *al = g_inet_socket_address_new_from_string(j->ip, j->port_jauh);
        g_socket_client_connect_async(k, G_SOCKET_CONNECTABLE(al), j->batal, dicoba, j);
        g_object_unref(al);
        g_object_unref(k);
    }
    return G_SOURCE_CONTINUE;
}

Jetson *jetson_new(gboolean jendela)
{
    Jetson *j = g_new0(Jetson, 1);
    j->pakai_jendela = jendela;
    j->batal = g_cancellable_new();
    j->ip = g_strdup(JETSON_IP);
    j->port_jauh = JETSON_PORT;
    const char *uji = g_getenv("TSUNAGUPAD_UJI_JETSON");
    const char *titik = uji ? strrchr(uji, ':') : NULL;
    if (titik) {
        g_free(j->ip);
        j->ip = g_strndup(uji, titik - uji);
        j->port_jauh = (guint16) g_ascii_strtoull(titik + 1, NULL, 10);
    }
    j->timer = g_timeout_add_seconds(PERIKSA_DETIK, periksa, j);
    periksa(j);
    return j;
}

void jetson_free(Jetson *j)
{
    if (!j)
        return;
    g_source_remove(j->timer);
    g_cancellable_cancel(j->batal);
    g_object_unref(j->batal);
    if (j->jendela)
        jendela_tutup(g_steal_pointer(&j->jendela));
    penerus_henti(j);
    g_free(j->ip);
    g_free(j);
}
