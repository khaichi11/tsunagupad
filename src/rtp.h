/* Gambar H.264 dari UxPlay, dirangkai lagi dari paket RTP: lihat src/rtp.c.
 * SPDX-License-Identifier: MIT
 */
#pragma once

#include <glib.h>

typedef struct _Rtp Rtp;

/* Satu gambar utuh (Annex B). setelan: SPS dan PPS yang berlaku, hanya diisi bila berubah. */
typedef void (*RtpGambar)(gboolean utuh, GBytes *setelan, const guint8 *d, gsize n, gpointer user);

Rtp *rtp_new(RtpGambar gambar, gpointer user);
void rtp_free(Rtp *r);
gboolean rtp_isi(Rtp *r, const guint8 *d, gsize n);     /* FALSE = isinya bukan RTP */

/* Ukuran gambar menurut SPS di dalam setelan. */
gboolean rtp_ukuran(GBytes *setelan, int *w, int *h);
