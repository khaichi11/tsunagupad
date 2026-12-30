/* Tsunagu-Pad, satukan layar Ubuntu dan iPad.
 * SPDX-License-Identifier: MIT
 */
#pragma once

#include <glib.h>
#include <gst/gst.h>
#include <json-glib/json-glib.h>
#include <libsoup/soup.h>

#ifndef TSUNAGUPAD_VERSION
#define TSUNAGUPAD_VERSION "dev"
#endif

typedef struct _Input Input;
typedef struct _Client Client;
typedef struct _Kabel Kabel;        /* jalur gambar untuk kabel USB-C, lihat kabel.h */
typedef struct _Portal Portal;
typedef struct _Virtmon Virtmon;
typedef struct _Pwcap Pwcap;
typedef struct _Vdisp Vdisp;        /* Windows: layar kedua lewat driver layar virtual */
typedef struct _Hp Hp;              /* layar HP di komputer ini, lihat hp.h */
typedef struct _Jetson Jetson;      /* layar Jetson lewat kabel, lihat jetson.h */
typedef struct _Ipad Ipad;          /* layar iPad dan kendalinya, lihat ipad.h */
typedef struct _Airplay Airplay;    /* penerima AirPlay, lihat airplay.h */
typedef struct _Localsend Localsend;    /* berkas lewat protokol LocalSend, lihat localsend.h */

/* Satu pembaruan dari aliran monitor virtual: bisa berisi gambar layar, data
 * kursor, atau keduanya. Penunjuk di dalamnya hanya berlaku selama callback. */
typedef struct {
    const guint8 *pixels;       /* frame layar (BGRx); NULL bila hanya kursor */
    int width, height, stride;
    gboolean cursor_meta;       /* buffer ini membawa metadata kursor */
    gboolean cursor_valid;      /* kursor sedang berada di layar ini */
    int cursor_x, cursor_y;     /* posisi di layar, sudah dikurangi titik tumpu */
    const guint8 *cursor;       /* gambar kursor BGRA alpha terkali; NULL bila tak berubah */
    int cursor_w, cursor_h, cursor_stride;
} PwcapUpdate;

typedef void (*PwcapCb)(const PwcapUpdate *u, gpointer user);

/* Sesi RemoteDesktop + ScreenCast milik Mutter (GNOME). */
typedef struct {
    char *rd;                   /* jalur sesi, untuk masukan dan penutupan */
    char *stream;               /* jalur aliran, acuan koordinat pointer */
    guint32 node;               /* node PipeWire berisi gambarnya */
    guint32 pemicu;             /* aliran kecil untuk pwcap_picu; 0 bila tidak diminta */
} MutterSesi;

/* Menunggu sesi itu ditutup GNOME, lihat mutter_jaga. */
typedef struct _MutterJaga MutterJaga;

/* Satu monitor yang menyala. */
typedef struct {
    char *konektor;             /* mis. HDMI-1 */
    char *nama;                 /* nama yang dikenal orang, mis. Lenovo 24" */
    int x, y, w, h;             /* letak dan ukuran di tata letak desktop */
    int pw, ph;                 /* ukuran gambarnya dalam piksel */
    double skala, hz;
    gboolean utama, bawaan;
} Layar;

typedef struct {
    /* opsi dari command line */
    guint port;
    int rx, ry, rw, rh;         /* area layar yang dibagikan (koordinat root X11; di Wayland: 0,0 dan ukuran layar) */
    gboolean have_region;
    int pw, ph;                 /* ukuran gambarnya dalam piksel; berbeda dari rw x rh bila layarnya diskala */
    char *backend;              /* auto | x11 | gnome | portal */
    char *layar;                /* --monitor: nama konektor; NULL berarti monitor utama */
    Portal *portal;             /* berbagi monitor yang sudah ada di sesi Wayland; NULL di sesi X11 */
    Virtmon *virtmon;           /* layar kedua lewat monitor virtual Mutter */
    char *quality;              /* hemat | lancar | seimbang | tajam | monitor */
    char *encoder;              /* auto | nvidia | intel | cpu */
    char *pen_mode;             /* auto | tablet | mouse */
    gboolean allow_input;
    gboolean allow_public;      /* terima iPad dari alamat publik, bukan hanya jaringan lokal/Tailscale */
    gboolean pick_screen;       /* lupakan pilihan layar yang tersimpan, tanya lagi */
    gboolean test_source;
    gboolean no_cable;          /* --no-cable: kabel USB-C diperlakukan seperti jaringan biasa */
    const char *nama_airplay;   /* nama di Screen Mirroring iPad, untuk halaman pemasangan */
    char *web_dir;
    char *token;
#ifdef G_OS_WIN32
    char *monitor;              /* nama GDI monitor yang dibagikan, mis. \\.\DISPLAY1 */
    Vdisp *vdisp;               /* layar kedua (monitor virtual); NULL bila membagikan monitor biasa */
    gboolean hide_cursor;       /* --cursor lokal */
    int crop_x, crop_y;         /* --region: potongan di dalam monitor */
    gboolean crop;
    gboolean izin_stdin;        /* --izin-stdin: izin perangkat baru dijawab panel lewat stdin */
#endif

    /* hasil turunan dari opsi */
    int out_w, out_h, fps;
    int kbps;                   /* batas atas bitrate dari preset kualitas */
    const char *enc_name;

    /* keadaan saat berjalan */
    GMainLoop *loop;
    SoupServer *server;
    Client *client;             /* iPad yang sedang terhubung (sudah lolos token) */
    guint session;              /* naik setiap ada klien baru, untuk membuang callback basi */
    GstElement *pipeline, *webrtc, *pay, *enc;
    Kabel *kabel;               /* terisi bila klien memakai jalur kabel, bukan WebRTC */
    gboolean offer_sent;
    char *tawaran;              /* tawaran video yang sudah dikirim dan belum dijawab */
    int kbps_now;               /* bitrate encoder saat ini (adaptif) */
    guint stats_timer;
    gboolean layar_berubah;     /* ukuran layar berubah: keluar dengan kode 3, panel menyalakan ulang */
    gboolean gambar_tunda;      /* layarnya sedang terkunci: gambarnya dimulai begitu kuncinya dibuka */
    Input *input;
    Hp *hp;                     /* terisi di mode terima (HP/iPad/Jetson -> komputer) */
    Jetson *jetson;
    Ipad *ipad;
    Airplay *airplay;
    Localsend *localsend;
} App;

