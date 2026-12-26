/* HP Android lewat kabel USB, tanpa mode debugging: Android Open Accessory (AOA),
 * protokol resmi Android untuk aksesori USB.
 *   https://source.android.com/docs/core/interaction/accessories/aoa
 *   https://source.android.com/docs/core/interaction/accessories/aoa2
 *
 * Laptop meminta HP masuk mode aksesori. Android lalu menawarkan membuka aplikasi
 * Tsunagu-Pad di HP itu; gambar layarnya datang lewat jalur bulk. Kendalinya lewat
 * HID AOA 2.0: bagi HP, laptop adalah layar sentuh dan keyboard USB biasa, jadi
 * tidak ada izin tambahan yang perlu dinyalakan.
 *
 * Bingkai di kedua arah: panjang (4 byte, little-endian), jenis pesan (1 byte), isi.
 * Panjang 0 hanya pengganjal: Android menunggu tanpa henti bila satu kiriman pas
 * kelipatan ukuran paket USB.
 *
 * libusb berjalan di thread sendiri; hasilnya diantar ke thread utama.
 * SPDX-License-Identifier: MIT
 */
#include <gio/gio.h>
#include <libusb.h>
#include <string.h>

#include "bahasa.h"
#include "aoa.h"
#include "tsunagupad.h"

#define MINTA_PROTOKOL  51
#define MINTA_TEKS      52
#define MINTA_MULAI     53
#define HID_DAFTAR      54
#define HID_DESKRIPTOR  56
#define HID_KEJADIAN    57

#define VID_AKSESORI 0x18d1
#define PAKET   16384           /* satu permintaan baca di sisi Android */
#define MASUK_N 8
#define PESAN_MAKS (8u << 20)
#define TUNGGU_HID_MS 400       /* kernel HP mendaftarkan perangkat HID di belakang layar */
#define DETIK G_USEC_PER_SEC

/* Riwayat satu colokan USB, untuk membedakan HP yang dicolokkan lagi dari HP yang
 * terus menolak mode aksesori. */
typedef struct {
    gint64 diminta;             /* terakhir diminta jadi aksesori */
    guint pantul;               /* berapa kali kembali ke mode biasa tanpa sempat dipakai */
} Port;

enum { ID_SENTUH = 1, ID_PAPAN = 2, ID_MEDIA = 3 };
enum { TERSAMBUNG, HILANG, RUSAK };     /* rusak: HP-nya masih ada, tetapi alirannya tidak bisa dibaca lagi */
#define JARI 5

struct _Aoa {
    libusb_context *ctx;
    libusb_hotplug_callback_handle hotplug;
    GThread *benang;
    gint berhenti;
    AoaCb cb;
    gpointer user;
    gint gen;                       /* naik setiap sambungan dibuka atau ditutup */

    /* hanya thread libusb */
    gint periksa;                   /* ada perangkat datang atau pergi */
    gint64 periksa_lagi;            /* waktu mencoba ulang (µs), 0 = tidak */
    GHashTable *dicoba;             /* alamat -> jumlah percobaan */
    GHashTable *port;               /* letak colokan -> Port */
    Port *dipakai;                  /* colokan aksesori yang sedang terbuka */
    gint64 dibuka;
    gint putus;                     /* HILANG atau RUSAK; juga diisi thread utama */
    struct libusb_transfer *masuk[MASUK_N];
    int masuk_jalan;
    guint8 kepala[4];
    guint kepala_n;
    guint8 *pesan;
    guint32 pesan_n, pesan_ada;

    /* dijaga gembok: dipakai thread utama untuk mengirim */
    GMutex gembok;
    libusb_device_handle *h;
    guint8 ep_in, ep_out;
    gboolean hid;
    GHashTable *keluar;             /* kiriman yang belum selesai */

    /* hanya thread utama */
    struct { gboolean turun; guint16 x, y; } jari[JARI];
    guint8 papan[8];
    gint64 papan_siap;              /* waktu keyboard boleh dipakai (µs); 0 = belum didaftarkan */
    GQueue papan_antre;
    guint papan_timer;
};

/* ---------- deskriptor HID ---------- */

#define SATU_JARI \
    0x09, 0x22, 0xA1, 0x02,                     /* Finger, Collection (Logical) */ \
    0x09, 0x42, 0x25, 0x01, 0x75, 0x01, 0x95, 0x01, 0x81, 0x02,     /* Tip Switch */ \
    0x95, 0x07, 0x81, 0x03,                     /* pengisi 7 bit */ \
    0x09, 0x51, 0x25, 0x0F, 0x75, 0x08, 0x95, 0x01, 0x81, 0x02,     /* Contact Identifier */ \
    0x05, 0x01, 0x26, 0xFF, 0x7F, 0x75, 0x10,   /* Generic Desktop, 0..32767, 16 bit */ \
    0x09, 0x30, 0x81, 0x02, 0x09, 0x31, 0x81, 0x02,                 /* X, Y */ \
    0x05, 0x0D, 0xC0

