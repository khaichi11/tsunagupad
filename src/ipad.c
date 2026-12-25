/* Mengendalikan iPad: mouse dan keyboard laptop dipakai iPad lewat Bluetooth, sementara
 * layarnya tampil lewat Pencerminan Layar (AirPlay). iPadOS tidak menyediakan jalan lain
 * yang resmi; bagi iPad, laptop ini mouse dan keyboard biasa (src/bthid.c).
 *
 * Mouse dan ketikan ditangkap satu jendela kecil (web/ipad.js). Bluetooth hanya hidup
 * selama jendela itu terbuka. SPDX-License-Identifier: MIT
 */
#include <string.h>

#include "bthid.h"
#include "crypto.h"
#include "ipad.h"
#include "jendela.h"

#define PINDAH_APLIKASI 0xFF
#define JEDA_KETUK 60       /* milidetik tombol khusus ditekan */

struct _Ipad {
    App *app;
    gboolean pakai_jendela;
    Jendela *jendela;
    SoupWebsocketConnection *halaman;
    Bthid *bt;
    BthidKeadaan keadaan;
    char *teks;
    char rahasia[33], karcis[33];
    guint sepi_timer, media_timer;
    int ketukan;                    /* sisa langkah tombol khusus: genap = lepas */
    guint16 media;
    guint8 papan[BTHID_MAKS];
};

static const char *const nama_keadaan[] = {
    [BTHID_MULAI] = "mulai", [BTHID_MENUNGGU] = "menunggu", [BTHID_KODE] = "kode", [BTHID_KETIK] = "ketik",
    [BTHID_TERSAMBUNG] = "tersambung", [BTHID_GAGAL] = "gagal",
};

static void kabari_halaman(Ipad *p)
{
    if (!p->halaman || soup_websocket_connection_get_state(p->halaman) != SOUP_WEBSOCKET_STATE_OPEN)
        return;
    JsonObject *o = json_object_new();
    json_object_set_string_member(o, "t", "ipad");
    json_object_set_string_member(o, "state", nama_keadaan[p->keadaan]);
    json_object_set_string_member(o, "teks", p->teks ? p->teks : "");
    json_object_set_string_member(o, "kunci", p->rahasia);
    JsonNode *n = json_node_new(JSON_NODE_OBJECT);
    json_node_take_object(n, o);
    char *t = json_to_string(n, FALSE);
    soup_websocket_connection_send_text(p->halaman, t);
    g_free(t);
    json_node_unref(n);
}

static void kabar(BthidKeadaan keadaan, const char *teks, gpointer data)
{
    Ipad *p = data;
    if (keadaan == p->keadaan && g_strcmp0(teks, p->teks) == 0)
        return;
    if (keadaan != p->keadaan)
        tsunagu_event("ipad", "state", nama_keadaan[keadaan], keadaan == BTHID_GAGAL ? "sebab" : "nama",
                      keadaan == BTHID_TERSAMBUNG || keadaan == BTHID_GAGAL ? teks : "", NULL);
    p->keadaan = keadaan;
    g_free(p->teks);
    p->teks = g_strdup(teks);
    kabari_halaman(p);
}

/* ---------- tombol ---------- */

static void papan(Ipad *p, guint8 usage, gboolean turun)
{
    if (usage >= 0xE0 && usage <= 0xE7) {
        guint8 bit = (guint8) (1 << (usage - 0xE0));
        p->papan[0] = turun ? p->papan[0] | bit : p->papan[0] & ~bit;
    } else if (usage) {
        int kosong = 0;
        for (int i = 2; i < 8; i++) {
            if (p->papan[i] == usage)
                p->papan[i] = 0;
            if (!p->papan[i] && !kosong)
                kosong = i;
        }
        if (turun && kosong)
            p->papan[kosong] = usage;
    }
    bthid_kirim(p->bt, BTHID_PAPAN, p->papan);
}

static void kirim_media(Ipad *p, guint16 bit)
{
    guint8 isi[2] = { bit & 0xFF, bit >> 8 };
    bthid_kirim(p->bt, BTHID_MEDIA, isi);
}

/* Tombol khusus ditekan lalu dilepas; pindah aplikasi = tombol Beranda dua kali. */
static gboolean ketuk_lanjut(gpointer data)
{
    Ipad *p = data;
    p->ketukan--;
    kirim_media(p, p->ketukan % 2 ? p->media : 0);
    if (p->ketukan)
        return G_SOURCE_CONTINUE;
    p->media_timer = 0;
    return G_SOURCE_REMOVE;
}

static void ketuk(Ipad *p, guint8 nomor)
{
    if (p->media_timer || (nomor > 15 && nomor != PINDAH_APLIKASI))
        return;
    p->media = nomor == PINDAH_APLIKASI ? 1 : (guint16) (1 << nomor);
    p->ketukan = nomor == PINDAH_APLIKASI ? 3 : 1;
    kirim_media(p, p->media);
    p->media_timer = g_timeout_add(JEDA_KETUK, ketuk_lanjut, p);
}

static void lepas_semua(Ipad *p)
{
    static const guint8 nol[BTHID_MAKS];
    memset(p->papan, 0, sizeof p->papan);
    if (!p->bt)
        return;
    bthid_kirim(p->bt, BTHID_PAPAN, nol);
    bthid_kirim(p->bt, BTHID_MOUSE, nol);
}

