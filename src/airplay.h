/* Penerima AirPlay (UxPlay) yang dijaga tetap jalan: lihat src/airplay.c.
 * SPDX-License-Identifier: MIT
 */
#pragma once

#include <glib.h>

typedef struct {
    const char *nama;           /* yang muncul di Screen Mirroring iPad */
    int fps;
    gboolean penuh, pin, tanpa_suara;
} AirplayOpsi;

typedef struct _Airplay Airplay;

Airplay *airplay_new(const char *uxplay, const AirplayOpsi *opsi);     /* mengambil alih uxplay */
void airplay_free(Airplay *a);