static const guint8 desk_sentuh[] = {
    0x05, 0x0D, 0x09, 0x04, 0xA1, 0x01, 0x15, 0x00,     /* Digitizer, Touch Screen */
    SATU_JARI, SATU_JARI, SATU_JARI, SATU_JARI, SATU_JARI,
    0x09, 0x54, 0x25, JARI, 0x75, 0x08, 0x95, 0x01, 0x81, 0x02,     /* Contact Count */
    0x09, 0x55, 0x25, JARI, 0xB1, 0x02,                             /* Contact Count Maximum */
    0xC0,
};

static const guint8 desk_papan[] = {
    0x05, 0x01, 0x09, 0x06, 0xA1, 0x01, 0x05, 0x07,
    0x19, 0xE0, 0x29, 0xE7, 0x15, 0x00, 0x25, 0x01, 0x75, 0x01, 0x95, 0x08, 0x81, 0x02,
    0x95, 0x01, 0x75, 0x08, 0x81, 0x01,
    0x95, 0x06, 0x75, 0x08, 0x15, 0x00, 0x26, 0xA4, 0x00, 0x19, 0x00, 0x29, 0xA4, 0x81, 0x00,
    0xC0,
};

static const guint8 desk_media[] = {
    0x05, 0x0C, 0x09, 0x01, 0xA1, 0x01, 0x15, 0x00, 0x26, 0xFF, 0x03, 0x19, 0x00, 0x2A, 0xFF, 0x03,
    0x75, 0x10, 0x95, 0x01, 0x81, 0x00, 0xC0,
};

/* ---------- ke thread utama ---------- */

typedef struct {
    Aoa *a;
    gint gen;
    enum { K_SIAP, K_PESAN, K_PUTUS, K_GALAT } apa;
    guint8 jenis;
    gboolean hid;
    GBytes *isi;
    char *teks;
} Kabar;

static void papan_kosongkan(Aoa *a)
{
    if (a->papan_timer)
        g_source_remove(a->papan_timer);
    a->papan_timer = 0;
    g_queue_clear_full(&a->papan_antre, g_free);
}

static gboolean kabar_jalan(gpointer data)
{
    Kabar *k = data;
    Aoa *a = k->a;
    if (g_atomic_int_get(&a->berhenti) || (k->apa != K_GALAT && k->apa != K_PUTUS && k->gen != g_atomic_int_get(&a->gen)))
        goto selesai;
    if (k->apa == K_SIAP) {
        memset(a->jari, 0, sizeof a->jari);
        memset(a->papan, 0, sizeof a->papan);
        a->papan_siap = 0;
        papan_kosongkan(a);
        a->cb.siap(k->teks, k->hid, a->user);
    } else if (k->apa == K_PESAN) {
        a->cb.pesan(k->jenis, k->isi, a->user);
    } else if (k->apa == K_PUTUS) {
        a->cb.putus(a->user);
    } else {
        a->cb.galat(k->teks, a->user);
    }
selesai:
    g_clear_pointer(&k->isi, g_bytes_unref);
    g_free(k->teks);
    g_free(k);
    g_atomic_rc_box_release(a);
    return G_SOURCE_REMOVE;
}

static Kabar *kabar_new(Aoa *a, int apa, const char *teks)
{
    Kabar *k = g_new0(Kabar, 1);
    k->a = g_atomic_rc_box_acquire(a);  /* kabarnya bisa masih mengantre saat aoa_free */
    k->gen = g_atomic_int_get(&a->gen);
    k->apa = apa;
    k->teks = g_strdup(teks);
    return k;
}

static void antar(Kabar *k)
{
    /* Selalu lewat antrean, supaya urutannya tetap dan tidak pernah jalan di thread libusb. */
    GSource *s = g_idle_source_new();
    g_source_set_priority(s, G_PRIORITY_HIGH);
    g_source_set_callback(s, kabar_jalan, k, NULL);
    g_source_attach(s, NULL);
    g_source_unref(s);
}

/* ---------- mengenali HP ---------- */

/* HP yang sedang membagi internet lewat kabel tidak diganggu: mode aksesori akan
 * memutus internetnya. Lewat jaringan itu aplikasinya tetap bisa tersambung. */
