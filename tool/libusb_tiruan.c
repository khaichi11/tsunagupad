/* libusb tiruan untuk menguji src/aoa.c tanpa HP dan tanpa hak root: satu HP yang
 * dikendalikan tool/uji_kabel_hp.mjs lewat soket Unix di HP_TIRUAN.
 *
 *   cc -shared -fPIC -o build/libusb_tiruan.so tool/libusb_tiruan.c $(pkg-config --cflags libusb-1.0)
 *   LD_PRELOAD=build/libusb_tiruan.so HP_TIRUAN=/jalan/soket tsunagupad receive ...
 *
 * Pesan di soket: panjang (4 byte LE), jenis (1 byte), isi.
 *   uji -> sini: 'C' colok, isi 1 byte: m = HP biasa (MTP), t = sedang tethering, a = mode aksesori
 *                'X' cabut, 'D' data dari aplikasi di HP
 *   sini -> uji: 'T' teks aksesori [indeks][teks], 'S' diminta masuk mode aksesori, 'B' data untuk aplikasi,
 *                'H' permintaan HID [nomor permintaan][nilai u16][indeks u16][isi], 'R' direset,
 *                'L' selesai [kiriman yang tidak dibebaskan u32]
 * SPDX-License-Identifier: MIT
 */
#define _GNU_SOURCE
#include <errno.h>
#include <libusb.h>
#include <poll.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/eventfd.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

struct libusb_device {
    int alamat, ref;
    char jenis;                 /* m, t, a */
};

struct libusb_device_handle {
    struct libusb_device *dev;
};

struct libusb_context {
    int kosong;
};

#define ANTRE 4096

static struct {
    pthread_mutex_t gembok;
    int soket, bangun;
    struct libusb_context ctx;
    struct libusb_device *dev;  /* HP yang sedang tertancap */
    int alamat;
    libusb_hotplug_callback_fn cb;
    void *cb_data;
    struct libusb_transfer *antre[ANTRE];
    int n;
    uint32_t hidup;             /* kiriman yang dibuat dan belum dibebaskan */
    uint8_t *data;              /* data dari HP yang belum dibaca */
    size_t data_n;
    uint8_t *masuk;             /* potongan pesan dari soket */
    size_t masuk_n;
} U = { .gembok = PTHREAD_MUTEX_INITIALIZER, .soket = -1 };

static void ke_uji(char jenis, const void *isi, size_t n)
{
    uint8_t kepala[5];
    uint32_t len = (uint32_t) n + 1;
    memcpy(kepala, &len, 4);
    kepala[4] = (uint8_t) jenis;
    struct iovec v[2] = { { kepala, 5 }, { (void *) isi, n } };
    struct msghdr m = { .msg_iov = v, .msg_iovlen = 2 };
    size_t sisa = 5 + n;
    while (sisa) {
        ssize_t k = sendmsg(U.soket, &m, MSG_NOSIGNAL);
        if (k <= 0)
            return;
        sisa -= (size_t) k;
        for (int i = 0; i < 2 && k; i++) {
            size_t p = (size_t) k < v[i].iov_len ? (size_t) k : v[i].iov_len;
            v[i].iov_base = (uint8_t *) v[i].iov_base + p;
            v[i].iov_len -= p;
            k -= (ssize_t) p;
        }
    }
}

static void lepas_ref(struct libusb_device *d)
{
    if (d && --d->ref == 0)
        free(d);
}

int libusb_init(libusb_context **ctx)
{
    struct sockaddr_un a = { .sun_family = AF_UNIX };
    const char *p = getenv("HP_TIRUAN");
    snprintf(a.sun_path, sizeof a.sun_path, "%s", p ? p : "");
    U.soket = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (connect(U.soket, (struct sockaddr *) &a, sizeof a) != 0)
        return LIBUSB_ERROR_NO_DEVICE;
    U.bangun = eventfd(0, EFD_NONBLOCK | EFD_CLOEXEC);
    *ctx = &U.ctx;
    return 0;
}

void libusb_exit(libusb_context *ctx)
{
    ke_uji('L', &U.hidup, sizeof U.hidup);
    close(U.soket);
    U.soket = -1;
}

int libusb_has_capability(uint32_t c)
{
    return 1;
}

