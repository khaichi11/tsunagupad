/* Layar iPad dan kendalinya dalam satu jendela (web/ipad.js).
 *
 * Gambarnya datang lewat Pencerminan Layar (AirPlay): UxPlay menyerahkan H.264-nya ke
 * port milik program ini, lalu diteruskan apa adanya ke jendela itu. AirPlay hanya satu
 * arah dan iPadOS tidak menyediakan jalan lain yang resmi untuk mengendalikannya, jadi
 * mouse dan keyboard laptop sampai ke iPad lewat Bluetooth; bagi iPad, laptop ini mouse
 * dan keyboard biasa (src/bthid.c). Bluetooth hanya hidup selama kendalinya dinyalakan
 * di jendela itu. SPDX-License-Identifier: MIT
 */
#include <string.h>

#include "airplay.h"
#include "bthid.h"
#include "crypto.h"
#include "hp.h"
#include "ipad.h"
#include "jendela.h"
#include "rtp.h"

#define PINDAH_APLIKASI 0xFF
#define JEDA_KETUK 60       /* milidetik tombol khusus ditekan */
#define PENAMPUNG 65536
/* Gambar sejak yang utuh terakhir, untuk halaman yang baru datang. iPad hanya mengirim
 * gambar utuh di awal dan saat layarnya diputar. */
#define MAKS_SUSULAN (24 * 1024 * 1024)

struct _Ipad {
    App *app;
    gboolean pakai_jendela, penuh;
    gboolean ditinggal;             /* halamannya ditutup selagi layar iPad tampil */
    Jendela *jendela;
    SoupWebsocketConnection *halaman;
    gsize belum;                    /* byte gambar yang belum dikabarkan sampai di halaman */
    char rahasia[33], karcis[33];
    guint sepi_timer;

    /* gambar */
    GSocketService *pintu;
    int port_gambar;
    GSocketConnection *sesi;
    GCancellable *batal;
    Rtp *rtp;
    guint8 *penampung;
    gboolean layar;                 /* iPad sedang mencerminkan layarnya */
    int w, h;
    GBytes *setelan;                /* pesan K terakhir */
    GPtrArray *susulan;             /* pesan V */
    gsize susulan_byte;
    gboolean bisa_susul;

    /* kendali */
    Bthid *bt;
    gboolean bisa_kendali;
    gboolean minta_kendali;         /* jendelanya dibuka dari "Kendalikan iPad" */
    gboolean sendiri;               /* dinyalakan halamannya, bukan diklik */
    guint henti_timer;
    BthidKeadaan keadaan;
    char *teks;
    guint media_timer;
    int ketukan;                    /* sisa langkah tombol khusus: genap = lepas */
    guint16 media;
    guint8 papan[BTHID_MAKS], sentuh[BTHID_MAKS];
};

static const char *const nama_keadaan[] = {
    [BTHID_MULAI] = "mulai", [BTHID_MENUNGGU] = "menunggu", [BTHID_KODE] = "kode", [BTHID_KETIK] = "ketik",
    [BTHID_HAMPIR] = "hampir", [BTHID_LUPA] = "lupa", [BTHID_TERSAMBUNG] = "tersambung", [BTHID_GAGAL] = "gagal",
    [BTHID_SUARA] = "suara", [BTHID_DILEPAS] = "dilepas",
};

static gboolean halaman_ada(Ipad *p)
{
    return p->halaman && soup_websocket_connection_get_state(p->halaman) == SOUP_WEBSOCKET_STATE_OPEN;
}