static gboolean sedang_tethering(libusb_device *dev)
{
    struct libusb_config_descriptor *c = NULL;
    if (libusb_get_active_config_descriptor(dev, &c) != 0)
        return FALSE;
    gboolean ya = FALSE;
    for (int i = 0; i < c->bNumInterfaces && !ya; i++) {
        if (c->interface[i].num_altsetting < 1)
            continue;
        const struct libusb_interface_descriptor *n = &c->interface[i].altsetting[0];
        ya = (n->bInterfaceClass == LIBUSB_CLASS_WIRELESS && n->bInterfaceSubClass == 1 &&
              n->bInterfaceProtocol == 3) ||                                                    /* RNDIS */
             (n->bInterfaceClass == LIBUSB_CLASS_COMM && (n->bInterfaceSubClass == 0x0d || n->bInterfaceSubClass == 0x06));
    }
    libusb_free_config_descriptor(c);
    return ya;
}

/* Pabrik yang nomor USB-nya hanya dipakai HP dan tablet. */
static const guint16 pabrik_hp[] = {
    0x18d1 /* Google */, 0x2717 /* Xiaomi */, 0x22d9 /* Oppo, Realme */, 0x2d95 /* Vivo */,
    0x2a70 /* OnePlus */, 0x22b8 /* Motorola */, 0x0fce /* Sony */, 0x2ae5 /* Fairphone */,
};

static gboolean mirip_hp(libusb_device *dev, const struct libusb_device_descriptor *d)
{
    if (d->bDeviceClass == LIBUSB_CLASS_HUB)
        return FALSE;
    for (guint i = 0; i < G_N_ELEMENTS(pabrik_hp); i++)
        if (d->idVendor == pabrik_hp[i])
            return TRUE;
    if (d->idVendor == 0x04e8 && (d->idProduct & 0xff00) == 0x6800)
        return TRUE;                                            /* Samsung: SSD dan printernya tidak ikut */
    struct libusb_config_descriptor *c = NULL;
    if (libusb_get_active_config_descriptor(dev, &c) != 0)
        return FALSE;
    gboolean ya = FALSE;
    for (int i = 0; i < c->bNumInterfaces && !ya; i++) {
        if (c->interface[i].num_altsetting < 1)
            continue;
        const struct libusb_interface_descriptor *n = &c->interface[i].altsetting[0];
        ya = (n->bInterfaceClass == LIBUSB_CLASS_IMAGE && n->bInterfaceSubClass == 1) ||          /* MTP, PTP */
             (n->bInterfaceClass == 0xff && n->bInterfaceSubClass == 0xff && n->bInterfaceProtocol == 0 &&
              n->bNumEndpoints == 3) ||                                                         /* MTP gaya lama */
             (n->bInterfaceClass == 0xff && n->bInterfaceSubClass == 0x42);
    }
    libusb_free_config_descriptor(c);
    return ya;
}

static gpointer kunci_alamat(libusb_device *dev)
{
    return GUINT_TO_POINTER(1u << 16 | (guint) libusb_get_bus_number(dev) << 8 | libusb_get_device_address(dev));
}

static Port *port_milik(Aoa *a, libusb_device *dev)
{
    guint8 p[8];
    int n = libusb_get_port_numbers(dev, p, sizeof p);
    GString *s = g_string_new(NULL);
    g_string_append_printf(s, "%u", libusb_get_bus_number(dev));
    for (int i = 0; i < n; i++)
        g_string_append_printf(s, ".%u", p[i]);
    Port *q = g_hash_table_lookup(a->port, s->str);
    if (!q) {
        q = g_new0(Port, 1);
        g_hash_table_insert(a->port, g_strdup(s->str), q);
    }
    g_string_free(s, TRUE);
    return q;
}

static int minta_keluar(libusb_device_handle *h, guint8 req, guint16 v, guint16 i, const void *d, gsize n)
{
    return libusb_control_transfer(h, LIBUSB_ENDPOINT_OUT | LIBUSB_REQUEST_TYPE_VENDOR, req, v, i,
                                   (unsigned char *) d, (guint16) n, 1000);
}

static int protokol(libusb_device_handle *h)
{
    guint8 b[2] = { 0 };
    int n = libusb_control_transfer(h, LIBUSB_ENDPOINT_IN | LIBUSB_REQUEST_TYPE_VENDOR, MINTA_PROTOKOL, 0, 0, b, 2, 1000);
    return n == 2 ? b[0] | b[1] << 8 : 0;
}

