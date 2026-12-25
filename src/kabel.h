/* Jalur gambar untuk kabel USB-C: lihat src/kabel.c.
 * SPDX-License-Identifier: MIT
 */
#pragma once

#include <gio/gio.h>
#include <gst/gst.h>

typedef struct _Kabel Kabel;

/* Dipanggil di thread utama; pesannya dikirim apa adanya ke penerima. */
typedef void (*KabelKirim)(GBytes *pesan, gpointer user);

/* sink = appsink berisi BGRx sebesar w x h, atau NULL untuk menangkap layar X11
 * langsung mulai titik (x, y). NULL bila tidak bisa dimulai. */
Kabel *kabel_new(GstElement *sink, int x, int y, int w, int h, int fps,
                 KabelKirim kirim, gpointer user, GError **error);
void kabel_ack(Kabel *k, guint32 id);   /* penerima sudah menggambar frame ini */
void kabel_bangun(Kabel *k);            /* ada masukan: tangkap lagi sekarang juga */
void kabel_segarkan(Kabel *k);          /* kirim ulang seluruh layar */
void kabel_free(Kabel *k);
gboolean kabel_x11_bisa(void);          /* layar X11 ini bisa ditangkap langsung */

/* Sambungan ini datang lewat kabel USB dari komputer yang ditancapkan ke port
 * USB-C mesin ini (Jetson sebagai perangkat USB)? */
gboolean kabel_dari_usb(GSocketAddress *lokal, GSocketAddress *jauh);

/* Antarmuka jaringan ini berada di ujung kabel USB, ke arah mana pun? Hanya untuk
 * penanda dan urutan alamat; izin masuk memakai kabel_dari_usb. */
gboolean kabel_antarmuka(const char *nama);
