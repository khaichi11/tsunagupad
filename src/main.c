/* Tsunagu-Pad, satukan layar komputer (Ubuntu atau Windows) dan iPad.
 *
 *   tsunagupad share    Layar komputer -> iPad (Safari, WebRTC) + kontrol sentuh/Pencil
 *   tsunagupad receive  Layar iPad (AirPlay), HP Android, atau Jetson -> komputer
 *   tsunagupad send     Berkas ke iPad atau HP yang sedang tersambung
 *   tsunagupad probe    Cek encoder video yang tersedia
 *
 * SPDX-License-Identifier: MIT
 */
#include <errno.h>
#include <locale.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef _WIN32
#include <arpa/inet.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <signal.h>
#include <fcntl.h>
#include <sys/prctl.h>
#include <sys/random.h>
#include <sys/stat.h>
#include <unistd.h>

#include <X11/Xlib.h>
#include <glib-unix.h>
#endif

#include "bahasa.h"
#include "airplay.h"
#include "berkas.h"
#include "hp.h"
#include "jetson.h"
#include "localsend.h"
#include "tinjau.h"
#include "tsunagupad.h"
#include "kabel.h"
#ifdef _WIN32
#include "win/win.h"
#endif
#include "bthid.h"
#include "ipad.h"

static const struct {
    const char *name;
    int max_w, fps, kbps;
} presets[] = {
    { "hemat", 960, 30, 1800 },      /* jaringan lemah / tethering Bluetooth */
    { "lancar", 1280, 60, 5000 },    /* bawaan: responsif untuk Wi-Fi/Tailscale */
    { "seimbang", 1600, 60, 8000 },
    { "tajam", 0, 60, 14000 },       /* resolusi asli */
    { "monitor", 1920, 30, 12000 },  /* pengganti monitor: 1080p tanpa skala agar tulisan tajam */
};

void tsunagu_event(const char *event, ...)
{
    JsonBuilder *b = json_builder_new();
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "event");
    json_builder_add_string_value(b, event);

    va_list ap;
    va_start(ap, event);
    const char *key;
    while ((key = va_arg(ap, const char *))) {
        const char *value = va_arg(ap, const char *);
        char *sah = value && !g_utf8_validate(value, -1, NULL) ? g_utf8_make_valid(value, -1) : NULL;
        json_builder_set_member_name(b, key);
        json_builder_add_string_value(b, sah ? sah : value ? value : "");
        g_free(sah);
    }
    va_end(ap);
    json_builder_end_object(b);

    JsonNode *root = json_builder_get_root(b);
    char *line = json_to_string(root, FALSE);
    fprintf(stdout, "%s\n", line);
    fflush(stdout);
    g_free(line);
    json_node_unref(root);
    g_object_unref(b);
}

/* Papan klip Linux hanya bisa diisi dari dalam desktopnya: dikerjakan panel. */
void tsunagu_klip(const char *teks)
{
#ifdef G_OS_WIN32
    win_klip(teks);
#endif
    tsunagu_event("klip", "teks", teks, NULL);
}

/* Kode akses disimpan agar shortcut Tsunagu-Pad di layar utama iPad tetap berlaku. */
static char *load_token(gboolean reset)
{
    char *dir = g_build_filename(g_get_user_config_dir(), "tsunagupad", NULL);
    char *path = g_build_filename(dir, "token", NULL);
    char *token = NULL;

    if (!reset && g_file_get_contents(path, &token, NULL, NULL)) {
        g_strstrip(token);
        if (strlen(token) >= 8)
            goto out;
        g_clear_pointer(&token, g_free);
    }

    static const char abc[] = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    guint8 raw[12];
#ifdef G_OS_WIN32
    if (!win_random(raw, sizeof raw))
        g_error(_("Bilangan acak dari Windows gagal dibuat"));
#else
    if (getrandom(raw, sizeof raw, 0) != sizeof raw)
        g_error(_("getrandom gagal: %s"), g_strerror(errno));
#endif
    token = g_malloc(sizeof raw + 1);
    for (guint i = 0; i < sizeof raw; i++)
        token[i] = abc[raw[i] % (sizeof abc - 1)];
    token[sizeof raw] = '\0';

    g_mkdir_with_parents(dir, 0700);
    g_file_set_contents_full(path, token, -1, G_FILE_SET_CONTENTS_CONSISTENT, 0600, NULL);
out:
    g_free(dir);
    g_free(path);
    return token;
}

#ifndef G_OS_WIN32

/* ---------- alamat untuk iPad ---------- */

typedef struct {
    int rank;
    guint order;
    char *addr;
} Address;

static const char *jalur_antarmuka(const char *ifname)
{
    return g_str_equal(ifname, "ap0") ? "hotspot" : g_str_equal(ifname, "tailscale0") ? "tailscale"
         : kabel_antarmuka(ifname) ? "usb" : "wifi";
}

static int address_rank(const char *ifname)
{
    if (g_str_equal(ifname, "ap0"))
        return 0;   /* Hotspot Tsunagu-Pad: iPad tersambung langsung ke laptop */
    if (g_str_equal(ifname, "tailscale0"))
        return 1;   /* Tailscale menembus client isolation jaringan kampus */
    if (g_str_has_prefix(ifname, "wl"))
        return 2;
    return 3;       /* Ethernet, tethering USB, dll. */
}

static gint compare_address(gconstpointer a, gconstpointer b)
{
    const Address *x = a, *y = b;
    if (x->rank != y->rank)
        return x->rank - y->rank;
    return x->order < y->order ? -1 : x->order > y->order;
}

/* Alamat IPv4 lokal yang bisa dijangkau iPad, urut dari yang paling mungkin dipakai. */
static GPtrArray *local_addresses(void)
{
    static const char *const skip[] = { "docker", "veth", "virbr", "br-", "vboxnet", "vmnet", "lxcbr", "lxdbr" };
    GArray *found = g_array_new(FALSE, FALSE, sizeof(Address));
    struct ifaddrs *ifs;

    if (getifaddrs(&ifs) == 0) {
        for (struct ifaddrs *i = ifs; i; i = i->ifa_next) {
            if (!i->ifa_addr || i->ifa_addr->sa_family != AF_INET)
                continue;
            if ((i->ifa_flags & IFF_LOOPBACK) || !(i->ifa_flags & IFF_UP) || !(i->ifa_flags & IFF_RUNNING))
                continue;
            gboolean ignored = FALSE;
            for (guint s = 0; s < G_N_ELEMENTS(skip); s++)
                ignored = ignored || g_str_has_prefix(i->ifa_name, skip[s]);
            if (ignored)
                continue;

            char buf[INET_ADDRSTRLEN];
            inet_ntop(AF_INET, &((struct sockaddr_in *) i->ifa_addr)->sin_addr, buf, sizeof buf);
            Address a = { address_rank(i->ifa_name), found->len, g_strdup(buf) };
            g_array_append_val(found, a);
        }
        freeifaddrs(ifs);
    }

    g_array_sort(found, compare_address);
    GPtrArray *list = g_ptr_array_new_with_free_func(g_free);
    for (guint i = 0; i < found->len; i++)
        g_ptr_array_add(list, g_array_index(found, Address, i).addr);
    g_array_free(found, TRUE);
    return list;
}

const char *tsunagu_jalur(const char *alamat)
{
    const char *jalur = g_str_has_prefix(alamat, "127.") ? "komputer" : "wifi";
    struct ifaddrs *ifs;
    if (getifaddrs(&ifs) != 0)
        return jalur;
    for (struct ifaddrs *i = ifs; i; i = i->ifa_next) {
        char buf[INET_ADDRSTRLEN];
        if (i->ifa_addr && i->ifa_addr->sa_family == AF_INET && !(i->ifa_flags & IFF_LOOPBACK) &&
            inet_ntop(AF_INET, &((struct sockaddr_in *) i->ifa_addr)->sin_addr, buf, sizeof buf) &&
            g_str_equal(buf, alamat))
            jalur = jalur_antarmuka(i->ifa_name);
    }
    freeifaddrs(ifs);
    return jalur;
}

static char *find_web_dir(const char *given)
{
    if (given)
        return g_strdup(given);

    char *exe = g_file_read_link("/proc/self/exe", NULL);
    char *bindir = exe ? g_path_get_dirname(exe) : g_strdup(".");
    char *candidates[] = {
        g_build_filename(bindir, "..", "share", "tsunagupad", "web", NULL),
        g_build_filename(bindir, "..", "web", NULL),     /* dijalankan dari folder build/ */
#ifdef TSUNAGUPAD_WEB_DIR
        g_strdup(TSUNAGUPAD_WEB_DIR),
#endif
        NULL,
    };
    char *found = NULL;
    for (int i = 0; candidates[i]; i++) {
        char *index = g_build_filename(candidates[i], "index.html", NULL);
        if (!found && g_file_test(index, G_FILE_TEST_EXISTS))
            found = g_canonicalize_filename(candidates[i], NULL);
        g_free(index);
        g_free(candidates[i]);
    }
    g_free(exe);
    g_free(bindir);
    return found;
}

/* ---------- satu instance saja ---------- */

