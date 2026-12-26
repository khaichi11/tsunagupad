/* Laptop ini sebagai mouse dan keyboard Bluetooth, untuk mengendalikan iPad: lihat
 * src/bthid.c. SPDX-License-Identifier: MIT
 */
#pragma once

#include <glib.h>

typedef struct _Bthid Bthid;

typedef enum {
    BTHID_MULAI,        /* sedang menyiapkan */
    BTHID_MENUNGGU,     /* terlihat di pengaturan Bluetooth iPad */
    BTHID_KODE,         /* teks: kode yang harus sama di iPad; kosong = cukup diizinkan */
    BTHID_KETIK,        /* teks: kode yang harus diketik di iPad */
    BTHID_HAMPIR,       /* teks: nama perangkat yang menyambung, belum memakai mouse dan keyboardnya */
    BTHID_LUPA,         /* teks: sama; harus dilupakan di iPad lalu dipasangkan lagi */
    BTHID_TERSAMBUNG,   /* teks: nama perangkatnya */
    BTHID_GAGAL,        /* teks: mati | tidak-ada | berhenti | ditolak */
    BTHID_SUARA,        /* teks: nama iPad yang tersambung sebagai pengeras suara dan sedang dialihkan */
    BTHID_DILEPAS,      /* diputuskan dari pengaturan Bluetooth komputer ini; pemanggil mematikan kendalinya */
} BthidKeadaan;

typedef void (*BthidKabar)(BthidKeadaan keadaan, const char *teks, gpointer user);

/* Isi laporan HID, sama di semua sistem (src/bthid_laporan.c). */
enum { BTHID_PAPAN = 1, BTHID_MEDIA, BTHID_MOUSE, BTHID_SENTUH, BTHID_JUMLAH = BTHID_SENTUH };
#define BTHID_MAKS 16
extern const guint8 bthid_peta[];
extern const gsize bthid_peta_n;
extern const gsize bthid_ukuran[BTHID_JUMLAH + 1];

gboolean bthid_ada(void);                       /* Bluetooth komputer ini bisa dipakai begini */
Bthid *bthid_new(BthidKabar kabar, gpointer user, gboolean nyalakan);     /* Bluetooth yang mati ikut dinyalakan */
const char *bthid_nama(void);                   /* yang diketuk di daftar Bluetooth iPad */
const char *bthid_alias(Bthid *b);              /* nama komputer ini di sana, bila berbeda */
gboolean bthid_diusik(Bthid *b, gboolean hentikan);     /* Blueman memanggil iPad ini tiap menit */
void bthid_jawab(Bthid *b, gboolean cocok);     /* sesudah BTHID_KODE */
void bthid_kirim(Bthid *b, int laporan, const guint8 *isi);     /* bthid_ukuran[laporan] byte */
void bthid_istirahat(Bthid *b);                 /* kendali dimatikan; bthid_new berikutnya bisa melanjutkannya */
void bthid_habis(void);                         /* yang sedang beristirahat dibuang juga */
void bthid_free(Bthid *b);
