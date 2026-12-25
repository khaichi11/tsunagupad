/* Mouse dan keyboard Bluetooth untuk iPad di Windows: belum tersedia. Pasangannya di Linux
 * src/bthid.c. SPDX-License-Identifier: MIT
 */
#include "../bthid.h"

struct _Bthid {
    BthidKabar kabar;
    gpointer user;
    guint tunda;
};

gboolean bthid_ada(void)
{
    return FALSE;
}

static gboolean gagal(gpointer data)
{
    Bthid *b = data;
    b->tunda = 0;
    b->kabar(BTHID_GAGAL, "tidak-ada", b->user);
    return G_SOURCE_REMOVE;
}

Bthid *bthid_new(BthidKabar kabar, gpointer user)
{
    Bthid *b = g_new0(Bthid, 1);
    b->kabar = kabar;
    b->user = user;
    b->tunda = g_idle_add(gagal, b);
    return b;
}

const char *bthid_alias(Bthid *b)
{
    return "";
}

void bthid_jawab(Bthid *b, gboolean cocok)
{
}

void bthid_kirim(Bthid *b, int laporan, const guint8 *isi)
{
}

void bthid_free(Bthid *b)
{
    if (b->tunda)
        g_source_remove(b->tunda);
    g_free(b);
}

void bthid_istirahat(Bthid *b)
{
    bthid_free(b);
}

void bthid_habis(void)
{
}