typedef gboolean (*ProcessMatch)(char **argv, int argc, gpointer data);

/* argv proses milik pengguna ini; NULL bila bukan milik kita atau sudah jadi zombie. */
static char **process_argv(pid_t pid, int *argc)
{
    char path[64];
    struct stat st;
    g_snprintf(path, sizeof path, "/proc/%d", (int) pid);
    if (stat(path, &st) != 0 || st.st_uid != getuid())
        return NULL;

    g_strlcat(path, "/cmdline", sizeof path);
    char *data = NULL;
    gsize len = 0;
    if (!g_file_get_contents(path, &data, &len, NULL) || len == 0) {
        g_free(data);
        return NULL;
    }
    GPtrArray *args = g_ptr_array_new();
    for (gsize i = 0; i < len; i += strlen(data + i) + 1)
        g_ptr_array_add(args, g_strdup(data + i));
    *argc = args->len;
    g_ptr_array_add(args, NULL);
    g_free(data);
    return (char **) g_ptr_array_free(args, FALSE);
}

static gboolean is_program(const char *arg0, const char *name)
{
    char *base = g_path_get_basename(arg0);
    gboolean same = g_str_equal(base, name);
    g_free(base);
    return same;
}

static gboolean match_share(char **argv, int argc, gpointer data)
{
    return argc >= 2 && is_program(argv[0], "tsunagupad") && g_str_equal(argv[1], "share");
}

/* share dan receive memakai port yang sama, jadi yang baru menggantikan yang lama apa
 * pun modenya. Proses dengan --port lain dibiarkan. */
typedef struct {
    int port;
    const char *airplay;        /* UxPlay dengan nama ini ikut dihentikan */
} Lama;

static int port_dari(char **argv, int argc)
{
    int port = 8765;
    for (int i = 2; i < argc; i++) {
        if (g_str_has_prefix(argv[i], "--port="))
            port = atoi(argv[i] + 7);
        else if ((g_str_equal(argv[i], "--port") || g_str_equal(argv[i], "-p")) && i + 1 < argc)
            port = atoi(argv[++i]);
    }
    return port;
}

static gboolean match_lama(char **argv, int argc, gpointer data)
{
    const Lama *l = data;
    if (argc >= 2 && is_program(argv[0], "tsunagupad") &&
        (g_str_equal(argv[1], "share") || g_str_equal(argv[1], "receive")))
        return port_dari(argv, argc) == l->port;
    if (!l->airplay || argc < 1 || !is_program(argv[0], "uxplay"))
        return FALSE;
    for (int i = 1; i + 1 < argc; i++)
        if (g_str_equal(argv[i], "-n") && g_str_equal(argv[i + 1], l->airplay))
            return TRUE;
    return FALSE;
}

static gboolean still_matches(pid_t pid, ProcessMatch match, gpointer data)
{
    int argc = 0;
    char **argv = process_argv(pid, &argc);
    gboolean alive = argv && match(argv, argc, data);
    g_strfreev(argv);
    return alive;
}

/* Setelah GNOME Shell dimuat ulang (Alt+F2 r), proses lama tidak ikut mati dan
 * masih memegang port (8765 / AirPlay). Hentikan dulu sebelum mulai. */
static void stop_stale(ProcessMatch match, gpointer data)
{
    GArray *pids = g_array_new(FALSE, FALSE, sizeof(pid_t));
    GDir *dir = g_dir_open("/proc", 0, NULL);
    const char *name;

    while (dir && (name = g_dir_read_name(dir))) {
        char *end;
        long value = strtol(name, &end, 10);
        pid_t pid = (pid_t) value;
        if (*end || pid <= 1 || pid == getpid())
            continue;
        if (still_matches(pid, match, data)) {
            kill(pid, SIGTERM);
            g_array_append_val(pids, pid);
        }
    }
    if (dir)
        g_dir_close(dir);

    for (int tries = 0; tries < 30 && pids->len > 0; tries++) {
        g_usleep(100 * 1000);
        for (guint i = pids->len; i-- > 0;)
            if (!still_matches(g_array_index(pids, pid_t, i), match, data))
                g_array_remove_index(pids, i);
    }
    for (guint i = 0; i < pids->len; i++) {
        pid_t pid = g_array_index(pids, pid_t, i);
        if (still_matches(pid, match, data))
            kill(pid, SIGKILL);
    }
    g_array_free(pids, TRUE);
}

#else /* G_OS_WIN32 */

/* Windows: alamat dan folder web dicari lewat API Windows (src/win/sys.c). */
static GPtrArray *local_addresses(void)
{
    return win_local_addresses();
}

const char *tsunagu_jalur(const char *alamat)
{
    return win_jalur(alamat);
}

static char *find_web_dir(const char *given)
{
    return win_find_web_dir(given);
}

#endif /* G_OS_WIN32 */

GPtrArray *tsunagu_alamat(void)
{
    return local_addresses();
}

/* ---------- alamat dan QR untuk panel ---------- */

typedef struct {
    App *app;
    char *urls, *pertama;
    char *jalur;            /* lewat apa tiap alamat itu dicapai, seurutan dengan urls */
} Siap;

/* TRUE bila alamatnya berubah sejak terakhir dihitung. */
static gboolean siap_hitung(Siap *s)
{
    GPtrArray *addrs = local_addresses();
    if (s->app->hp) {
        /* HP jarang memakai Tailscale, jadi alamatnya ditaruh paling belakang. */
        GPtrArray *urut = g_ptr_array_new_with_free_func(g_free);
        for (int putaran = 0; putaran < 2; putaran++)
            for (guint i = 0; i < addrs->len; i++) {
                const char *a = addrs->pdata[i];
                int b = g_str_has_prefix(a, "100.") ? atoi(a + 4) : 0;
                if ((b >= 64 && b < 128) == (putaran == 1))
                    g_ptr_array_add(urut, g_strdup(a));
            }
        g_ptr_array_unref(addrs);
        addrs = urut;
    }
    if (addrs->len == 0)
        g_ptr_array_add(addrs, g_strdup("127.0.0.1"));
    GString *urls = g_string_new(NULL), *jalur = g_string_new(NULL);
    char *pertama = NULL;
    for (guint i = 0; i < addrs->len; i++) {
        /* Kode akses ditaruh di fragmen (#k=…): browser tidak pernah mengirim
         * bagian ini ke server, jadi kodenya tidak lewat jaringan. */
        char *url = g_strdup_printf("http://%s:%u/#k=%s", (char *) addrs->pdata[i], s->app->port, s->app->token);
        g_string_append_printf(urls, "%s%s", i ? " " : "", url);
        g_string_append_printf(jalur, "%s%s", i ? " " : "", tsunagu_jalur(addrs->pdata[i]));
        if (!pertama)
            pertama = g_strdup(url);
        g_free(url);
    }
    g_ptr_array_unref(addrs);
    gboolean baru = g_strcmp0(urls->str, s->urls) != 0;
    g_free(s->urls);
    g_free(s->pertama);
    g_free(s->jalur);
    s->jalur = g_string_free(jalur, FALSE);
    s->urls = g_string_free(urls, FALSE);
    s->pertama = pertama;
    return baru;
}

char *tsunagu_urls(guint port)
{
    App app = { .port = port, .token = load_token(FALSE) };
    Siap s = { .app = &app };
    siap_hitung(&s);
    g_free(app.token);
    g_free(s.pertama);
    g_free(s.jalur);
    return s.urls;
}

static void siap_kabari(Siap *s)
{
    App *app = s->app;
    char *qr = qr_rows(s->pertama);
    if (app->hp) {
        tsunagu_event("ready", "mode", "terima", "urls", s->urls, "jalur", s->jalur, "qr", qr, NULL);
    } else {
        char *size = g_strdup_printf("%dx%d", app->out_w, app->out_h);
        char *fps = g_strdup_printf("%d", app->fps);
        tsunagu_event("ready", "urls", s->urls, "jalur", s->jalur, "qr", qr, "encoder", app->enc_name, "size", size,
                      "fps", fps, "quality", app->quality, NULL);
        g_free(size);
        g_free(fps);
    }
    g_free(qr);
}

/* Pindah Wi-Fi atau menyalakan hotspot mengganti alamat laptop; QR lama jadi salah. */
static gboolean siap_dicek(gpointer data)
{
    if (siap_hitung(data))
        siap_kabari(data);
    return G_SOURCE_CONTINUE;
}

static void mulai_localsend(App *app)
{
#ifdef G_OS_WIN32
    if (!app->izin_stdin)       /* tanpa panel tidak ada yang bisa menyetujui kiriman */
        return;
#endif
    GError *e = NULL;
    app->localsend = localsend_new(app, &e);
    if (!app->localsend) {
        tsunagu_event("warning", "message", e->message, NULL);
        g_error_free(e);
    }
}

#define REVIEW_KET _("Tahan berkas yang datang sampai ditinjau lewat panel")

/* ---------- perintah ---------- */

#ifndef G_OS_WIN32
static gboolean on_quit_signal(gpointer loop)
{
    g_main_loop_quit(loop);
    return G_SOURCE_CONTINUE;
}
#endif

