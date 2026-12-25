/* HP Android lewat kabel USB tanpa mode debugging: lihat src/aoa.c.
 * SPDX-License-Identifier: MIT
 */
#pragma once

#include <glib.h>

typedef struct _Aoa Aoa;

/* Semua dipanggil di thread utama. */
typedef struct {
    void (*siap)(const char *nama, gboolean hid, gpointer user);        /* HP sudah jadi aksesori */
    void (*pesan)(guint8 jenis, GBytes *isi, gpointer user);
    void (*putus)(gpointer user);
    void (*galat)(const char *teks, gpointer user);
} AoaCb;

Aoa *aoa_new(const AoaCb *cb, gpointer user, GError **error);
void aoa_kirim(Aoa *a, guint8 jenis, const void *isi, gsize n);

/* Laptop sebagai layar sentuh dan keyboard USB bagi HP. Koordinat 0..32767 pada
 * posisi alami HP (tegak). */
void aoa_sentuh(Aoa *a, guint id, gboolean turun, guint x, guint y);
void aoa_papan(Aoa *a, guint8 usage, gboolean turun);
void aoa_media(Aoa *a, guint16 usage);          /* tombol consumer: tekan lalu lepas */
void aoa_lepas_semua(Aoa *a);

void aoa_free(Aoa *a);                          /* HP dikembalikan ke mode USB biasa */