const char *libusb_strerror(int e)
{
    return "galat tiruan";
}

int libusb_hotplug_register_callback(libusb_context *ctx, int ev, int flags, int v, int p, int k,
                                     libusb_hotplug_callback_fn cb, void *data, libusb_hotplug_callback_handle *h)
{
    U.cb = cb;
    U.cb_data = data;
    return 0;
}

void libusb_hotplug_deregister_callback(libusb_context *ctx, libusb_hotplug_callback_handle h)
{
    U.cb = NULL;
}

ssize_t libusb_get_device_list(libusb_context *ctx, libusb_device ***daftar)
{
    pthread_mutex_lock(&U.gembok);
    int n = U.dev ? 1 : 0;
    *daftar = calloc((size_t) n + 1, sizeof **daftar);
    if (n) {
        (*daftar)[0] = U.dev;
        U.dev->ref++;
    }
    pthread_mutex_unlock(&U.gembok);
    return n;
}

void libusb_free_device_list(libusb_device **daftar, int unref)
{
    pthread_mutex_lock(&U.gembok);
    for (int i = 0; daftar[i]; i++)
        lepas_ref(daftar[i]);
    pthread_mutex_unlock(&U.gembok);
    free(daftar);
}

int libusb_get_device_descriptor(libusb_device *dev, struct libusb_device_descriptor *d)
{
    memset(d, 0, sizeof *d);
    d->idVendor = dev->jenis == 'a' ? 0x18d1 : 0x04e8;      /* Google, Samsung */
    d->idProduct = dev->jenis == 'a' ? 0x2d00 : 0x6860;
    d->iProduct = 2;
    return 0;
}

int libusb_get_active_config_descriptor(libusb_device *dev, struct libusb_config_descriptor **hasil)
{
    struct {
        struct libusb_config_descriptor c;
        struct libusb_interface i;
        struct libusb_interface_descriptor n;
        struct libusb_endpoint_descriptor e[2];
    } *s = calloc(1, sizeof *s);
    s->c.bNumInterfaces = 1;
    s->c.interface = &s->i;
    s->i.altsetting = &s->n;
    s->i.num_altsetting = 1;
    s->n.endpoint = s->e;
    s->n.bNumEndpoints = 2;
    s->e[0].bEndpointAddress = 0x81;
    s->e[1].bEndpointAddress = 0x01;
    s->n.bInterfaceClass = dev->jenis == 'a' ? 0xff : dev->jenis == 't' ? 0xe0 : 6;
    s->n.bInterfaceSubClass = dev->jenis == 'a' ? 0xff : 1;
    s->n.bInterfaceProtocol = dev->jenis == 'a' ? 0 : dev->jenis == 't' ? 3 : 1;
    *hasil = &s->c;
    return 0;
}

void libusb_free_config_descriptor(struct libusb_config_descriptor *c)
{
    free(c);
}

uint8_t libusb_get_bus_number(libusb_device *dev)
{
    return 3;
}

uint8_t libusb_get_device_address(libusb_device *dev)
{
    return (uint8_t) dev->alamat;
}

int libusb_get_port_numbers(libusb_device *dev, uint8_t *p, int n)
{
    p[0] = 4;
    return 1;
}

int libusb_open(libusb_device *dev, libusb_device_handle **h)
{
    pthread_mutex_lock(&U.gembok);
    int ada = dev == U.dev;
    if (ada) {
        *h = calloc(1, sizeof **h);
        (*h)->dev = dev;
        dev->ref++;
    }
    pthread_mutex_unlock(&U.gembok);
    return ada ? 0 : LIBUSB_ERROR_NO_DEVICE;
}

libusb_device *libusb_get_device(libusb_device_handle *h)
{
    return h->dev;
}

int libusb_reset_device(libusb_device_handle *h)
{
    ke_uji('R', NULL, 0);
    return 0;
}

int libusb_claim_interface(libusb_device_handle *h, int n)
{
    return 0;
}

int libusb_clear_halt(libusb_device_handle *h, unsigned char ep)
{
    return 0;
}

int libusb_get_string_descriptor_ascii(libusb_device_handle *h, uint8_t i, unsigned char *d, int n)
{
    return snprintf((char *) d, (size_t) n, "SAMSUNG_Android");
}