#ifndef G_OS_WIN32
/* Area tangkap dihitung sekali saat mulai. Kalau ukuran layar X berubah,
 * misalnya monitor baru dicolok setelah sesi berjalan, area lama membuat iPad
 * hanya menampilkan pojok layar. Proses keluar dengan kode gagal supaya
 * systemd menyalakannya lagi dengan ukuran yang benar. */
typedef struct {
    Display *dpy;
    Window root;
    int width, height;
    gboolean changed;
    GMainLoop *loop;
} ScreenWatch;

static gboolean screen_watch_tick(gpointer data)
{
    ScreenWatch *w = data;
    while (XPending(w->dpy)) {
        XEvent ev;
        XNextEvent(w->dpy, &ev);
        if (ev.type == ConfigureNotify && ev.xconfigure.window == w->root &&
            (ev.xconfigure.width != w->width || ev.xconfigure.height != w->height)) {
            w->changed = TRUE;
            g_main_loop_quit(w->loop);
            return G_SOURCE_REMOVE;
        }
    }
    return G_SOURCE_CONTINUE;
}

#endif

static int fail(const char *message)
{
    tsunagu_event("error", "message", message, NULL);
    g_printerr("tsunagupad: %s\n", message);
    return 1;
}

#ifndef G_OS_WIN32
/* Utamakan UxPlay yang dipasang pengguna sendiri. Ini memungkinkan perbaikan
 * upstream dipakai tanpa menimpa paket Ubuntu di /usr/bin. */
static char *find_uxplay(void)
{
    char *local = g_build_filename(g_get_home_dir(), ".local", "bin", "uxplay", NULL);
    if (g_file_test(local, G_FILE_TEST_IS_EXECUTABLE))
        return local;
    g_free(local);
    return g_find_program_in_path("uxplay");
}

#endif

#ifndef G_OS_WIN32
/* Bawaan Xlib mematikan program pada galat apa pun, padahal galat sesaat itu
 * wajar: ukuran layar berganti tepat saat gambarnya sedang diambil. */
static int x11_galat(Display *dpy, XErrorEvent *ev)
{
    if (g_getenv("TSUNAGUPAD_DEBUG"))
        g_printerr("X11: galat %d pada permintaan %d.%d\n", ev->error_code, ev->request_code, ev->minor_code);
    return 0;
}
#endif

/* Ukuran, laju, dan batas bitrate alirannya. */
static void atur_aliran(App *app, int preset, gboolean tambahan)
{
    int max_w = presets[preset].max_w;
    app->fps = presets[preset].fps;
    app->kbps = presets[preset].kbps;
    if (!app->pw || !app->ph) {
        app->pw = app->rw;
        app->ph = app->rh;
    }
    /* Layar tambahan dikirim utuh. Ukurannya sudah dipilih sendiri; dikecilkan lagi oleh
     * kualitas, layar 2360x1640 sampai di iPad selebar 1280 dan tulisannya buram. */
    if (tambahan) {
        max_w = 0;
        app->kbps = CLAMP(app->pw * app->ph / 205, 5000, 16000);
    }
    /* Menyandikan layar penuh tanpa GPU menghabiskan CPU, lalu gambarnya tersendat. */
    gboolean cpu = encoder_di_cpu(app->enc_name);
    if (cpu && !max_w && !tambahan)
        max_w = 1920;
    app->out_w = app->pw;
    app->out_h = app->ph;
    if (max_w && app->pw > max_w) {
        app->out_w = max_w;
        app->out_h = (int) ((gint64) app->ph * max_w / app->pw);
    }
    app->out_w &= ~1;
    app->out_h &= ~1;
    if (cpu && (gint64) app->out_w * app->out_h * app->fps > 1920 * 1200 * 30)
        app->fps = 30;
}

/* Argumennya sudah UTF-8 (lihat main), termasuk di Windows; tanpa ini GLib di sana mengiranya
 * masih dalam huruf bawaan Windows, dan nama yang beraksen menjadi teks acak. */
static gboolean baca_opsi(GOptionContext *ctx, char **argv, GError **err)
{
    char **salinan = g_strdupv(argv);
    gboolean ok = g_option_context_parse_strv(ctx, &salinan, err);
    g_strfreev(salinan);
    return ok;
}