/* main.c: kirim event satu baris JSON ke stdout untuk extension panel.
 * Argumen berupa pasangan kunci/nilai string, diakhiri NULL. */
void tsunagu_event(const char *event, ...) G_GNUC_NULL_TERMINATED;

/* main.c: teks dari HP atau iPad ke papan klip komputer ini. */
void tsunagu_klip(const char *teks);
/* main.c: alamat IPv4 komputer ini di semua jaringan (char *). */
GPtrArray *tsunagu_alamat(void);
/* Alamat komputer ini dicapai lewat apa: usb | hotspot | tailscale | wifi | komputer. */
const char *tsunagu_jalur(const char *alamat);

/* main.c: alamat yang bisa dibuka iPad sekarang, lengkap dengan kode aksesnya, dipisah spasi. */
char *tsunagu_urls(guint port);

/* json.c: objek JSON dari jaringan, milik p; NULL bila tidak sah */
JsonObject *tsunagu_json(JsonParser *p, const char *d, gsize n);
/* Nama perangkat dari jaringan, siap ditampilkan. */
char *tsunagu_nama(const char *s, const char *bawaan);
gboolean tsunagu_tanda_arah(gunichar c);

/* server.c */
gboolean server_start(App *app, GError **error);
void server_stop(App *app);
void server_send(App *app, JsonBuilder *b);     /* kirim ke klien aktif */
const char *server_client_addr(App *app);
gboolean server_client_kabel(App *app);        /* klien aktif memakai jalur kabel */
void server_send_kabel(GBytes *pesan, gpointer app);
void server_client_kirim(Client *c, const guint8 *d, gsize n);     /* pesan biner terenkripsi */
void server_client_tolak(Client *c, const char *message);
const char *server_client_jalur(Client *c);     /* lihat tsunagu_jalur */
gboolean server_kirim_berkas(App *app, const char *berkas, GError **error);     /* path atau file:// */
gboolean server_alamat_lokal(GSocketAddress *sa);
void server_batas_pesan(SoupWebsocketConnection *conn, guint64 byte);
void server_minta_kiriman(const char *id, const char *dari, const char *isi);  /* tanyakan ke pengguna */
void server_minta_tujuan(const char *id, const char *ke, const char *isi);     /* sama, sebelum mengirim ke perangkat baru */
void server_tanya_selesai(const char *id);      /* pertanyaan itu tidak berlaku lagi */

/* share.c */
gboolean share_start(App *app, GError **error);
void share_stop(App *app);
void share_on_answer(App *app, gint64 nomor, const char *sdp);
void share_on_ice(App *app, gint64 nomor, int mline, const char *candidate);
void share_keyframe(App *app);
void share_pesan(App *app, const char *pesan, gboolean lanjut);  /* tampil di layar iPad; lanjut: gambarnya akan datang lagi */
void share_terkunci(App *app);
void share_lanjut(App *app);                    /* nyalakan lagi untuk iPad yang masih tersambung */
void share_lupakan_galat(void);

/* inhibit.c: tahan kunci layar otomatis selama iPad tersambung */
void idle_inhibit_set(gboolean on);

/* encoder.c */
const char *encoder_pick(const char *wanted);
const char *encoder_try(const char *name);
const char *encoder_ganti(const char *gagal);
char *encoder_fragment(const char *name, int w, int h, int fps, int kbps, int max_kbps);
gboolean encoder_can_retune(const char *name);
gboolean encoder_di_cpu(const char *name);
int encoder_bitrate_unit(const char *name);

