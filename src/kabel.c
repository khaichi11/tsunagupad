/* Jalur gambar untuk kabel USB-C, pengganti video H.264.
 *
 * Kabel punya ruang jauh lebih lega daripada Wi-Fi, tetapi mesin pengirimnya
 * (Jetson) tidak punya encoder video. Jadi layar tidak di-encode terus-menerus:
 *
 *   - layar dibandingkan dengan yang sudah ada di penerima, per ubin 64 piksel;
 *   - hanya ubin yang berubah yang dikirim, sebagai beberapa potong JPEG;
 *   - layar diam tidak mengirim apa pun, dan di X11 hanya ditengok 10 kali
 *     per detik sampai ada masukan atau perubahan;
 *   - paling banyak dua frame yang belum dijawab penerima, jadi gambar tidak
 *     pernah menumpuk di jalan;
 *   - saat banyak yang bergerak mutunya diturunkan, lalu bagian yang sudah
 *     diam dikirim ulang dengan mutu tajam.
 *
 * Di X11 kursor dikirim terpisah: penerima menggambarnya sendiri, sehingga
 * kursor bergerak tanpa menunggu frame berikutnya.
 *
 * Pesan (little-endian): u32 id, u16 lebar, u16 tinggi, u16 n, u16 ms,
 * i16 kursor x, i16 kursor y, lalu n kali { u16 x, y, w, h; u32 panjang; JPEG }.
 * Pesan ber-id 0 berisi gambar kursor: u16 w, h, titik x, titik y, lalu RGBA.
 *
 * SPDX-License-Identifier: MIT
 */
#include <string.h>

#include <gst/app/gstappsink.h>
#include <gst/app/gstappsrc.h>
#include <gst/video/video.h>

#include "bahasa.h"
#include "kabel.h"

#ifndef G_OS_WIN32
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <X11/extensions/XShm.h>
#include <X11/extensions/Xfixes.h>
#include <arpa/inet.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <netinet/in.h>
#include <sys/ipc.h>
#include <sys/shm.h>
#endif

#define UBIN        64
#define KOTAK_MAKS  48
#define BELUM_MAKS  2
#define PENYANDI_MAKS 4
#define MUTU_TAJAM  92
#define DIAM_US     (100 * 1000)    /* jeda tengok saat layar diam (X11) */
#define TAJAM_US    (150 * 1000)    /* ubin diam selama ini dikirim ulang tajam */

typedef struct { int x, y, w, h; } Kotak;

typedef struct {
    GstElement *pipa, *src, *saring, *enc, *sink;
    gboolean tajam;
    int mutu, w, h;
} Penyandi;

struct _Kabel {
    int w, h, fps;
    KabelKirim kirim;
    gpointer user;
    GstElement *sink;
    GThread *utas;

    GMutex kunci;
    GCond sinyal;
    gboolean berhenti, bangun, semua;
    guint32 id, ack;
    gint64 waktu_kirim[BELUM_MAKS + 1];
    int mutu_gerak;             /* mutu JPEG saat banyak bergerak, menyesuaikan jawaban */

    /* hanya dipakai utas kerja */
    guint8 *lama;               /* isi layar yang sudah ada di penerima */
    gboolean ada;               /* lama sudah pernah diisi */
    int kolom, baris;
    guint8 *kotor, *kasar;      /* per ubin: berubah sekarang / terkirim bermutu rendah */
    gint64 *berubah;            /* per ubin: terakhir berubah */
    gint64 ramai;               /* terakhir kali sebagian besar layar berubah */
    Penyandi enc[PENYANDI_MAKS];
    int n_enc;
    int kx, ky, kx_kirim, ky_kirim;
#ifndef G_OS_WIN32
    Display *dpy;
    int ax, ay;
    XImage *img;
    XShmSegmentInfo shm;
    gboolean pakai_shm, pakai_xfixes, kursor_baru;
    int xfixes_ev;
#endif
};

/* ---------- penyandi JPEG ---------- */

static GstBusSyncReply buang_pesan(GstBus *bus, GstMessage *pesan, gpointer data)
{
    gst_message_unref(pesan);
    return GST_BUS_DROP;
}

