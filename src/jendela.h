/* Jendela aplikasi untuk halaman dari program ini: lihat src/jendela.c.
 * SPDX-License-Identifier: MIT
 */
#pragma once

#include <glib.h>

typedef struct _Jendela Jendela;

gboolean jendela_bisa(void);        /* ada browser yang bisa membukanya */

/* Dipanggil di thread utama bila pengguna menutup jendelanya. */
typedef void (*JendelaTutup)(gpointer user);

/* tambahan: satu argumen lagi untuk Chrome dan sejenisnya, atau NULL. */
Jendela *jendela_buka(const char *url, const char *profil, int lebar, int tinggi, const char *tambahan,
                      JendelaTutup tutup, gpointer user, GError **error);
void jendela_tutup(Jendela *j);     /* menutup bila masih terbuka, lalu membebaskan */
