/* Berkas yang datang ditahan di tempat terpisah sampai pengguna meninjaunya: lihat src/tinjau.c.
 *
 * Halaman web/tinjau.js -> program: JSON {"t":"simpan"|"buang","id"} atau {"t":"folder"}.
 * Program -> halaman: {"t":"daftar","kunci","isi","pemindai","berkas":[{"id","nama","dari",
 *   "ukuran","waktu","pindai","sibuk"}]} dan {"t":"hasil","id","nama","galat"}.
 * Isi berkasnya diambil sepotong demi sepotong: GET /tinjau/ID?k=ISI&t=JENIS dengan Range.
 * SPDX-License-Identifier: MIT
 */
#pragma once

#include <libsoup/soup.h>

#include "tsunagupad.h"

void tinjau_mulai(App *app);
void tinjau_henti(void);
gboolean tinjau_aktif(void);
void tinjau_kabari(void);                               /* yang tertinggal dari sesi sebelumnya */
void tinjau_buka(void);                                 /* dari panel: buka jendelanya */
gboolean tinjau_kode_halaman(const char *kode);         /* kode sah untuk WebSocket /tinjau */
void tinjau_halaman(SoupWebsocketConnection *conn);
void tinjau_isi(SoupServerMessage *msg, const char *id, GHashTable *query);

/* Dipakai penulis berkas (src/berkas.c). Dua yang pertama boleh dipanggil di thread lain. */
char *tinjau_folder(void);
char *tinjau_tahan(const char *sementara, const char *nama, const char *dari, guint64 ukuran, GError **error);
void tinjau_masuk(const char *id, const char *nama, const char *dari, guint64 ukuran);
