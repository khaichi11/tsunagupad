/* Kirim dan terima berkas dengan aplikasi LocalSend: lihat src/localsend.c.
 * SPDX-License-Identifier: MIT
 */
#pragma once

#include "tsunagupad.h"

Localsend *localsend_new(App *app, GError **error);
void localsend_jawab(Localsend *l, const char *id, gboolean terima);       /* jawaban pengguna untuk satu tawaran */
gboolean localsend_kirim(Localsend *l, const char *path, GError **error);  /* ke perangkat yang sedang membuka LocalSend */
void localsend_lupakan(void);                                              /* semua perangkat ditanyakan lagi */
void localsend_free(Localsend *l);