static gboolean penyandi_buka(Penyandi *p, GError **error)
{
    /* Dua tahap: penyandi menerima potongan BGRx dengan ukuran yang boleh
     * berganti tiap frame. Colorimetry 1:4:0:0 = JFIF (BT.601 rentang penuh);
     * tanpa itu warnanya pudar. */
    p->pipa = gst_parse_launch(
        "appsrc name=s format=time is-live=true max-bytes=0 ! videoconvert n-threads=1 ! "
        "capsfilter name=c ! jpegenc name=e idct-method=ifast ! appsink name=o sync=false max-buffers=4",
        error);
    if (!p->pipa)
        return FALSE;
    p->src = gst_bin_get_by_name(GST_BIN(p->pipa), "s");
    p->saring = gst_bin_get_by_name(GST_BIN(p->pipa), "c");
    p->enc = gst_bin_get_by_name(GST_BIN(p->pipa), "e");
    p->sink = gst_bin_get_by_name(GST_BIN(p->pipa), "o");
    p->mutu = -1;
    /* videoconvert mengabari tiap kali ukuran potongannya berganti. Tidak ada yang membacanya di
     * sini, dan tanpa ini kabarnya menumpuk selama kabelnya terpasang. */
    GstBus *bus = gst_element_get_bus(p->pipa);
    gst_bus_set_sync_handler(bus, buang_pesan, NULL, NULL);
    gst_object_unref(bus);
    gst_element_set_state(p->pipa, GST_STATE_PLAYING);
    return TRUE;
}

static void penyandi_tutup(Penyandi *p)
{
    if (!p->pipa)
        return;
    gst_element_set_state(p->pipa, GST_STATE_NULL);
    gst_clear_object(&p->src);
    gst_clear_object(&p->saring);
    gst_clear_object(&p->enc);
    gst_clear_object(&p->sink);
    gst_clear_object(&p->pipa);
    *p = (Penyandi) { 0 };
}

static gboolean penyandi_kirim(Penyandi *p, const guint8 *data, int stride, const Kotak *q,
                               gboolean tajam, int mutu)
{
    if (!p->pipa)
        return FALSE;
    if (p->mutu < 0 || p->tajam != tajam) {
        GstCaps *c = gst_caps_from_string(tajam ? "video/x-raw,format=Y444,colorimetry=1:4:0:0"
                                                : "video/x-raw,format=I420,colorimetry=1:4:0:0");
        g_object_set(p->saring, "caps", c, NULL);
        gst_caps_unref(c);
        p->tajam = tajam;
    }
    if (p->mutu != mutu) {
        g_object_set(p->enc, "quality", mutu, NULL);
        p->mutu = mutu;
    }
    if (p->w != q->w || p->h != q->h) {
        GstCaps *c = gst_caps_new_simple("video/x-raw", "format", G_TYPE_STRING, "BGRx",
                                         "width", G_TYPE_INT, q->w, "height", G_TYPE_INT, q->h,
                                         "framerate", GST_TYPE_FRACTION, 0, 1, NULL);
        gst_app_src_set_caps(GST_APP_SRC(p->src), c);
        gst_caps_unref(c);
        p->w = q->w;
        p->h = q->h;
    }
    /* Potongan dibaca langsung dari gambar layar, tanpa disalin dulu. */
    gsize len = (gsize) stride * (q->h - 1) + (gsize) q->w * 4;
    GstBuffer *b = gst_buffer_new_wrapped_full(GST_MEMORY_FLAG_READONLY,
                                               (gpointer) (data + (gsize) q->y * stride + (gsize) q->x * 4),
                                               len, 0, len, NULL, NULL);
    gsize off[GST_VIDEO_MAX_PLANES] = { 0 };
    gint st[GST_VIDEO_MAX_PLANES] = { stride };
    gst_buffer_add_video_meta_full(b, GST_VIDEO_FRAME_FLAG_NONE, GST_VIDEO_FORMAT_BGRx, q->w, q->h, 1, off, st);
    GST_BUFFER_PTS(b) = 0;
    return gst_app_src_push_buffer(GST_APP_SRC(p->src), b) == GST_FLOW_OK;
}

/* ---------- tangkapan X11 ---------- */

#ifndef G_OS_WIN32

static gboolean x11_format_cocok(Display *dpy)
{
    int s = DefaultScreen(dpy);
    XVisualInfo tpl = { .visualid = XVisualIDFromVisual(DefaultVisual(dpy, s)) };
    int n = 0;
    XVisualInfo *v = XGetVisualInfo(dpy, VisualIDMask, &tpl, &n);
    gboolean ok = n > 0 && v->depth == 24 && v->red_mask == 0xff0000 && v->green_mask == 0xff00 &&
                  v->blue_mask == 0xff && ImageByteOrder(dpy) == LSBFirst;
    if (v)
        XFree(v);
    int nf = 0;
    XPixmapFormatValues *f = XListPixmapFormats(dpy, &nf);
    gboolean bpp = FALSE;
    for (int i = 0; i < nf; i++)
        if (f[i].depth == 24)
            bpp = f[i].bits_per_pixel == 32;
    if (f)
        XFree(f);
    return ok && bpp;
}

gboolean kabel_x11_bisa(void)
{
    Display *dpy = XOpenDisplay(NULL);
    if (!dpy)
        return FALSE;
    gboolean ok = x11_format_cocok(dpy);
    XCloseDisplay(dpy);
    return ok;
}

