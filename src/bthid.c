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

struct _Bthid {
    BthidKabar kabar;
    gpointer user;
    GDBusConnection *bus;
    GDBusNodeInfo *info;
    GCancellable *batal;
    guint pengawas, tunda;          /* bluetoothd berhenti; bus sistem tidak ada */
    guint pantau[2];                /* perangkat dan adaptor berubah */
    GArray *terdaftar;              /* objek D-Bus */
    char *adaptor, *alias;
    gboolean iklan;
    /* BlueZ mengingat langganan perangkat yang sudah dipasangkan walau sambungannya putus,
     * jadi perangkat yang kembali langsung menerima laporan lagi tanpa berlangganan ulang. */
    GHashTable *pelanggan;
    guint langganan;                /* bit nomor laporan */
    char *perangkat, *nama;         /* iPad yang sedang tersambung */
    char *tamu, *nama_tamu;         /* sudah menyambung, belum berlangganan laporannya */
    guint tamu_timer;
    gboolean diumumkan_ulang;
    GDBusMethodInvocation *tanya;   /* pemasangan yang menunggu jawaban pengguna */
};

static void gagal(Bthid *b, const char *sebab, const GError *e)
{
    if (e)
        g_printerr("Bluetooth: %s\n", e->message);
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

/* ---------- iklan dan sambungan ---------- */

static void iklan_siap(Bthid *b, GVariant *v, GError *e)
{
    if (e)
        gagal(b, "ditolak", e);
    else if (!b->perangkat)
        b->kabar(BTHID_MENUNGGU, NAMA_IKLAN, b->user);
}

/* Diiklankan hanya selama belum ada yang tersambung: ketikan untuk satu iPad saja. */
static void iklankan(Bthid *b, gboolean ya)
{
    if (b->iklan == ya)
        return;
    b->iklan = ya;
    if (ya)
        panggil(b, b->adaptor, "org.bluez.LEAdvertisingManager1", "RegisterAdvertisement",
                g_variant_new("(oa{sv})", AKAR "/iklan", NULL), iklan_siap);
    else
        panggil(b, b->adaptor, "org.bluez.LEAdvertisingManager1", "UnregisterAdvertisement",
                g_variant_new("(o)", AKAR "/iklan"), NULL);
}

static void nama_dapat(Bthid *b, GVariant *v, GError *e)
{
    GVariant *isi = NULL;
    if (v && g_variant_is_of_type(v, G_VARIANT_TYPE("(v)")))
        g_variant_get(v, "(v)", &isi);
    g_free(b->nama);
    b->nama = g_strdup(isi && g_variant_is_of_type(isi, G_VARIANT_TYPE_STRING) ? g_variant_get_string(isi, NULL) : "iPad");
    g_clear_pointer(&isi, g_variant_unref);
    if (b->perangkat && !b->tanya)
        b->kabar(BTHID_TERSAMBUNG, b->nama, b->user);
}

/* ---------- menyambung tanpa memakainya ---------- */

/* iPad yang sudah pernah dipasangkan mengingat susunan layanan yang lama. Kalau karena itu
 * ia tidak berlangganan lagi, mouse dan keyboardnya tersambung tetapi tidak bergerak.
 * Layanannya lalu dipasang ulang, dan BlueZ mengabarkan perubahannya ke iPad. */
#define TUNGGU_LANGGANAN 6      /* detik */

static void tamu_pergi(Bthid *b)
{
    if (b->tamu_timer)
        g_source_remove(b->tamu_timer);
    b->tamu_timer = 0;
    b->diumumkan_ulang = FALSE;
    g_clear_pointer(&b->tamu, g_free);
    g_clear_pointer(&b->nama_tamu, g_free);
}

static void pasang_lagi(Bthid *b, GVariant *v, GError *e)
{
    panggil(b, b->adaptor, "org.bluez.GattManager1", "RegisterApplication", g_variant_new("(oa{sv})", AKAR, NULL), NULL);
}

static gboolean tamu_dicek(gpointer data)
{
    Bthid *b = data;
    if (!b->diumumkan_ulang) {
        b->diumumkan_ulang = TRUE;
        panggil(b, b->adaptor, "org.bluez.GattManager1", "UnregisterApplication", g_variant_new("(o)", AKAR), pasang_lagi);
        return G_SOURCE_CONTINUE;
    }
    b->tamu_timer = 0;
    b->kabar(BTHID_LUPA, b->nama_tamu, b->user);
    return G_SOURCE_REMOVE;
}

static void tamu_dapat(Bthid *b, GVariant *v, GError *e)
{
    GVariant *sifat = v ? g_variant_get_child_value(v, 0) : NULL;
    const char *nama = NULL, *jenis = "";
    gboolean terpasang = FALSE, ada = FALSE;
    if (sifat && b->tamu && !b->perangkat) {
        g_variant_lookup(sifat, "Alias", "&s", &nama);
        g_variant_lookup(sifat, "Icon", "&s", &jenis);
        g_variant_lookup(sifat, "Paired", "b", &terpasang);
        g_variant_lookup(sifat, "Connected", "b", &ada);
        if (!ada || g_str_has_prefix(jenis, "audio-") || g_str_has_prefix(jenis, "input-")) {
            tamu_pergi(b);              /* headset, mouse, dan sejenisnya milik laptop ini */
        } else {
            g_free(b->nama_tamu);
            b->nama_tamu = g_strdup(nama && *nama ? nama : "iPad");
            if (!b->tanya)
                b->kabar(BTHID_HAMPIR, b->nama_tamu, b->user);
            if (terpasang && !b->tamu_timer)
                b->tamu_timer = g_timeout_add_seconds(TUNGGU_LANGGANAN, tamu_dicek, b);
        }
    }
    g_clear_pointer(&sifat, g_variant_unref);
}

static void tamu_datang(Bthid *b, const char *path)
{
    if (g_strcmp0(b->tamu, path) != 0) {
        tamu_pergi(b);
        b->tamu = g_strdup(path);
    }
    panggil(b, path, "org.freedesktop.DBus.Properties", "GetAll", g_variant_new("(s)", "org.bluez.Device1"), tamu_dapat);
}

static void tersambung(Bthid *b, const char *perangkat)
{
    if (g_strcmp0(b->perangkat, perangkat) == 0)
        return;
    tamu_pergi(b);
    g_free(b->perangkat);
    b->perangkat = g_strdup(perangkat);
    iklankan(b, FALSE);
    panggil(b, perangkat, "org.freedesktop.DBus.Properties", "Get", g_variant_new("(ss)", "org.bluez.Device1", "Alias"),
            nama_dapat);
}

static void terputus(Bthid *b)
{
    g_clear_pointer(&b->perangkat, g_free);
    b->kabar(BTHID_MULAI, "", b->user);
    iklankan(b, TRUE);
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
        if (ada && !b->perangkat && g_hash_table_contains(b->pelanggan, path)) {
            tersambung(b, path);
        } else if (ada && !b->perangkat && b->iklan) {
            tamu_datang(b, path);
        } else if (!ada && g_strcmp0(b->perangkat, path) == 0) {
            terputus(b);
        } else if (!ada && g_strcmp0(b->tamu, path) == 0) {
            tamu_pergi(b);              /* pemasangannya tidak jadi */
            if (!b->tanya)
                b->kabar(BTHID_MENUNGGU, NAMA_IKLAN, b->user);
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

static void unsur_panggil(GDBusConnection *c, const char *pengirim, const char *path, const char *iface,
                          const char *metode, GVariant *p, GDBusMethodInvocation *inv, gpointer data)
{
    Bthid *b = data;
    const Unsur *u = cari_unsur(path);
    if (g_str_equal(metode, "GetManagedObjects")) {
        g_dbus_method_invocation_return_value(inv, daftar_unsur());
    } else if (g_str_equal(metode, "ReadValue") && u) {
        GVariant *opsi = g_variant_get_child_value(p, 0);
        g_dbus_method_invocation_return_value(inv, g_variant_new("(@ay)", nilai_unsur(u, opsi)));
        g_variant_unref(opsi);
    } else if (g_str_equal(metode, "AcquireNotify") && u) {
        /* Hanya di sini BlueZ menyebut siapa yang berlangganan. Soketnya sendiri ditolak:
         * sesudah perangkatnya pergi lalu kembali, soket itu tidak selalu dibuka lagi. */
        GVariant *opsi = g_variant_get_child_value(p, 0);
        const char *perangkat = NULL;
        g_dbus_method_invocation_return_dbus_error(inv, "org.bluez.Error.NotSupported", "NotSupported");
        if (u->laporan && g_variant_lookup(opsi, "device", "&o", &perangkat)) {
            g_hash_table_add(b->pelanggan, g_strdup(perangkat));
            b->langganan |= 1u << u->laporan;
            tersambung(b, perangkat);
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
    return g_variant_new_uint32(g_str_equal(sifat, "MinInterval") ? 30 : 60);   /* milidetik */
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
        g_dbus_method_invocation_return_dbus_error(inv, "org.bluez.Error.Rejected", "Ditolak pengguna");
    if (b->perangkat && b->nama)
        b->kabar(BTHID_TERSAMBUNG, b->nama, b->user);
    else if (b->nama_tamu && cocok)
        b->kabar(BTHID_HAMPIR, b->nama_tamu, b->user);
    else
        b->kabar(cocok ? BTHID_MULAI : BTHID_MENUNGGU, cocok ? "" : NAMA_IKLAN, b->user);
}

const char *bthid_alias(Bthid *b)
{
    return b && b->alias ? b->alias : "";
}

static void agen_panggil(GDBusConnection *c, const char *pengirim, const char *path, const char *iface,
                         const char *metode, GVariant *p, GDBusMethodInvocation *inv, gpointer data)
{
    Bthid *b = data;
    char kode[8] = "";
    guint32 angka = 0;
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
    if (e)
        gagal(b, "ditolak", e);
    else
        iklankan(b, TRUE);
}

static void agen_utama(Bthid *b, GVariant *v, GError *e)
{
    /* Agen lain yang sudah utama tidak apa-apa; pemasangannya lalu dijawab di sana. */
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

/* Adaptor pertama yang bisa beriklan sebagai perangkat BLE. */
static char *pilih_adaptor(GVariant *objek, gboolean *nyala, char **alias)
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
        gboolean on = FALSE;
        if (a && g && k && !hasil) {
            const char **peran = NULL;
            g_variant_lookup(a, "Powered", "b", &on);
            /* BlueZ lama tidak menyebut perannya. */
            if (!g_variant_lookup(a, "Roles", "^a&s", &peran) || g_strv_contains(peran, "peripheral")) {
                hasil = g_strdup(path);
                *nyala = on;
                if (alias)
                    g_variant_lookup(a, "Alias", "s", alias);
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
    b->adaptor = v ? pilih_adaptor(v, &nyala, &b->alias) : NULL;
    if (!b->adaptor)
        gagal(b, "tidak-ada", e);
    else if (nyala)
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
    gboolean nyala = FALSE;
    char *a = v ? pilih_adaptor(v, &nyala, NULL) : NULL;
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
    Bthid *b = g_new0(Bthid, 1);
    b->kabar = kabar;
    b->user = user;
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
    panggil(b, "/", "org.freedesktop.DBus.ObjectManager", "GetManagedObjects", NULL, objek_dapat);
    return b;
}

void bthid_free(Bthid *b)
{
    if (!b)
        return;
    g_cancellable_cancel(b->batal);
    if (b->tunda)
        g_source_remove(b->tunda);
    tamu_pergi(b);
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
        /* Papan ketik layar iPad kembali begitu keyboard ini terputus. */
        if (b->perangkat)
            g_dbus_connection_call(b->bus, BLUEZ, b->perangkat, "org.bluez.Device1", "Disconnect", NULL, NULL,
                                   G_DBUS_CALL_FLAGS_NO_AUTO_START, -1, NULL, NULL, NULL);
        g_dbus_connection_flush_sync(b->bus, NULL, NULL);
        g_dbus_connection_close_sync(b->bus, NULL, NULL);
        g_object_unref(b->bus);
        g_dbus_node_info_unref(b->info);
    }
    g_object_unref(b->batal);
    g_hash_table_unref(b->pelanggan);
    g_free(b->perangkat);
    g_free(b->nama);
    g_free(b->adaptor);
    g_free(b->alias);
    g_free(b);
}
