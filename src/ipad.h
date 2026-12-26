/* Layar iPad di komputer ini dan kendalinya: lihat src/ipad.c.
 *
 * Pesan halaman web/ipad.js -> program: satu byte jenis, lalu isinya (little-endian).
 *     K  1 = nyalakan kendali (Bluetooth), 2 = hanya bila Bluetooth menyala, 0 = matikan
 *     D  usage HID keyboard, turun
 *     N  tombol mouse (bit), dx, dy (2+2 byte bertanda), roda, roda samping (bertanda)
 *     S  dua jari: menyentuh, nomor, x, y (1+1+2+2 byte, 0..10000), lalu jumlah jarinya
 *     G  nomor tombol khusus (urutan bit laporan 2 di src/bthid_laporan.c), atau 0xFF =
 *        pindah aplikasi
 *     L  lepaskan semua tombol
 *     J  1 = kodenya sama, 0 = tidak
 *     B  Blueman tidak usah memanggil iPad ini lagi
 *     U  coba lagi sesudah gagal
 *     R  gambarnya rusak; mulai lagi dari gambar utuh
 *     X  browser ini tidak bisa menampilkan gambarnya
 *     A  sudah menerima KABAR_TERIMA byte pesan V lagi (src/hp.h)
 * Program -> halaman: JSON {"t":"ipad","state","teks","alias","airplay","diusik","layar","bisa","kunci"},
 * dan gambarnya sebagai pesan K dan V seperti di src/hp.h.
 * SPDX-License-Identifier: MIT
 */
#pragma once

#include <libsoup/soup.h>

#include "tsunagupad.h"

Ipad *ipad_new(App *app, gboolean jendela, gboolean penuh);
void ipad_free(Ipad *p);
int ipad_port_gambar(Ipad *p);                          /* UxPlay menyerahkan gambarnya ke sini; 0 = tidak bisa */
void ipad_mulai(Ipad *p);                               /* dari panel: kendalikan iPad */
gboolean ipad_kode_halaman(Ipad *p, const char *kode);  /* kode sah untuk /kendali */
void ipad_halaman(Ipad *p, SoupWebsocketConnection *conn);