/* Meminta HP berganti ke mode aksesori; sesudah ini HP lepas lalu muncul lagi. */
static int jadikan_aksesori(Aoa *a, libusb_device *dev)
{
    libusb_device_handle *h = NULL;
    int r = libusb_open(dev, &h);
    if (r != 0)
        return r;
    if (protokol(h) < 1) {
        libusb_close(h);
        return 0;                   /* bukan HP Android, atau tidak mendukung AOA: dibiarkan */
    }
    /* Harus sama dengan android/res/xml/aksesori.xml. Alamat web dibuka HP bila
     * aplikasinya belum terpasang. */
    static const char *const teks[] = {
        "Tsunagu-Pad", "Laptop", "Tsunagu-Pad", TSUNAGUPAD_VERSION, "https://github.com/khaichi11/tsunagupad#hp", "1",
    };
    for (guint i = 0; i < G_N_ELEMENTS(teks); i++)
        minta_keluar(h, MINTA_TEKS, 0, (guint16) i, teks[i], strlen(teks[i]) + 1);
    r = minta_keluar(h, MINTA_MULAI, 0, 0, NULL, 0);
    libusb_close(h);
    if (r < 0 && r != LIBUSB_ERROR_NO_DEVICE)
        return r;
    Port *q = port_milik(a, dev);
    q->diminta = g_get_monotonic_time();
    q->pantul++;
    return 0;
}

/* ---------- membaca ---------- */

/* FALSE bila isinya tidak masuk akal. */
static gboolean urai(Aoa *a, const guint8 *d, gsize n)
{
    while (n) {
        if (!a->pesan) {
            a->kepala[a->kepala_n++] = *d++;
            n--;
            if (a->kepala_n < 4)
                continue;
            a->kepala_n = 0;
            guint32 len;
            memcpy(&len, a->kepala, 4);
            len = GUINT32_FROM_LE(len);
            if (len == 0)
                continue;
            if (len > PESAN_MAKS)
                return FALSE;
            a->pesan = g_malloc(len);
            a->pesan_n = len;
            a->pesan_ada = 0;
            continue;
        }
        gsize k = MIN(n, (gsize) (a->pesan_n - a->pesan_ada));
        memcpy(a->pesan + a->pesan_ada, d, k);
        a->pesan_ada += k;
        d += k;
        n -= k;
        if (a->pesan_ada == a->pesan_n) {
            Kabar *b = kabar_new(a, K_PESAN, NULL);
            b->jenis = a->pesan[0];
            b->isi = g_bytes_new_with_free_func(a->pesan + 1, a->pesan_n - 1, g_free, a->pesan);
            a->pesan = NULL;
            antar(b);
        }
    }
    return TRUE;
}

static void LIBUSB_CALL masuk_selesai(struct libusb_transfer *t)
{
    Aoa *a = t->user_data;
    if (t->status == LIBUSB_TRANSFER_COMPLETED && !g_atomic_int_get(&a->putus)) {
        if (urai(a, t->buffer, t->actual_length) && libusb_submit_transfer(t) == 0)
            return;
    } else if (t->status == LIBUSB_TRANSFER_STALL && !g_atomic_int_get(&a->putus)) {
        libusb_clear_halt(t->dev_handle, t->endpoint);
        if (libusb_submit_transfer(t) == 0)
            return;
    }
    a->masuk_jalan--;
    g_atomic_int_compare_and_exchange(&a->putus, TERSAMBUNG, t->status == LIBUSB_TRANSFER_NO_DEVICE ? HILANG : RUSAK);
}

/* ---------- membuka dan menutup aksesori ---------- */

static gboolean hid_daftar(libusb_device_handle *h, int id, const guint8 *desk, gsize n)
{
    return minta_keluar(h, HID_DAFTAR, (guint16) id, (guint16) n, NULL, 0) >= 0 &&
           minta_keluar(h, HID_DESKRIPTOR, (guint16) id, 0, desk, n) == (int) n;
}