static void kabari_halaman(Ipad *p)
{
    if (!halaman_ada(p))
        return;
    JsonObject *o = json_object_new();
    json_object_set_string_member(o, "t", "ipad");
    json_object_set_string_member(o, "state", p->bt ? nama_keadaan[p->keadaan] : "diam");
    json_object_set_string_member(o, "teks", p->teks ? p->teks : "");
    json_object_set_string_member(o, "nama", bthid_nama());
    json_object_set_string_member(o, "alias", bthid_alias(p->bt));
#ifdef G_OS_WIN32
    json_object_set_boolean_member(o, "windows", TRUE);
#endif
    json_object_set_string_member(o, "airplay", p->app->airplay && p->app->nama_airplay ? p->app->nama_airplay : "");
    json_object_set_boolean_member(o, "diusik", bthid_diusik(p->bt, FALSE));
    json_object_set_boolean_member(o, "layar", p->layar);
    json_object_set_boolean_member(o, "bisa", p->bisa_kendali);
    json_object_set_string_member(o, "kunci", p->rahasia);
    JsonNode *n = json_node_new(JSON_NODE_OBJECT);
    json_node_take_object(n, o);
    char *t = json_to_string(n, FALSE);
    soup_websocket_connection_send_text(p->halaman, t);
    g_free(t);
    json_node_unref(n);
}

/* ---------- jendela ---------- */

static void jendela_selesai(gpointer data)
{
    Ipad *p = data;     /* ditutup pengguna */
    jendela_tutup(g_steal_pointer(&p->jendela));
    p->minta_kendali = FALSE;
    if (!p->halaman && !p->sepi_timer && p->layar)
        airplay_putus(p->app->airplay);
}

static void kendali_henti(Ipad *p);

static void buka(Ipad *p)
{
    if (p->jendela || p->halaman)
        return;
    if (p->sepi_timer) {        /* jendela sebelumnya baru saja ditutup */
        g_source_remove(p->sepi_timer);
        p->sepi_timer = 0;
        kendali_henti(p);
    }
    acak_hex(p->karcis);
    char *url = g_strdup_printf("http://127.0.0.1:%u/ipad.html#%s", p->app->port, p->karcis);
    if (!p->pakai_jendela) {
        tsunagu_event("ipad", "state", "buka", "url", url, NULL);
    } else {
        GError *e = NULL;
        int t = p->h > p->w ? 860 : 780, l = p->layar && p->h ? CLAMP(t * p->w / p->h, 420, 1360) : 480;
        p->jendela = jendela_buka(url, "ipad", l, p->layar ? t : 460, p->penuh && p->layar ? "--start-fullscreen" : NULL,
                                  jendela_selesai, p, &e);
        if (!p->jendela) {
            tsunagu_event("error", "message", e->message, NULL);
            g_error_free(e);
            if (p->layar)
                airplay_jendela_sendiri(p->app->airplay);
        }
    }
    g_free(url);
}

/* ---------- gambar dari UxPlay ---------- */

static void on_tutup(SoupWebsocketConnection *conn, gpointer data);

static void ke_halaman(Ipad *p, GBytes *pesan)
{
    if (!halaman_ada(p))
        return;
    soup_websocket_connection_send_message(p->halaman, SOUP_WEBSOCKET_DATA_BINARY, pesan);
    p->belum += g_bytes_get_size(pesan);
    if (p->belum > MAKS_TUNGGAKAN)
        on_tutup(p->halaman, p);
}

static void susulan_buang(Ipad *p)
{
    g_ptr_array_set_size(p->susulan, 0);
    p->susulan_byte = 0;
    p->bisa_susul = FALSE;
}

static void gambar_masuk(gboolean utuh, GBytes *setelan, const guint8 *d, gsize n, gpointer data)
{
    Ipad *p = data;
    if (setelan) {
        gsize m;
        const void *isi = g_bytes_get_data(setelan, &m);
        if (!rtp_ukuran(setelan, &p->w, &p->h))
            p->w = p->h = 0;
        guint8 *b = g_malloc(5 + m);
        b[0] = 'K';
        b[1] = p->w & 0xFF;
        b[2] = (guint8) (p->w >> 8);
        b[3] = p->h & 0xFF;
        b[4] = (guint8) (p->h >> 8);
        memcpy(b + 5, isi, m);
        g_clear_pointer(&p->setelan, g_bytes_unref);
        p->setelan = g_bytes_new_take(b, 5 + m);
        ke_halaman(p, p->setelan);
    }
    if (!n)
        return;
    if (utuh) {
        susulan_buang(p);
        p->bisa_susul = TRUE;
    }
    guint8 *b = g_malloc(6 + n);
    memset(b, 0, 6);
    b[0] = 'V';
    b[1] = utuh ? 1 : 0;
    memcpy(b + 6, d, n);
    GBytes *v = g_bytes_new_take(b, 6 + n);
    if (p->bisa_susul && p->susulan_byte + n > MAKS_SUSULAN)
        susulan_buang(p);
    if (p->bisa_susul) {
        g_ptr_array_add(p->susulan, g_bytes_ref(v));
        p->susulan_byte += n;
    }
    ke_halaman(p, v);
    g_bytes_unref(v);
    if (!p->layar) {
        p->layar = TRUE;
        char ukuran[24];
        g_snprintf(ukuran, sizeof ukuran, "%dx%d", p->w, p->h);
        tsunagu_event("ipad", "state", "layar", "ukuran", ukuran, NULL);
        kabari_halaman(p);
        buka(p);
    }
}