static int cmd_share(char **argv)
{
    App app = { 0 };
    int port = 8765;
#ifdef G_OS_WIN32
    gboolean screen_changed = FALSE;
#else
    static ScreenWatch screen_watch;
#endif
    char *monitor = NULL, *region = NULL, *second = NULL, *cursor = NULL, *web_dir = NULL, *scale = NULL;
    gboolean no_input = FALSE, reset_token = FALSE, no_files = FALSE, review = FALSE;
    app.quality = "lancar";
    app.encoder = "auto";
    app.pen_mode = "auto";
    app.backend = "auto";

    GOptionEntry entries[] = {
        { "port", 'p', 0, G_OPTION_ARG_INT, &port, _("Port HTTP (bawaan 8765)"), "PORT" },
        { "region", 'r', 0, G_OPTION_ARG_STRING, &region, _("Area layar yang dibagikan"), "X,Y,W,H" },
        { "cursor", 0, 0, G_OPTION_ARG_STRING, &cursor, _("Kursor layar kedua: sistem (bawaan) | lokal"), "MODE" },
        { "scale", 0, 0, G_OPTION_ARG_STRING, &scale, _("Skala layar kedua: 1 (bawaan), 1.25, 1.5, 2, atau ikut"), "S" },
#ifdef G_OS_WIN32
        { "second", 0, 0, G_OPTION_ARG_STRING, &second, _("iPad jadi layar kedua, mis. 1280x800"), "WxH" },
        { "monitor", 'm', 0, G_OPTION_ARG_STRING, &monitor,
          _("Monitor yang dibagikan: primary (bawaan), nomor urut, atau nama seperti \\\\.\\DISPLAY2"), "MON" },
#else
        { "second", 0, 0, G_OPTION_ARG_STRING, &second, _("iPad jadi layar kedua, mis. 1280x800 (Wayland)"), "WxH" },
        { "monitor", 'm', 0, G_OPTION_ARG_STRING, &monitor,
          _("Monitor yang dibagikan di Wayland: primary (bawaan) atau nama dari `tsunagupad monitors`"), "MON" },
#endif
        { "quality", 'q', 0, G_OPTION_ARG_STRING, &app.quality, "hemat | lancar | seimbang | tajam | monitor", "Q" },
#ifdef G_OS_WIN32
        { "encoder", 'e', 0, G_OPTION_ARG_STRING, &app.encoder, "auto | nvidia | intel | amd | mf | cpu | cpu-sw", "ENC" },
#else
        { "encoder", 'e', 0, G_OPTION_ARG_STRING, &app.encoder, "auto | nvidia | intel-lp | intel | tegra | vic-x264 | cpu", "ENC" },
#endif
        { "pen", 0, 0, G_OPTION_ARG_STRING, &app.pen_mode, "Apple Pencil: auto | tablet | mouse", "MODE" },
#ifdef G_OS_WIN32
        { "backend", 0, 0, G_OPTION_ARG_STRING, &app.backend, _("Tangkap layar: auto | dxgi"), "B" },
        { "izin-stdin", 0, 0, G_OPTION_ARG_NONE, &app.izin_stdin,
          _("Perangkat baru diizinkan lewat panel (baris \"izin SIDIK 1|0\" di stdin)"), NULL },
#else
        { "backend", 0, 0, G_OPTION_ARG_STRING, &app.backend, _("Tangkap layar: auto | x11 | gnome | portal"), "B" },
#endif
        { "no-input", 0, 0, G_OPTION_ARG_NONE, &no_input, _("iPad hanya menonton, tanpa kontrol"), NULL },
        { "allow-public", 0, 0, G_OPTION_ARG_NONE, &app.allow_public,
          _("Terima iPad dari alamat publik (bawaan: hanya jaringan lokal dan Tailscale)"), NULL },
        { "no-cable", 0, 0, G_OPTION_ARG_NONE, &app.no_cable,
          _("Perlakukan kabel USB-C seperti jaringan biasa: tetap perlu QR dan izin"), NULL },
        { "no-localsend", 0, 0, G_OPTION_ARG_NONE, &no_files, _("Jangan terima berkas dari aplikasi LocalSend"), NULL },
        { "review", 0, 0, G_OPTION_ARG_NONE, &review, REVIEW_KET, NULL },
        { "test-source", 0, 0, G_OPTION_ARG_NONE, &app.test_source, _("Pola uji, bukan layar asli"), NULL },
        { "web-dir", 0, 0, G_OPTION_ARG_FILENAME, &web_dir, _("Folder halaman web iPad"), "DIR" },
        { "reset-token", 0, 0, G_OPTION_ARG_NONE, &reset_token, _("Buat kode akses baru"), NULL },
        { "pick-screen", 0, 0, G_OPTION_ARG_NONE, &app.pick_screen,
          _("Tanya lagi layar mana yang dibagikan (--backend portal)"), NULL },
        { NULL },
    };
    GOptionContext *ctx = g_option_context_new(_("- bagikan layar komputer ke iPad"));
    g_option_context_add_main_entries(ctx, entries, NULL);
    GError *err = NULL;
    if (!baca_opsi(ctx, argv, &err))
        return fail(err->message);
    g_option_context_free(ctx);

    gst_init(NULL, NULL);
    app.port = port;
    app.allow_input = !no_input;

    int preset = -1;
    for (guint i = 0; i < G_N_ELEMENTS(presets); i++)
        if (g_str_equal(presets[i].name, app.quality))
            preset = i;
    if (preset < 0)
        return fail(_("Kualitas tidak dikenal (pilih hemat, lancar, seimbang, tajam, atau monitor)"));
    app.web_dir = find_web_dir(web_dir);
    if (!app.web_dir)
        return fail(_("Folder web Tsunagu-Pad tidak ditemukan (pakai --web-dir)"));

#ifdef G_OS_WIN32
    if (!g_str_equal(app.backend, "auto") && !g_str_equal(app.backend, "dxgi"))
        return fail(_("Backend tidak dikenal (di Windows pilih auto atau dxgi)"));

    app.loop = g_main_loop_new(NULL, FALSE);
    win_quit_watch(app.loop);

    /* Proses lama yang masih memegang port dihentikan dulu, lalu encoder dicek
     * sebelum monitor virtual dipasang, supaya tata letak layar tidak berubah
     * percuma bila ternyata tidak ada encoder yang jalan. */
    win_stop_stale_share(app.port);
    app.enc_name = encoder_pick(app.encoder);
    if (!app.enc_name)
        return fail(_("Tidak ada encoder H.264 yang jalan. Pasang ulang Tsunagu-Pad untuk memulihkan plugin GStreamer."));
    if (!app.test_source) {
        GstElementFactory *dxgi = gst_element_factory_find("d3d11screencapturesrc");
        if (!dxgi)
            return fail(_("Plugin GStreamer untuk menangkap layar (d3d11screencapturesrc) tidak ditemukan. Pasang ulang Tsunagu-Pad."));
        gst_object_unref(dxgi);
    }

    if (second) {
        int vw = 0, vh = 0;
        if (sscanf(second, "%dx%d", &vw, &vh) != 2 || vw < 320 || vh < 240)
            return fail("Format --second harus LEBARxTINGGI, mis. 1280x800");
        /* Skala menentukan luas ruang kerja di iPad, sama seperti di Ubuntu:
         * 1 berarti ukuran yang diminta itu juga ukuran desktopnya, "ikut"
         * menyamakan dengan monitor utama. */
        double vscale = 1.0;
        if (scale && g_str_equal(scale, "ikut"))
            vscale = 0;
        else if (scale) {
            char *endp = NULL;
            vscale = g_ascii_strtod(scale, &endp);
            if (endp == scale || vscale < 0.5 || vscale > 4)
                return fail(_("Nilai --scale harus antara 0.5 dan 4, atau kata ikut"));
        }
        if (win_diminta_berhenti())
            return 0;
        GError *verr = NULL;
        app.vdisp = vdisp_open(vw & ~1, vh & ~1, vscale, &verr);
        if (!app.vdisp)
            return fail(verr ? verr->message : _("Monitor virtual gagal dibuat"));
        WinMonitor vm;
        if (!win_monitor_by_device(vdisp_device(app.vdisp), &vm)) {
            vdisp_close(app.vdisp);
            return fail(_("Monitor virtual tidak muncul di Windows"));
        }
        app.monitor = g_strdup(vm.device);
        app.rx = vm.x;
        app.ry = vm.y;
        app.rw = vm.width;
        app.rh = vm.height;
        /* Kursor asli dari Windows ikut digambar ke video; "lokal" mematikannya. */
        app.hide_cursor = g_strcmp0(cursor, "lokal") == 0;
        tsunagu_event("second", "state", "placed", "monitor", vm.device, NULL);
    } else if (app.test_source) {
        app.rw = 1920;
        app.rh = 1080;
    } else {
        WinMonitor mon;
        int qx = 0, qy = 0, qw = 0, qh = 0;
        if (region) {
            if (sscanf(region, "%d,%d,%d,%d", &qx, &qy, &qw, &qh) != 4 || qw < 16 || qh < 16)
                return fail(_("Format --region harus X,Y,LEBAR,TINGGI"));
            /* Area dipotong dari monitor yang memuat sudut kiri atasnya. */
            char *spec = g_strdup_printf("@%d,%d", qx, qy);
            gboolean found = win_monitor_find(spec, &mon);
            g_free(spec);
            if (!found)
                return fail(_("Tidak ada monitor di titik --region itu"));
        } else if (!win_monitor_find(monitor, &mon)) {
            return fail(monitor ? _("Monitor yang diminta tidak ditemukan. Lihat daftarnya dengan: tsunagupad monitors")
                                : _("Tidak ada monitor aktif untuk dibagikan"));
        }
        app.monitor = g_strdup(mon.device);
        if (region) {
            int x0 = CLAMP(qx, mon.x, mon.x + mon.width - 16);
            int y0 = CLAMP(qy, mon.y, mon.y + mon.height - 16);
            app.rw = MIN(qw, mon.x + mon.width - x0);
            app.rh = MIN(qh, mon.y + mon.height - y0);
            app.rx = x0;
            app.ry = y0;
            app.crop = TRUE;
            app.crop_x = x0 - mon.x;
            app.crop_y = y0 - mon.y;
        } else {
            app.rx = mon.x;
            app.ry = mon.y;
            app.rw = mon.width;
            app.rh = mon.height;
        }
    }
    /* Encoder di GPU yang menggambar monitornya. Dulu NVIDIA selalu dipilih
     * lebih dulu; di laptop Optimus layar bawaan ada di GPU Intel, sehingga
     * setiap frame disalin antar-GPU lewat memori biasa dan aliran tersendat. */
    if (!app.test_source && (!app.encoder || g_str_equal(app.encoder, "auto"))) {
        guint vendor = win_monitor_gpu_vendor(app.monitor);
        const char *want = vendor == 0x8086 ? "intel" : vendor == 0x10DE ? "nvidia"
                         : (vendor == 0x1002 || vendor == 0x1022) ? "amd" : NULL;
        if (want && g_strcmp0(app.enc_name, want) != 0) {
            const char *better = encoder_try(want);
            if (better)
                app.enc_name = better;
        }
    }
#else
    if (!g_strv_contains((const char *const[]) { "auto", "x11", "gnome", "portal", NULL }, app.backend))
        return fail(_("Backend tidak dikenal (pilih auto, x11, gnome, atau portal)"));
    XSetErrorHandler(x11_galat);
    gboolean use_portal = g_str_equal(app.backend, "portal") || g_str_equal(app.backend, "gnome") ||
        (g_str_equal(app.backend, "auto") && !app.test_source && !region &&
         g_strcmp0(g_getenv("XDG_SESSION_TYPE"), "wayland") == 0);

    /* Layar kedua memakai monitor virtual kompositor Wayland. Di Xorg jalur itu
     * tidak ada; dulu opsinya diam-diam diabaikan dan pengguna mengira layar
     * keduanya gagal, jadi sekarang ditolak dengan jelas. */
    if (second && !use_portal)
        return fail(_("Layar kedua hanya ada di sesi Wayland. Sesi ini Xorg: keluar dan "
                    "masuk lagi memilih Ubuntu on Wayland, atau jalankan tanpa --second "
                    "untuk membagikan layar yang ada."));

    /* Encoder dicek dulu supaya jendela izin GNOME tidak muncul bila ternyata tidak bisa jalan. */
    stop_stale(match_lama, &(Lama) { .port = app.port });
    app.enc_name = encoder_pick(app.encoder);
    if (!app.enc_name)
        return fail(_("Tidak ada encoder H.264 yang jalan. Jalankan install.sh untuk memasang plugin GStreamer."));

    if (use_portal) {
        GstElementFactory *pw = gst_element_factory_find("pipewiresrc");
        if (!pw)
            return fail(_("Plugin GStreamer untuk PipeWire belum terpasang. Jalankan install.sh (atau: sudo apt install gstreamer1.0-pipewire)"));
        gst_object_unref(pw);
        GError *perr = NULL;
        if (second) {
            if (!virtmon_available())
                return fail(_("Layar kedua hanya tersedia di sesi Wayland GNOME. "
                            "Di mesin tanpa layar (misalnya Jetson), jalankan dulu sesi "
                            "GNOME-nya, lalu jalankan perintah ini di dalam sesi itu."));
            int vw = 0, vh = 0;
            if (sscanf(second, "%dx%d", &vw, &vh) != 2 || vw < 320 || vh < 240)
                return fail("Format --second harus LEBARxTINGGI, mis. 1280x800");
            GError *verr = NULL;
            /* Kursor asli dari laptop ikut ditampilkan. Mutter mengirim posisi
             * dan gambarnya lewat metadata, lalu ditempel ke tiap frame. Mode
             * "lokal" mematikannya dan iPad menggambar penunjuknya sendiri. */
            /* Skala menentukan luas ruang kerja di iPad: pada skala 1 ukuran
             * yang diminta itu juga ukuran desktopnya, pada skala 1,5 ruangnya
             * dua pertiga tetapi tulisannya lebih besar. "ikut" menyamakan
             * dengan monitor utama. */
            double vscale = 1.0;
            if (scale && g_str_equal(scale, "ikut"))
                vscale = 0;
            else if (scale) {
                char *endp = NULL;
                vscale = g_ascii_strtod(scale, &endp);
                if (endp == scale || vscale < 0.5 || vscale > 4)
                    return fail(_("Nilai --scale harus antara 0.5 dan 4, atau kata ikut"));
            }
            app.virtmon = virtmon_open(&app, vw & ~1, vh & ~1,
                                       g_strcmp0(cursor, "lokal") == 0, vscale, &verr);
            if (!app.virtmon)
                return fail(verr ? verr->message : _("Monitor virtual gagal dibuat"));
            virtmon_size(app.virtmon, &app.rw, &app.rh);
            app.rx = app.ry = 0;
        } else {
            app.layar = monitor;
            if (!g_str_equal(app.backend, "portal") && virtmon_available())
                app.portal = portal_open_gnome(&app, &perr);
            if (!app.portal && g_str_equal(app.backend, "gnome"))
                return fail(perr ? perr->message : _("Sesi ini bukan GNOME di Wayland"));
            if (!app.portal) {
                if (perr)
                    g_printerr(_("tsunagupad: lewat GNOME langsung gagal (%s), memakai portal\n"), perr->message);
                g_clear_error(&perr);
                app.portal = portal_open(&app, &perr);
            }
            if (!app.portal)
                return fail(perr ? perr->message : _("Sesi layar Wayland gagal dibuka"));
            int px, py;
            portal_geometry(app.portal, &px, &py, &app.rw, &app.rh);
            portal_pixels(app.portal, &app.pw, &app.ph);
            app.rx = app.ry = 0;
            if (app.rw < 16 || app.rh < 16)
                return fail(_("Ukuran layar dari portal tidak valid"));
        }
    } else if (region) {
        if (sscanf(region, "%d,%d,%d,%d", &app.rx, &app.ry, &app.rw, &app.rh) != 4 || app.rw < 16 || app.rh < 16)
            return fail(_("Format --region harus X,Y,LEBAR,TINGGI"));
    } else if (app.test_source) {
        app.rw = 1920;
        app.rh = 1080;
    } else {
        Display *dpy = XOpenDisplay(NULL);
        if (!dpy)
            return fail(_("Tidak bisa membuka display X11. Tsunagu-Pad saat ini butuh sesi \"Ubuntu on Xorg\"."));
        app.rw = DisplayWidth(dpy, DefaultScreen(dpy));
        app.rh = DisplayHeight(dpy, DefaultScreen(dpy));
        screen_watch.dpy = dpy;
        screen_watch.root = DefaultRootWindow(dpy);
        screen_watch.width = app.rw;
        screen_watch.height = app.rh;
        XSelectInput(dpy, screen_watch.root, StructureNotifyMask);
    }
#endif /* G_OS_WIN32 */

    atur_aliran(&app, preset, second != NULL);
    app.token = load_token(reset_token);

    if (app.allow_input)
        app.input = input_new(&app);

#ifndef G_OS_WIN32
    app.loop = g_main_loop_new(NULL, FALSE);
#endif
    if (!server_start(&app, &err)) {
#ifdef G_OS_WIN32
        vdisp_close(app.vdisp);
#endif
        return fail(err->message);
    }
    if (review)
        tinjau_mulai(&app);

    if (!no_files)
        mulai_localsend(&app);

    Siap siap = { .app = &app };
    siap_hitung(&siap);
    siap_kabari(&siap);
    tinjau_kabari();
    guint siap_timer = g_timeout_add_seconds(5, siap_dicek, &siap);
    g_printerr(_("Tsunagu-Pad siap. Buka di Safari iPad: %s\n"), siap.pertama);

#ifdef G_OS_WIN32
    /* Monitor yang dibagikan bisa dicabut atau diubah resolusinya. Area lama
     * membuat iPad hanya menampilkan sebagian layar, jadi proses keluar dengan
     * kode 3 dan panel menyalakannya lagi dengan ukuran yang benar. Layar kedua
     * tidak diawasi: tata letaknya justru diubah oleh program ini sendiri. */
    if (app.monitor && !app.vdisp)
        win_screen_watch(&app, app.loop, &screen_changed);
    if (!win_diminta_berhenti())
        g_main_loop_run(app.loop);

    g_source_remove(siap_timer);
    localsend_free(g_steal_pointer(&app.localsend));
    server_stop(&app);
    share_stop(&app);
    penulis_henti();
    tinjau_henti();
    input_free(app.input);
    vdisp_close(app.vdisp);
    g_free(app.monitor);
#else
    g_unix_signal_add(SIGINT, on_quit_signal, app.loop);
    g_unix_signal_add(SIGTERM, on_quit_signal, app.loop);
    if (screen_watch.dpy) {
        screen_watch.loop = app.loop;
        g_timeout_add(1000, screen_watch_tick, &screen_watch);
    }
    g_main_loop_run(app.loop);

    g_source_remove(siap_timer);
    localsend_free(g_steal_pointer(&app.localsend));
    server_stop(&app);
    share_stop(&app);
    penulis_henti();
    tinjau_henti();
    if (screen_watch.dpy)
        XCloseDisplay(screen_watch.dpy);
    input_free(app.input);
    virtmon_close(app.virtmon);
    portal_free(app.portal);
#endif
    g_main_loop_unref(app.loop);
    g_free(siap.urls);
    g_free(siap.pertama);
    g_free(siap.jalur);
    g_free(app.token);
    g_free(app.web_dir);
#ifdef G_OS_WIN32
    if (screen_changed) {
#else
    if (screen_watch.changed || app.layar_berubah) {
#endif
        g_printerr(_("tsunagupad: ukuran layar berubah, perlu dinyalakan ulang\n"));
        return 3;
    }
    return 0;
}

#ifdef G_OS_WIN32
/* Jawabannya perlu sampai sedetik, jadi dicari sebelum jendela iPad membutuhkannya. */
static gpointer bluetooth_cek(gpointer data)
{
    return GINT_TO_POINTER(bthid_ada());
}
#endif

/* Layar perangkat lain di komputer ini: iPad lewat AirPlay (src/airplay.c), HP
 * Android lewat kabel USB atau Wi-Fi (src/hp.c), dan Jetson lewat kabel USB-C
 * (src/jetson.c). Semuanya siap sekaligus; yang datang langsung ditampilkan. */
static int cmd_receive(char **argv)
{
    App app = { 0 };
    int port = 8765;
#ifdef G_OS_WIN32
    AirplayOpsi airplay = { .nama = "Tsunagu-Pad Windows", .fps = 60 };
#else
    AirplayOpsi airplay = { .nama = "Tsunagu-Pad Ubuntu", .fps = 60 };
#endif
    gboolean no_airplay = FALSE, no_window = FALSE, no_files = FALSE, review = FALSE, reset_token = FALSE;
    char *web_dir = NULL;

    GOptionEntry entries[] = {
        { "name", 'n', 0, G_OPTION_ARG_STRING, &airplay.nama, _("Nama yang muncul di Screen Mirroring iPad"), _("NAMA") },
        { "fps", 0, 0, G_OPTION_ARG_INT, &airplay.fps, _("AirPlay: frame per detik maksimum (bawaan 60)"), "N" },
        { "fullscreen", 'f', 0, G_OPTION_ARG_NONE, &airplay.penuh, _("AirPlay: tampilkan layar penuh"), NULL },
        { "pin", 0, 0, G_OPTION_ARG_NONE, &airplay.pin, "AirPlay: minta PIN 4 digit saat menyambung", NULL },
        { "no-audio", 0, 0, G_OPTION_ARG_NONE, &airplay.tanpa_suara, "AirPlay: tanpa suara", NULL },
        { "no-airplay", 0, 0, G_OPTION_ARG_NONE, &no_airplay, _("Tanpa AirPlay: hanya HP Android dan Jetson"), NULL },
        { "port", 'p', 0, G_OPTION_ARG_INT, &port, _("Port untuk HP dan pengiriman berkas (bawaan 8765)"), "PORT" },
        { "no-cable", 0, 0, G_OPTION_ARG_NONE, &app.no_cable, _("Abaikan HP dan Jetson yang ditancapkan ke USB"), NULL },
        { "no-localsend", 0, 0, G_OPTION_ARG_NONE, &no_files, _("Jangan terima berkas dari aplikasi LocalSend"), NULL },
        { "review", 0, 0, G_OPTION_ARG_NONE, &review, REVIEW_KET, NULL },
        { "no-window", 0, 0, G_OPTION_ARG_NONE, &no_window, _("Jangan membuka jendela (untuk uji)"), NULL },
        { "allow-public", 0, 0, G_OPTION_ARG_NONE, &app.allow_public,
          _("Terima HP dari alamat publik (bawaan: hanya jaringan lokal dan Tailscale)"), NULL },
#ifdef G_OS_WIN32
        { "izin-stdin", 0, 0, G_OPTION_ARG_NONE, &app.izin_stdin,
          _("Perangkat baru diizinkan lewat panel (baris \"izin SIDIK 1|0\" di stdin)"), NULL },
#endif
        { "web-dir", 0, 0, G_OPTION_ARG_FILENAME, &web_dir, _("Folder halaman web"), "DIR" },
        { "reset-token", 0, 0, G_OPTION_ARG_NONE, &reset_token, _("Buat kode akses baru"), NULL },
        { NULL },
    };
    GOptionContext *ctx = g_option_context_new(_("- tampilkan layar iPad, HP, atau Jetson di komputer ini"));
    g_option_context_add_main_entries(ctx, entries, NULL);
    GError *err = NULL;
    if (!baca_opsi(ctx, argv, &err))
        return fail(err->message);
    g_option_context_free(ctx);

    app.port = port;
    app.web_dir = find_web_dir(web_dir);
    if (!app.web_dir)
        return fail(_("Folder web Tsunagu-Pad tidak ditemukan (pakai --web-dir)"));
    app.loop = g_main_loop_new(NULL, FALSE);

#ifdef G_OS_WIN32
    win_quit_watch(app.loop);
    win_stop_stale_receive();
    win_stop_stale_share(port);
#else
    /* Tanpa AirPlay di sini, UxPlay bernama sama itu milik program lain yang sedang dipakai. */
    stop_stale(match_lama, &(Lama) { .port = port, .airplay = no_airplay ? NULL : airplay.nama });
#endif

    app.token = load_token(reset_token);
    app.nama_airplay = airplay.nama;
    app.hp = hp_new(&app, !app.no_cable, !no_window);
    if (!server_start(&app, &err))
        return fail(err->message);
    if (review)
        tinjau_mulai(&app);
    if (!no_files)
        mulai_localsend(&app);
    app.jetson = app.no_cable ? NULL : jetson_new(!no_window);
    app.ipad = ipad_new(&app, !no_window, airplay.penuh);
    airplay.gambar = ipad_port_gambar(app.ipad);

#ifdef G_OS_WIN32
    g_thread_unref(g_thread_new("bluetooth-cek", bluetooth_cek, NULL));
    char *uxplay = no_airplay ? NULL : win_find_uxplay();
    if (uxplay)
        win_stop_stale_uxplay(uxplay);
#else
    char *uxplay = no_airplay ? NULL : find_uxplay();
#endif
    app.airplay = uxplay ? airplay_new(uxplay, &airplay) : NULL;
    g_free(uxplay);
    if (app.airplay)
        tsunagu_event("receiver", "state", "starting", "name", airplay.nama, NULL);
    else if (!no_airplay)
        tsunagu_event("warning", "message",
#ifdef G_OS_WIN32
                      _("UxPlay tidak ditemukan, jadi AirPlay dari iPad tidak aktif. Pasang ulang Tsunagu-Pad."), NULL);
#else
                      _("UxPlay belum terpasang, jadi AirPlay dari iPad tidak aktif. Jalankan ./install.sh "
                      "(atau: sudo apt install uxplay)."), NULL);
#endif

    Siap siap = { .app = &app };
    siap_hitung(&siap);
    siap_kabari(&siap);
    tinjau_kabari();
    guint siap_timer = g_timeout_add_seconds(5, siap_dicek, &siap);
    g_printerr(_("Tsunagu-Pad siap. Tancapkan HP atau Jetson, pilih %s di Screen Mirroring iPad, atau buka %s\n"),
               airplay.nama, siap.pertama);

#ifdef G_OS_WIN32
    if (!win_diminta_berhenti())
#else
    g_unix_signal_add(SIGINT, on_quit_signal, app.loop);
    g_unix_signal_add(SIGTERM, on_quit_signal, app.loop);
#endif
        g_main_loop_run(app.loop);

    g_source_remove(siap_timer);
    airplay_free(g_steal_pointer(&app.airplay));
    ipad_free(g_steal_pointer(&app.ipad));
    jetson_free(g_steal_pointer(&app.jetson));
    localsend_free(g_steal_pointer(&app.localsend));
    hp_free(g_steal_pointer(&app.hp));
    server_stop(&app);
    penulis_henti();
    tinjau_henti();
    g_main_loop_unref(app.loop);
    g_free(siap.urls);
    g_free(siap.pertama);
    g_free(siap.jalur);
    g_free(app.token);
    g_free(app.web_dir);
    return 0;
}