static int buka_aksesori(Aoa *a, libusb_device *dev)
{
    libusb_device_handle *h = NULL;
    int r = libusb_open(dev, &h);
    if (r != 0)
        return r;

    /* Aksesori sisa sesi lain: aplikasi di HP mungkin sedang di tengah pesan.
     * Direset dulu; HP kembali ke mode biasa dan diminta lagi dari awal. */
    Port *port = port_milik(a, dev);
    gint64 kini = g_get_monotonic_time();
    if ((!port->diminta || kini - port->diminta > 15 * DETIK) && !g_getenv("TSUNAGUPAD_UJI_AOA")) {
        libusb_reset_device(h);
        libusb_close(h);
        return 0;
    }

    struct libusb_config_descriptor *c = NULL;
    guint8 in = 0, out = 0;
    int antar_muka = -1;
    if (libusb_get_active_config_descriptor(dev, &c) == 0) {
        for (int i = 0; i < c->bNumInterfaces && antar_muka < 0; i++) {
            if (c->interface[i].num_altsetting < 1)
                continue;
            const struct libusb_interface_descriptor *n = &c->interface[i].altsetting[0];
            if (n->bInterfaceClass != 0xff || n->bInterfaceSubClass != 0xff || n->bNumEndpoints != 2)
                continue;
            antar_muka = n->bInterfaceNumber;
            for (int e = 0; e < 2; e++) {
                guint8 al = n->endpoint[e].bEndpointAddress;
                if (al & LIBUSB_ENDPOINT_IN)
                    in = al;
                else
                    out = al;
            }
        }
        libusb_free_config_descriptor(c);
    }
    if (antar_muka < 0 || !in || !out || (r = libusb_claim_interface(h, antar_muka)) != 0) {
        libusb_close(h);
        return r ? r : LIBUSB_ERROR_NOT_FOUND;
    }

    char nama[128] = "Android";
    struct libusb_device_descriptor d;
    if (libusb_get_device_descriptor(dev, &d) == 0 && d.iProduct)
        libusb_get_string_descriptor_ascii(h, d.iProduct, (unsigned char *) nama, sizeof nama);

    gboolean hid = protokol(h) >= 2 && hid_daftar(h, ID_SENTUH, desk_sentuh, sizeof desk_sentuh) &&
                   hid_daftar(h, ID_MEDIA, desk_media, sizeof desk_media);

    a->kepala_n = 0;
    g_clear_pointer(&a->pesan, g_free);
    g_atomic_int_set(&a->putus, TERSAMBUNG);
    g_atomic_int_inc(&a->gen);
    g_mutex_lock(&a->gembok);
    a->h = h;
    a->ep_in = in;
    a->ep_out = out;
    a->hid = hid;
    g_mutex_unlock(&a->gembok);
    a->dipakai = port;
    a->dibuka = kini;

    Kabar *k = kabar_new(a, K_SIAP, nama);
    k->hid = hid;
    antar(k);

    a->masuk_jalan = 0;
    for (int i = 0; i < MASUK_N; i++) {
        struct libusb_transfer *t = a->masuk[i];
        libusb_fill_bulk_transfer(t, h, in, t->buffer, PAKET, masuk_selesai, a, 0);
        if (libusb_submit_transfer(t) == 0)
            a->masuk_jalan++;
        else
            g_atomic_int_set(&a->putus, RUSAK);
    }
    return 0;
}

static gboolean keluar_ada(Aoa *a, gboolean batalkan)
{
    GHashTableIter it;
    gpointer t;
    g_mutex_lock(&a->gembok);
    guint n = g_hash_table_size(a->keluar);
    g_hash_table_iter_init(&it, a->keluar);
    while (batalkan && g_hash_table_iter_next(&it, &t, NULL))
        libusb_cancel_transfer(t);
    g_mutex_unlock(&a->gembok);
    return n > 0;
}

static void tutup(Aoa *a, gboolean reset)
{
    if (!a->h)
        return;
    g_atomic_int_inc(&a->gen);
    g_mutex_lock(&a->gembok);
    libusb_device_handle *h = a->h;
    a->h = NULL;
    g_mutex_unlock(&a->gembok);
    for (int i = 0; i < MASUK_N; i++)
        libusb_cancel_transfer(a->masuk[i]);
    /* Laporan terakhir (jari dilepas) diberi waktu sampai, sesudah itu dibatalkan. libusb tidak
     * mengabari kiriman yang masih jalan saat ditutup, jadi semuanya ditunggu selesai dulu. */
    for (int i = 0; i < 100 && (keluar_ada(a, i == 5) || a->masuk_jalan > 0); i++) {
        struct timeval tv = { 0, 20000 };
        libusb_handle_events_timeout_completed(a->ctx, &tv, NULL);
    }
    if (g_get_monotonic_time() - a->dibuka > 3 * DETIK)
        a->dipakai->pantul = 0;     /* sempat dipakai; colokan berikutnya mulai dari awal */
    if (reset)
        libusb_reset_device(h);
    libusb_close(h);
    g_clear_pointer(&a->pesan, g_free);
    antar(kabar_new(a, K_PUTUS, NULL));
}

/* ---------- mencari ---------- */