static void x11_gambar_lepas(Kabel *k)
{
    if (k->pakai_shm)
        XShmDetach(k->dpy, &k->shm);
    if (k->img) {
        if (k->pakai_shm)
            k->img->data = NULL;
        XDestroyImage(k->img);
    }
    if (k->pakai_shm)
        shmdt(k->shm.shmaddr);
    k->img = NULL;
    k->pakai_shm = FALSE;
}

/* Gambar layar lewat memori bersama. Server X yang tidak berbagi memori dengan program ini
 * (layar jarak jauh, wadah) baru ketahuan saat dipakai, jadi langsung dicoba. */
static gboolean x11_shm(Kabel *k)
{
    int s = DefaultScreen(k->dpy);
    if (!XShmQueryExtension(k->dpy))
        return FALSE;
    k->img = XShmCreateImage(k->dpy, DefaultVisual(k->dpy, s), 24, ZPixmap, NULL, &k->shm, k->w, k->h);
    if (!k->img)
        return FALSE;
    k->shm.shmid = shmget(IPC_PRIVATE, (gsize) k->img->bytes_per_line * k->img->height, IPC_CREAT | 0600);
    if (k->shm.shmid < 0)
        return FALSE;
    k->shm.shmaddr = shmat(k->shm.shmid, NULL, 0);
    k->shm.readOnly = False;
    k->pakai_shm = k->shm.shmaddr != (char *) -1;
    gboolean ok = FALSE;
    if (k->pakai_shm) {
        k->img->data = k->shm.shmaddr;
        ok = XShmAttach(k->dpy, &k->shm);
        XSync(k->dpy, False);
    }
    shmctl(k->shm.shmid, IPC_RMID, NULL);       /* hilang sendiri saat dilepas */
    return ok && XShmGetImage(k->dpy, RootWindow(k->dpy, s), k->img, k->ax, k->ay, AllPlanes);
}

static gboolean x11_buka(Kabel *k, GError **error)
{
    k->dpy = XOpenDisplay(NULL);
    if (!k->dpy || !x11_format_cocok(k->dpy)) {
        g_set_error(error, G_IO_ERROR, G_IO_ERROR_FAILED, _("Layar X11 tidak bisa ditangkap langsung"));
        return FALSE;
    }
    if (!x11_shm(k))
        x11_gambar_lepas(k);
    int err;
    if (XFixesQueryExtension(k->dpy, &k->xfixes_ev, &err)) {
        XFixesSelectCursorInput(k->dpy, DefaultRootWindow(k->dpy), XFixesDisplayCursorNotifyMask);
        k->pakai_xfixes = k->kursor_baru = TRUE;
    }
    return TRUE;
}

static void x11_tutup(Kabel *k)
{
    if (!k->dpy)
        return;
    x11_gambar_lepas(k);
    XCloseDisplay(k->dpy);
    k->dpy = NULL;
}

static const guint8 *x11_ambil(Kabel *k, int *stride)
{
    Window root = DefaultRootWindow(k->dpy);
    if (k->pakai_shm) {
        if (!XShmGetImage(k->dpy, root, k->img, k->ax, k->ay, AllPlanes))
            return NULL;
    } else {
        if (k->img)
            XDestroyImage(k->img);
        k->img = XGetImage(k->dpy, root, k->ax, k->ay, k->w, k->h, AllPlanes, ZPixmap);
        if (!k->img)
            return NULL;
    }
    *stride = k->img->bytes_per_line;
    return (const guint8 *) k->img->data;
}
#else
gboolean kabel_x11_bisa(void)
{
    return FALSE;
}
#endif

/* ---------- kiriman ke thread utama ---------- */

typedef struct { Kabel *k; GBytes *pesan; } Kiriman;

static void kabel_bersih(gpointer data)
{
    Kabel *k = data;
    g_free(k->lama);
    g_free(k->kotor);
    g_free(k->kasar);
    g_free(k->berubah);
    g_mutex_clear(&k->kunci);
    g_cond_clear(&k->sinyal);
}

static gboolean kiriman_jalan(gpointer data)
{
    Kiriman *p = data;
    if (!p->k->berhenti)
        p->k->kirim(p->pesan, p->k->user);
    return G_SOURCE_REMOVE;
}

static void kiriman_bebas(gpointer data)
{
    Kiriman *p = data;
    g_bytes_unref(p->pesan);
    g_atomic_rc_box_release_full(p->k, kabel_bersih);
    g_free(p);
}

static void ke_utama(Kabel *k, GByteArray *isi)
{
    Kiriman *p = g_new0(Kiriman, 1);
    p->k = g_atomic_rc_box_acquire(k);
    p->pesan = g_byte_array_free_to_bytes(isi);
    g_idle_add_full(G_PRIORITY_HIGH, kiriman_jalan, p, kiriman_bebas);
}