/* Cepat dan tanpa uji encoder: dipanggil panel setiap kali dimuat. */
static int cmd_capabilities(void)
{
    char *model = caps_model();
#ifdef G_OS_WIN32
    /* Di Windows ada dua kemampuan tambahan yang dipakai panel: layar kedua
     * (driver layar virtual terpasang) dan layanan untuk layar login. */
    tsunagu_event("capabilities", "model", model, "jetson", caps_is_jetson() ? "yes" : "no",
                  "hotspot", caps_hotspot(), "pencil", caps_has_uinput() ? "tablet" : "mouse",
                  "second", vdisp_available() ? "yes" : "no",
                  "service", win_service_installed() ? "yes" : "no",
                  "ipad", bthid_ada() ? "yes" : "no", "os", "windows", NULL);
#else
    tsunagu_event("capabilities", "model", model, "jetson", caps_is_jetson() ? "yes" : "no",
                  "hotspot", caps_hotspot(), "pencil", caps_has_uinput() ? "tablet" : "mouse",
                  "ipad", bthid_ada() ? "yes" : "no", NULL);
#endif
    g_free(model);
    return 0;
}

static int cmd_probe(void)
{
    gst_init(NULL, NULL);
    const char *enc = encoder_pick("auto");
#ifdef G_OS_WIN32
    char *uxplay = win_find_uxplay();
    GstElementFactory *cap = gst_element_factory_find("d3d11screencapturesrc");
    tsunagu_event("probe", "encoder", enc ? enc : "", "uxplay", uxplay ? "yes" : "no",
                  "capture", cap ? "yes" : "no", NULL);
    if (cap)
        gst_object_unref(cap);
#else
    char *uxplay = find_uxplay();
    GstElementFactory *pw = gst_element_factory_find("pipewiresrc");
    tsunagu_event("probe", "encoder", enc ? enc : "", "uxplay", uxplay ? "yes" : "no",
                  "pipewire", pw ? "yes" : "no", NULL);
    if (pw)
        gst_object_unref(pw);
#endif
    g_free(uxplay);
    return enc ? 0 : 1;
}