static void cari(Aoa *a)
{
    libusb_device **daftar = NULL;
    ssize_t n = libusb_get_device_list(a->ctx, &daftar);
    gboolean ulang = FALSE;
    for (ssize_t i = 0; i < n && !a->h; i++) {
        libusb_device *dev = daftar[i];
        struct libusb_device_descriptor d;
        if (libusb_get_device_descriptor(dev, &d) != 0)
            continue;
        gboolean aksesori = d.idVendor == VID_AKSESORI && d.idProduct >= 0x2d00 && d.idProduct <= 0x2d05 &&
                            d.idProduct != 0x2d02 && d.idProduct != 0x2d03;
        if (!aksesori && !mirip_hp(dev, &d))
            continue;
        gpointer kunci = kunci_alamat(dev);
        guint kali = GPOINTER_TO_UINT(g_hash_table_lookup(a->dicoba, kunci));
        if (kali >= 6)
            continue;
        if (!aksesori) {
            Port *port = port_milik(a, dev);
            gint64 lalu = port->diminta ? g_get_monotonic_time() - port->diminta : G_MAXINT64;
            if (lalu < 3 * DETIK / 2) {
                ulang = TRUE;           /* mungkin masih berganti mode */
                continue;
            }
            if (lalu > 20 * DETIK)
                port->pantul = 0;
            /* HP yang selalu kembali ke mode biasa tidak diminta terus-menerus. */
            if (port->pantul >= 3 || sedang_tethering(dev)) {
                antar(kabar_new(a, K_GALAT, port->pantul >= 3
                    ? _("HP selalu keluar dari mode aksesori USB. Cabut kabelnya, tunggu sebentar, lalu colokkan lagi.")
                    : _("HP sedang membagi internet lewat kabel (tethering). Matikan tethering-nya supaya layarnya "
                      "bisa tampil lewat kabel, atau sambungkan dari aplikasi Tsunagu-Pad di HP.")));
                g_hash_table_insert(a->dicoba, kunci, GUINT_TO_POINTER(99));
                continue;
            }
        }
        int r = aksesori ? buka_aksesori(a, dev) : jadikan_aksesori(a, dev);
        /* Izin dari udev datang sesaat sesudah perangkatnya muncul. */
        gboolean lagi = r == LIBUSB_ERROR_ACCESS || r == LIBUSB_ERROR_BUSY || r == LIBUSB_ERROR_IO ||
                        r == LIBUSB_ERROR_TIMEOUT || r == LIBUSB_ERROR_PIPE;
        kali = lagi ? kali + 1 : 99;
        g_hash_table_insert(a->dicoba, kunci, GUINT_TO_POINTER(kali));
        if (lagi && kali < 6)
            ulang = TRUE;
        else if (r == LIBUSB_ERROR_ACCESS)
            antar(kabar_new(a, K_GALAT, _("HP tertancap, tetapi Linux belum mengizinkan akses USB-nya. "
                                        "Pasang aturan udev Tsunagu-Pad (jalankan install.sh), lalu colokkan lagi.")));
        else if (r != 0 && r != LIBUSB_ERROR_NO_DEVICE)         /* sudah pergi lagi: bukan galat */
            antar(kabar_new(a, K_GALAT, _("HP tertancap, tetapi tidak menjawab lewat USB. Cabut lalu colokkan lagi, "
                                        "atau coba kabel lain (sebagian kabel hanya untuk mengisi daya).")));
    }
    if (daftar)
        libusb_free_device_list(daftar, 1);
    if (ulang)
        a->periksa_lagi = g_get_monotonic_time() + 500 * 1000;
}

static int LIBUSB_CALL pada_hotplug(libusb_context *ctx, libusb_device *dev, libusb_hotplug_event ev, void *data)
{
    Aoa *a = data;
    if (ev == LIBUSB_HOTPLUG_EVENT_DEVICE_LEFT) {
        g_hash_table_remove(a->dicoba, kunci_alamat(dev));
        g_mutex_lock(&a->gembok);
        if (a->h && libusb_get_device(a->h) == dev)
            g_atomic_int_set(&a->putus, HILANG);
        g_mutex_unlock(&a->gembok);
    }
    g_atomic_int_set(&a->periksa, TRUE);
    return 0;
}

static gpointer jalan(gpointer data)
{
    Aoa *a = data;
    while (!g_atomic_int_get(&a->berhenti)) {
        gint64 kini = g_get_monotonic_time();
        if (g_atomic_int_compare_and_exchange(&a->periksa, TRUE, FALSE))
            a->periksa_lagi = kini + 300 * 1000;        /* beri waktu udev */
        if (!a->h && a->periksa_lagi && kini >= a->periksa_lagi) {
            a->periksa_lagi = 0;
            cari(a);
        }
        struct timeval tv = { a->periksa_lagi && !a->h ? 0 : 2, a->periksa_lagi && !a->h ? 100000 : 0 };
        libusb_handle_events_timeout_completed(a->ctx, &tv, NULL);
        if (a->h && g_atomic_int_get(&a->putus)) {
            /* Direset supaya HP kembali ke mode biasa dan diminta lagi tanpa mencabut kabel. */
            tutup(a, g_atomic_int_get(&a->putus) == RUSAK);
            g_atomic_int_set(&a->periksa, TRUE);
        }
    }
    tutup(a, TRUE);
    return NULL;
}

/* ---------- mengirim (thread utama) ---------- */

static void keluar_bebas(struct libusb_transfer *t)
{
    g_free(t->buffer);
    libusb_free_transfer(t);
}