static void sesi_lepas(Ipad *p)
{
    if (!p->sesi)
        return;
    g_cancellable_cancel(p->batal);
    g_clear_object(&p->batal);
    g_io_stream_close(G_IO_STREAM(p->sesi), NULL, NULL);
    g_clear_object(&p->sesi);
    g_clear_pointer(&p->rtp, rtp_free);
    susulan_buang(p);
    g_clear_pointer(&p->setelan, g_bytes_unref);
    if (!p->layar)
        return;
    p->layar = FALSE;
    tsunagu_event("ipad", "state", "layar_habis", NULL);
    kabari_halaman(p);          /* halamannya menutup diri bila kendalinya tidak dipakai */
}

static void baca(Ipad *p);

static void terbaca(GObject *o, GAsyncResult *r, gpointer data)
{
    GError *e = NULL;
    gssize n = g_input_stream_read_finish(G_INPUT_STREAM(o), r, &e);
    if (g_error_matches(e, G_IO_ERROR, G_IO_ERROR_CANCELLED)) {
        g_error_free(e);
        return;
    }
    g_clear_error(&e);
    Ipad *p = data;
    if (n > 0 && rtp_isi(p->rtp, p->penampung, (gsize) n))
        baca(p);
    else
        sesi_lepas(p);
}

static void baca(Ipad *p)
{
    g_input_stream_read_async(g_io_stream_get_input_stream(G_IO_STREAM(p->sesi)), p->penampung, PENAMPUNG,
                              G_PRIORITY_DEFAULT, p->batal, terbaca, p);
}

static gboolean sesi_baru(GSocketService *pintu, GSocketConnection *conn, GObject *sumber, gpointer data)
{
    Ipad *p = data;
    sesi_lepas(p);
    p->sesi = g_object_ref(conn);
    p->batal = g_cancellable_new();
    p->rtp = rtp_new(gambar_masuk, p);
    baca(p);
    return TRUE;
}

static void pintu_buka(Ipad *p)
{
    GInetAddress *ini = g_inet_address_new_loopback(G_SOCKET_FAMILY_IPV4);
    GSocketAddress *alamat = g_inet_socket_address_new(ini, 0), *jadi = NULL;
    p->pintu = g_socket_service_new();
    if (g_socket_listener_add_address(G_SOCKET_LISTENER(p->pintu), alamat, G_SOCKET_TYPE_STREAM, G_SOCKET_PROTOCOL_TCP, NULL,
                                      &jadi, NULL)) {
        p->port_gambar = g_inet_socket_address_get_port(G_INET_SOCKET_ADDRESS(jadi));
        g_signal_connect(p->pintu, "incoming", G_CALLBACK(sesi_baru), p);
        g_object_unref(jadi);
    }
    g_object_unref(alamat);
    g_object_unref(ini);
}

int ipad_port_gambar(Ipad *p)
{
    return p->pakai_jendela && !jendela_bisa() ? 0 : p->port_gambar;
}

/* ---------- kendali: tombol ---------- */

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
    /* Jari diangkat di tempatnya, bukan di pojok layar. */
    if (p->sentuh[0] || p->sentuh[6]) {
        p->sentuh[0] = p->sentuh[6] = 0;
        bthid_kirim(p->bt, BTHID_SENTUH, p->sentuh);
    }
}

/* ---------- kendali: Bluetooth ---------- */