static void put16(GByteArray *b, int v)
{
    guint8 d[2] = { (guint8) v, (guint8) (v >> 8) };
    g_byte_array_append(b, d, 2);
}

static void put32(GByteArray *b, guint32 v)
{
    guint8 d[4] = { (guint8) v, (guint8) (v >> 8), (guint8) (v >> 16), (guint8) (v >> 24) };
    g_byte_array_append(b, d, 4);
}

#ifndef G_OS_WIN32
/* Bentuk kursor dikirim hanya saat berganti; letaknya ikut di setiap frame. */
static void x11_kursor(Kabel *k)
{
    if (!k->pakai_xfixes)
        return;
    while (XPending(k->dpy)) {
        XEvent ev;
        XNextEvent(k->dpy, &ev);
        if (ev.type == k->xfixes_ev + XFixesCursorNotify)
            k->kursor_baru = TRUE;
    }
    Window r, c;
    int rx, ry, wx, wy;
    unsigned int m;
    if (XQueryPointer(k->dpy, DefaultRootWindow(k->dpy), &r, &c, &rx, &ry, &wx, &wy, &m)) {
        gboolean di_dalam = rx >= k->ax && ry >= k->ay && rx < k->ax + k->w && ry < k->ay + k->h;
        k->kx = di_dalam ? rx - k->ax : -1;
        k->ky = di_dalam ? ry - k->ay : -1;
    }
    if (!k->kursor_baru)
        return;
    k->kursor_baru = FALSE;
    XFixesCursorImage *im = XFixesGetCursorImage(k->dpy);
    if (!im)
        return;
    if (im->width && im->height && im->width <= 256 && im->height <= 256) {
        GByteArray *b = g_byte_array_new();
        put32(b, 0);
        put16(b, im->width);
        put16(b, im->height);
        put16(b, im->xhot);
        put16(b, im->yhot);
        for (int i = 0; i < im->width * im->height; i++) {
            guint32 p = (guint32) im->pixels[i];
            guint a = p >> 24;
            guint8 px[4] = { 0, 0, 0, (guint8) a };
            for (int j = 0; a && j < 3; j++)    /* alpha terkali -> warna asli */
                px[j] = (guint8) MIN(255u, (((p >> (16 - 8 * j)) & 255) * 255 + a / 2) / a);
            g_byte_array_append(b, px, 4);
        }
        ke_utama(k, b);
    }
    XFree(im);
}
#endif

/* ---------- perbandingan dan penggabungan ubin ---------- */

/* Menandai ubin yang berbeda dari yang ada di penerima lalu menyalinnya.
 * Mengembalikan jumlah ubin yang berubah. */
static int bandingkan(Kabel *k, const guint8 *baru, int stride, gboolean semua, gint64 kini)
{
    int n = 0, lebar = k->w * 4;
    for (int r = 0; r < k->baris; r++) {
        int y0 = r * UBIN, y1 = MIN(y0 + UBIN, k->h), beda0 = y1;
        if (!semua) {
            for (int y = y0; y < y1; y++)
                if (memcmp(k->lama + (gsize) y * lebar, baru + (gsize) y * stride, lebar) != 0) {
                    beda0 = y;
                    break;
                }
            if (beda0 == y1)
                continue;           /* satu baris ubin sama semua */
        } else {
            beda0 = y0;
        }
        for (int c = 0; c < k->kolom; c++) {
            int x0 = c * UBIN * 4, len = MIN(UBIN, k->w - c * UBIN) * 4, y = beda0;
            if (!semua)
                while (y < y1 && memcmp(k->lama + (gsize) y * lebar + x0,
                                        baru + (gsize) y * stride + x0, len) == 0)
                    y++;
            if (y == y1)
                continue;
            for (; y < y1; y++)
                memcpy(k->lama + (gsize) y * lebar + x0, baru + (gsize) y * stride + x0, len);
            int i = r * k->kolom + c;
            k->kotor[i] = 1;
            k->berubah[i] = kini;
            n++;
        }
    }
    return n;
}

