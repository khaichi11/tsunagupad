/* Mouse dan keyboard Bluetooth lewat BlueZ (HID over GATT). Bagi iPad, laptop ini
 * hanyalah mouse dan keyboard biasa: dipasangkan sekali di Pengaturan iPad, tanpa
 * aplikasi, dan bisa diputuskan kapan saja.
 *
 * Program ini menerbitkan layanan HID di BlueZ lewat D-Bus, mengiklankannya, dan
 * menjawab pertanyaan pemasangan. Laporan dikirim sebagai perubahan sifat "Value" yang
 * dialamatkan ke BlueZ saja, sehingga program lain di bus sistem tidak bisa membacanya.
 * Sambungan D-Bus-nya milik sendiri; begitu ditutup, BlueZ mencabut layanan dan iklannya.
 * SPDX-License-Identifier: MIT
 */
#include <gio/gio.h>
#include <stdio.h>
#include <sys/socket.h>
#include <unistd.h>

#include "bahasa.h"
#include "bthid.h"

#define BLUEZ "org.bluez"
#define AKAR "/io/github/khaichi11/Tsunagupad/hid"
#define NAMA_IKLAN "Tsunagu-Pad"
#define UUID(x) "0000" x "-0000-1000-8000-00805f9b34fb"

/* ---------- isi layanan ---------- */

typedef struct {
    const char *path, *uuid, *induk;
    const char *flags[4];
    int laporan;                    /* karakteristik laporan masuk: nomor laporannya */
    guint8 nilai[4];
    gsize n;                        /* 0 = peta laporan */
} Unsur;

#define LAYANAN AKAR "/hid"
#define BATERAI AKAR "/baterai"

static const char *const layanan[][2] = {
    { LAYANAN, UUID("1812") },
    { BATERAI, UUID("180f") },
};

/* Yang bersandi hanya terbuka sesudah dipasangkan: membacanya membuat iPad memulai
 * pemasangan, dan perangkat lain di sekitar tidak bisa ikut membaca ketikan. */
static const Unsur karakteristik[] = {
    { LAYANAN "/mode", UUID("2a4e"), LAYANAN, { "read", "write-without-response" }, 0, { 1 }, 1 },
    { LAYANAN "/info", UUID("2a4a"), LAYANAN, { "read" }, 0, { 0x11, 0x01, 0, 0x03 }, 4 },
    { LAYANAN "/kendali", UUID("2a4c"), LAYANAN, { "write-without-response" }, 0, { 0 }, 1 },
    { LAYANAN "/peta", UUID("2a4b"), LAYANAN, { "encrypt-read" }, 0, { 0 }, 0 },
    { LAYANAN "/papan", UUID("2a4d"), LAYANAN, { "encrypt-read", "encrypt-notify" }, BTHID_PAPAN, { 0 }, 1 },
    { LAYANAN "/media", UUID("2a4d"), LAYANAN, { "encrypt-read", "encrypt-notify" }, BTHID_MEDIA, { 0 }, 1 },
    { LAYANAN "/mouse", UUID("2a4d"), LAYANAN, { "encrypt-read", "encrypt-notify" }, BTHID_MOUSE, { 0 }, 1 },
    { LAYANAN "/sentuh", UUID("2a4d"), LAYANAN, { "encrypt-read", "encrypt-notify" }, BTHID_SENTUH, { 0 }, 1 },
    { LAYANAN "/lampu", UUID("2a4d"), LAYANAN, { "encrypt-read", "encrypt-write", "write-without-response" }, 0, { 0 }, 1 },
    { BATERAI "/isi", UUID("2a19"), BATERAI, { "read", "notify" }, 0, { 100 }, 1 },
};

/* Rujukan laporan: nomor, lalu 1 = masuk ke iPad, 2 = keluar dari iPad. */
static const Unsur deskriptor[] = {
    { LAYANAN "/papan/r", UUID("2908"), LAYANAN "/papan", { "read" }, 0, { BTHID_PAPAN, 1 }, 2 },
    { LAYANAN "/media/r", UUID("2908"), LAYANAN "/media", { "read" }, 0, { BTHID_MEDIA, 1 }, 2 },
    { LAYANAN "/mouse/r", UUID("2908"), LAYANAN "/mouse", { "read" }, 0, { BTHID_MOUSE, 1 }, 2 },
    { LAYANAN "/sentuh/r", UUID("2908"), LAYANAN "/sentuh", { "read" }, 0, { BTHID_SENTUH, 1 }, 2 },
    { LAYANAN "/lampu/r", UUID("2908"), LAYANAN "/lampu", { "read" }, 0, { BTHID_PAPAN, 2 }, 2 },
};

static const char antarmuka[] =
    "<node>"
    "<interface name='org.freedesktop.DBus.ObjectManager'>"
    "<method name='GetManagedObjects'><arg type='a{oa{sa{sv}}}' direction='out'/></method>"
    "</interface>"
    "<interface name='org.bluez.GattCharacteristic1'>"
    "<method name='ReadValue'><arg type='a{sv}' direction='in'/><arg type='ay' direction='out'/></method>"
    "<method name='WriteValue'><arg type='ay' direction='in'/><arg type='a{sv}' direction='in'/></method>"
    "<method name='AcquireNotify'><arg type='a{sv}' direction='in'/><arg type='h' direction='out'/><arg type='q' direction='out'/></method>"
    "<method name='StartNotify'/><method name='StopNotify'/>"
    "</interface>"
    "<interface name='org.bluez.GattDescriptor1'>"
    "<method name='ReadValue'><arg type='a{sv}' direction='in'/><arg type='ay' direction='out'/></method>"
    "</interface>"
    "<interface name='org.bluez.LEAdvertisement1'>"
    "<method name='Release'/>"
    "<property name='Type' type='s' access='read'/><property name='ServiceUUIDs' type='as' access='read'/>"
    "<property name='LocalName' type='s' access='read'/><property name='Appearance' type='q' access='read'/>"
    "<property name='Discoverable' type='b' access='read'/>"
    "<property name='MinInterval' type='u' access='read'/><property name='MaxInterval' type='u' access='read'/>"
    "</interface>"
    "<interface name='org.bluez.Agent1'>"
    "<method name='Release'/><method name='Cancel'/>"
    "<method name='RequestPinCode'><arg type='o' direction='in'/><arg type='s' direction='out'/></method>"
    "<method name='DisplayPinCode'><arg type='o' direction='in'/><arg type='s' direction='in'/></method>"
    "<method name='RequestPasskey'><arg type='o' direction='in'/><arg type='u' direction='out'/></method>"
    "<method name='DisplayPasskey'><arg type='o' direction='in'/><arg type='u' direction='in'/><arg type='q' direction='in'/></method>"
    "<method name='RequestConfirmation'><arg type='o' direction='in'/><arg type='u' direction='in'/></method>"
    "<method name='RequestAuthorization'><arg type='o' direction='in'/></method>"
    "<method name='AuthorizeService'><arg type='o' direction='in'/><arg type='s' direction='in'/></method>"
    "</interface>"
    "</node>";

