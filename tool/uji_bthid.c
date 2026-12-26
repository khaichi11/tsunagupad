/* Menjalankan src/bthid.c apa adanya, untuk tool/uji_bluez.py. Keadaannya ditulis ke stdout;
 * dari stdin dibaca "NOMOR HEX" untuk laporan, atau salah satu dari: tolak, terima, tutup,
 * buka. Kode pemasangan dijawab sendiri. SPDX-License-Identifier: MIT
 */
#include <gio/gio.h>
#include <gio/gunixinputstream.h>
#include <stdio.h>
#include <stdlib.h>

#include "bthid.h"

static Bthid *b;
static GMainLoop *loop;
static gboolean tolak;

static gboolean jawab(gpointer data)
{
    bthid_jawab(b, !tolak);
    return G_SOURCE_REMOVE;
}

static void kabar(BthidKeadaan keadaan, const char *teks, gpointer user)
{
    static const char *const kata[] = { "mulai", "menunggu", "kode", "ketik", "hampir", "lupa", "tersambung", "gagal", "suara", "dilepas" };
    printf("%s %s\n", kata[keadaan], teks);
    fflush(stdout);
    if (keadaan == BTHID_KODE)
        g_timeout_add(300, jawab, NULL);
}

static void laporkan(const char *baris)
{
    guint8 isi[BTHID_MAKS] = { 0 };
    int nomor = atoi(baris);
    const char *hex = strchr(baris, ' ');
    if (nomor < 1 || nomor > BTHID_JUMLAH || !hex)
        return;
    for (gsize i = 0; i < bthid_ukuran[nomor]; i++)
        if (sscanf(hex + 1 + i * 2, "%2hhx", &isi[i]) != 1)
            return;
    bthid_kirim(b, nomor, isi);
}

static void dibaca(GObject *o, GAsyncResult *r, gpointer data)
{
    GDataInputStream *masuk = G_DATA_INPUT_STREAM(o);
    char *baris = g_data_input_stream_read_line_finish(masuk, r, NULL, NULL);
    if (!baris) {
        g_main_loop_quit(loop);
        return;
    }
    if (g_str_equal(baris, "tolak") || g_str_equal(baris, "terima")) {
        tolak = g_str_equal(baris, "tolak");
    } else if (g_str_equal(baris, "tutup")) {
        bthid_istirahat(g_steal_pointer(&b));
    } else if (g_str_equal(baris, "buka")) {
        b = bthid_new(kabar, NULL, TRUE);
    } else if (b) {
        laporkan(baris);
    }
    g_free(baris);
    g_data_input_stream_read_line_async(masuk, 0, NULL, dibaca, NULL);
}

int main(void)
{
    char *peta = g_malloc0(bthid_peta_n * 2 + 1);
    for (gsize i = 0; i < bthid_peta_n; i++)
        g_snprintf(peta + i * 2, 3, "%02x", bthid_peta[i]);
    printf("ada %s\npeta %s\n", bthid_ada() ? "ya" : "tidak", peta);
    fflush(stdout);
    g_free(peta);
    loop = g_main_loop_new(NULL, FALSE);
    b = bthid_new(kabar, NULL, TRUE);
    GInputStream *dasar = g_unix_input_stream_new(0, FALSE);
    GDataInputStream *masuk = g_data_input_stream_new(dasar);
    g_data_input_stream_read_line_async(masuk, 0, NULL, dibaca, NULL);
    g_main_loop_run(loop);
    bthid_free(b);
    bthid_habis();
    g_object_unref(masuk);
    g_object_unref(dasar);
    g_main_loop_unref(loop);
    return 0;
}
