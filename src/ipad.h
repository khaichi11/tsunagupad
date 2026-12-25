/* Mengendalikan iPad dari komputer ini: lihat src/ipad.c.
 *
 * Pesan halaman web/ipad.js -> program: satu byte jenis, lalu isinya (little-endian).
 *     D  usage HID keyboard, turun
 *     N  tombol mouse (bit), dx, dy (2+2 byte bertanda), roda, roda samping (bertanda)
 *     G  nomor tombol khusus (urutan bit laporan 2 di src/bthid_laporan.c), atau 0xFF =
 *        pindah aplikasi
 *     L  lepaskan semua tombol
 *     J  1 = kodenya sama, 0 = tidak
 *     U  coba lagi sesudah gagal
 * Program -> halaman: JSON {"t":"ipad","state","teks","kunci"}.
 * SPDX-License-Identifier: MIT
 */
#pragma once

#include <libsoup/soup.h>

#include "tsunagupad.h"

Ipad *ipad_new(App *app, gboolean jendela);
void ipad_free(Ipad *p);
void ipad_mulai(Ipad *p);                               /* dari panel: buka jendelanya */
gboolean ipad_kode_halaman(Ipad *p, const char *kode);  /* kode sah untuk /kendali */
void ipad_halaman(Ipad *p, SoupWebsocketConnection *conn);