/* Ubin bertanda digabung menjadi sesedikit mungkin kotak. */
static int gabung(Kabel *k, guint8 *tanda, Kotak *out, int maks)
{
    int n = 0;
    for (int r = 0; r < k->baris; r++)
        for (int c = 0; c < k->kolom; c++) {
            if (!tanda[r * k->kolom + c])
                continue;
            int c1 = c, r1 = r;
            while (c1 + 1 < k->kolom && tanda[r * k->kolom + c1 + 1])
                c1++;
            for (gboolean penuh = TRUE; penuh && r1 + 1 < k->baris; ) {
                for (int j = c; j <= c1 && penuh; j++)
                    penuh = tanda[(r1 + 1) * k->kolom + j] != 0;
                if (penuh)
                    r1++;
            }
            for (int i = r; i <= r1; i++)
                memset(tanda + i * k->kolom + c, 0, c1 - c + 1);
            Kotak q = { c * UBIN, r * UBIN, 0, 0 };
            q.w = MIN((c1 + 1) * UBIN, k->w) - q.x;
            q.h = MIN((r1 + 1) * UBIN, k->h) - q.y;
            if (n < maks) {
                out[n++] = q;
            } else {            /* terlalu banyak pecahan: perluas kotak terakhir */
                Kotak *z = &out[n - 1];
                int x2 = MAX(z->x + z->w, q.x + q.w), y2 = MAX(z->y + z->h, q.y + q.h);
                z->x = MIN(z->x, q.x);
                z->y = MIN(z->y, q.y);
                z->w = x2 - z->x;
                z->h = y2 - z->y;
            }
        }
    return n;
}

/* Kotak besar dibelah supaya beberapa inti mengerjakannya bersamaan. */
static int belah(Kabel *k, Kotak *q, int n, int maks)
{
    gint64 batas = MAX((gint64) k->w * k->h / (2 * k->n_enc), 256 * 256);
    for (int i = 0; i < n && n < maks; i++)
        while ((gint64) q[i].w * q[i].h > batas && q[i].h >= 128 && n < maks) {
            int atas = (q[i].h / 2 + 15) & ~15;
            q[n] = (Kotak) { q[i].x, q[i].y + atas, q[i].w, q[i].h - atas };
            q[i].h = atas;
            n++;
        }
    return n;
}

static void sandikan(Kabel *k, GByteArray *isi, Kotak *q, int n, gboolean tajam, int mutu, int *jadi)
{
    for (int i = 0; i < n; i += k->n_enc) {
        int m = MIN(k->n_enc, n - i);
        gboolean ok[PENYANDI_MAKS];
        for (int j = 0; j < m; j++)
            ok[j] = penyandi_kirim(&k->enc[j], k->lama, k->w * 4, &q[i + j], tajam, mutu);
        for (int j = 0; j < m; j++) {
            GstSample *s = ok[j] ? gst_app_sink_try_pull_sample(GST_APP_SINK(k->enc[j].sink), 2 * GST_SECOND) : NULL;
            GstMapInfo map;
            if (s && gst_buffer_map(gst_sample_get_buffer(s), &map, GST_MAP_READ)) {
                put16(isi, q[i + j].x);
                put16(isi, q[i + j].y);
                put16(isi, q[i + j].w);
                put16(isi, q[i + j].h);
                put32(isi, (guint32) map.size);
                g_byte_array_append(isi, map.data, (guint) map.size);
                gst_buffer_unmap(gst_sample_get_buffer(s), &map);
                (*jadi)++;
            } else {
                /* Hasil yang terlambat tidak boleh terpakai untuk potongan berikutnya: penyandinya
                 * dibuka lagi dari awal, dan ubinnya dikirim ulang sesudah layarnya diam. */
                g_printerr("kabel: potongan %dx%d gagal disandikan\n", q[i + j].w, q[i + j].h);
                penyandi_tutup(&k->enc[j]);
                penyandi_buka(&k->enc[j], NULL);
                gint64 kini = g_get_monotonic_time();
                for (int u = 0; u < k->kolom * k->baris; u++) {
                    int x = u % k->kolom * UBIN, y = u / k->kolom * UBIN;
                    if (x + UBIN > q[i + j].x && x < q[i + j].x + q[i + j].w &&
                        y + UBIN > q[i + j].y && y < q[i + j].y + q[i + j].h) {
                        k->kasar[u] = 1;
                        k->berubah[u] = kini;
                    }
                }
            }
            if (s)
                gst_sample_unref(s);
        }
    }
}

/* ---------- utas kerja ---------- */

