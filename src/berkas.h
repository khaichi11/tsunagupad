/* Kirim dan terima berkas lewat sambungan yang sudah ada: lihat src/berkas.c.
 * SPDX-License-Identifier: MIT
 */
#pragma once

#include <glib.h>

typedef struct _Berkas Berkas;

/* Pesan lengkap, sudah diawali 'F'; dipanggil di thread utama. */
typedef void (*BerkasKirim)(const guint8 *d, gsize n, gpointer user);
/* Satu kiriman dari laptop selesai (galat NULL) atau gagal. */
typedef void (*BerkasHasil)(const char *nama, const char *galat, gpointer user);

Berkas *berkas_new(const char *dari, BerkasKirim kirim, gpointer user);
void berkas_pesan(Berkas *b, const guint8 *d, gsize n);     /* isi pesan tanpa 'F' */
gboolean berkas_kirim(Berkas *b, const char *path, BerkasHasil hasil, gpointer user, GError **error);
gboolean berkas_ada(const char *path, GError **error);  /* bukan folder, dan memang ada */
void berkas_free(Berkas *b);

/* Berkas masuk ditulis di thread sendiri, ke folder Unduhan atau ditahan untuk ditinjau dulu
 * (src/tinjau.c); panel dikabari dari sini. Kabarnya datang di thread utama: MAJU berisi jumlah
 * byte yang sudah tertulis, lalu paling banyak satu JADI (teks = nama akhirnya), GAGAL, atau
 * RUSAK (teks = sebabnya; sha256 tidak cocok). */
typedef struct _Penulis Penulis;
typedef enum { TULIS_MAJU, TULIS_JADI, TULIS_GAGAL, TULIS_RUSAK } TulisKabar;
typedef void (*PenulisKabar)(TulisKabar apa, guint64 n, const char *teks, gpointer user);

Penulis *penulis_new(const char *nama, const char *dari, const char *sha256, PenulisKabar kabar, gpointer user,
                     GDestroyNotify bebas);
void penulis_isi(Penulis *p, GBytes *isi);
void penulis_akhir(Penulis *p, gboolean lengkap);           /* melepas p; bila tidak lengkap, berkasnya dibuang */
void penulis_henti(void);                                   /* program berhenti: potongan yang belum lengkap dibuang */

char *berkas_folder(void);                                  /* Unduhan/Tsunagu-Pad, dibuat bila belum ada */
char *berkas_nama_aman(const char *nama);
gboolean berkas_muat(guint64 ukuran);                       /* ruang disknya cukup */
/* Memindahkan berkas ke Unduhan/Tsunagu-Pad tanpa menimpa; mengembalikan path-nya. */
char *berkas_simpan(const char *sementara, const char *nama, GError **error);
