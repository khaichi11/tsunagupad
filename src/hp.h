/* Layar HP Android di laptop ini, lewat kabel USB atau jaringan: lihat src/hp.c.
 *
 * Pesan antara HP, program ini, dan halaman penampil (web/hp.js): satu byte jenis
 * lalu isinya; angka little-endian.
 *
 *   HP -> laptop
 *     I  JSON keadaan: nama, w, h, rot (0..3), layar, kontrol, bisa_kontrol, sdk
 *     K  lebar, tinggi (2+2 byte), lalu SPS dan PPS H.264
 *     V  tanda (1 = gambar utuh), waktu ms (4 byte), lalu H.264 Annex B
 *     Q  aplikasi di HP berhenti
 *   laptop -> HP
 *     M  JSON permintaan: nama, lw, lh (piksel layar laptop), fps, maks (kbps)
 *     P  jeda; tidak ada yang menonton
 *     R  minta gambar utuh
 *     T  aksi (0 turun, 1 geser, 2 naik, 3 batal), jari, x, y (2+2 byte, 0..65535)
 *     G  aksi: 1 kembali, 2 beranda, 3 aplikasi terkini, 4 panel, 10/11 suara, 12 daya
 *     X  teks UTF-8 untuk diketik
 *     B  kode tombol Android (KEYCODE_*)
 *     D  usage HID keyboard, turun (hanya dari halaman penampil; lewat USB)
 *   halaman penampil -> program ini
 *     A  halamannya sudah menerima KABAR_TERIMA byte pesan V lagi
 *   dua arah
 *     F  berkas (src/berkas.c)
 *     C  teks untuk papan klip
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once

#include "tsunagupad.h"

/* Halaman yang membeku (mis. dibekukan browser untuk menghemat baterai) tidak membaca lagi,
 * dan gambar yang terus dikirim kepadanya menumpuk di memori. Yang belum diterima dihitung,
 * juga untuk layar iPad (src/ipad.c); lewat dari batas, sambungannya diputus. */
#define KABAR_TERIMA   (1024 * 1024)            /* sama dengan TSUNAGU_KABAR di web/gambar.js */
#define MAKS_TUNGGAKAN (64 * 1024 * 1024)

Hp *hp_new(App *app, gboolean usb, gboolean jendela);
void hp_free(Hp *hp);

/* Dipanggil server.c. */
void hp_jaringan_mulai(Hp *hp, Client *c, const char *nama);
void hp_jaringan_pesan(Hp *hp, Client *c, const guint8 *d, gsize n);
void hp_jaringan_putus(Hp *hp, Client *c);
gboolean hp_kode_penonton(Hp *hp, const char *kode);        /* kode sah untuk /lihat */
void hp_penonton(Hp *hp, SoupWebsocketConnection *conn);

void hp_jendela(Hp *hp);                                    /* tampilkan lagi jendelanya */
gboolean hp_tersambung(Hp *hp);
gboolean hp_kirim_berkas(Hp *hp, const char *path, GError **error);