static void kirim_frame(Kabel *k, int n_baru, gint64 kini)
{
    int total = k->kolom * k->baris;
    /* Sebagian besar layar berubah dua kali berturut-turut = video atau gulir. */
    gboolean ramai = n_baru * 5 > total;
    gboolean gerak = ramai && kini - k->ramai < 120 * 1000;
    if (ramai)
        k->ramai = kini;

    Kotak q[KOTAK_MAKS], halus[KOTAK_MAKS];
    for (int i = 0; i < total; i++)
        if (k->kotor[i])
            k->kasar[i] = gerak;
    int n = belah(k, q, gabung(k, k->kotor, q, KOTAK_MAKS / 2), KOTAK_MAKS);

    /* Ubin bermutu rendah yang sudah diam: kirim ulang tajam, dicicil. */
    int m = 0, jatah = gerak ? 0 : MAX(total / 3, 1);
    for (int i = 0; i < total; i++)
        if (k->kasar[i] && !gerak && jatah > 0 && kini - k->berubah[i] > TAJAM_US) {
            k->kotor[i] = 1;
            k->kasar[i] = 0;
            jatah--;
        }
    if (!gerak)
        m = belah(k, halus, gabung(k, k->kotor, halus, KOTAK_MAKS / 2), KOTAK_MAKS);

    if (n + m == 0 && k->kx == k->kx_kirim && k->ky == k->ky_kirim)
        return;

    GByteArray *isi = g_byte_array_new();
    int jadi = 0;
    put32(isi, 0);
    put16(isi, k->w);
    put16(isi, k->h);
    put16(isi, 0);
    put16(isi, 0);
    put16(isi, k->kx);
    put16(isi, k->ky);
    sandikan(k, isi, q, n, !gerak, gerak ? k->mutu_gerak : MUTU_TAJAM, &jadi);
    sandikan(k, isi, halus, m, TRUE, MUTU_TAJAM, &jadi);
    k->kx_kirim = k->kx;
    k->ky_kirim = k->ky;

    gint64 selesai = g_get_monotonic_time();
    g_mutex_lock(&k->kunci);
    if (++k->id == 0)
        k->id = 1;
    guint32 id = k->id;
    k->waktu_kirim[id % G_N_ELEMENTS(k->waktu_kirim)] = selesai;
    g_mutex_unlock(&k->kunci);
    int ms = (int) MIN((selesai - kini) / 1000, 65535);
    for (int i = 0; i < 4; i++)
        isi->data[i] = (guint8) (id >> (8 * i));
    isi->data[8] = (guint8) jadi;
    isi->data[9] = (guint8) (jadi >> 8);
    isi->data[10] = (guint8) ms;
    isi->data[11] = (guint8) (ms >> 8);
    ke_utama(k, isi);
}

static gboolean ada_kasar(Kabel *k)
{
    return memchr(k->kasar, 1, k->kolom * k->baris) != NULL;
}

static void minta_semua(Kabel *k)
{
    g_mutex_lock(&k->kunci);
    k->semua = TRUE;
    g_mutex_unlock(&k->kunci);
}

static gpointer kabel_utas(gpointer data)
{
    Kabel *k = data;
    gint64 terakhir = 0, aktif = g_get_monotonic_time();

    while (TRUE) {
        g_mutex_lock(&k->kunci);
        while (!k->berhenti && k->id - k->ack >= BELUM_MAKS)
            g_cond_wait(&k->sinyal, &k->kunci);
        if (!k->sink) {
            /* Layar diam ditengok jarang; masukan atau perubahan membangunkannya. */
            gint64 jeda = G_USEC_PER_SEC / k->fps;
            while (!k->berhenti) {
                if (k->bangun)
                    aktif = g_get_monotonic_time();
                k->bangun = FALSE;
                gint64 kini = g_get_monotonic_time();
                gint64 sampai = terakhir + (kini - aktif > G_USEC_PER_SEC && !ada_kasar(k) ? DIAM_US : jeda);
                if (kini >= sampai)
                    break;
                g_cond_wait_until(&k->sinyal, &k->kunci, sampai);
            }
        }
        gboolean berhenti = k->berhenti, semua = k->semua;
        k->semua = FALSE;
        g_mutex_unlock(&k->kunci);
        if (berhenti)
            break;

        gint64 kini = terakhir = g_get_monotonic_time();
        int n = 0;
        if (k->sink) {
            GstSample *s = gst_app_sink_try_pull_sample(GST_APP_SINK(k->sink),
                                                        (ada_kasar(k) || semua ? 40 : 100) * GST_MSECOND);
            kini = g_get_monotonic_time();
            GstVideoInfo vi;
            GstVideoFrame f;
            gboolean baru = FALSE;
            if (s && gst_video_info_from_caps(&vi, gst_sample_get_caps(s)) &&
                gst_video_frame_map(&f, &vi, gst_sample_get_buffer(s), GST_MAP_READ)) {
                baru = GST_VIDEO_FRAME_WIDTH(&f) == k->w && GST_VIDEO_FRAME_HEIGHT(&f) == k->h;
                if (baru)
                    n = bandingkan(k, GST_VIDEO_FRAME_PLANE_DATA(&f, 0),
                                   GST_VIDEO_FRAME_PLANE_STRIDE(&f, 0), semua, kini);
                gst_video_frame_unmap(&f);
            }
            k->ada |= baru;
            if (semua && !baru && k->ada) {     /* layarnya diam: kirim ulang gambar terakhir */
                n = k->kolom * k->baris;
                memset(k->kotor, 1, n);
            } else if (semua && !baru) {
                minta_semua(k);                 /* belum ada gambar: coba lagi nanti */
                if (!s)
                    g_usleep(5000);
            }
            if (s)
                gst_sample_unref(s);
        }
#ifndef G_OS_WIN32
        else {
            int stride = 0;
            const guint8 *px = x11_ambil(k, &stride);
            if (!px) {
                if (semua)
                    minta_semua(k);
                g_usleep(50 * 1000);
                continue;
            }
            n = bandingkan(k, px, stride, semua, kini);
            x11_kursor(k);
        }
#endif
        if (n || k->kx != k->kx_kirim || k->ky != k->ky_kirim)
            aktif = kini;
        if (n || ada_kasar(k) || k->kx != k->kx_kirim || k->ky != k->ky_kirim)
            kirim_frame(k, n, kini);
    }
#ifndef G_OS_WIN32
    x11_tutup(k);
#endif
    return NULL;
}

