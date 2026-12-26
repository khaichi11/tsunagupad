/* Irama Bluetooth yang lebih cepat untuk mengendalikan iPad.
 *
 * iPad yang menyambung ke mouse dan keyboard Tsunagu-Pad menentukan sendiri seberapa sering
 * keduanya bertukar data. Linux lalu memintanya memakai irama bawaan kernel, 30 sampai 50 ms,
 * dan pointernya terasa tertinggal. Program ini mengganti bawaan itu menjadi 15 ms, yang
 * paling cepat menurut pedoman Apple untuk semua jenis perangkat. Bawaan yang sudah diubah
 * pemilik komputernya ([LE] di /etc/bluetooth/main.conf) dibiarkan.
 *
 * Dijalankan sebagai root oleh tsunagupad-bluetooth@.service tiap kali adaptornya muncul:
 *   bluetooth-cepat hci0
 * SPDX-License-Identifier: MIT
 */
#include <endian.h>
#include <poll.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

enum { BTPROTO_HCI = 1, SALURAN_KENDALI = 3, TANPA_ADAPTOR = 0xFFFF };
enum { BACA_BAWAAN = 0x004B, UBAH_BAWAAN = 0x004C };            /* perintah mgmt */
enum { SELESAI = 0x0001, KEADAAN = 0x0002 };                    /* jawabannya */
enum { SELANG_MIN = 0x0017, SELANG_MAKS = 0x0018 };             /* satuan 1,25 ms */
enum { KERNEL_MIN = 24, KERNEL_MAKS = 40, CEPAT = 12 };
enum { ADAPTOR_BELUM_ADA = 0x11 };

struct alamat { sa_family_t keluarga; uint16_t adaptor, saluran; };

/* Hasilnya kode mgmt (0 = berhasil), atau -1. Isi jawabannya ditaruh di isi, panjangnya di n. */
static int perintah(int s, int adaptor, int kode, const uint8_t *kirim, size_t m, uint8_t *isi, size_t *n)
{
    uint8_t p[64], j[1024];
    const uint16_t kepala[3] = { htole16(kode), htole16(adaptor), htole16(m) };
    memcpy(p, kepala, 6);
    if (m)
        memcpy(p + 6, kirim, m);
    if (write(s, p, 6 + m) < 0)         /* 0 = ditolak; sebabnya ada di jawabannya */
        return -1;
    for (struct pollfd f = { s, POLLIN, 0 }; poll(&f, 1, 2000) == 1;) {
        ssize_t d = read(s, j, sizeof j);
        if (d < 0)
            return -1;
        /* Kepala 6 byte, kode perintahnya 2, keadaannya 1. Kabar lain dilewati. */
        if (d < 9 || (j[0] | j[1] << 8) > KEADAAN || (j[2] | j[3] << 8) != adaptor || (j[6] | j[7] << 8) != kode)
            continue;
        if (n)
            memcpy(isi, j + 9, *n = d - 9);
        return j[8];
    }
    return -1;
}

int main(int argc, char **argv)
{
    unsigned nomor;
    char sisa;
    if (argc != 2 || sscanf(argv[1], "hci%u%c", &nomor, &sisa) != 1 || nomor >= TANPA_ADAPTOR) {
        fprintf(stderr, "Pemakaian: bluetooth-cepat hci0\n");
        return 2;
    }
    int s = socket(AF_BLUETOOTH, SOCK_RAW | SOCK_CLOEXEC, BTPROTO_HCI);
    const struct alamat a = { AF_BLUETOOTH, TANPA_ADAPTOR, SALURAN_KENDALI };
    if (s < 0 || bind(s, (const struct sockaddr *) &a, sizeof a)) {
        perror("bluetooth-cepat");
        return 1;
    }
    uint8_t isi[1024];
    size_t n = 0;
    int hasil = -1;
    /* Adaptor yang baru dicolok belum bisa ditanyai selama kernel masih menyiapkannya. */
    for (int i = 0; i < 100; i++) {
        hasil = perintah(s, nomor, BACA_BAWAAN, NULL, 0, isi, &n);
        if (hasil != ADAPTOR_BELUM_ADA)
            break;
        nanosleep(&(struct timespec) { 0, 200000000 }, NULL);
    }
    int min = 0, maks = 0;
    for (size_t i = 0; hasil == 0 && i + 3 <= n && i + 3 + isi[i + 2] <= n; i += 3 + isi[i + 2]) {
        int jenis = isi[i] | isi[i + 1] << 8, nilai = isi[i + 2] == 2 ? isi[i + 3] | isi[i + 4] << 8 : 0;
        if (jenis == SELANG_MIN)
            min = nilai;
        else if (jenis == SELANG_MAKS)
            maks = nilai;
    }
    if (hasil == 0 && min == KERNEL_MIN && maks == KERNEL_MAKS) {
        const uint8_t baru[] = { SELANG_MIN, 0, 2, CEPAT, 0, SELANG_MAKS, 0, 2, CEPAT, 0 };
        hasil = perintah(s, nomor, UBAH_BAWAAN, baru, sizeof baru, NULL, NULL);
        min = maks = CEPAT;
    }
    if (hasil) {
        fprintf(stderr, "bluetooth-cepat: %s tidak bisa diatur (%d)\n", argv[1], hasil);
        return 1;
    }
    printf("%s: %.2f sampai %.2f ms\n", argv[1], min * 1.25, maks * 1.25);
    return 0;
}
