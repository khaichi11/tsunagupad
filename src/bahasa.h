/* Tulisan untuk pengguna dalam bahasa sistemnya: lihat src/bahasa.c. SPDX-License-Identifier: MIT */
#pragma once

#include <glib.h>

gboolean bahasa_indonesia(void);
const char *bahasa(const char *id) G_GNUC_FORMAT(1);
#define _(id) bahasa(id)
#define N_(id) id           /* di tabel tetap; diterjemahkan waktu dipakai */