/* ---------- API ---------- */

Kabel *kabel_new(GstElement *sink, int x, int y, int w, int h, int fps,
                 KabelKirim kirim, gpointer user, GError **error)
{
    Kabel *k = g_atomic_rc_box_new0(Kabel);
    g_mutex_init(&k->kunci);
    g_cond_init(&k->sinyal);
    k->w = w;
    k->h = h;
    k->fps = CLAMP(fps, 1, 120);
    k->kirim = kirim;
    k->user = user;
    k->semua = TRUE;
    k->mutu_gerak = 70;
    k->kx = k->ky = k->kx_kirim = k->ky_kirim = -1;
    k->kolom = (w + UBIN - 1) / UBIN;
    k->baris = (h + UBIN - 1) / UBIN;
    int total = k->kolom * k->baris;
    k->lama = g_malloc0((gsize) w * h * 4);
    k->kotor = g_malloc0(total);
    k->kasar = g_malloc0(total);
    k->berubah = g_new0(gint64, total);

    gboolean ok = TRUE;
#ifndef G_OS_WIN32
    k->ax = x;
    k->ay = y;
    if (!sink)
        ok = x11_buka(k, error);
#else
    (void) x;
    (void) y;
#endif
    k->n_enc = CLAMP((int) g_get_num_processors() / 2, 1, PENYANDI_MAKS);
    for (int i = 0; ok && i < k->n_enc; i++)
        ok = penyandi_buka(&k->enc[i], error);
    if (!ok) {
#ifndef G_OS_WIN32
        x11_tutup(k);
#endif
        for (int i = 0; i < k->n_enc; i++)
            penyandi_tutup(&k->enc[i]);
        g_atomic_rc_box_release_full(k, kabel_bersih);
        return NULL;
    }
    k->sink = sink ? gst_object_ref(sink) : NULL;
    k->utas = g_thread_new("kabel", kabel_utas, k);
    return k;
}

void kabel_ack(Kabel *k, guint32 id)
{
    g_mutex_lock(&k->kunci);
    /* Hanya maju, dan tidak boleh melewati yang benar-benar sudah dikirim. */
    if ((gint32) (id - k->ack) > 0 && (gint32) (k->id - id) >= 0) {
        gint64 lama = g_get_monotonic_time() - k->waktu_kirim[id % G_N_ELEMENTS(k->waktu_kirim)];
        if (lama > 45 * 1000)
            k->mutu_gerak = MAX(k->mutu_gerak - 4, 45);
        else if (lama < 22 * 1000)
            k->mutu_gerak = MIN(k->mutu_gerak + 1, 80);
        k->ack = id;
        g_cond_signal(&k->sinyal);
    }
    g_mutex_unlock(&k->kunci);
}

void kabel_bangun(Kabel *k)
{
    g_mutex_lock(&k->kunci);
    k->bangun = TRUE;
    g_cond_signal(&k->sinyal);
    g_mutex_unlock(&k->kunci);
}

void kabel_segarkan(Kabel *k)
{
    g_mutex_lock(&k->kunci);
    k->semua = k->bangun = TRUE;
    g_cond_signal(&k->sinyal);
    g_mutex_unlock(&k->kunci);
}

void kabel_free(Kabel *k)
{
    if (!k)
        return;
    g_mutex_lock(&k->kunci);
    k->berhenti = TRUE;
    g_cond_signal(&k->sinyal);
    g_mutex_unlock(&k->kunci);
    g_thread_join(k->utas);
    for (int i = 0; i < k->n_enc; i++)
        penyandi_tutup(&k->enc[i]);
    gst_clear_object(&k->sink);
    g_atomic_rc_box_release_full(k, kabel_bersih);
}

/* ---------- mengenali kabel ---------- */

#ifndef G_OS_WIN32
/* Jaringan dari perangkat yang ditancapkan ke komputer ini: hotspot pribadi iPad lewat
 * kabel, tethering HP, atau Jetson. Sebagian adaptor Ethernet USB memakai driver yang
 * sama dengan HP, jadi dikenali dari pembuatnya. */
