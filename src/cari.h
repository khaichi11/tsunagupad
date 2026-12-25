/* Laptop ini ditemukan HP yang pernah disambung: lihat src/cari.c.
 * SPDX-License-Identifier: MIT
 */
#pragma once

#include "tsunagupad.h"

typedef struct _Cari Cari;

Cari *cari_new(App *app);      /* NULL bila port UDP-nya tidak bisa dipakai; tidak penting */
void cari_free(Cari *c);