/* Dipakai panel untuk QR WiFi hotspot. */
static int cmd_qr(int argc, char **argv)
{
    if (argc < 2)
        return fail(_("Pemakaian: tsunagupad qr TEKS"));
    char *rows = qr_rows(argv[1]);
    if (!rows)
        return fail(_("Teks terlalu panjang untuk QR"));
    tsunagu_event("qr", "rows", rows, NULL);
    g_free(rows);
    return 0;
}

#ifndef G_OS_WIN32

/* ---------- kendali dari jarak jauh (SSH) ---------- */

static char *runtime_path(const char *name)
{
    const char *dir = g_get_user_runtime_dir();
    return g_build_filename(dir, name, NULL);
}

static char *session_log_path(void)
{
    char *dir = g_build_filename(g_get_user_cache_dir(), "tsunagupad", NULL);
    g_mkdir_with_parents(dir, 0700);
    char *path = g_build_filename(dir, "session.log", NULL);
    g_free(dir);
    return path;
}

/* Lewat SSH tidak ada variabel sesi grafis, padahal portal dan kompositor
 * hanya bisa dihubungi melalui bus sesi pengguna. */
static void adopt_session_env(void)
{
    const char *runtime = g_get_user_runtime_dir();
    if (!g_getenv("DBUS_SESSION_BUS_ADDRESS")) {
        char *bus = g_build_filename(runtime, "bus", NULL);
        if (g_file_test(bus, G_FILE_TEST_EXISTS)) {
            char *value = g_strdup_printf("unix:path=%s", bus);
            g_setenv("DBUS_SESSION_BUS_ADDRESS", value, TRUE);
            g_free(value);
        }
        g_free(bus);
    }
    if (!g_getenv("WAYLAND_DISPLAY")) {
        GDir *dir = g_dir_open(runtime, 0, NULL);
        const char *name;
        while (dir && (name = g_dir_read_name(dir))) {
            if (g_str_has_prefix(name, "wayland-") && !g_str_has_suffix(name, ".lock")) {
                g_setenv("WAYLAND_DISPLAY", name, TRUE);
                break;
            }
        }
        if (dir)
            g_dir_close(dir);
    }
    if (!g_getenv("DISPLAY"))
        g_setenv("DISPLAY", ":0", TRUE);
}

static pid_t running_share(void)
{
    GDir *dir = g_dir_open("/proc", 0, NULL);
    const char *name;
    pid_t found = 0;
    while (dir && (name = g_dir_read_name(dir))) {
        char *end;
        pid_t pid = (pid_t) strtol(name, &end, 10);
        if (*end || pid <= 1 || pid == getpid())
            continue;
        if (still_matches(pid, match_share, NULL)) {
            found = pid;
            break;
        }
    }
    if (dir)
        g_dir_close(dir);
    return found;
}