/* ---------- halaman ---------- */

static void berhenti(Ipad *p)
{
    if (p->media_timer)
        g_source_remove(p->media_timer);
    p->media_timer = 0;
    if (!p->bt)
        return;
    lepas_semua(p);
    bthid_free(g_steal_pointer(&p->bt));
    p->keadaan = BTHID_MULAI;
    g_clear_pointer(&p->teks, g_free);
    tsunagu_event("ipad", "state", "ditutup", NULL);
}

static gboolean sepi(gpointer data)
{
    Ipad *p = data;
    p->sepi_timer = 0;
    berhenti(p);
    if (p->jendela)
        jendela_tutup(g_steal_pointer(&p->jendela));
    return G_SOURCE_REMOVE;
}

static void halaman_lepas(Ipad *p)
{
    if (!p->halaman)
        return;
    g_signal_handlers_disconnect_by_data(p->halaman, p);
    if (soup_websocket_connection_get_state(p->halaman) == SOUP_WEBSOCKET_STATE_OPEN)
        soup_websocket_connection_close(p->halaman, 1000, "selesai");
    g_clear_object(&p->halaman);
}

static void on_tutup(SoupWebsocketConnection *conn, gpointer data)
{
    Ipad *p = data;
    halaman_lepas(p);
    lepas_semua(p);
    /* Halaman yang dimuat ulang kembali dalam sekejap. */
    if (!p->sepi_timer)
        p->sepi_timer = g_timeout_add(1500, sepi, p);
}

static void on_pesan(SoupWebsocketConnection *conn, gint type, GBytes *bytes, gpointer data)
{
    Ipad *p = data;
    gsize n;
    const guint8 *d = g_bytes_get_data(bytes, &n);
    if (type != SOUP_WEBSOCKET_DATA_BINARY || n < 1 || !p->bt)
        return;
    if (d[0] == 'N' && n == 1 + bthid_ukuran[BTHID_MOUSE])
        bthid_kirim(p->bt, BTHID_MOUSE, d + 1);
    else if (d[0] == 'D' && n >= 3)
        papan(p, d[1], d[2] != 0);
    else if (d[0] == 'G' && n >= 2)
        ketuk(p, d[1]);
    else if (d[0] == 'L')
        lepas_semua(p);
    else if (d[0] == 'J' && n >= 2)
        bthid_jawab(p->bt, d[1] != 0);
    else if (d[0] == 'U' && p->keadaan == BTHID_GAGAL) {       /* coba lagi */
        bthid_free(g_steal_pointer(&p->bt));
        kabar(BTHID_MULAI, "", p);
        p->bt = bthid_new(kabar, p);
    }
}

gboolean ipad_kode_halaman(Ipad *p, const char *kode)
{
    if (!kode || strlen(kode) != 32)
        return FALSE;
    if (equal_time((const guint8 *) kode, (const guint8 *) p->rahasia, 32))
        return TRUE;
    /* Karcis di alamat jendela terlihat di daftar proses, jadi hanya berlaku sekali. */
    gboolean ya = *p->karcis && equal_time((const guint8 *) kode, (const guint8 *) p->karcis, 32);
    if (ya)
        memset(p->karcis, 0, sizeof p->karcis);
    return ya;
}

void ipad_halaman(Ipad *p, SoupWebsocketConnection *conn)
{
    halaman_lepas(p);
    p->halaman = g_object_ref(conn);
    soup_websocket_connection_set_max_incoming_payload_size(conn, 64);
    g_signal_connect(conn, "message", G_CALLBACK(on_pesan), p);
    g_signal_connect(conn, "closed", G_CALLBACK(on_tutup), p);
    if (p->sepi_timer)
        g_source_remove(p->sepi_timer);
    p->sepi_timer = 0;
    if (!p->bt)
        p->bt = bthid_new(kabar, p);
    kabari_halaman(p);
}

/* ---------- jendela ---------- */

static void jendela_selesai(gpointer data)
{
    Ipad *p = data;     /* ditutup pengguna */
    jendela_tutup(g_steal_pointer(&p->jendela));
}

void ipad_mulai(Ipad *p)
{
    if (!p || p->jendela || p->halaman)
        return;
    acak_hex(p->karcis);
    char *url = g_strdup_printf("http://127.0.0.1:%u/ipad.html#%s", p->app->port, p->karcis);
    if (!p->pakai_jendela) {
        tsunagu_event("ipad", "state", "buka", "url", url, NULL);
    } else {
        GError *e = NULL;
        p->jendela = jendela_buka(url, "ipad", 480, 420, NULL, jendela_selesai, p, &e);
        if (!p->jendela) {
            tsunagu_event("error", "message", e->message, NULL);
            g_error_free(e);
        }
    }
    g_free(url);
}

Ipad *ipad_new(App *app, gboolean jendela)
{
    Ipad *p = g_new0(Ipad, 1);
    p->app = app;
    p->pakai_jendela = jendela;
    acak_hex(p->rahasia);
    return p;
}

void ipad_free(Ipad *p)
{
    if (!p)
        return;
    halaman_lepas(p);
    if (p->sepi_timer)
        g_source_remove(p->sepi_timer);
    berhenti(p);
    if (p->jendela)
        jendela_tutup(g_steal_pointer(&p->jendela));
    g_free(p);
}