static void hid_ke_uji(uint8_t req, uint16_t v, uint16_t i, const uint8_t *d, uint16_t n)
{
    uint8_t b[5 + 4096];
    b[0] = req;
    memcpy(b + 1, &v, 2);
    memcpy(b + 3, &i, 2);
    if (n)
        memcpy(b + 5, d, n);
    ke_uji('H', b, 5u + n);
}

int libusb_control_transfer(libusb_device_handle *h, uint8_t tipe, uint8_t req, uint16_t v, uint16_t i, unsigned char *d,
                            uint16_t n, unsigned int ms)
{
    pthread_mutex_lock(&U.gembok);
    int r = h->dev == U.dev ? n : LIBUSB_ERROR_NO_DEVICE;
    if (r < 0) {
    } else if (req == 51) {
        d[0] = 2;
        d[1] = 0;
    } else if (req == 52) {
        uint8_t b[300] = { (uint8_t) i };
        memcpy(b + 1, d, n);
        ke_uji('T', b, 1u + n);
    } else if (req == 53) {
        ke_uji('S', NULL, 0);
    } else {
        hid_ke_uji(req, v, i, d, n);
    }
    pthread_mutex_unlock(&U.gembok);
    return r;
}

struct libusb_transfer *libusb_alloc_transfer(int iso)
{
    __atomic_add_fetch(&U.hidup, 1, __ATOMIC_SEQ_CST);
    return calloc(1, sizeof(struct libusb_transfer));
}

void libusb_free_transfer(struct libusb_transfer *t)
{
    __atomic_sub_fetch(&U.hidup, 1, __ATOMIC_SEQ_CST);
    free(t);
}

static void bangunkan(void)
{
    uint64_t satu = 1;
    if (write(U.bangun, &satu, sizeof satu) < 0)
        return;
}

void libusb_interrupt_event_handler(libusb_context *ctx)
{
    bangunkan();
}

int libusb_submit_transfer(struct libusb_transfer *t)
{
    pthread_mutex_lock(&U.gembok);
    int r = t->dev_handle->dev != U.dev ? LIBUSB_ERROR_NO_DEVICE : U.n == ANTRE ? LIBUSB_ERROR_NO_MEM : 0;
    if (r == 0) {
        t->status = LIBUSB_TRANSFER_TIMED_OUT;      /* belum selesai */
        U.antre[U.n++] = t;
    }
    pthread_mutex_unlock(&U.gembok);
    if (r == 0)
        bangunkan();
    return r;
}

int libusb_cancel_transfer(struct libusb_transfer *t)
{
    pthread_mutex_lock(&U.gembok);
    int ada = 0;
    for (int i = 0; i < U.n; i++)
        if (U.antre[i] == t) {
            t->status = LIBUSB_TRANSFER_CANCELLED;
            ada = 1;
        }
    pthread_mutex_unlock(&U.gembok);
    bangunkan();
    return ada ? 0 : LIBUSB_ERROR_NOT_FOUND;
}

/* Seperti libusb sungguhan: kiriman yang masih jalan dilupakan tanpa mengabari pemiliknya. */
void libusb_close(libusb_device_handle *h)
{
    pthread_mutex_lock(&U.gembok);
    int n = 0;
    for (int i = 0; i < U.n; i++)
        if (U.antre[i]->dev_handle != h)
            U.antre[n++] = U.antre[i];
    U.n = n;
    lepas_ref(h->dev);
    pthread_mutex_unlock(&U.gembok);
    free(h);
}