/* Dimatikan bukan oleh jendelanya. Tidak langsung: bthid yang mengabarkannya masih bekerja. */
static gboolean henti_nanti(gpointer data)
{
    Ipad *p = data;
    const gboolean dilepas = p->keadaan == BTHID_DILEPAS;
    p->henti_timer = 0;
    kendali_henti(p);
    if (dilepas)
        p->teks = g_strdup("dilepas");
    kabari_halaman(p);
    return G_SOURCE_REMOVE;
}

static void kabar(BthidKeadaan keadaan, const char *teks, gpointer data)
{
    Ipad *p = data;
    if (p->henti_timer || (keadaan == p->keadaan && g_strcmp0(teks, p->teks) == 0))
        return;
    /* Yang menyala sendiri karena terakhir dipakai tidak menyalakan Bluetooth, dan tidak
     * mengeluh kalau pengguna memang mematikannya. */
    const gboolean diam = p->sendiri && keadaan == BTHID_GAGAL && g_str_equal(teks, "mati");
    if (keadaan != BTHID_MULAI)
        p->sendiri = FALSE;
    if (diam || keadaan == BTHID_DILEPAS)
        p->henti_timer = g_idle_add(henti_nanti, p);
    if (keadaan != p->keadaan)
        tsunagu_event("ipad", "state", nama_keadaan[keadaan], keadaan == BTHID_GAGAL ? "sebab" : "nama",
                      keadaan == BTHID_TERSAMBUNG || keadaan == BTHID_GAGAL ? teks : "", NULL);
    p->keadaan = keadaan;
    g_free(p->teks);
    p->teks = g_strdup(teks);
    kabari_halaman(p);
}

static void kendali_mulai(Ipad *p, gboolean sendiri)
{
    if (p->bt)
        return;
    p->sendiri = sendiri;
    g_clear_pointer(&p->teks, g_free);
    p->bt = bthid_new(kabar, p, !sendiri);
}

static void kendali_henti(Ipad *p)
{
    const gboolean ditekan = p->media_timer != 0;
    if (ditekan)
        g_source_remove(p->media_timer);
    p->media_timer = 0;
    if (p->henti_timer)
        g_source_remove(p->henti_timer);
    p->henti_timer = 0;
    g_clear_pointer(&p->teks, g_free);
    if (!p->bt)
        return;
    if (ditekan)
        kirim_media(p, 0);
    lepas_semua(p);
    bthid_istirahat(g_steal_pointer(&p->bt));
    p->keadaan = BTHID_MULAI;
    tsunagu_event("ipad", "state", "ditutup", NULL);
}

/* ---------- halaman ---------- */

static gboolean buka_lagi(gpointer data)
{
    Ipad *p = data;
    p->sepi_timer = 0;
    if (p->layar)
        buka(p);
    return G_SOURCE_REMOVE;
}

static gboolean sepi(gpointer data)
{
    Ipad *p = data;
    p->sepi_timer = 0;
    kendali_henti(p);
    /* Jendela yang ditutup pengguna mengakhiri pencerminannya, sebab layarnya tidak tampil
     * lagi di mana pun. Yang dimulai sesudah jendelanya menutup diri mendapat jendela baru,
     * begitu browsernya sudah benar-benar berhenti. */
    if (p->layar && p->ditinggal)
        airplay_putus(p->app->airplay);
    else if (p->layar)
        p->sepi_timer = g_timeout_add(p->jendela ? 1000 : 0, buka_lagi, p);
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
    p->ditinggal = p->layar;
    /* Halaman yang dimuat ulang kembali dalam sekejap. */
    if (!p->sepi_timer)
        p->sepi_timer = g_timeout_add(1500, sepi, p);
}

static void kirim_susulan(Ipad *p)
{
    if (!p->layar)
        return;
    if (!p->bisa_susul || !p->setelan) {
        airplay_putus(p->app->airplay);     /* hanya sesi baru yang membawa gambar utuh */
        return;
    }
    ke_halaman(p, p->setelan);
    for (guint i = 0; i < p->susulan->len; i++)
        ke_halaman(p, p->susulan->pdata[i]);
}