typedef struct {                /* struct sockaddr_l2 milik kernel */
    sa_family_t keluarga;
    guint16 psm;
    guint8 alamat[6];
    guint16 cid;
    guint8 jenis;               /* 1 = alamat tetap, 2 = acak */
} AlamatL2;

struct _Bthid {
    BthidKabar kabar;
    gpointer user;
    GDBusConnection *bus;
    GDBusNodeInfo *info;
    GCancellable *batal;
    guint pengawas, tunda;          /* bluetoothd berhenti; bus sistem tidak ada */
    guint pantau[3];                /* perangkat dan adaptor berubah, perangkat baru */
    GArray *terdaftar;              /* objek D-Bus */
    char *adaptor, *alias;
    AlamatL2 ini, dia;              /* alamat adaptornya dan alamat iPad */
    int tahan;                      /* soket yang membuat sambungan iPad tetap terhitung dipakai */
    guint tahan_timer, tahan_sisa;
    gboolean iklan, iklan_jarang;
    guint iklan_timer;
    /* BlueZ mengingat langganan perangkat yang sudah dipasangkan walau sambungannya putus,
     * jadi perangkat yang kembali langsung menerima laporan lagi tanpa berlangganan ulang. */
    GHashTable *pelanggan;
    guint langganan;                /* bit nomor laporan */
    char *perangkat, *nama;         /* iPad yang sedang tersambung */
    char *tamu, *nama_tamu;         /* sudah menyambung, belum berlangganan laporannya */
    gint64 tamu_sejak;
    gboolean tamu_dilihat, tamu_terpasang, tamu_ditahan;
    gboolean tamu_lama;             /* sudah dipasangkan sejak sebelum menyambung */
    guint tamu_timer, ganda_timer;
    gboolean diumumkan_ulang;
    gboolean ganda_nanti;           /* iPad pergi sebelum layanannya sempat dipasang ulang */
    gboolean ganda_lupa;            /* iPad dikira tidak mengikuti layanan yang dipasang ulang */
    gint64 ditolak_sejak;           /* perangkat yang pergi lagi seketika tanpa memasangkan */
    GDBusMethodInvocation *tanya;   /* pemasangan yang menunggu jawaban pengguna */
    gboolean terpasang, rusak;
    gboolean kuno;                  /* BlueZ sebelum 5.85 */
    guint istirahat_timer;
};

/* Sesudah kendalinya dimatikan, layanannya dibiarkan terpasang sebentar. iPad yang melihat
 * mouse dan keyboardnya dicabut selagi tersambung mencatatnya hilang; dengan begini ia hanya
 * terputus, dan kendali yang dinyalakan lagi langsung tersambung. */
#define ISTIRAHAT 600           /* detik */
#ifndef IKLAN_RAPAT
#define IKLAN_RAPAT 30          /* detik; uji memakai yang lebih singkat */
#endif
static Bthid *istirahat;

static gboolean istirahat_habis(gpointer data)
{
    istirahat->istirahat_timer = 0;
    bthid_habis();
    return G_SOURCE_REMOVE;
}

static void gagal(Bthid *b, const char *sebab, const GError *e)
{
    if (e)
        g_printerr("Bluetooth: %s\n", e->message);
    b->rusak = TRUE;
    if (b == istirahat) {
        g_source_remove(b->istirahat_timer);
        b->istirahat_timer = g_idle_add(istirahat_habis, NULL);
        return;
    }
    b->kabar(BTHID_GAGAL, sebab, b->user);
}

/* ---------- memanggil BlueZ ---------- */

typedef void (*Lanjut)(Bthid *b, GVariant *hasil, GError *e);

typedef struct {
    Bthid *b;
    Lanjut lanjut;
} Langkah;

static void langkah_selesai(GObject *o, GAsyncResult *r, gpointer data)
{
    Langkah *l = data;
    GError *e = NULL;
    GVariant *v = g_dbus_connection_call_finish(G_DBUS_CONNECTION(o), r, &e);
    if (l->lanjut && !g_error_matches(e, G_IO_ERROR, G_IO_ERROR_CANCELLED))
        l->lanjut(l->b, v, e);
    g_clear_error(&e);
    g_clear_pointer(&v, g_variant_unref);
    g_free(l);
}

static void panggil(Bthid *b, const char *path, const char *iface, const char *metode, GVariant *p, Lanjut lanjut)
{
    Langkah *l = g_new(Langkah, 1);
    *l = (Langkah) { b, lanjut };
    g_dbus_connection_call(b->bus, BLUEZ, path, iface, metode, p, NULL, G_DBUS_CALL_FLAGS_NO_AUTO_START, 15000,
                           b->batal, langkah_selesai, l);
}

/* ---------- menahan sambungan ---------- */

/* Kernel 7.0 menghitung satu pemakai terlalu sedikit pada sambungan yang sandinya jadi
 * sebelum fiturnya selesai dibaca (hci_encrypt_cfm dan le_read_features_complete sama-sama
 * melepasnya), biasanya iPad yang kembali, lalu memutuskannya sesudah empat detik karena
 * dianggap tidak dipakai. Selama soket ini terbuka hitungannya cukup; tidak ada yang
 * dikirim lewatnya. */
static gboolean baca_alamat(GVariant *sifat, AlamatL2 *a)
{
    const char *teks = NULL, *jenis = "public";
    guint8 *o = a->alamat;
    *a = (AlamatL2) { .keluarga = AF_BLUETOOTH };
    if (!g_variant_lookup(sifat, "Address", "&s", &teks) ||
        sscanf(teks, "%2hhx:%2hhx:%2hhx:%2hhx:%2hhx:%2hhx", o + 5, o + 4, o + 3, o + 2, o + 1, o) != 6)
        return FALSE;
    g_variant_lookup(sifat, "AddressType", "&s", &jenis);
    a->jenis = g_str_equal(jenis, "random") ? 2 : 1;
    return TRUE;
}

static void lepas(Bthid *b)
{
    if (b->tahan_timer)
        g_source_remove(b->tahan_timer);
    b->tahan_timer = 0;
    if (b->tahan >= 0)
        close(b->tahan);
    b->tahan = -1;
}