static void LIBUSB_CALL keluar_selesai(struct libusb_transfer *t)
{
    Aoa *a = t->user_data;
    if (t->status == LIBUSB_TRANSFER_NO_DEVICE)
        g_atomic_int_set(&a->putus, HILANG);
    g_mutex_lock(&a->gembok);
    g_hash_table_remove(a->keluar, t);
    g_mutex_unlock(&a->gembok);
    keluar_bebas(t);
}

/* Dipanggil dengan gembok terkunci. */
static gboolean kirim_transfer(Aoa *a, struct libusb_transfer *t)
{
    if (libusb_submit_transfer(t) != 0) {
        keluar_bebas(t);
        return FALSE;
    }
    g_hash_table_add(a->keluar, t);
    return TRUE;
}

void aoa_kirim(Aoa *a, guint8 jenis, const void *isi, gsize n)
{
    gsize total = 5 + n;
    gsize ekor = total % PAKET;
    gsize ganjal = ekor && ekor % 512 == 0 ? 4 : 0;
    guint8 *b = g_malloc0(total + ganjal);
    guint32 len = GUINT32_TO_LE((guint32) (n + 1));
    memcpy(b, &len, 4);
    b[4] = jenis;
    if (n)
        memcpy(b + 5, isi, n);
    total += ganjal;

    g_mutex_lock(&a->gembok);
    for (gsize o = 0; a->h && o < total; o += PAKET) {
        gsize k = MIN(PAKET, total - o);
        struct libusb_transfer *t = libusb_alloc_transfer(0);
        libusb_fill_bulk_transfer(t, a->h, a->ep_out, g_memdup2(b + o, k), (int) k, keluar_selesai, a, 0);
        if (!kirim_transfer(a, t)) {
            g_atomic_int_compare_and_exchange(&a->putus, TERSAMBUNG, RUSAK);    /* pesannya terpotong */
            break;
        }
    }
    g_mutex_unlock(&a->gembok);
    g_free(b);
}

static void kendali(Aoa *a, guint8 req, guint16 v, guint16 i, const void *d, gsize n)
{
    g_mutex_lock(&a->gembok);
    if (a->h && a->hid) {
        guint8 *b = g_malloc(LIBUSB_CONTROL_SETUP_SIZE + n);
        libusb_fill_control_setup(b, LIBUSB_ENDPOINT_OUT | LIBUSB_REQUEST_TYPE_VENDOR, req, v, i, (guint16) n);
        if (n)
            memcpy(b + LIBUSB_CONTROL_SETUP_SIZE, d, n);
        struct libusb_transfer *t = libusb_alloc_transfer(0);
        libusb_fill_control_transfer(t, a->h, b, keluar_selesai, a, 1000);
        kirim_transfer(a, t);
    }
    g_mutex_unlock(&a->gembok);
}

void aoa_sentuh(Aoa *a, guint id, gboolean turun, guint x, guint y)
{
    if (id >= JARI || (!turun && !a->jari[id].turun))
        return;
    a->jari[id].turun = turun;
    a->jari[id].x = (guint16) MIN(x, 32767);
    a->jari[id].y = (guint16) MIN(y, 32767);
    /* Laporan memuat semua jari yang menempel, ditambah yang baru saja diangkat. */
    guint8 l[JARI * 6 + 1] = { 0 };
    guint n = 0;
    for (guint i = 0; i < JARI; i++) {
        if (!a->jari[i].turun && i != id)
            continue;
        guint8 *p = l + 6 * n++;
        p[0] = a->jari[i].turun ? 1 : 0;
        p[1] = (guint8) i;
        p[2] = (guint8) a->jari[i].x;
        p[3] = (guint8) (a->jari[i].x >> 8);
        p[4] = (guint8) a->jari[i].y;
        p[5] = (guint8) (a->jari[i].y >> 8);
    }
    l[JARI * 6] = (guint8) n;
    kendali(a, HID_KEJADIAN, ID_SENTUH, 0, l, sizeof l);
}

void aoa_media(Aoa *a, guint16 usage)
{
    guint8 b[2] = { (guint8) usage, (guint8) (usage >> 8) }, nol[2] = { 0 };
    kendali(a, HID_KEJADIAN, ID_MEDIA, 0, b, 2);
    kendali(a, HID_KEJADIAN, ID_MEDIA, 0, nol, 2);
}

static gboolean papan_curah(gpointer data)
{
    Aoa *a = data;
    a->papan_timer = 0;
    guint8 *l;
    while ((l = g_queue_pop_head(&a->papan_antre))) {
        kendali(a, HID_KEJADIAN, ID_PAPAN, 0, l, 8);
        g_free(l);
    }
    return G_SOURCE_REMOVE;
}

/* Keyboard baru didaftarkan saat pertama dipakai: HP menyembunyikan keyboard di
 * layarnya begitu ada keyboard fisik, dan itu mengganggu bila hanya menonton. */
