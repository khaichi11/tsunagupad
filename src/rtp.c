/* Menerima gambar dari UxPlay tanpa mendekodenya. UxPlay mengirim H.264 dari iPad apa
 * adanya sebagai RTP (RFC 6184) lewat TCP, dengan panjang 2 byte di depan tiap paket
 * (RFC 4571); di sini paketnya dirangkai lagi menjadi gambar utuh untuk web/gambar.js.
 * SPDX-License-Identifier: MIT
 */
#include <string.h>

#include "rtp.h"

#define MAKS_GAMBAR (16 * 1024 * 1024)

enum { NAL_UTUH = 5, NAL_SPS = 7, NAL_PPS = 8, NAL_BATAS = 9, NAL_GABUNG = 24, NAL_PECAH = 28 };

static const guint8 awalan[4] = { 0, 0, 0, 1 };

struct _Rtp {
    RtpGambar gambar;
    gpointer user;
    GByteArray *masuk;          /* yang belum menjadi satu paket */
    GByteArray *pecahan;        /* NAL yang datang dalam beberapa paket */
    GByteArray *isi, *kepala;   /* gambar yang sedang dirangkai; SPS dan PPS di dalamnya */
    GBytes *setelan;            /* SPS dan PPS terakhir */
    gboolean utuh;
};

Rtp *rtp_new(RtpGambar gambar, gpointer user)
{
    Rtp *r = g_new0(Rtp, 1);
    r->gambar = gambar;
    r->user = user;
    r->masuk = g_byte_array_new();
    r->pecahan = g_byte_array_new();
    r->isi = g_byte_array_new();
    r->kepala = g_byte_array_new();
    return r;
}

void rtp_free(Rtp *r)
{
    if (!r)
        return;
    g_byte_array_unref(r->masuk);
    g_byte_array_unref(r->pecahan);
    g_byte_array_unref(r->isi);
    g_byte_array_unref(r->kepala);
    g_clear_pointer(&r->setelan, g_bytes_unref);
    g_free(r);
}

static void nal(Rtp *r, const guint8 *d, gsize n)
{
    if (!n || r->isi->len + r->kepala->len + n > MAKS_GAMBAR)
        return;
    int jenis = d[0] & 31;
    if (jenis == NAL_BATAS)
        return;
    GByteArray *a = jenis == NAL_SPS || jenis == NAL_PPS ? r->kepala : r->isi;
    g_byte_array_append(a, awalan, sizeof awalan);
    g_byte_array_append(a, d, (guint) n);
    r->utuh |= jenis == NAL_UTUH;
}

/* Paket terakhir satu gambar sudah masuk. */
static void selesai(Rtp *r)
{
    GBytes *baru = NULL;
    if (r->kepala->len) {
        GBytes *b = g_bytes_new(r->kepala->data, r->kepala->len);
        if (!r->setelan || !g_bytes_equal(b, r->setelan)) {
            g_clear_pointer(&r->setelan, g_bytes_unref);
            r->setelan = g_bytes_ref(b);
            baru = b;
        } else {
            g_bytes_unref(b);
        }
    }
    if (r->setelan && (r->isi->len || baru))
        r->gambar(r->utuh, baru, r->isi->data, r->isi->len, r->user);
    g_clear_pointer(&baru, g_bytes_unref);
    g_byte_array_set_size(r->isi, 0);
    g_byte_array_set_size(r->kepala, 0);
    r->utuh = FALSE;
}

static gboolean paket(Rtp *r, const guint8 *d, gsize n)
{
    if (n < 12 || d[0] >> 6 != 2)
        return FALSE;
    gsize awal = 12 + 4 * (d[0] & 15);
    if (d[0] & 0x10) {
        if (n < awal + 4)
            return FALSE;
        awal += 4 + 4 * (gsize) (d[awal + 2] << 8 | d[awal + 3]);
    }
    if (d[0] & 0x20 && d[n - 1] <= n)
        n -= d[n - 1];
    if (n <= awal)
        return n == awal;
    gboolean habis = d[1] >> 7;
    d += awal;
    n -= awal;
    int jenis = d[0] & 31;
    if (jenis == NAL_PECAH && n > 2) {
        if (d[1] & 0x80) {
            guint8 kepala = (d[0] & 0xE0) | (d[1] & 31);
            g_byte_array_set_size(r->pecahan, 0);
            g_byte_array_append(r->pecahan, &kepala, 1);
        }
        if (r->pecahan->len && r->pecahan->len + n < MAKS_GAMBAR)
            g_byte_array_append(r->pecahan, d + 2, (guint) n - 2);
        if (d[1] & 0x40) {
            nal(r, r->pecahan->data, r->pecahan->len);
            g_byte_array_set_size(r->pecahan, 0);
        }
    } else if (jenis == NAL_GABUNG) {
        for (gsize i = 1; i + 2 <= n;) {
            gsize p = (gsize) (d[i] << 8 | d[i + 1]);
            i += 2;
            if (i + p > n)
                break;
            nal(r, d + i, p);
            i += p;
        }
    } else if (jenis && jenis < NAL_GABUNG) {
        nal(r, d, n);
    }
    if (habis)
        selesai(r);
    return TRUE;
}