static gboolean tahan(gpointer data)
{
    Bthid *b = data;
    int s = socket(AF_BLUETOOTH, SOCK_DGRAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
    if (s >= 0 && bind(s, (struct sockaddr *) &b->ini, sizeof b->ini) == 0 &&
        connect(s, (struct sockaddr *) &b->dia, sizeof b->dia) == 0) {
        b->tahan = s;
    } else if (s >= 0) {
        /* Sambungannya belum selesai disiapkan, atau iPad-nya sudah pergi. Ditutup lagi:
         * laptop ini tidak boleh sampai mencoba menyambung sendiri ke iPad. */
        close(s);
        if (--b->tahan_sisa)
            return G_SOURCE_CONTINUE;
    }
    b->tahan_timer = 0;
    return G_SOURCE_REMOVE;
}

static void mulai_tahan(Bthid *b, GVariant *sifat)
{
    lepas(b);
    if (!b->ini.jenis || !baca_alamat(sifat, &b->dia))
        return;
    b->dia.psm = GUINT16_TO_LE(0x80);
    b->tahan_sisa = 20;
    b->tahan_timer = g_timeout_add(300, tahan, b);
}

/* ---------- iklan dan sambungan ---------- */

static void iklan_siap(Bthid *b, GVariant *v, GError *e)
{
    if (e)
        gagal(b, "ditolak", e);
    else if (!b->perangkat && !b->iklan_jarang)
        b->kabar(BTHID_MENUNGGU, NAMA_IKLAN, b->user);
}

static void daftarkan_iklan(Bthid *b, gboolean ya)
{
    if (ya)
        panggil(b, b->adaptor, "org.bluez.LEAdvertisingManager1", "RegisterAdvertisement",
                g_variant_new("(oa{sv})", AKAR "/iklan", NULL), iklan_siap);
    else
        panggil(b, b->adaptor, "org.bluez.LEAdvertisingManager1", "UnregisterAdvertisement",
                g_variant_new("(o)", AKAR "/iklan"), NULL);
}

/* Iklan yang rapat memakai radio yang juga dipakai mouse dan keyboard laptop, jadi hanya di
 * awal, selagi iPad dicari. BlueZ membaca selangnya waktu iklannya didaftarkan. */
static gboolean iklan_jarangkan(gpointer data)
{
    Bthid *b = data;
    b->iklan_timer = 0;
    b->iklan_jarang = TRUE;
    daftarkan_iklan(b, FALSE);
    daftarkan_iklan(b, TRUE);
    return G_SOURCE_REMOVE;
}

/* Diiklankan hanya selama belum ada yang tersambung: ketikan untuk satu iPad saja. */
static void iklankan(Bthid *b, gboolean ya)
{
    if (b->iklan == ya)
        return;
    b->iklan = ya;
    b->iklan_jarang = FALSE;
    if (b->iklan_timer)
        g_source_remove(b->iklan_timer);
    b->iklan_timer = ya ? g_timeout_add_seconds(IKLAN_RAPAT, iklan_jarangkan, b) : 0;
    daftarkan_iklan(b, ya);
}

/* Sifat sebuah perangkat; NULL kalau sudah tidak tersambung. */
static GVariant *sifat_perangkat(GVariant *v, const char **nama)
{
    GVariant *sifat = v && g_variant_is_of_type(v, G_VARIANT_TYPE("(a{sv})")) ? g_variant_get_child_value(v, 0) : NULL;
    gboolean ada = FALSE;
    *nama = NULL;
    if (sifat && (!g_variant_lookup(sifat, "Connected", "b", &ada) || !ada))
        g_clear_pointer(&sifat, g_variant_unref);
    /* Tanpa Name, Alias hanya alamat Bluetooth-nya. */
    if (sifat && g_variant_lookup(sifat, "Name", "&s", nama))
        g_variant_lookup(sifat, "Alias", "&s", nama);
    if (!*nama || !**nama)
        *nama = "iPad";
    return sifat;
}

static void perangkat_dapat(Bthid *b, GVariant *v, GError *e)
{
    const char *nama;
    if (!b->perangkat)
        return;
    GVariant *sifat = sifat_perangkat(v, &nama);
    if (sifat)
        mulai_tahan(b, sifat);
    g_free(b->nama);
    b->nama = g_strdup(nama);
    g_clear_pointer(&sifat, g_variant_unref);
    if (!b->tanya)
        b->kabar(BTHID_TERSAMBUNG, b->nama, b->user);
}

static void sifatnya(Bthid *b, const char *path, Lanjut lanjut)
{
    panggil(b, path, "org.freedesktop.DBus.Properties", "GetAll", g_variant_new("(s)", "org.bluez.Device1"), lanjut);
}

/* Papan ketik layar iPad kembali begitu keyboard ini terputus. */
static void putuskan(Bthid *b, const char *path)
{
    panggil(b, path, "org.bluez.Device1", "Disconnect", NULL, NULL);
}

/* ---------- menyambung tanpa memakainya ---------- */

/* iPad yang sudah pernah dipasangkan mengingat susunan layanan yang lama. Kalau karena itu
 * ia tidak berlangganan lagi, mouse dan keyboardnya tersambung tetapi tidak bergerak.
 * Layanannya lalu dipasang ulang, dan BlueZ mengabarkan perubahannya ke iPad. */
#define TUNGGU_KEMBALI 2000     /* milidetik; yang mengandalkan ingatannya tidak membaca apa pun */
#define TUNGGU_BACA 4000        /* selama layanannya masih dibaca */
#define TUNGGU_BARU 6000

static gboolean tamu_dicek(gpointer data);

static gboolean baru_ditolak(Bthid *b)
{
    return b->ditolak_sejak && g_get_monotonic_time() - b->ditolak_sejak < 90 * G_USEC_PER_SEC;
}

static void tamu_tunggu(Bthid *b, guint ms)
{
    if (b->tamu_timer)
        g_source_remove(b->tamu_timer);
    b->tamu_timer = ms ? g_timeout_add(ms, tamu_dicek, b) : 0;
}

static void tamu_pergi(Bthid *b)
{
    tamu_tunggu(b, 0);
    lepas(b);
    b->diumumkan_ulang = FALSE;
    g_clear_pointer(&b->tamu, g_free);
    g_clear_pointer(&b->nama_tamu, g_free);
}

static void pasang_lagi(Bthid *b, GVariant *v, GError *e)
{
    panggil(b, b->adaptor, "org.bluez.GattManager1", "RegisterApplication", g_variant_new("(oa{sv})", AKAR, NULL), NULL);
}

static void pasang_ulang(Bthid *b)
{
    b->diumumkan_ulang = TRUE;
    b->langganan = 0;
    g_hash_table_remove_all(b->pelanggan);
    panggil(b, b->adaptor, "org.bluez.GattManager1", "UnregisterApplication", g_variant_new("(o)", AKAR), pasang_lagi);
}

static gboolean ganda_dicek(gpointer data)
{
    Bthid *b = data;
    b->ganda_timer = 0;
    if (!b->langganan) {
        b->ganda_lupa = TRUE;
        b->kabar(BTHID_LUPA, b->nama ? b->nama : "iPad", b->user);
    }
    return G_SOURCE_REMOVE;
}

static gboolean ganda(gpointer data)
{
    Bthid *b = data;
    pasang_ulang(b);
    b->ganda_nanti = FALSE;
    b->ganda_timer = g_timeout_add(TUNGGU_BARU, ganda_dicek, b);
    return G_SOURCE_REMOVE;
}

/* Layanannya dipasang ulang selagi iPad tersambung. iPad dibiarkan selesai dulu dengan yang
 * sekarang. */
static void ganda_tunggu(Bthid *b)
{
    if (b->ganda_timer)
        g_source_remove(b->ganda_timer);
    b->ganda_nanti = TRUE;
    b->ganda_timer = g_timeout_add(1500, ganda, b);
}

static gboolean tamu_dicek(gpointer data)
{
    Bthid *b = data;
    b->tamu_timer = 0;
    if (b->diumumkan_ulang) {
        b->kabar(BTHID_LUPA, b->nama_tamu, b->user);
    } else {
        pasang_ulang(b);
        tamu_tunggu(b, TUNGGU_BARU);
    }
    return G_SOURCE_REMOVE;
}

static void tamu_dapat(Bthid *b, GVariant *v, GError *e)
{
    const char *nama, *jenis = "";
    gboolean terpasang = FALSE, terikat = FALSE;
    GVariant *sifat = sifat_perangkat(v, &nama);
    if (b->tamu && !b->perangkat) {
        if (sifat) {
            g_variant_lookup(sifat, "Icon", "&s", &jenis);
            g_variant_lookup(sifat, "Paired", "b", &terpasang);
            g_variant_lookup(sifat, "Bonded", "b", &terikat);
        }
        if (!sifat || g_str_has_prefix(jenis, "audio-") || g_str_has_prefix(jenis, "input-")) {
            tamu_pergi(b);              /* headset, mouse, dan sejenisnya milik laptop ini */
        } else {
            g_free(b->nama_tamu);
            b->nama_tamu = g_strdup(nama);
            /* Sesudah laptop dinyalakan ulang, Paired baru benar begitu sambungannya dienkripsi. */
            if (!b->tamu_dilihat)
                b->tamu_lama = terpasang || terikat;
            b->tamu_dilihat = TRUE;
            b->tamu_terpasang = terpasang;
            if (terpasang)
                mulai_tahan(b, sifat);
            if (!b->tanya && (terpasang || !baru_ditolak(b)))
                b->kabar(BTHID_HAMPIR, b->nama_tamu, b->user);
            if (terpasang && !b->tamu_timer)
                tamu_tunggu(b, b->tamu_lama ? TUNGGU_KEMBALI : TUNGGU_BARU);
        }
    }
    g_clear_pointer(&sifat, g_variant_unref);
}

static void tamu_datang(Bthid *b, const char *path)
{
    if (g_strcmp0(b->tamu, path) != 0) {
        tamu_pergi(b);
        b->tamu = g_strdup(path);
        b->tamu_sejak = g_get_monotonic_time();
        b->tamu_dilihat = b->tamu_terpasang = b->tamu_ditahan = b->tamu_lama = FALSE;
    }
    sifatnya(b, path, tamu_dapat);
}

/* iPad yang masih menyimpan kunci lama, padahal laptop ini sudah menghapusnya, menyambung
 * lalu pergi lagi seketika tanpa pernah meminta dipasangkan, berulang-ulang. */
static gboolean kunci_lama(Bthid *b)
{
    gint64 kini = g_get_monotonic_time();
    if (b->tamu_terpasang || !b->tamu_sejak || kini - b->tamu_sejak > 3 * G_USEC_PER_SEC)
        return FALSE;
    gboolean lagi = baru_ditolak(b);
    b->ditolak_sejak = kini;
    return lagi;
}

static void tersambung(Bthid *b, const char *perangkat)
{
    if (g_strcmp0(b->perangkat, perangkat) == 0)
        return;
    tamu_pergi(b);
    g_free(b->perangkat);
    b->perangkat = g_strdup(perangkat);
    if (b == istirahat) {               /* baru selesai berlangganan ketika kendalinya sudah dimatikan */
        putuskan(b, perangkat);
        return;
    }
    iklankan(b, FALSE);
    if (b->ganda_nanti)
        ganda_tunggu(b);
    sifatnya(b, perangkat, perangkat_dapat);
}

static void terputus(Bthid *b)
{
    if (b->ganda_timer) {
        g_source_remove(b->ganda_timer);
        b->ganda_timer = 0;
    }
    b->ganda_lupa = FALSE;
    lepas(b);
    g_clear_pointer(&b->perangkat, g_free);
    if (b == istirahat)
        return;
    b->kabar(BTHID_MULAI, "", b->user);
    iklankan(b, TRUE);
}

static void menyambung(Bthid *b, const char *path)
{
    if (b->perangkat)
        return;
    if (b == istirahat) {
        if (g_hash_table_contains(b->pelanggan, path))
            putuskan(b, path);          /* menyambung tepat ketika iklannya sedang dicabut */
        return;
    }
    if (g_hash_table_contains(b->pelanggan, path))
        tersambung(b, path);
    else if (b->iklan)
        tamu_datang(b, path);
}

/* Perangkat yang belum dikenal dikabarkan sebagai objek baru yang sudah tersambung. */
static void bluez_bertambah(GDBusConnection *c, const char *pengirim, const char *path, const char *iface,
                            const char *sinyal, GVariant *p, gpointer data)
{
    const char *objek;
    GVariant *isi;
    gboolean ada = FALSE;
    if (!g_variant_is_of_type(p, G_VARIANT_TYPE("(oa{sa{sv}})")))
        return;
    g_variant_get(p, "(&o@a{sa{sv}})", &objek, &isi);
    GVariant *sifat = g_variant_lookup_value(isi, "org.bluez.Device1", G_VARIANT_TYPE_VARDICT);
    if (sifat && g_variant_lookup(sifat, "Connected", "b", &ada) && ada)
        menyambung(data, objek);
    g_clear_pointer(&sifat, g_variant_unref);
    g_variant_unref(isi);
}

static void bluez_berubah(GDBusConnection *c, const char *pengirim, const char *path, const char *iface,
                          const char *sinyal, GVariant *p, gpointer data)
{
    Bthid *b = data;
    GVariant *sifat = g_variant_get_child_value(p, 1);
    gboolean ada;
    if (g_strcmp0(path, b->adaptor) == 0) {
        if (g_variant_lookup(sifat, "Powered", "b", &ada) && !ada)
            gagal(b, "mati", NULL);
    } else if (g_variant_lookup(sifat, "Connected", "b", &ada)) {
        if (ada) {
            menyambung(b, path);
        } else if (g_strcmp0(b->perangkat, path) == 0) {
            terputus(b);
        } else if (g_strcmp0(b->tamu, path) == 0) {
            gboolean lupa = kunci_lama(b);
            tamu_pergi(b);              /* pemasangannya tidak jadi */
            if (!b->tanya)
                b->kabar(lupa ? BTHID_LUPA : BTHID_MENUNGGU, lupa ? "iPad" : NAMA_IKLAN, b->user);
        }
    } else if (g_variant_lookup(sifat, "Paired", "b", &ada) && ada && g_strcmp0(b->tamu, path) == 0) {
        tamu_datang(b, path);
    }
    g_variant_unref(sifat);
}

static const char *path_laporan(int laporan)
{
    for (guint n = 0; n < G_N_ELEMENTS(karakteristik); n++)
        if (karakteristik[n].laporan == laporan)
            return karakteristik[n].path;
    return NULL;
}

void bthid_kirim(Bthid *b, int laporan, const guint8 *isi)
{
    if (!b->perangkat)
        return;
    GVariantBuilder sifat;
    g_variant_builder_init(&sifat, G_VARIANT_TYPE_VARDICT);
    g_variant_builder_add(&sifat, "{sv}", "Value",
                          g_variant_new_fixed_array(G_VARIANT_TYPE_BYTE, isi, bthid_ukuran[laporan], 1));
    g_dbus_connection_emit_signal(b->bus, BLUEZ, path_laporan(laporan), "org.freedesktop.DBus.Properties", "PropertiesChanged",
                                  g_variant_new("(sa{sv}as)", "org.bluez.GattCharacteristic1", &sifat, NULL), NULL);
}

/* ---------- yang ditanyakan BlueZ ---------- */

static GVariant *nilai_unsur(const Unsur *u, GVariant *opsi)
{
    static const guint8 nol[BTHID_MAKS];
    const guint8 *d = u->nilai;
    gsize n = u->n;
    guint16 mulai = 0;
    if (u->laporan) {
        d = nol;
        n = bthid_ukuran[u->laporan];
    } else if (!n) {
        d = bthid_peta;
        n = bthid_peta_n;
    }
    g_variant_lookup(opsi, "offset", "q", &mulai);
    mulai = (guint16) MIN(mulai, n);
    return g_variant_new_fixed_array(G_VARIANT_TYPE_BYTE, d + mulai, n - mulai, 1);
}

static void sifat_unsur(GVariantBuilder *b, const Unsur *u, const char *iface, const char *induk)
{
    GVariantBuilder sifat, i;
    g_variant_builder_init(&sifat, G_VARIANT_TYPE_VARDICT);
    g_variant_builder_add(&sifat, "{sv}", "UUID", g_variant_new_string(u->uuid));
    g_variant_builder_add(&sifat, "{sv}", induk, g_variant_new_object_path(u->induk));
    g_variant_builder_add(&sifat, "{sv}", "Flags",
                          g_variant_new_strv(u->flags, u->flags[3] ? 4 : u->flags[2] ? 3 : u->flags[1] ? 2 : 1));
    if (u->laporan)
        g_variant_builder_add(&sifat, "{sv}", "NotifyAcquired", g_variant_new_boolean(FALSE));
    g_variant_builder_init(&i, G_VARIANT_TYPE("a{sa{sv}}"));
    g_variant_builder_add(&i, "{sa{sv}}", iface, &sifat);
    g_variant_builder_add(b, "{oa{sa{sv}}}", u->path, &i);
}

static GVariant *daftar_unsur(void)
{
    GVariantBuilder b;
    g_variant_builder_init(&b, G_VARIANT_TYPE("a{oa{sa{sv}}}"));
    for (guint n = 0; n < G_N_ELEMENTS(layanan); n++) {
        GVariantBuilder sifat, i;
        g_variant_builder_init(&sifat, G_VARIANT_TYPE_VARDICT);
        g_variant_builder_add(&sifat, "{sv}", "UUID", g_variant_new_string(layanan[n][1]));
        g_variant_builder_add(&sifat, "{sv}", "Primary", g_variant_new_boolean(TRUE));
        g_variant_builder_init(&i, G_VARIANT_TYPE("a{sa{sv}}"));
        g_variant_builder_add(&i, "{sa{sv}}", "org.bluez.GattService1", &sifat);
        g_variant_builder_add(&b, "{oa{sa{sv}}}", layanan[n][0], &i);
    }
    for (guint n = 0; n < G_N_ELEMENTS(karakteristik); n++)
        sifat_unsur(&b, &karakteristik[n], "org.bluez.GattCharacteristic1", "Service");
    for (guint n = 0; n < G_N_ELEMENTS(deskriptor); n++)
        sifat_unsur(&b, &deskriptor[n], "org.bluez.GattDescriptor1", "Characteristic");
    return g_variant_new("(a{oa{sa{sv}}})", &b);
}

static const Unsur *cari_unsur(const char *path)
{
    for (guint n = 0; n < G_N_ELEMENTS(karakteristik); n++)
        if (g_str_equal(karakteristik[n].path, path))
            return &karakteristik[n];
    for (guint n = 0; n < G_N_ELEMENTS(deskriptor); n++)
        if (g_str_equal(deskriptor[n].path, path))
            return &deskriptor[n];
    return NULL;
}

/* BlueZ sebelum 5.85 mencatat langganan pada alamat iPad saat itu. Begitu dipasangkan, kernel
 * masih memberi alamat sementaranya selama 200 ms, dan langganan itu dihapus ketika iPad kembali
 * dengan alamat lain: tersambung, tetapi mouse dan keyboardnya diam. iPad berlangganan sesudah
 * selesai membaca, jadi bacaan pertamanya dijawab belakangan. */
#define TAHAN_JAWABAN 500

static gboolean jawab_ditahan(gpointer inv)
{
    g_dbus_method_invocation_return_value(inv, g_object_get_data(G_OBJECT(inv), "jawaban"));
    return G_SOURCE_REMOVE;
}

static void unsur_panggil(GDBusConnection *c, const char *pengirim, const char *path, const char *iface,
                          const char *metode, GVariant *p, GDBusMethodInvocation *inv, gpointer data)
{
    Bthid *b = data;
    const Unsur *u = cari_unsur(path);
    if (g_str_equal(metode, "GetManagedObjects")) {
        g_dbus_method_invocation_return_value(inv, daftar_unsur());
    } else if (g_str_equal(metode, "ReadValue") && u) {
        GVariant *opsi = g_variant_get_child_value(p, 0), *jawaban = g_variant_new("(@ay)", nilai_unsur(u, opsi));
        g_variant_unref(opsi);
        if (b->kuno && b->tamu && !b->tamu_lama && !b->tamu_ditahan && g_str_equal(u->flags[0], "encrypt-read")) {
            b->tamu_ditahan = TRUE;
            g_object_set_data_full(G_OBJECT(inv), "jawaban", g_variant_ref_sink(jawaban), (GDestroyNotify) g_variant_unref);
            g_timeout_add(TAHAN_JAWABAN, jawab_ditahan, inv);
        } else {
            g_dbus_method_invocation_return_value(inv, jawaban);
        }
        if (b->tamu_timer)
            tamu_tunggu(b, TUNGGU_BACA);
    } else if (g_str_equal(metode, "AcquireNotify") && u) {
        /* Hanya di sini BlueZ menyebut siapa yang berlangganan. Soketnya sendiri ditolak:
         * sesudah perangkatnya pergi lalu kembali, soket itu tidak selalu dibuka lagi. */
        GVariant *opsi = g_variant_get_child_value(p, 0);
        const char *perangkat = NULL;
        g_dbus_method_invocation_return_dbus_error(inv, "org.bluez.Error.NotSupported", "NotSupported");
        if (u->laporan && g_variant_lookup(opsi, "device", "&o", &perangkat)) {
            guint bit = 1u << u->laporan;
            gboolean lagi = b->langganan & bit && g_hash_table_contains(b->pelanggan, perangkat);
            g_hash_table_add(b->pelanggan, g_strdup(perangkat));
            b->langganan |= bit;
            tersambung(b, perangkat);
            if (b->ganda_lupa) {        /* ternyata hanya lambat */
                b->ganda_lupa = FALSE;
                sifatnya(b, perangkat, perangkat_dapat);
            }
            /* Dipasangkan ulang: BlueZ masih menyimpan langganannya yang lama dan mengirim tiap
             * laporan dua kali, sampai layanannya dipasang ulang. */
            if (lagi)
                ganda_tunggu(b);
        }
        g_variant_unref(opsi);
    } else {
        g_dbus_method_invocation_return_value(inv, NULL);       /* tulisan ke lampu dan mode tidak dipakai */
        if (g_str_equal(metode, "StopNotify") && u && u->laporan && b->langganan) {
            b->langganan &= ~(1u << u->laporan);
            if (!b->langganan) {
                g_hash_table_remove_all(b->pelanggan);
                if (b->perangkat)
                    terputus(b);
            }
        }
    }
}

static GVariant *iklan_sifat(GDBusConnection *c, const char *pengirim, const char *path, const char *iface,
                             const char *sifat, GError **e, gpointer data)
{
    static const char *const uuid[] = { UUID("1812"), NULL };
    if (g_str_equal(sifat, "Type"))
        return g_variant_new_string("peripheral");
    if (g_str_equal(sifat, "ServiceUUIDs"))
        return g_variant_new_strv(uuid, 1);
    if (g_str_equal(sifat, "LocalName"))
        return g_variant_new_string(NAMA_IKLAN);
    if (g_str_equal(sifat, "Appearance"))
        return g_variant_new_uint16(0x03C1);        /* keyboard */
    if (g_str_equal(sifat, "Discoverable"))
        return g_variant_new_boolean(TRUE);
    /* Milidetik. Yang jarang memakai selang anjuran Apple. */
    gboolean min = g_str_equal(sifat, "MinInterval");
    Bthid *b = data;
    return g_variant_new_uint32(b->iklan_jarang ? (min ? 153 : 212) : (min ? 30 : 60));
}

/* ---------- pemasangan ---------- */

void bthid_jawab(Bthid *b, gboolean cocok)
{
    GDBusMethodInvocation *inv = g_steal_pointer(&b->tanya);
    if (!inv)
        return;
    if (cocok)
        g_dbus_method_invocation_return_value(inv, NULL);
    else
        g_dbus_method_invocation_return_dbus_error(inv, "org.bluez.Error.Rejected", _("Ditolak pengguna"));
    if (b->perangkat && b->nama)
        b->kabar(BTHID_TERSAMBUNG, b->nama, b->user);
    else if (b->nama_tamu && cocok)
        b->kabar(BTHID_HAMPIR, b->nama_tamu, b->user);
    else
        b->kabar(cocok ? BTHID_MULAI : BTHID_MENUNGGU, cocok ? "" : NAMA_IKLAN, b->user);
}

const char *bthid_nama(void)
{
    return NAMA_IKLAN;
}

const char *bthid_alias(Bthid *b)
{
    return b && b->alias ? b->alias : "";
}

/* Blueman bisa disuruh menyambungkan perangkat pilihan tiap menit. Bagi iPad itu berarti
 * dipanggil sebagai pengeras suara, ditolak, lalu dipanggil lagi: Bluetooth laptop tampak
 * mati-nyala begitu kendalinya selesai, dan radionya terus sibuk. */
gboolean bthid_diusik(Bthid *b, gboolean hentikan)
{
    GSettingsSchemaSource *sumber = g_settings_schema_source_get_default();
    GSettingsSchema *skema = b && b->perangkat && sumber
        ? g_settings_schema_source_lookup(sumber, "org.blueman.plugins.autoconnect", TRUE) : NULL;
    gboolean ada = FALSE;
    if (!skema)
        return FALSE;
    GSettings *s = g_settings_new_full(skema, NULL, NULL);
    GVariant *v = g_settings_schema_has_key(skema, "services") ? g_settings_get_value(s, "services") : NULL;
    if (v && g_variant_is_of_type(v, G_VARIANT_TYPE("a(ss)"))) {
        GVariantBuilder sisa;
        GVariantIter i;
        const char *siapa, *layanan, *akhir = strrchr(b->perangkat, '/');
        char *alamat = g_strdelimit(g_strdup(g_str_has_prefix(akhir, "/dev_") ? akhir + 5 : ""), "_", ':');
        g_variant_builder_init(&sisa, G_VARIANT_TYPE("a(ss)"));
        g_variant_iter_init(&i, v);
        while (g_variant_iter_next(&i, "(&s&s)", &siapa, &layanan)) {
            /* Blueman 2.4 pernah mencatat jalur D-Bus-nya, bukan alamatnya. */
            if (g_ascii_strcasecmp(siapa, alamat) == 0 || g_str_equal(siapa, b->perangkat))
                ada = TRUE;
            else
                g_variant_builder_add(&sisa, "(ss)", siapa, layanan);
        }
        GVariant *baru = g_variant_ref_sink(g_variant_builder_end(&sisa));
        if (ada && hentikan)
            ada = !g_settings_set_value(s, "services", baru);
        g_variant_unref(baru);
        g_free(alamat);
    }
    g_clear_pointer(&v, g_variant_unref);
    g_object_unref(s);
    g_settings_schema_unref(skema);
    return ada;
}

static void agen_panggil(GDBusConnection *c, const char *pengirim, const char *path, const char *iface,
                         const char *metode, GVariant *p, GDBusMethodInvocation *inv, gpointer data)
{
    Bthid *b = data;
    char kode[8] = "";
    guint32 angka = 0;
    b->tamu_sejak = b->ditolak_sejak = 0;       /* jadi memasangkan */
    if (g_str_equal(metode, "RequestConfirmation") || g_str_equal(metode, "RequestAuthorization")) {
        bthid_jawab(b, FALSE);          /* pertanyaan lama kalah oleh yang baru */
        if (g_str_equal(metode, "RequestConfirmation")) {
            g_variant_get(p, "(&ou)", NULL, &angka);
            g_snprintf(kode, sizeof kode, "%06u", angka % 1000000);
        }
        b->tanya = inv;
        b->kabar(BTHID_KODE, kode, b->user);
    } else if (g_str_equal(metode, "DisplayPasskey")) {
        g_variant_get(p, "(&ouq)", NULL, &angka, NULL);
        g_snprintf(kode, sizeof kode, "%06u", angka % 1000000);
        g_dbus_method_invocation_return_value(inv, NULL);
        b->kabar(BTHID_KETIK, kode, b->user);
    } else if (g_str_equal(metode, "Cancel") || g_str_equal(metode, "Release")) {
        g_dbus_method_invocation_return_value(inv, NULL);
        if (b->tanya)
            bthid_jawab(b, FALSE);
        else if (!b->perangkat)
            b->kabar(BTHID_MENUNGGU, NAMA_IKLAN, b->user);
    } else {
        /* Layanan lain (suara, telepon) dan pemasangan cara lama tidak dilayani. */
        g_dbus_method_invocation_return_dbus_error(inv, "org.bluez.Error.Rejected", "Rejected");
    }
}

/* ---------- memulai ---------- */

static void layanan_siap(Bthid *b, GVariant *v, GError *e)
{
    if (e) {
        gagal(b, "ditolak", e);
        return;
    }
    b->terpasang = TRUE;
    if (!b->perangkat)          /* yang sedang diputuskan diiklankan begitu ia pergi */
        iklankan(b, TRUE);
}

static void agen_utama(Bthid *b, GVariant *v, GError *e)
{
    /* Agen lain yang sudah utama tidak apa-apa; pemasangannya lalu dijawab di sana. */
    if (b->terpasang)
        layanan_siap(b, NULL, NULL);
    else
        panggil(b, b->adaptor, "org.bluez.GattManager1", "RegisterApplication", g_variant_new("(oa{sv})", AKAR, NULL),
                layanan_siap);
}

static void agen_siap(Bthid *b, GVariant *v, GError *e)
{
    panggil(b, "/org/bluez", "org.bluez.AgentManager1", "RequestDefaultAgent", g_variant_new("(o)", AKAR "/agen"),
            agen_utama);
}

static void menyala(Bthid *b, GVariant *v, GError *e)
{
    if (e) {
        gagal(b, "mati", e);
        return;
    }
    panggil(b, "/org/bluez", "org.bluez.AgentManager1", "RegisterAgent",
            g_variant_new("(os)", AKAR "/agen", "DisplayYesNo"), agen_siap);
}

/* Adaptor pertama yang bisa beriklan sebagai perangkat BLE, dan sifat-sifatnya. */
static char *pilih_adaptor(GVariant *objek, GVariant **sifat)
{
    char *hasil = NULL;
    GVariantIter i;
    GVariant *semua = g_variant_get_child_value(objek, 0), *isi;
    const char *path;
    g_variant_iter_init(&i, semua);
    while (g_variant_iter_next(&i, "{&o@a{sa{sv}}}", &path, &isi)) {
        GVariant *a = g_variant_lookup_value(isi, "org.bluez.Adapter1", G_VARIANT_TYPE_VARDICT);
        GVariant *g = g_variant_lookup_value(isi, "org.bluez.GattManager1", NULL);
        GVariant *k = g_variant_lookup_value(isi, "org.bluez.LEAdvertisingManager1", NULL);
        if (a && g && k && !hasil) {
            const char **peran = NULL;
            /* BlueZ lama tidak menyebut perannya. */
            if (!g_variant_lookup(a, "Roles", "^a&s", &peran) || g_strv_contains(peran, "peripheral")) {
                hasil = g_strdup(path);
                if (sifat)
                    *sifat = g_variant_ref(a);
            }
            g_free(peran);
        }
        g_clear_pointer(&a, g_variant_unref);
        g_clear_pointer(&g, g_variant_unref);
        g_clear_pointer(&k, g_variant_unref);
        g_variant_unref(isi);
    }
    g_variant_unref(semua);
    return hasil;
}

static void objek_dapat(Bthid *b, GVariant *v, GError *e)
{
    gboolean nyala = FALSE;
    GVariant *sifat = NULL;
    const char *model;
    guint versi;
    b->adaptor = v ? pilih_adaptor(v, &sifat) : NULL;
    if (!b->adaptor) {
        gagal(b, "tidak-ada", e);
        return;
    }
    g_variant_lookup(sifat, "Powered", "b", &nyala);
    g_variant_lookup(sifat, "Alias", "s", &b->alias);
    baca_alamat(sifat, &b->ini);
    /* Di sini BlueZ menyebut versinya, 5.72 sebagai 0548. */
    if (g_variant_lookup(sifat, "Modalias", "&s", &model) && sscanf(model, "usb:v1D6Bp0246d%4x", &versi) == 1)
        b->kuno = versi < 0x0555;
    g_variant_unref(sifat);
    if (nyala)
        menyala(b, NULL, NULL);
    else
        panggil(b, b->adaptor, "org.freedesktop.DBus.Properties", "Set",
                g_variant_new("(ssv)", "org.bluez.Adapter1", "Powered", g_variant_new_boolean(TRUE)), menyala);
}

static GDBusConnection *buka_bus(GError **e)
{
    char *alamat = g_dbus_address_get_for_bus_sync(G_BUS_TYPE_SYSTEM, NULL, e);
    if (!alamat)
        return NULL;
    GDBusConnection *c = g_dbus_connection_new_for_address_sync(
        alamat, G_DBUS_CONNECTION_FLAGS_AUTHENTICATION_CLIENT | G_DBUS_CONNECTION_FLAGS_MESSAGE_BUS_CONNECTION, NULL, NULL, e);
    g_free(alamat);
    return c;
}

gboolean bthid_ada(void)
{
    GDBusConnection *c = buka_bus(NULL);
    if (!c)
        return FALSE;
    GVariant *v = g_dbus_connection_call_sync(c, BLUEZ, "/", "org.freedesktop.DBus.ObjectManager", "GetManagedObjects", NULL,
                                              NULL, G_DBUS_CALL_FLAGS_NO_AUTO_START, 1500, NULL, NULL);
    char *a = v ? pilih_adaptor(v, NULL) : NULL;
    gboolean ada = a != NULL;
    g_free(a);
    g_clear_pointer(&v, g_variant_unref);
    g_dbus_connection_close_sync(c, NULL, NULL);
    g_object_unref(c);
    return ada;
}

static void bluez_hilang(GDBusConnection *c, const char *nama, gpointer data)
{
    gagal(data, "berhenti", NULL);
}

static void daftarkan(Bthid *b, const char *path, const char *iface, const GDBusInterfaceVTable *vt)
{
    guint id = g_dbus_connection_register_object(b->bus, path, g_dbus_node_info_lookup_interface(b->info, iface), vt, b,
                                                 NULL, NULL);
    g_array_append_val(b->terdaftar, id);
}

static gboolean tanpa_bus(gpointer data)
{
    Bthid *b = data;
    b->tunda = 0;
    gagal(b, "tidak-ada", NULL);
    return G_SOURCE_REMOVE;
}

Bthid *bthid_new(BthidKabar kabar, gpointer user)
{
    static const GDBusInterfaceVTable unsur = { unsur_panggil, NULL, NULL, { 0 } };
    static const GDBusInterfaceVTable agen = { agen_panggil, NULL, NULL, { 0 } };
    static const GDBusInterfaceVTable iklan = { unsur_panggil, iklan_sifat, NULL, { 0 } };
    Bthid *b = istirahat;
    if (b && b->rusak) {
        bthid_habis();
    } else if (b) {
        istirahat = NULL;
        g_source_remove(b->istirahat_timer);
        b->istirahat_timer = 0;
        b->kabar = kabar;
        b->user = user;
        menyala(b, NULL, NULL);
        return b;
    }
    b = g_new0(Bthid, 1);
    b->kabar = kabar;
    b->user = user;
    b->tahan = -1;
    b->batal = g_cancellable_new();
    b->pelanggan = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, NULL);
    b->bus = buka_bus(NULL);
    if (!b->bus) {
        b->tunda = g_idle_add(tanpa_bus, b);
        return b;
    }
    b->terdaftar = g_array_new(FALSE, FALSE, sizeof(guint));
    b->info = g_dbus_node_info_new_for_xml(antarmuka, NULL);
    daftarkan(b, AKAR, "org.freedesktop.DBus.ObjectManager", &unsur);
    for (guint i = 0; i < G_N_ELEMENTS(karakteristik); i++)
        daftarkan(b, karakteristik[i].path, "org.bluez.GattCharacteristic1", &unsur);
    for (guint i = 0; i < G_N_ELEMENTS(deskriptor); i++)
        daftarkan(b, deskriptor[i].path, "org.bluez.GattDescriptor1", &unsur);
    daftarkan(b, AKAR "/iklan", "org.bluez.LEAdvertisement1", &iklan);
    daftarkan(b, AKAR "/agen", "org.bluez.Agent1", &agen);
    b->pengawas = g_bus_watch_name_on_connection(b->bus, BLUEZ, G_BUS_NAME_WATCHER_FLAGS_NONE, NULL, bluez_hilang, b, NULL);
    static const char *const dipantau[] = { "org.bluez.Device1", "org.bluez.Adapter1" };
    for (guint i = 0; i < G_N_ELEMENTS(dipantau); i++)
        b->pantau[i] = g_dbus_connection_signal_subscribe(b->bus, BLUEZ, "org.freedesktop.DBus.Properties", "PropertiesChanged",
                                                          NULL, dipantau[i], G_DBUS_SIGNAL_FLAGS_NONE, bluez_berubah, b, NULL);
    b->pantau[2] = g_dbus_connection_signal_subscribe(b->bus, BLUEZ, "org.freedesktop.DBus.ObjectManager", "InterfacesAdded",
                                                      NULL, NULL, G_DBUS_SIGNAL_FLAGS_NONE, bluez_bertambah, b, NULL);
    panggil(b, "/", "org.freedesktop.DBus.ObjectManager", "GetManagedObjects", NULL, objek_dapat);
    return b;
}

