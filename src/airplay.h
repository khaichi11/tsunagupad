/* Penerima AirPlay (UxPlay) yang dijaga tetap jalan: lihat src/airplay.c.
 * SPDX-License-Identifier: MIT
 */
#pragma once

#include <glib.h>

#include "tsunagupad.h"

typedef struct {
    const char *nama;           /* yang muncul di Screen Mirroring iPad */
    int fps;
    int gambar;                 /* port penerima gambarnya (src/ipad.c); 0 = UxPlay membuka jendela sendiri */
    gboolean penuh, pin, tanpa_suara;
} AirplayOpsi;

Airplay *airplay_new(const char *uxplay, const AirplayOpsi *opsi);     /* mengambil alih uxplay */
void airplay_putus(Airplay *a);                 /* iPad berhenti mencerminkan layarnya ke sini */
void airplay_jendela_sendiri(Airplay *a);       /* jendela kita tidak bisa menampilkannya */
void airplay_free(Airplay *a);