/* Satu kiriman yang bisa diselesaikan sekarang; dipanggil dengan gembok terkunci. */
static struct libusb_transfer *selesaikan(void)
{
    for (int i = 0; i < U.n; i++) {
        struct libusb_transfer *t = U.antre[i];
        if (t->status == LIBUSB_TRANSFER_CANCELLED) {
        } else if (t->dev_handle->dev != U.dev) {
            t->status = LIBUSB_TRANSFER_NO_DEVICE;
        } else if (t->type == LIBUSB_TRANSFER_TYPE_CONTROL) {
            const struct libusb_control_setup *s = (const void *) t->buffer;
            hid_ke_uji(s->bRequest, libusb_le16_to_cpu(s->wValue), libusb_le16_to_cpu(s->wIndex),
                       t->buffer + LIBUSB_CONTROL_SETUP_SIZE, libusb_le16_to_cpu(s->wLength));
            t->status = LIBUSB_TRANSFER_COMPLETED;
        } else if (!(t->endpoint & LIBUSB_ENDPOINT_IN)) {
            ke_uji('B', t->buffer, (size_t) t->length);
            t->status = LIBUSB_TRANSFER_COMPLETED;
            t->actual_length = t->length;
        } else if (U.data_n) {
            size_t n = U.data_n < (size_t) t->length ? U.data_n : (size_t) t->length;
            memcpy(t->buffer, U.data, n);
            memmove(U.data, U.data + n, U.data_n - n);
            U.data_n -= n;
            t->status = LIBUSB_TRANSFER_COMPLETED;
            t->actual_length = (int) n;
        } else {
            continue;
        }
        memmove(U.antre + i, U.antre + i + 1, sizeof *U.antre * (size_t) (--U.n - i));
        return t;
    }
    return NULL;
}

static void hotplug(struct libusb_device *d, libusb_hotplug_event ev)
{
    if (U.cb && d)
        U.cb(&U.ctx, d, ev, U.cb_data);
}

static void dari_uji(char jenis, const uint8_t *d, size_t n)
{
    pthread_mutex_lock(&U.gembok);
    struct libusb_device *lama = NULL, *baru = NULL;
    if (jenis == 'X' || jenis == 'C') {
        lama = U.dev;
        U.dev = NULL;
        U.data_n = 0;
    }
    if (jenis == 'C') {
        baru = calloc(1, sizeof *baru);
        baru->ref = 1;
        baru->alamat = ++U.alamat;
        baru->jenis = (char) d[0];
        U.dev = baru;
    } else if (jenis == 'D') {
        U.data = realloc(U.data, U.data_n + n);
        memcpy(U.data + U.data_n, d, n);
        U.data_n += n;
    }
    pthread_mutex_unlock(&U.gembok);
    hotplug(lama, LIBUSB_HOTPLUG_EVENT_DEVICE_LEFT);
    hotplug(baru, LIBUSB_HOTPLUG_EVENT_DEVICE_ARRIVED);
    if (lama) {
        pthread_mutex_lock(&U.gembok);
        lepas_ref(lama);
        pthread_mutex_unlock(&U.gembok);
    }
}

int libusb_handle_events_timeout_completed(libusb_context *ctx, struct timeval *tv, int *selesai)
{
    struct pollfd p[2] = { { U.soket, POLLIN, 0 }, { U.bangun, POLLIN, 0 } };
    pthread_mutex_lock(&U.gembok);
    struct libusb_transfer *t = selesaikan();
    pthread_mutex_unlock(&U.gembok);
    if (!t && poll(p, 2, (int) (tv->tv_sec * 1000 + tv->tv_usec / 1000)) > 0) {
        uint64_t x;
        if ((p[1].revents & POLLIN) && read(U.bangun, &x, sizeof x) < 0)
            return 0;
        if (p[0].revents & POLLIN) {
            uint8_t b[65536];
            ssize_t n = read(U.soket, b, sizeof b);
            if (n > 0) {
                U.masuk = realloc(U.masuk, U.masuk_n + (size_t) n);
                memcpy(U.masuk + U.masuk_n, b, (size_t) n);
                U.masuk_n += (size_t) n;
            }
            uint32_t len;
            while (U.masuk_n >= 4 && (memcpy(&len, U.masuk, 4), U.masuk_n >= 4 + (size_t) len)) {
                dari_uji((char) U.masuk[4], U.masuk + 5, len - 1);
                U.masuk_n -= 4 + (size_t) len;
                memmove(U.masuk, U.masuk + 4 + len, U.masuk_n);
            }
        }
        pthread_mutex_lock(&U.gembok);
        t = selesaikan();
        pthread_mutex_unlock(&U.gembok);
    }
    while (t) {
        t->callback(t);
        pthread_mutex_lock(&U.gembok);
        t = selesaikan();
        pthread_mutex_unlock(&U.gembok);
    }
    return 0;
}