gboolean rtp_isi(Rtp *r, const guint8 *d, gsize n)
{
    g_byte_array_append(r->masuk, d, (guint) n);
    gsize i = 0;
    while (i + 2 <= r->masuk->len) {
        const guint8 *m = r->masuk->data + i;
        gsize p = (gsize) (m[0] << 8 | m[1]);
        if (i + 2 + p > r->masuk->len)
            break;
        if (!paket(r, m + 2, p))
            return FALSE;
        i += 2 + p;
    }
    if (i)
        g_byte_array_remove_range(r->masuk, 0, (guint) i);
    return TRUE;
}

/* ---------- ukuran gambar di SPS ---------- */

typedef struct {
    const guint8 *d;
    gsize n, i;                 /* i dalam bit */
} Bit;

static guint bit(Bit *b, int jumlah)
{
    guint v = 0;
    while (jumlah--) {
        v = v << 1 | (b->i / 8 < b->n ? b->d[b->i / 8] >> (7 - b->i % 8) & 1u : 0);
        b->i++;
    }
    return v;
}

static guint ue(Bit *b)
{
    int nol = 0;
    while (nol < 31 && b->i / 8 < b->n && !bit(b, 1))
        nol++;
    return (1u << nol) - 1 + bit(b, nol);
}

static int se(Bit *b)
{
    guint k = ue(b);
    return k & 1 ? (int) (k / 2 + 1) : -(int) (k / 2);
}

static gboolean ukuran_sps(const guint8 *d, gsize n, int *w, int *h)
{
    /* Byte 3 sesudah dua nol hanya penjaga, bukan bagian isinya. */
    guint8 *bersih = g_malloc(n);
    gsize m = 0;
    for (gsize i = 1; i < n; i++)
        if (!(i > 2 && d[i] == 3 && !d[i - 1] && !d[i - 2]))
            bersih[m++] = d[i];
    Bit b = { bersih, m, 24 };
    guint profil = m ? bersih[0] : 0, warna = 1, petak = 0;
    ue(&b);
    if (profil == 100 || profil == 110 || profil == 122 || profil == 244 || profil == 44 || profil == 83 || profil == 86 ||
        profil == 118 || profil == 128) {
        warna = ue(&b);
        if (warna == 3)
            petak = bit(&b, 1);
        ue(&b);
        ue(&b);
        bit(&b, 1);
        if (bit(&b, 1))
            for (int i = 0; i < (warna == 3 ? 12 : 8); i++)
                if (bit(&b, 1))
                    for (int j = 0, lalu = 8, kini = 8; j < (i < 6 ? 16 : 64); j++) {
                        if (kini)
                            kini = (lalu + se(&b)) & 255;
                        lalu = kini ? kini : lalu;
                    }
    }
    ue(&b);
    guint urutan = ue(&b);
    if (urutan == 0) {
        ue(&b);
    } else if (urutan == 1) {
        bit(&b, 1);
        se(&b);
        se(&b);
        for (guint i = ue(&b); i > 0 && i < 256; i--)
            se(&b);
    }
    ue(&b);
    bit(&b, 1);
    guint lebar = ue(&b) + 1, tinggi = ue(&b) + 1, penuh = bit(&b, 1);
    if (!penuh)
        bit(&b, 1);
    bit(&b, 1);
    guint kiri = 0, kanan = 0, atas = 0, bawah = 0;
    if (bit(&b, 1)) {
        kiri = ue(&b);
        kanan = ue(&b);
        atas = ue(&b);
        bawah = ue(&b);
    }
    gboolean ok = b.i <= m * 8 && lebar <= 1024 && tinggi <= 1024 && MAX(MAX(kiri, kanan), MAX(atas, bawah)) <= 16384;
    g_free(bersih);
    if (!ok)
        return FALSE;
    guint x = petak || warna == 0 || warna == 3 ? 1 : 2, y = (petak || warna != 1 ? 1 : 2) * (2 - penuh);
    *w = (int) (lebar * 16) - (int) (x * (kiri + kanan));
    *h = (int) (tinggi * 16 * (2 - penuh)) - (int) (y * (atas + bawah));
    return *w >= 16 && *h >= 16;
}

gboolean rtp_ukuran(GBytes *setelan, int *w, int *h)
{
    gsize n;
    const guint8 *d = g_bytes_get_data(setelan, &n);
    for (gsize i = 0; i + 5 < n; i++)
        if (!memcmp(d + i, awalan, 4) && (d[i + 4] & 31) == NAL_SPS) {
            gsize akhir = i + 4;
            while (akhir < n && !(akhir + 4 <= n && !memcmp(d + akhir, awalan, 4)))
                akhir++;
            return ukuran_sps(d + i + 4, akhir - i - 4, w, h);
        }
    return FALSE;
}
