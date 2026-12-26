/* Daftar sambungan Bluetooth tiruan untuk tool/uji_ipad.mjs, dimuat lewat LD_PRELOAD.
 *
 * src/bthid.c bertanya kepada kernel apakah iPad tersambung lewat Bluetooth klasik atau LE.
 * Di sini jawabannya dari berkas HCI_TIRUAN yang ditulis bluez_tiruan.py, satu sambungan per
 * baris: ALAMAT klasik|le. Tanpa berkas itu kernelnya seolah menolak menjawab. Bluetooth
 * komputer ini tidak tersentuh.
 *
 *   cc -shared -fPIC -o hci_tiruan.so tool/hci_tiruan.c
 * SPDX-License-Identifier: MIT
 */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/socket.h>

struct sambungan {
    uint16_t nomor;
    uint8_t alamat[6], jenis, keluar;
    uint16_t keadaan;
    uint32_t mode;
};

struct daftar {
    uint16_t adaptor, jumlah;
    struct sambungan isi[];
};

/* Browser yang dibuka programnya tidak perlu ikut memuat ini. */
__attribute__((constructor)) static void sendiri(void)
{
    unsetenv("LD_PRELOAD");
}

int socket(int domain, int jenis, int protokol)
{
    static int (*asli)(int, int, int);
    if (!asli)
        *(void **) &asli = dlsym(RTLD_NEXT, "socket");
    if (domain != AF_BLUETOOTH)
        return asli(domain, jenis, protokol);
    if ((jenis & 0xf) == SOCK_RAW)
        return open("/dev/null", O_RDWR | O_CLOEXEC);
    errno = EAFNOSUPPORT;
    return -1;
}

static int daftar(struct daftar *d)
{
    const char *nama = getenv("HCI_TIRUAN");
    FILE *f = nama ? fopen(nama, "re") : NULL;
    unsigned muat = d->jumlah, a[6];
    char jenis[8];
    if (!f) {
        errno = EPERM;
        return -1;
    }
    d->jumlah = 0;
    while (d->jumlah < muat && fscanf(f, "%x:%x:%x:%x:%x:%x %7s", a, a + 1, a + 2, a + 3, a + 4, a + 5, jenis) == 7) {
        struct sambungan *s = &d->isi[d->jumlah++];
        *s = (struct sambungan) { .nomor = d->jumlah, .jenis = strcmp(jenis, "le") ? 1 : 0x80, .keadaan = 1 };
        for (int i = 0; i < 6; i++)
            s->alamat[i] = a[5 - i];
    }
    fclose(f);
    return 0;
}

int ioctl(int fd, unsigned long permintaan, ...)
{
    static int (*asli)(int, unsigned long, ...);
    va_list v;
    va_start(v, permintaan);
    void *isi = va_arg(v, void *);
    va_end(v);
    if (permintaan == _IOR('H', 212, int))
        return daftar(isi);
    if (!asli)
        *(void **) &asli = dlsym(RTLD_NEXT, "ioctl");
    return asli(fd, permintaan, isi);
}