static void papan_kirim(Aoa *a)
{
    gint64 kini = g_get_monotonic_time();
    if (!a->papan_siap) {
        kendali(a, HID_DAFTAR, ID_PAPAN, sizeof desk_papan, NULL, 0);
        kendali(a, HID_DESKRIPTOR, ID_PAPAN, 0, desk_papan, sizeof desk_papan);
        a->papan_siap = kini + TUNGGU_HID_MS * 1000;
    }
    if (kini < a->papan_siap || !g_queue_is_empty(&a->papan_antre)) {
        g_queue_push_tail(&a->papan_antre, g_memdup2(a->papan, 8));
        if (!a->papan_timer)
            a->papan_timer = g_timeout_add(MAX(1, (guint) ((a->papan_siap - kini) / 1000)), papan_curah, a);
        return;
    }
    kendali(a, HID_KEJADIAN, ID_PAPAN, 0, a->papan, 8);
}

void aoa_papan(Aoa *a, guint8 usage, gboolean turun)
{
    guint8 *l = a->papan;
    if (usage >= 0xE0 && usage <= 0xE7) {
        guint8 bit = 1 << (usage - 0xE0);
        l[0] = turun ? l[0] | bit : l[0] & ~bit;
    } else if (usage >= 4 && usage <= 0xA4) {
        int ada = -1, kosong = -1;
        for (int i = 2; i < 8; i++) {
            if (l[i] == usage)
                ada = i;
            else if (!l[i] && kosong < 0)
                kosong = i;
        }
        if (turun ? ada >= 0 || kosong < 0 : ada < 0)
            return;                 /* berulang otomatis dikerjakan HP sendiri */
        l[turun ? kosong : ada] = turun ? usage : 0;
    } else {
        return;
    }
    papan_kirim(a);
}

void aoa_lepas_semua(Aoa *a)
{
    for (guint i = 0; i < JARI; i++)
        if (a->jari[i].turun)
            aoa_sentuh(a, i, FALSE, a->jari[i].x, a->jari[i].y);
    static const guint8 nol[8] = { 0 };
    if (a->papan_siap && memcmp(a->papan, nol, 8) != 0) {
        memset(a->papan, 0, 8);
        papan_kirim(a);
    }
}

/* ---------- awal dan akhir ---------- */

Aoa *aoa_new(const AoaCb *cb, gpointer user, GError **error)
{
    libusb_context *ctx = NULL;
    int r = libusb_init(&ctx);
    if (r != 0 || !libusb_has_capability(LIBUSB_CAP_HAS_HOTPLUG)) {
        g_set_error(error, G_IO_ERROR, G_IO_ERROR_NOT_SUPPORTED, "USB: %s", libusb_strerror(r));
        if (ctx)
            libusb_exit(ctx);
        return NULL;
    }
    Aoa *a = g_atomic_rc_box_new0(Aoa);
    a->ctx = ctx;
    a->cb = *cb;
    a->user = user;
    a->dicoba = g_hash_table_new(NULL, NULL);
    a->port = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, g_free);
    a->keluar = g_hash_table_new(NULL, NULL);
    g_mutex_init(&a->gembok);
    g_queue_init(&a->papan_antre);
    for (int i = 0; i < MASUK_N; i++) {
        a->masuk[i] = libusb_alloc_transfer(0);
        a->masuk[i]->buffer = g_malloc(PAKET);
    }
    a->periksa = TRUE;
    libusb_hotplug_register_callback(ctx, LIBUSB_HOTPLUG_EVENT_DEVICE_ARRIVED | LIBUSB_HOTPLUG_EVENT_DEVICE_LEFT, 0,
                                     LIBUSB_HOTPLUG_MATCH_ANY, LIBUSB_HOTPLUG_MATCH_ANY, LIBUSB_HOTPLUG_MATCH_ANY,
                                     pada_hotplug, a, &a->hotplug);
    a->benang = g_thread_new("aoa", jalan, a);
    return a;
}

void aoa_free(Aoa *a)
{
    if (!a)
        return;
    g_atomic_int_set(&a->berhenti, TRUE);
    libusb_interrupt_event_handler(a->ctx);
    g_thread_join(a->benang);
    libusb_hotplug_deregister_callback(a->ctx, a->hotplug);
    papan_kosongkan(a);
    for (int i = 0; i < MASUK_N; i++) {
        g_free(a->masuk[i]->buffer);
        libusb_free_transfer(a->masuk[i]);
    }
    libusb_exit(a->ctx);
    g_hash_table_destroy(a->dicoba);
    g_hash_table_destroy(a->port);
    g_hash_table_destroy(a->keluar);
    g_free(a->pesan);
    g_mutex_clear(&a->gembok);
    g_atomic_rc_box_release(a);
}