static void on_pesan(SoupWebsocketConnection *conn, gint type, GBytes *bytes, gpointer data)
{
    Ipad *p = data;
    gsize n;
    const guint8 *d = g_bytes_get_data(bytes, &n);
    if (type != SOUP_WEBSOCKET_DATA_BINARY || n < 1)
        return;
    if (d[0] == 'K' && n >= 2) {
        if (d[1])
            kendali_mulai(p, d[1] == 2);
        else
            kendali_henti(p);
        kabari_halaman(p);
    } else if (d[0] == 'R') {
        kirim_susulan(p);
    } else if (d[0] == 'X') {
        airplay_jendela_sendiri(p->app->airplay);
    } else if (d[0] == 'A') {
        p->belum -= MIN(p->belum, KABAR_TERIMA);
    } else if (!p->bt) {
        return;
    } else if (d[0] == 'N' && n == 1 + bthid_ukuran[BTHID_MOUSE]) {
        bthid_kirim(p->bt, BTHID_MOUSE, d + 1);
    } else if (d[0] == 'S' && n == 1 + bthid_ukuran[BTHID_SENTUH]) {
        memcpy(p->sentuh, d + 1, n - 1);
        bthid_kirim(p->bt, BTHID_SENTUH, p->sentuh);
    } else if (d[0] == 'D' && n >= 3) {
        papan(p, d[1], d[2] != 0);
    } else if (d[0] == 'G' && n >= 2) {
        ketuk(p, d[1]);
    } else if (d[0] == 'L') {
        lepas_semua(p);
    } else if (d[0] == 'J' && n >= 2) {
        bthid_jawab(p->bt, d[1] != 0);
    } else if (d[0] == 'B') {
        bthid_diusik(p->bt, TRUE);
        kabari_halaman(p);
    } else if (d[0] == 'U' && (p->keadaan == BTHID_GAGAL || p->keadaan == BTHID_LUPA)) {
        bthid_free(g_steal_pointer(&p->bt));
        kabar(BTHID_MULAI, "", p);
        p->bt = bthid_new(kabar, p, TRUE);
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
    p->belum = 0;
    jendela_tampil(p->jendela);
    server_batas_pesan(conn, 64);
    g_signal_connect(conn, "message", G_CALLBACK(on_pesan), p);
    g_signal_connect(conn, "closed", G_CALLBACK(on_tutup), p);
    if (p->sepi_timer)
        g_source_remove(p->sepi_timer);
    p->sepi_timer = 0;
    if (p->minta_kendali)
        kendali_mulai(p, FALSE);
    p->minta_kendali = FALSE;
    p->bisa_kendali = p->bt || bthid_ada();
    kabari_halaman(p);
    kirim_susulan(p);
}

void ipad_mulai(Ipad *p)
{
    if (!p)
        return;
    if (halaman_ada(p)) {
        kendali_mulai(p, FALSE);
        kabari_halaman(p);
    } else {
        p->minta_kendali = TRUE;
        if (p->jendela && p->sepi_timer)        /* halamannya baru saja ditutup */
            jendela_tutup(g_steal_pointer(&p->jendela));
        buka(p);
    }
}

Ipad *ipad_new(App *app, gboolean jendela, gboolean penuh)
{
    Ipad *p = g_new0(Ipad, 1);
    p->app = app;
    p->pakai_jendela = jendela;
    p->penuh = penuh;
    p->penampung = g_malloc(PENAMPUNG);
    p->susulan = g_ptr_array_new_with_free_func((GDestroyNotify) g_bytes_unref);
    acak_hex(p->rahasia);
    pintu_buka(p);
    return p;
}

void ipad_free(Ipad *p)
{
    if (!p)
        return;
    halaman_lepas(p);
    if (p->sepi_timer)
        g_source_remove(p->sepi_timer);
    g_signal_handlers_disconnect_by_data(p->pintu, p);
    g_socket_service_stop(p->pintu);
    g_socket_listener_close(G_SOCKET_LISTENER(p->pintu));
    g_object_unref(p->pintu);
    sesi_lepas(p);
    kendali_henti(p);
    bthid_habis();
    if (p->jendela)
        jendela_tutup(g_steal_pointer(&p->jendela));
    g_ptr_array_unref(p->susulan);
    g_free(p->penampung);
    g_free(p);
}