/* playout.c */
void playout_delay_attach(GstElement *payloader);

/* virtmon.c: layar kedua lewat monitor virtual Mutter, hanya di Wayland */
gboolean virtmon_available(void);
Pwcap *pwcap_open(guint32 node, int width, int height, PwcapCb cb, gpointer user, GError **error);
void pwcap_picu(Pwcap *p);                      /* GNOME menggambar ulang semua layar sekali */
void pwcap_close(Pwcap *p);

Virtmon *virtmon_open(App *app, int width, int height, gboolean hide_cursor, double scale,
                      GError **error);
gboolean virtmon_siap(Virtmon *v);              /* FALSE selama layar komputer terkunci */
guint32 virtmon_node(Virtmon *v);
void virtmon_size(Virtmon *v, int *w, int *h);
gboolean virtmon_geometry(Virtmon *v, int *x, int *y, int *w, int *h);     /* tempatnya di desktop */
void virtmon_pointer(Virtmon *v, double x, double y);
void virtmon_button(Virtmon *v, int button, gboolean press);
void virtmon_scroll(Virtmon *v, int dx, int dy);
void virtmon_key(Virtmon *v, int keycode, gboolean press);
void virtmon_keysym(Virtmon *v, guint32 keysym, gboolean press);
gboolean virtmon_place(Virtmon *v, GError **error);
void virtmon_close(Virtmon *v);

gboolean mutter_rekam(GDBusConnection *bus, const char *konektor, guint kursor, const int *pemicu, MutterSesi *s, GError **error);
void mutter_tutup(GDBusConnection *bus, MutterSesi *s);
void mutter_masukan(GDBusConnection *bus, const MutterSesi *s, const char *method, GVariant *args);
/* Dipanggil tiap kali sesinya terbuka; buka(data) membukanya lagi sesudah kunci layar dibuka. */
void mutter_jaga(MutterJaga **j, App *app, GDBusConnection *bus, MutterSesi *s, gboolean (*buka)(gpointer), gpointer data);
void mutter_jaga_bebas(MutterJaga *j);

/* layar.c: daftar monitor GNOME; hanya di Wayland */
GPtrArray *layar_daftar(void);                  /* Layar *, monitor utama di urutan pertama */
Layar *layar_cari(GPtrArray *daftar, const char *nama);
int layar_cetak(void);

/* portal.c: tangkap layar dan masukan di sesi Wayland, langsung lewat GNOME atau xdg-desktop-portal */
Portal *portal_open_gnome(App *app, GError **error);    /* tanpa jendela izin */
Portal *portal_open(App *app, GError **error);          /* menunggu jendela izin */
void portal_free(Portal *p);
gboolean portal_siap(Portal *p);                /* FALSE selama layar komputer terkunci */
gboolean portal_ditata(Portal *p);                             /* monitornya sedang ditata ulang */
gboolean portal_rekam_ulang(Portal *p);
char *portal_sumber(Portal *p);                 /* properti pipewiresrc */
void portal_geometry(Portal *p, int *x, int *y, int *w, int *h);
void portal_pixels(Portal *p, int *w, int *h);
void portal_segarkan(Portal *p);                /* minta gambar terbaru, juga bila layarnya diam */
double portal_hz(Portal *p);                    /* laju layarnya; 0 bila tidak diketahui */
gboolean portal_can_control(Portal *p);
void portal_motion(Portal *p, double x, double y);              /* piksel di dalam layar yang dibagikan */
void portal_button(Portal *p, int evdev, gboolean down);
void portal_axis(Portal *p, int axis, int steps);               /* 0 vertikal, 1 horizontal; positif = bawah/kanan */
void portal_key(Portal *p, int evdev, gboolean down);
void portal_keysym(Portal *p, guint32 keysym, gboolean down);

/* input.c */
Input *input_new(App *app);
void input_free(Input *in);
void input_handle(Input *in, JsonObject *msg);
void input_release_all(Input *in);

/* qr.c */
char *qr_rows(const char *text);

/* caps.c: mengenali kemampuan mesin ini */
gboolean caps_concurrent_ap(const char *iw_output);
const char *caps_hotspot(void);     /* yes | no | unknown */
char *caps_model(void);
gboolean caps_is_jetson(void);
gboolean caps_has_uinput(void);

#ifdef G_OS_WIN32
/* win/fokus.c: aktifkan jendela yang judulnya memuat salah satu kata kunci (pisah koma). */
void win_fokus_jendela(const char *target);
/* Jendela yang terbuka sebagai JSON [{id, judul, aplikasi, aktif, sini}] (g_free); sini = ada di layar x, y, w, h. */
char *win_jendela_daftar(int x, int y, int w, int h);
/* bawa = pindahkan dulu ke layar itu. */
void win_jendela_pilih(gint64 id, gboolean bawa, int x, int y, int w, int h);
#endif