/* Baris "ready" terakhir dari log sesi; berisi alamat untuk iPad. */
static char *last_ready_urls(void)
{
    char *log = session_log_path();
    char *data = NULL;
    g_file_get_contents(log, &data, NULL, NULL);
    g_free(log);
    if (!data)
        return NULL;
    char *urls = NULL;
    char **lines = g_strsplit(data, "\n", -1);
    for (int i = 0; lines[i]; i++) {
        const char *key = strstr(lines[i], "\"urls\":\"");
        if (!key)
            continue;
        key += 8;
        const char *end = strchr(key, '"');
        if (end) {
            g_free(urls);
            urls = g_strndup(key, end - key);
        }
    }
    g_strfreev(lines);
    g_free(data);
    return urls;
}

static int cmd_status(void);

static int cmd_on(int argc, char **argv)
{
    adopt_session_env();
    if (running_share()) {
        g_print(_("Tsunagu-Pad sudah berjalan.\n"));
        return cmd_status();
    }

    char *self = g_file_read_link("/proc/self/exe", NULL);
    GPtrArray *args = g_ptr_array_new();
    g_ptr_array_add(args, self ? self : (char *) "tsunagupad");
    g_ptr_array_add(args, "share");
    for (int i = 1; i < argc; i++)
        g_ptr_array_add(args, argv[i]);
    g_ptr_array_add(args, NULL);

    char *log = session_log_path();
    int fd = open(log, O_WRONLY | O_CREAT | O_TRUNC, 0600);
    if (fd < 0) {
        g_free(log);
        return fail(_("Tidak bisa menulis log sesi"));
    }

    pid_t pid = fork();
    if (pid == 0) {
        setsid();
        g_setenv("TSUNAGUPAD_DETACHED", "1", TRUE);
        dup2(fd, STDOUT_FILENO);
        dup2(fd, STDERR_FILENO);
        close(fd);
        prctl(PR_SET_PDEATHSIG, 0);
        execv(args->pdata[0], (char **) args->pdata);
        _exit(127);
    }
    close(fd);
    g_ptr_array_free(args, TRUE);
    if (pid < 0) {
        g_free(log);
        return fail(_("Gagal menjalankan proses berbagi layar"));
    }

    char *pidfile = runtime_path("tsunagupad.pid");
    char *text = g_strdup_printf("%d\n", (int) pid);
    g_file_set_contents(pidfile, text, -1, NULL);
    g_free(text);
    g_free(pidfile);

    g_print(_("Menunggu izin berbagi layar di layar laptop…\n"));
    for (int i = 0; i < 120; i++) {
        g_usleep(500 * 1000);
        char *urls = last_ready_urls();
        if (urls) {
            g_print(_("Aktif. Buka di iPad:\n"));
            char **list = g_strsplit(urls, " ", -1);
            for (int u = 0; list[u]; u++)
                g_print("  %s\n", list[u]);
            g_strfreev(list);
            g_free(urls);
            g_free(log);
            return 0;
        }
        if (!running_share()) {
            g_printerr(_("Gagal. Lihat %s\n"), log);
            g_free(log);
            return 1;
        }
    }
    g_print(_("Belum ada jawaban. Dialog izin menunggu di layar laptop; lihat %s\n"), log);
    g_free(log);
    return 0;
}

static int cmd_off(void)
{
    pid_t pid = running_share();
    if (!pid) {
        g_print(_("Tsunagu-Pad tidak sedang berjalan.\n"));
        return 0;
    }
    stop_stale(match_share, NULL);
    g_print(_("Tsunagu-Pad dihentikan.\n"));
    return 0;
}

static int cmd_status(void)
{
    pid_t pid = running_share();
    int argc = 0;
    char **argv = pid ? process_argv(pid, &argc) : NULL;
    g_print(_("Berbagi layar : %s\n"), argv ? _("aktif") : _("mati"));
    if (argv) {
        char *urls = tsunagu_urls(port_dari(argv, argc));
        char **list = g_strsplit(urls, " ", -1);
        for (int u = 0; list[u]; u++)
            g_print(_("Alamat        : %s\n"), list[u]);
        g_strfreev(list);
        g_free(urls);
    }
    g_strfreev(argv);
    char *out = NULL;
    if (g_spawn_command_line_sync("systemctl is-active tsunagupad-hotspot.service",
                                  &out, NULL, NULL, NULL) && out) {
        g_strstrip(out);
        g_print("Hotspot       : %s\n", out);
    }
    g_free(out);
    return pid ? 0 : 1;
}

static int cmd_hotspot(const char *what)
{
    if (g_strcmp0(what, "on") != 0 && g_strcmp0(what, "off") != 0)
        return fail(_("Pemakaian: tsunagupad hotspot on|off"));
    char *cmd = g_strdup_printf("systemctl %s tsunagupad-hotspot.service",
                                g_str_equal(what, "on") ? "start" : "stop");
    int status = 0;
    char *err = NULL;
    gboolean ok = g_spawn_command_line_sync(cmd, NULL, &err, &status, NULL) && status == 0;
    g_free(cmd);
    if (!ok) {
        g_printerr("%s", err && *err ? err : _("Gagal mengubah hotspot.\n"));
        g_printerr(_("Lewat SSH, polkit meminta hak administrator. Coba dengan sudo.\n"));
    } else {
        g_print("Hotspot %s.\n", g_str_equal(what, "on") ? "dinyalakan" : "dimatikan");
    }
    g_free(err);
    return ok ? 0 : 1;
}

/* Jendela pemilih berkas bawaan desktop. */
typedef struct {
    GMainLoop *loop;
    char **uri;
} Pilihan;

static void pilihan_dijawab(GDBusConnection *bus, const char *pengirim, const char *jalur, const char *iface,
                            const char *sinyal, GVariant *isi, gpointer data)
{
    Pilihan *p = data;
    guint32 jawab;
    GVariant *hasil;
    g_variant_get(isi, "(u@a{sv})", &jawab, &hasil);
    if (jawab == 0)
        g_variant_lookup(hasil, "uris", "^as", &p->uri);
    g_variant_unref(hasil);
    g_main_loop_quit(p->loop);
}

/* NULL tanpa galat = dibatalkan. */
static char **pilih_berkas(GDBusConnection *bus, GError **error)
{
    char *nama = g_strdelimit(g_strdup(g_dbus_connection_get_unique_name(bus) + 1), ".", '_');
    char *token = g_strdup_printf("tsunagu%u", g_random_int());
    char *jalur = g_strdup_printf("/org/freedesktop/portal/desktop/request/%s/%s", nama, token);
    Pilihan p = { .loop = g_main_loop_new(NULL, FALSE) };
    guint sub = g_dbus_connection_signal_subscribe(bus, "org.freedesktop.portal.Desktop",
                                                   "org.freedesktop.portal.Request", "Response", jalur, NULL,
                                                   G_DBUS_SIGNAL_FLAGS_NONE, pilihan_dijawab, &p, NULL);
    GVariantBuilder o;
    g_variant_builder_init(&o, G_VARIANT_TYPE_VARDICT);
    g_variant_builder_add(&o, "{sv}", "handle_token", g_variant_new_string(token));
    g_variant_builder_add(&o, "{sv}", "multiple", g_variant_new_boolean(TRUE));
    g_variant_builder_add(&o, "{sv}", "accept_label", g_variant_new_string("Kirim"));
    GVariant *r = g_dbus_connection_call_sync(bus, "org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop",
                                              "org.freedesktop.portal.FileChooser", "OpenFile",
                                              g_variant_new("(ssa{sv})", "", _("Kirim berkas ke iPad atau HP"), &o),
                                              G_VARIANT_TYPE("(o)"), G_DBUS_CALL_FLAGS_NONE, -1, NULL, error);
    if (r) {
        g_variant_unref(r);
        g_main_loop_run(p.loop);
    }
    g_dbus_connection_signal_unsubscribe(bus, sub);
    g_main_loop_unref(p.loop);
    g_free(jalur);
    g_free(token);
    g_free(nama);
    return p.uri;
}

/* Dititipkan ke Tsunagu-Pad yang sedang jalan (mode apa pun) lewat D-Bus. Tanpa nama
 * berkas, pengguna memilihnya di jendela. */