static gboolean antarmuka_tether(const char *nama)
{
    static const char *const adaptor[] = { "0bda", "0b95", "17e9", "17ef", "413c", "045e", "2357", "13b1", "050d", "0fe6", NULL };
    char *p = g_strdup_printf("/sys/class/net/%s/device", nama);
    char *tautan = g_build_filename(p, "driver", NULL);
    char *driver = g_file_read_link(tautan, NULL);
    const char *d = driver ? strrchr(driver, '/') : NULL;
    d = d ? d + 1 : "";
    gboolean ya = g_str_equal(d, "ipheth") || g_str_equal(d, "rndis_host");
    if (g_str_equal(d, "cdc_ncm") || g_str_equal(d, "cdc_ether")) {
        char *berkas = g_build_filename(p, "..", "idVendor", NULL), *pembuat = NULL;
        g_file_get_contents(berkas, &pembuat, NULL, NULL);
        ya = !g_strv_contains(adaptor, pembuat ? g_strstrip(pembuat) : "");
        g_free(pembuat);
        g_free(berkas);
    }
    g_free(driver);
    g_free(tautan);
    g_free(p);
    return ya;
}
#endif

#ifndef G_OS_WIN32
static gboolean antarmuka_gadget(const char *nama)
{
    /* Port USB-C Jetson muncul sebagai antarmuka jaringan milik "gadget" USB,
     * biasanya digabung dalam jembatan l4tbr0. */
    char *p = g_strdup_printf("/sys/class/net/%s", nama);
    char *asli = realpath(p, NULL);
    gboolean ya = asli && strstr(asli, "/gadget") != NULL;
    free(asli);
    if (!ya) {
        char *anggota = g_build_filename(p, "brif", NULL);
        GDir *d = g_dir_open(anggota, 0, NULL);
        const char *n;
        while (!ya && d && (n = g_dir_read_name(d)))
            ya = !g_str_equal(n, nama) && antarmuka_gadget(n);
        if (d)
            g_dir_close(d);
        g_free(anggota);
    }
    g_free(p);
    return ya;
}
#endif

#ifndef G_OS_WIN32
gboolean kabel_antarmuka(const char *nama)
{
    return antarmuka_gadget(nama) || antarmuka_tether(nama);
}
#endif

static guint32 ipv4(GSocketAddress *sa)
{
    if (!G_IS_INET_SOCKET_ADDRESS(sa))
        return 0;
    GInetAddress *ia = g_inet_socket_address_get_address(G_INET_SOCKET_ADDRESS(sa));
    const guint8 *b = g_inet_address_to_bytes(ia);
    static const guint8 v4[12] = { 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff };
    if (g_inet_address_get_family(ia) == G_SOCKET_FAMILY_IPV6) {
        if (memcmp(b, v4, 12) != 0)
            return 0;
        b += 12;
    }
    return (guint32) b[0] << 24 | (guint32) b[1] << 16 | (guint32) b[2] << 8 | b[3];
}

gboolean kabel_dari_usb(GSocketAddress *lokal, GSocketAddress *jauh)
{
    guint32 a = ipv4(lokal), b = ipv4(jauh);
    if (!a || !b)
        return FALSE;
    /* Hanya untuk uji: alamat lokal ini diperlakukan sebagai kabel. */
    const char *uji = g_getenv("TSUNAGUPAD_UJI_KABEL");
    if (uji) {
        char *teks = g_strdup_printf("%u.%u.%u.%u", a >> 24, a >> 16 & 255, a >> 8 & 255, a & 255);
        gboolean sama = g_str_equal(uji, teks);
        g_free(teks);
        if (sama)
            return TRUE;
    }
#ifndef G_OS_WIN32
    struct ifaddrs *semua = NULL;
    gboolean ya = FALSE;
    if (getifaddrs(&semua) != 0)
        return FALSE;
    for (struct ifaddrs *i = semua; i && !ya; i = i->ifa_next) {
        if (!i->ifa_addr || !i->ifa_netmask || i->ifa_addr->sa_family != AF_INET)
            continue;
        guint32 ip = ntohl(((struct sockaddr_in *) i->ifa_addr)->sin_addr.s_addr);
        guint32 topeng = ntohl(((struct sockaddr_in *) i->ifa_netmask)->sin_addr.s_addr);
        /* Alamat pengirim harus sejaringan dengan kabel: perangkat Wi-Fi yang
         * merutekan paketnya ke alamat ini tidak ikut dianggap kabel. */
        if (ip == a && topeng && (b & topeng) == (a & topeng))
            ya = antarmuka_gadget(i->ifa_name);
    }
    freeifaddrs(semua);
    return ya;
#else
    return FALSE;
#endif
}