/* Yang sedang tersambung sebagai iPad, sudah memakai mouse dan keyboardnya atau belum. */
static const char *penyambung(Bthid *b)
{
    return b->perangkat ? b->perangkat : b->nama_tamu ? b->tamu : NULL;
}

static void abaikan(BthidKeadaan keadaan, const char *teks, gpointer user)
{
}

void bthid_istirahat(Bthid *b)
{
    if (!b)
        return;
    if (!b->terpasang || b->rusak || !b->langganan) {
        bthid_free(b);
        return;
    }
    b->kabar = abaikan;
    bthid_jawab(b, FALSE);
    if (penyambung(b))
        putuskan(b, penyambung(b));
    tamu_pergi(b);
    iklankan(b, FALSE);
    /* Pemasangan perangkat lain kembali diurus desktop. */
    panggil(b, "/org/bluez", "org.bluez.AgentManager1", "UnregisterAgent", g_variant_new("(o)", AKAR "/agen"), NULL);
    istirahat = b;
    b->istirahat_timer = g_timeout_add_seconds(ISTIRAHAT, istirahat_habis, NULL);
}

void bthid_habis(void)
{
    Bthid *b = g_steal_pointer(&istirahat);
    if (!b)
        return;
    if (b->istirahat_timer)
        g_source_remove(b->istirahat_timer);
    if (b->perangkat && !b->rusak) {
        /* BlueZ baru menjawab sesudah iPad terputus, sekitar dua detik. */
        GVariant *v = g_dbus_connection_call_sync(b->bus, BLUEZ, b->perangkat, "org.bluez.Device1", "Disconnect", NULL, NULL,
                                                  G_DBUS_CALL_FLAGS_NO_AUTO_START, 3000, NULL, NULL);
        g_clear_pointer(&v, g_variant_unref);
        g_clear_pointer(&b->perangkat, g_free);
    }
    bthid_free(b);
}