static int cmd_send(int argc, char **argv)
{
    if (argc > 1 && (g_str_equal(argv[1], "-h") || g_str_equal(argv[1], "--help"))) {
        g_print(_("Pemakaian: tsunagupad send [BERKAS...]\n"));
        return 0;
    }
    adopt_session_env();
    GError *e = NULL;
    char **pilihan = NULL;
    GVariant *r = NULL;
    GDBusConnection *bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, &e);
    if (bus)
        r = g_dbus_connection_call_sync(bus, "org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus",
                                        "NameHasOwner", g_variant_new("(s)", "io.github.khaichi11.Tsunagupad"),
                                        G_VARIANT_TYPE("(b)"), G_DBUS_CALL_FLAGS_NONE, 5000, NULL, &e);
    gboolean jalan = FALSE;
    if (r)
        g_variant_get(r, "(b)", &jalan);
    g_clear_pointer(&r, g_variant_unref);
    if (!e && !jalan)
        g_set_error(&e, G_IO_ERROR, G_IO_ERROR_NOT_FOUND, _("Tsunagu-Pad belum menyala. Nyalakan dari panel dulu."));
    if (!e && argc < 2)
        pilihan = pilih_berkas(bus, &e);

    GStrvBuilder *b = g_strv_builder_new();
    for (char **p = pilihan ? pilihan : argv + 1; !e && p && *p; p++) {
        GFile *f = g_file_new_for_commandline_arg(*p);
        char *path = g_file_get_path(f), *uri = g_file_get_uri(f);
        if (!path)
            g_set_error(&e, G_IO_ERROR, G_IO_ERROR_NOT_FOUND, _("%s tidak ada di komputer ini. Simpan dulu di sini, lalu kirim."), uri);
        else    /* D-Bus hanya membawa teks UTF-8, sedangkan nama berkas boleh byte apa pun */
            g_strv_builder_add(b, g_utf8_validate(path, -1, NULL) ? path : uri);
        g_free(uri);
        g_free(path);
        g_object_unref(f);
    }
    char **daftar = g_strv_builder_end(b);
    g_strv_builder_unref(b);
    if (!e && *daftar)
        r = g_dbus_connection_call_sync(bus, "io.github.khaichi11.Tsunagupad", "/io/github/khaichi11/Tsunagupad",
                                        "io.github.khaichi11.Tsunagupad.Perangkat", "KirimBerkas",
                                        g_variant_new("(^as)", daftar), NULL,
                                        G_DBUS_CALL_FLAGS_NO_AUTO_START, 10000, NULL, &e);
    g_strfreev(daftar);
    g_strfreev(pilihan);
    g_clear_object(&bus);
    g_clear_pointer(&r, g_variant_unref);
    if (!e)
        return 0;
    g_dbus_error_strip_remote_error(e);
    g_printerr("%s\n", e->message);
    g_error_free(e);
    return 1;
}

#endif /* !G_OS_WIN32 */

static void usage(void)
{
#ifdef G_OS_WIN32
    g_print(_("Tsunagu-Pad %s, satukan layar Windows, iPad, dan HP\n\n"
            "Pemakaian:\n"
            "  tsunagupad share   [--monitor M] [--second WxH] [--quality Q] [--encoder E] ...\n"
            "  tsunagupad receive [--name NAMA] [--no-airplay] ...\n"
            "  tsunagupad on | off | status\n"
            "  tsunagupad hotspot on|off|status|config NAMA\n"
            "  tsunagupad monitors\n"
            "  tsunagupad second-off\n"
            "  tsunagupad service install|uninstall|enable|disable|status|start|stop\n"
            "  tsunagupad probe\n"
            "  tsunagupad capabilities\n"
            "  tsunagupad qr TEKS\n\n"
            "Tambahkan --help setelah perintah untuk semua opsi.\n"), TSUNAGUPAD_VERSION);
#else
    g_print(_("Tsunagu-Pad %s, satukan layar Ubuntu, iPad, dan HP\n\n"
            "Pemakaian:\n"
            "  tsunagupad share   [--monitor M] [--second WxH] [--quality Q] [--encoder E] ...\n"
            "  tsunagupad receive [--name NAMA] [--no-airplay] ...\n"
            "  tsunagupad on | off | status\n"
            "  tsunagupad send [BERKAS...]\n"
            "  tsunagupad hotspot on|off\n"
            "  tsunagupad monitors\n"
            "  tsunagupad probe\n"
            "  tsunagupad capabilities\n"
            "  tsunagupad qr TEKS\n\n"
            "Tambahkan --help setelah perintah untuk semua opsi.\n"), TSUNAGUPAD_VERSION);
#endif
}

/* Ukuran layar berubah (kode 3). Panel, systemd, dan layanan Windows menyalakannya lagi sendiri;
 * yang dinyalakan dari terminal lewat `tsunagupad on` menyalakan dirinya sendiri. */
static void mulai_ulang(char **argv)
{
    GPtrArray *a = g_ptr_array_new();
    for (char **p = argv; *p; p++)
        if (!g_str_equal(*p, "--reset-token") && !g_str_equal(*p, "--pick-screen"))
            g_ptr_array_add(a, *p);
    g_ptr_array_add(a, NULL);
#ifdef G_OS_WIN32
    win_lepas((const char *const *) a->pdata);
#else
    for (int fd = 3; fd < 4096; fd++)
        fcntl(fd, F_SETFD, FD_CLOEXEC);
    execv(argv[0], (char **) a->pdata);
    execv("/proc/self/exe", (char **) a->pdata);        /* programnya baru saja diperbarui */
#endif
    g_ptr_array_free(a, TRUE);
}

/* exit() menunggu utas yang masih mencari nama iPad di jaringan, sampai lima detik. Semuanya
 * sudah dibereskan, jadi langsung keluar. */
static int keluar(int kode)
{
    fflush(stdout);
    fflush(stderr);
#ifndef G_OS_WIN32
    _exit(kode);
#endif
    return kode;
}

int main(int argc, char **argv)
{
#ifdef G_OS_WIN32
    /* Argumen dibaca ulang sebagai UTF-8 (nama monitor, nama Wi-Fi), lalu
     * DPI, konsol, dan lokasi plugin GStreamer disiapkan. */
    argv = win_init_process(&argc, argv);
#else
    /* Pesan dan argumennya selalu UTF-8, apa pun bahasa sistemnya: tanpa locale GLib mengganti
     * huruf selain ASCII dengan "?" dan menolak argumen yang memuatnya. Hanya untuk huruf,
     * jadi angka desimal tetap memakai titik. */
    if (!setlocale(LC_CTYPE, "C.UTF-8"))
        setlocale(LC_CTYPE, "");
    /* Ikut berhenti bila GNOME Shell (induk proses) keluar. Tidak berlaku untuk
     * sesi yang dilepas lewat "tsunagupad on": induknya memang langsung selesai
     * setelah mencetak alamat, dan tanpa pengecualian ini daemonnya ikut mati. */
    if (!g_getenv("TSUNAGUPAD_DETACHED"))
        prctl(PR_SET_PDEATHSIG, SIGTERM);
#endif

    if (argc < 2) {
        usage();
        return 1;
    }
    const char *cmd = argv[1];
#ifndef G_OS_WIN32
    /* Berkas di disk tidak perlu gvfs. GIO memanggil layanan itu sambil menunggu, jadi bila
     * tidak menjawab, kiriman berkas atau seluruh program ikut berhenti sampai 25 detik. */
    if ((g_str_equal(cmd, "share") || g_str_equal(cmd, "receive")) && !g_getenv("GIO_USE_VFS")) {
        g_setenv("GIO_USE_VFS", "local", TRUE);
        g_vfs_get_default();
        g_unsetenv("GIO_USE_VFS");      /* tidak menurun ke browser yang dibuka */
    }
#endif
    if (g_str_equal(cmd, "share")) {
        char **semula = g_getenv("TSUNAGUPAD_DETACHED") ? g_strdupv(argv) : NULL;   /* opsinya diambil dari argv */
        int kode = cmd_share(argv + 1);
        if (kode == 3 && semula)
            mulai_ulang(semula);
        return keluar(kode);
    }
    if (g_str_equal(cmd, "receive"))
        return keluar(cmd_receive(argv + 1));
#ifdef G_OS_WIN32
    if (g_str_equal(cmd, "on"))
        return win_cmd_on(argc - 1, argv + 1);
    if (g_str_equal(cmd, "off"))
        return win_cmd_off();
    if (g_str_equal(cmd, "status"))
        return win_cmd_status();
    if (g_str_equal(cmd, "hotspot"))
        return win_cmd_hotspot(argc - 1, argv + 1);
    if (g_str_equal(cmd, "monitors"))
        return win_cmd_monitors();
    if (g_str_equal(cmd, "second-off"))
        return win_cmd_second_off();
    if (g_str_equal(cmd, "service"))
        return win_cmd_service(argc - 1, argv + 1);
    if (g_str_equal(cmd, "setup"))
        return win_cmd_setup(argc - 1, argv + 1);
#else
    if (g_str_equal(cmd, "on"))
        return cmd_on(argc - 1, argv + 1);
    if (g_str_equal(cmd, "off"))
        return cmd_off();
    if (g_str_equal(cmd, "status"))
        return cmd_status();
    if (g_str_equal(cmd, "send"))
        return cmd_send(argc - 1, argv + 1);
    if (g_str_equal(cmd, "hotspot"))
        return cmd_hotspot(argc > 2 ? argv[2] : "");
#endif
#ifndef G_OS_WIN32
    if (g_str_equal(cmd, "monitors"))
        return layar_cetak();
#endif
    if (g_str_equal(cmd, "probe"))
        return cmd_probe();
    if (g_str_equal(cmd, "capabilities"))
        return cmd_capabilities();
    if (g_str_equal(cmd, "qr"))
        return cmd_qr(argc - 1, argv + 1);
    if (g_str_equal(cmd, "--version") || g_str_equal(cmd, "version")) {
        g_print("Tsunagu-Pad %s\n", TSUNAGUPAD_VERSION);
        return 0;
    }
    usage();
    return g_str_equal(cmd, "--help") || g_str_equal(cmd, "-h") ? 0 : 1;
}
