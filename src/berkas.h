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
void berkas_free(Berkas *b);

/* Dipakai juga oleh penerima LocalSend. */
char *berkas_folder(void);                                  /* Unduhan/Tsunagu-Pad, dibuat bila belum ada */
char *berkas_nama_aman(const char *nama);
char *berkas_simpan(const char *sementara, const char *folder, const char *nama, GError **error); /* path akhir */
void berkas_kabar(const char *path, const char *dari);      /* event untuk notifikasi panel */