void bthid_free(Bthid *b)
{
    if (!b)
        return;
    g_cancellable_cancel(b->batal);
    if (b->tunda)
        g_source_remove(b->tunda);
    if (b->iklan_timer)
        g_source_remove(b->iklan_timer);
    if (b->ganda_timer)
        g_source_remove(b->ganda_timer);
    if (b->pengawas)
        g_bus_unwatch_name(b->pengawas);
    if (b->tanya)
        g_dbus_method_invocation_return_dbus_error(g_steal_pointer(&b->tanya), "org.bluez.Error.Canceled", "Canceled");
    if (b->bus) {
        for (guint i = 0; i < G_N_ELEMENTS(b->pantau); i++)
            g_dbus_connection_signal_unsubscribe(b->bus, b->pantau[i]);
        for (guint i = 0; i < b->terdaftar->len; i++)
            g_dbus_connection_unregister_object(b->bus, g_array_index(b->terdaftar, guint, i));
        g_array_free(b->terdaftar, TRUE);
        if (penyambung(b))
            g_dbus_connection_call(b->bus, BLUEZ, penyambung(b), "org.bluez.Device1", "Disconnect", NULL, NULL,
                                   G_DBUS_CALL_FLAGS_NO_AUTO_START, -1, NULL, NULL, NULL);
        g_dbus_connection_flush_sync(b->bus, NULL, NULL);
        g_dbus_connection_close_sync(b->bus, NULL, NULL);
        g_object_unref(b->bus);
        g_dbus_node_info_unref(b->info);
    }
    tamu_pergi(b);
    g_object_unref(b->batal);
    g_hash_table_unref(b->pelanggan);
    g_free(b->perangkat);
    g_free(b->nama);
    g_free(b->adaptor);
    g_free(b->alias);
    g_free(b);
}
