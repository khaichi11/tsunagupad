/* HP mengingat alamat laptop dari kode QR, padahal alamat itu berganti setiap kali pindah
 * jaringan. HP yang tidak menemukannya bertanya lewat siaran UDP ke port yang sama:
 *
 *   tanya  "TSUNAGU?" nonce(16) bukti('?')
 *   jawab  "TSUNAGU!" bukti('!')          bukti(t) = HMAC-SHA256(kode, "tsunagupad cari" 0 t nonce)
 *
 * Hanya pertanyaan yang membuktikan kode aksesnya yang dijawab, jadi orang lain di jaringan
 * itu tidak tahu ada Tsunagu-Pad di sini. Sambungannya sendiri tetap lewat kanal aman biasa.
 * SPDX-License-Identifier: MIT
 */
#include <gio/gio.h>
#include <string.h>

#include "cari.h"
#include "crypto.h"

#define TANDA 8
#define NONCE 16
#define BUKTI 32

struct _Cari {
    App *app;
    GSocket *soket;
    GSource *sumber;
};

static void bukti(const char *kode, char arah, const guint8 *nonce, guint8 out[BUKTI])
{
    static const char label[] = "tsunagupad cari";
    const guint8 *bagian[] = { (const guint8 *) label, (const guint8 *) &arah, nonce };
    const gsize panjang[] = { sizeof label, 1, NONCE };     /* label berikut NUL-nya */
    hmac_sha256((const guint8 *) kode, strlen(kode), bagian, panjang, G_N_ELEMENTS(bagian), out);
}

static gboolean datang(GSocket *soket, GIOCondition kondisi, gpointer data)
{
    Cari *c = data;
    guint8 b[256], harap[BUKTI], jawab[TANDA + BUKTI] = "TSUNAGU!";
    GSocketAddress *dari = NULL;
    gssize n = g_socket_receive_from(soket, &dari, (char *) b, sizeof b, NULL, NULL);
    if (n == TANDA + NONCE + BUKTI && dari && memcmp(b, "TSUNAGU?", TANDA) == 0 &&
        (c->app->allow_public || server_alamat_lokal(dari))) {
        bukti(c->app->token, '?', b + TANDA, harap);
        if (equal_time(harap, b + TANDA + NONCE, BUKTI)) {
            bukti(c->app->token, '!', b + TANDA, jawab + TANDA);
            g_socket_send_to(soket, dari, (const char *) jawab, sizeof jawab, NULL, NULL);
        }
    }
    g_clear_object(&dari);
    return G_SOURCE_CONTINUE;
}

Cari *cari_new(App *app)
{
    GSocket *s = g_socket_new(G_SOCKET_FAMILY_IPV4, G_SOCKET_TYPE_DATAGRAM, G_SOCKET_PROTOCOL_UDP, NULL);
    if (!s)
        return NULL;
    GInetAddress *semua = g_inet_address_new_any(G_SOCKET_FAMILY_IPV4);
    GSocketAddress *di = g_inet_socket_address_new(semua, app->port);
    gboolean ok = g_socket_bind(s, di, FALSE, NULL);
    g_object_unref(di);
    g_object_unref(semua);
    if (!ok) {
        g_object_unref(s);
        return NULL;
    }
    g_socket_set_blocking(s, FALSE);
    Cari *c = g_new0(Cari, 1);
    c->app = app;
    c->soket = s;
    c->sumber = g_socket_create_source(s, G_IO_IN, NULL);
    g_source_set_callback(c->sumber, G_SOURCE_FUNC(datang), c, NULL);
    g_source_attach(c->sumber, NULL);
    return c;
}

void cari_free(Cari *c)
{
    if (!c)
        return;
    g_source_destroy(c->sumber);
    g_source_unref(c->sumber);
    g_object_unref(c->soket);
    g_free(c);
}
