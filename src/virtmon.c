/* Layar kedua di Wayland: monitor virtual dari Mutter.
 *
 * GNOME dapat membuat monitor yang tidak terhubung ke perangkat keras apa pun
 * lewat org.gnome.Mutter.ScreenCast.RecordVirtual, jalur yang juga dipakai
 * GNOME Remote Desktop. Monitor itu muncul di Pengaturan Tampilan dengan nama
 * Meta-0, jendela bisa diseret ke sana, dan isinya dikirim sebagai node
 * PipeWire. Masukan dikirim balik lewat sesi RemoteDesktop yang sama dengan
 * koordinat relatif terhadap monitor itu.
 *
 * Ini hanya tersedia di Wayland. Di Xorg berkas ini tidak pernah dipakai.
 *
 * SPDX-License-Identifier: MIT
 */
#include <math.h>
#include <stdio.h>

#include "bahasa.h"
#include "tsunagupad.h"

#define MUTTER_RD      "org.gnome.Mutter.RemoteDesktop"
#define MUTTER_RD_PATH "/org/gnome/Mutter/RemoteDesktop"
#define MUTTER_SC      "org.gnome.Mutter.ScreenCast"
#define MUTTER_SC_PATH "/org/gnome/Mutter/ScreenCast"

struct _Virtmon {
    int digerakkan;         /* langkah kecil sebelum gerakan pertama */
    App *app;
    GDBusConnection *bus;
    MutterSesi sesi;
    MutterJaga *jaga;
    guint kursor;           /* cursor-mode Mutter */
    int width, height;
    double want;            /* skala pilihan pengguna; 0 = ikut monitor utama */
    gint64 sebelum;         /* nomor "Meta-" terbesar sebelum monitor ini dibuat; -1 = tidak ada */
    char *konektor;         /* namanya, diketahui sesudah ditempatkan */
    guint watch;            /* langganan sinyal MonitorsChanged */
    /* Terakhir dilihat, lihat lihat_letak: monitor apa saja yang terpasang, letaknya terhadap
     * monitor utama, dan tempatnya di desktop. */
    char *susunan;
    int dx, dy, x, y, w, h;
};

static gboolean is_wayland(void)
{
    return g_strcmp0(g_getenv("XDG_SESSION_TYPE"), "wayland") == 0 ||
           g_getenv("WAYLAND_DISPLAY") != NULL;
}

gboolean virtmon_available(void)
{
    if (!is_wayland())
        return FALSE;       /* layar kedua hanya ada di Wayland */
    GDBusConnection *bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, NULL);
    if (!bus)
        return FALSE;
    GVariant *reply = g_dbus_connection_call_sync(
        bus, MUTTER_SC, MUTTER_SC_PATH, "org.freedesktop.DBus.Properties", "Get",
        g_variant_new("(ss)", MUTTER_SC, "Version"), G_VARIANT_TYPE("(v)"),
        G_DBUS_CALL_FLAGS_NONE, 1500, NULL, NULL);
    gboolean ok = reply != NULL;
    g_clear_pointer(&reply, g_variant_unref);
    g_object_unref(bus);
    return ok;
}

typedef struct {
    GMainLoop *loop;
    const char *pemicu;     /* jalur aliran pemicu, atau NULL */
    guint32 node, node_pemicu;
    guint batas;
} NodeWait;

/* Tiap aliran punya sambungan PipeWire sendiri, jadi urutan kabarnya tidak tentu. */
static void on_stream_added(GDBusConnection *bus, const char *sender, const char *path,
                            const char *iface, const char *signal, GVariant *params,
                            gpointer data)
{
    NodeWait *w = data;
    g_variant_get(params, "(u)", g_strcmp0(path, w->pemicu) ? &w->node : &w->node_pemicu);
    if (w->node && (w->node_pemicu || !w->pemicu))
        g_main_loop_quit(w->loop);
}

static gboolean node_timeout(gpointer data)
{
    NodeWait *w = data;
    w->batas = 0;
    g_main_loop_quit(w->loop);
    return G_SOURCE_REMOVE;
}

static GVariant *mutter_call(GDBusConnection *bus, const char *name, const char *path, const char *iface,
                             const char *method, GVariant *args, const char *reply_type,
                             GError **error)
{
    return g_dbus_connection_call_sync(bus, name, path, iface, method, args,
                                       reply_type ? G_VARIANT_TYPE(reply_type) : NULL,
                                       G_DBUS_CALL_FLAGS_NONE, 5000, NULL, error);
}

static char *mutter_path(GDBusConnection *bus, const char *name, const char *path, const char *iface,
                         const char *method, GVariant *args, GError **error)
{
    char *hasil = NULL;
    GVariant *reply = mutter_call(bus, name, path, iface, method, args, "(o)", error);
    if (reply) {
        g_variant_get(reply, "(o)", &hasil);
        g_variant_unref(reply);
    }
    return hasil;
}

/* Satu sesi untuk gambar dan masukan sekaligus. Tanpa konektor Mutter membuat
 * monitor virtual baru; dengan konektor monitor yang sudah ada yang direkam.
 * pemicu: titik x, y untuk aliran kecil yang dipakai pwcap_picu, atau NULL.
 * Bila gagal, yang sudah terisi tetap harus ditutup pemanggil. */
gboolean mutter_rekam(GDBusConnection *bus, const char *konektor, guint kursor, const int *pemicu, MutterSesi *s, GError **error)
{
    s->rd = mutter_path(bus, MUTTER_RD, MUTTER_RD_PATH, MUTTER_RD, "CreateSession", NULL, error);
    if (!s->rd)
        return FALSE;

    GVariant *reply = mutter_call(bus, MUTTER_RD, s->rd, "org.freedesktop.DBus.Properties", "Get",
                                  g_variant_new("(ss)", MUTTER_RD ".Session", "SessionId"), "(v)", error);
    if (!reply)
        return FALSE;
    GVariant *id = NULL;
    g_variant_get(reply, "(v)", &id);
    GVariantBuilder b;
    g_variant_builder_init(&b, G_VARIANT_TYPE_VARDICT);
    g_variant_builder_add(&b, "{sv}", "remote-desktop-session-id", id);
    g_variant_unref(id);
    g_variant_unref(reply);
    char *sc = mutter_path(bus, MUTTER_SC, MUTTER_SC_PATH, MUTTER_SC, "CreateSession",
                           g_variant_new("(a{sv})", &b), error);
    if (!sc)
        return FALSE;

    g_autofree char *petak = pemicu ? mutter_path(bus, MUTTER_SC, sc, MUTTER_SC ".Session", "RecordArea",
        g_variant_new("(iiii@a{sv})", pemicu[0], pemicu[1], 16, 16, g_variant_new_array(G_VARIANT_TYPE("{sv}"), NULL, 0)), NULL) : NULL;
    g_variant_builder_init(&b, G_VARIANT_TYPE_VARDICT);
    g_variant_builder_add(&b, "{sv}", "cursor-mode", g_variant_new_uint32(kursor));
    s->stream = mutter_path(bus, MUTTER_SC, sc, MUTTER_SC ".Session", konektor ? "RecordMonitor" : "RecordVirtual",
                            konektor ? g_variant_new("(sa{sv})", konektor, &b) : g_variant_new("(a{sv})", &b), error);
    g_free(sc);
    if (!s->stream)
        return FALSE;

    NodeWait wait = { g_main_loop_new(NULL, FALSE), petak, 0, 0, 0 };
    const char *jalur[] = { s->stream, petak };
    guint sub[G_N_ELEMENTS(jalur)] = { 0 };
    for (guint i = 0; i < G_N_ELEMENTS(jalur) && jalur[i]; i++)
        sub[i] = g_dbus_connection_signal_subscribe(bus, MUTTER_SC, MUTTER_SC ".Stream", "PipeWireStreamAdded", jalur[i],
                                                    NULL, G_DBUS_SIGNAL_FLAGS_NONE, on_stream_added, &wait, NULL);
    reply = mutter_call(bus, MUTTER_RD, s->rd, MUTTER_RD ".Session", "Start", NULL, NULL, error);
    if (reply) {
        g_variant_unref(reply);
        wait.batas = g_timeout_add_seconds(5, node_timeout, &wait);
        g_main_loop_run(wait.loop);
        if (wait.batas)
            g_source_remove(wait.batas);
        if (!wait.node)
            g_set_error(error, G_IO_ERROR, G_IO_ERROR_TIMED_OUT, _("GNOME tidak memberi aliran gambar"));
    }
    for (guint i = 0; i < G_N_ELEMENTS(sub) && sub[i]; i++)
        g_dbus_connection_signal_unsubscribe(bus, sub[i]);
    g_main_loop_unref(wait.loop);
    s->node = wait.node;
    s->pemicu = wait.node_pemicu;
    /* Mutter baru membuat mouse mayanya pada masukan pertama. Di komputer tanpa mouse, tekanan yang
     * menyusul dalam sekejap masih jatuh di pojok kiri atas dan tidak diterima aplikasinya, jadi
     * mouse itu disiapkan sekarang dengan gerakan sejauh nol. */
    if (s->node)
        mutter_masukan(bus, s, "NotifyPointerMotionRelative", g_variant_new("(dd)", 0.0, 0.0));
    return wait.node != 0;
}

void mutter_tutup(GDBusConnection *bus, MutterSesi *s)
{
    if (bus && s->rd) {
        GVariant *r = g_dbus_connection_call_sync(bus, MUTTER_RD, s->rd, MUTTER_RD ".Session", "Stop", NULL, NULL,
                                                  G_DBUS_CALL_FLAGS_NONE, 2000, NULL, NULL);
        g_clear_pointer(&r, g_variant_unref);
    }
    g_clear_pointer(&s->stream, g_free);
    g_clear_pointer(&s->rd, g_free);
    s->node = s->pemicu = 0;
}

void mutter_masukan(GDBusConnection *bus, const MutterSesi *s, const char *method, GVariant *args)
{
    if (!s->rd) {               /* layar sedang terkunci */
        g_variant_unref(g_variant_ref_sink(args));
        return;
    }
    g_dbus_connection_call(bus, MUTTER_RD, s->rd, MUTTER_RD ".Session", method, args,
                           NULL, G_DBUS_CALL_FLAGS_NO_AUTO_START, -1, NULL, NULL, NULL);
}

/* ---------- layar dikunci ----------
 *
 * GNOME menutup sesinya saat layar dikunci dan menolak yang baru sampai kuncinya
 * dibuka. Program tetap hidup menunggu, lalu gambarnya lanjut sendiri. Yang ditutup
 * selagi layar tidak terkunci berarti dihentikan pengguna dari bar atas GNOME. */

struct _MutterJaga {
    App *app;
    GDBusConnection *bus;
    MutterSesi *sesi;
    gboolean (*buka)(gpointer);
    gpointer data;
    guint sub, tunggu;
    gboolean terkunci;
};

static gboolean layar_terkunci(GDBusConnection *bus)
{
    gboolean ya = FALSE;
    GVariant *r = g_dbus_connection_call_sync(bus, "org.gnome.ScreenSaver", "/org/gnome/ScreenSaver",
                                              "org.gnome.ScreenSaver", "GetActive", NULL, G_VARIANT_TYPE("(b)"),
                                              G_DBUS_CALL_FLAGS_NO_AUTO_START, 1000, NULL, NULL);
    if (r) {
        g_variant_get(r, "(b)", &ya);
        g_variant_unref(r);
    }
    return ya;
}

static gboolean jaga_tunggu(gpointer data)
{
    MutterJaga *j = data;
    if (layar_terkunci(j->bus)) {
        if (!j->terkunci) {
            j->terkunci = TRUE;
            tsunagu_event("portal", "state", "locked", NULL);
            if (j->app->gambar_tunda)
                share_terkunci(j->app);
        }
        return G_SOURCE_CONTINUE;
    }
    if (!j->terkunci) {
        j->tunggu = 0;
        tsunagu_event("error", "message", _("Berbagi layar dihentikan dari GNOME"), NULL);
        if (j->app->loop)
            g_main_loop_quit(j->app->loop);
        return G_SOURCE_REMOVE;
    }
    if (!j->buka(j->data))
        return G_SOURCE_CONTINUE;
    j->tunggu = 0;
    j->terkunci = FALSE;
    tsunagu_event("portal", "state", "granted", NULL);
    if (j->app->gambar_tunda)
        share_lanjut(j->app);
    return G_SOURCE_REMOVE;
}

static void jaga_lepas(MutterJaga *j)
{
    if (j->sub)
        g_dbus_connection_signal_unsubscribe(j->bus, j->sub);
    j->sub = 0;
}

static void on_ditutup(GDBusConnection *c, const char *sender, const char *path, const char *iface,
                       const char *signal, GVariant *params, gpointer data)
{
    MutterJaga *j = data;
    gboolean jalan = j->app->pipeline || j->app->kabel;
    jaga_lepas(j);
    mutter_tutup(NULL, j->sesi);        /* sudah ditutup GNOME */
    share_stop(j->app);
    j->app->gambar_tunda = jalan;
    if (!j->tunggu)
        j->tunggu = g_timeout_add(600, jaga_tunggu, j);
}

void mutter_jaga(MutterJaga **pj, App *app, GDBusConnection *bus, MutterSesi *s, gboolean (*buka)(gpointer), gpointer data)
{
    MutterJaga *j = *pj;
    if (!j) {
        j = *pj = g_new0(MutterJaga, 1);
        *j = (MutterJaga) { .app = app, .bus = bus, .sesi = s, .buka = buka, .data = data };
    }
    jaga_lepas(j);
    j->sub = g_dbus_connection_signal_subscribe(bus, MUTTER_RD, MUTTER_RD ".Session", "Closed", s->rd, NULL,
                                                G_DBUS_SIGNAL_FLAGS_NONE, on_ditutup, j, NULL);
}

void mutter_jaga_bebas(MutterJaga *j)
{
    if (!j)
        return;
    jaga_lepas(j);
    if (j->tunggu)
        g_source_remove(j->tunggu);
    g_free(j);
}

/* ---------- monitor virtual ---------- */

/* Mutter menamai semua monitor virtualnya Meta-0, Meta-1, dan seterusnya. Di mesin tanpa layar
 * monitor utamanya juga bernama begitu. */
static gint64 nomor_meta(const char *konektor)
{
    return konektor && g_str_has_prefix(konektor, "Meta-") ? g_ascii_strtoll(konektor + 5, NULL, 10) : -1;
}

static gboolean milik_ini(const Virtmon *v, const char *konektor)
{
    return v->konektor ? g_strcmp0(konektor, v->konektor) == 0 : nomor_meta(konektor) > v->sebelum;
}

static gboolean virt_buka(Virtmon *v, GError **error)
{
    GPtrArray *ada = layar_daftar();
    v->sebelum = -1;
    for (guint i = 0; i < ada->len; i++)
        v->sebelum = MAX(v->sebelum, nomor_meta(((const Layar *) ada->pdata[i])->konektor));
    g_ptr_array_unref(ada);
    if (!mutter_rekam(v->bus, NULL, v->kursor, NULL, &v->sesi, error)) {
        mutter_tutup(v->bus, &v->sesi);
        return FALSE;
    }
    /* Monitornya baru lagi: letaknya baru dicatat sesudah dipasang virtmon_place, supaya
     * letak bawaan GNOME tidak menimpa pilihan pengguna. */
    if (v->watch)
        g_dbus_connection_signal_unsubscribe(v->bus, v->watch);
    v->watch = 0;
    g_clear_pointer(&v->konektor, g_free);
    return TRUE;
}

static gboolean buka_lagi(gpointer data)
{
    Virtmon *v = data;
    if (!virt_buka(v, NULL))
        return FALSE;
    mutter_jaga(&v->jaga, v->app, v->bus, &v->sesi, buka_lagi, v);
    return TRUE;
}

Virtmon *virtmon_open(App *app, int width, int height, gboolean hide_cursor, double scale, GError **error)
{
    Virtmon *v = g_new0(Virtmon, 1);
    v->app = app;
    v->width = width;
    v->height = height;
    v->want = scale;
    v->bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, error);
    /* Nilai cursor-mode pada Mutter: 0 sembunyi, 1 ikut digambar, 2 metadata.
     *
     * Dipakai metadata. Kalau kursor ikut digambar, posisinya hanya terbarui
     * saat ada isi layar yang berubah, jadi kursor terlihat tersendat. Dengan
     * metadata, Mutter mengirim posisi dan gambar kursor terus-menerus walau
     * layarnya diam, dan src/pwcap.c menempelkannya sendiri ke setiap frame. */
    v->kursor = hide_cursor ? 0 : 2;
    if (!v->bus || !virt_buka(v, error)) {
        virtmon_close(v);
        return NULL;
    }
    mutter_jaga(&v->jaga, app, v->bus, &v->sesi, buka_lagi, v);
    return v;
}

gboolean virtmon_siap(Virtmon *v) { return v->sesi.node != 0; }

guint32 virtmon_node(Virtmon *v) { return v->sesi.node; }

void virtmon_size(Virtmon *v, int *w, int *h)
{
    *w = v->width;
    *h = v->height;
}

static void notify(Virtmon *v, const char *method, GVariant *args)
{
    mutter_masukan(v->bus, &v->sesi, method, args);
}

/* x dan y dalam 0..1 terhadap monitor virtual. */
void virtmon_pointer(Virtmon *v, double x, double y)
{
    for (; v->digerakkan < 2; v->digerakkan++)      // lihat portal_motion()
        notify(v, "NotifyPointerMotionAbsolute", g_variant_new("(sdd)", v->sesi.stream, 2.0, 2.0));
    notify(v, "NotifyPointerMotionAbsolute",
           g_variant_new("(sdd)", v->sesi.stream, CLAMP(x, 0.0, 1.0) * v->width,
                         CLAMP(y, 0.0, 1.0) * v->height));
}

void virtmon_button(Virtmon *v, int button, gboolean press)
{
    notify(v, "NotifyPointerButton", g_variant_new("(ib)", button, press));
}

void virtmon_scroll(Virtmon *v, int dx, int dy)
{
    if (dy)
        notify(v, "NotifyPointerAxisDiscrete", g_variant_new("(ui)", 0u, dy));
    if (dx)
        notify(v, "NotifyPointerAxisDiscrete", g_variant_new("(ui)", 1u, dx));
}

void virtmon_key(Virtmon *v, int keycode, gboolean press)
{
    notify(v, "NotifyKeyboardKeycode", g_variant_new("(ub)", (guint32) keycode, press));
}

void virtmon_keysym(Virtmon *v, guint32 keysym, gboolean press)
{
    notify(v, "NotifyKeyboardKeysym", g_variant_new("(ub)", keysym, press));
}

/* Letak monitor virtual disimpan sendiri.
 *
 * Mutter memberi monitor ini nomor seri baru setiap sesi (0x000001, 0x000002,
 * dan seterusnya), sedangkan GNOME mencocokkan susunan layar yang tersimpan
 * lewat nomor seri itu. Akibatnya susunan yang sudah diatur pengguna tidak
 * pernah cocok lagi di sesi berikutnya dan monitornya selalu kembali ke tepi
 * kanan. Jadi letaknya dicatat di sini, relatif terhadap monitor utama, lalu
 * dipasang lagi sendiri. */
static char *layout_path(void)
{
    return g_build_filename(g_get_user_config_dir(), "tsunagupad", "second-screen", NULL);
}

static gboolean layout_load(int *dx, int *dy)
{
    char *path = layout_path(), *text = NULL;
    gboolean ok = g_file_get_contents(path, &text, NULL, NULL) &&
                  sscanf(text, "%d %d", dx, dy) == 2;
    g_free(text);
    g_free(path);
    return ok;
}

static void layout_save(int dx, int dy)
{
    char *path = layout_path();
    char *dir = g_path_get_dirname(path);
    g_mkdir_with_parents(dir, 0700);
    char *text = g_strdup_printf("%d %d\n", dx, dy);
    g_file_set_contents(path, text, -1, NULL);
    g_free(text);
    g_free(dir);
    g_free(path);
}

#define STATE_TYPE "(ua((ssss)a(siiddada{sv})a{sv})a(iiduba(ssss)a{sv})a{sv})"

typedef struct {
    char *mode;
    int width, height;
    double *scales;         /* faktor skala yang didukung mode ini */
    int n_scales;
} ModeInfo;

static void free_mode(gpointer data);

static GHashTable *current_modes(const Virtmon *v, GVariant *monitors, char **virtual_connector)
{
    GHashTable *modes = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, free_mode);
    GVariantIter iter;
    GVariant *spec = NULL, *list = NULL, *props = NULL;
    g_variant_iter_init(&iter, monitors);
    while (g_variant_iter_next(&iter, "(@(ssss)@a(siiddada{sv})@a{sv})", &spec, &list, &props)) {
        char *connector = NULL;
        g_variant_get_child(spec, 0, "s", &connector);
        GVariantIter miter;
        char *id = NULL;
        gint32 w = 0, h = 0;
        gdouble refresh = 0, preferred = 0;
        GVariant *scales = NULL, *mprops = NULL;
        g_variant_iter_init(&miter, list);
        while (g_variant_iter_next(&miter, "(siidd@ad@a{sv})", &id, &w, &h, &refresh,
                                   &preferred, &scales, &mprops)) {
            gboolean current = FALSE;
            g_variant_lookup(mprops, "is-current", "b", &current);
            if (current) {
                ModeInfo *info = g_new0(ModeInfo, 1);
                info->mode = g_strdup(id);
                info->width = w;
                info->height = h;
                gsize n = 0;
                const gdouble *list = g_variant_get_fixed_array(scales, &n, sizeof(gdouble));
                if (list && n) {
                    info->scales = g_memdup2(list, n * sizeof(gdouble));
                    info->n_scales = (int) n;
                }
                g_hash_table_insert(modes, g_strdup(connector), info);
            }
            g_clear_pointer(&id, g_free);
            g_clear_pointer(&scales, g_variant_unref);
            g_clear_pointer(&mprops, g_variant_unref);
        }
        if (milik_ini(v, connector) && !*virtual_connector)
            *virtual_connector = g_strdup(connector);
        g_free(connector);
        g_clear_pointer(&spec, g_variant_unref);
        g_clear_pointer(&list, g_variant_unref);
        g_clear_pointer(&props, g_variant_unref);
    }
    return modes;
}

static void free_mode(gpointer data)
{
    ModeInfo *info = data;
    g_free(info->mode);
    g_free(info->scales);
    g_free(info);
}

static int banding_nama(gconstpointer a, gconstpointer b)
{
    return g_strcmp0(*(char *const *) a, *(char *const *) b);
}

/* Letak monitor virtual sekarang. Yang digeser pengguna lewat Pengaturan dicatat, supaya sesi
 * berikutnya memakainya. Saat monitor lain dicolok atau dicabut GNOME menyusun semuanya dari
 * awal; letak dari susunan itu bukan pilihan pengguna, jadi hanya dilihat. */
static void lihat_letak(Virtmon *v, gboolean catat)
{
    GPtrArray *daftar = layar_daftar(), *nama = g_ptr_array_new();
    const Layar *utama = layar_cari(daftar, NULL), *ini = v->konektor ? layar_cari(daftar, v->konektor) : NULL;
    for (guint i = 0; i < daftar->len; i++)
        g_ptr_array_add(nama, ((const Layar *) daftar->pdata[i])->konektor);
    g_ptr_array_sort(nama, banding_nama);
    g_ptr_array_add(nama, NULL);
    char *susunan = g_strjoinv(" ", (char **) nama->pdata);
    if (ini) {
        const int dx = ini->x - utama->x, dy = ini->y - utama->y;
        if (catat && ini != utama && g_strcmp0(susunan, v->susunan) == 0 && (dx != v->dx || dy != v->dy))
            layout_save(dx, dy);
        v->dx = dx;
        v->dy = dy;
        v->x = ini->x;
        v->y = ini->y;
        v->w = ini->w;
        v->h = ini->h;
    }
    g_free(v->susunan);
    v->susunan = susunan;
    g_ptr_array_unref(nama);
    g_ptr_array_unref(daftar);
}

static void on_monitors_changed(GDBusConnection *bus, const char *sender, const char *path,
                                const char *iface, const char *signal, GVariant *params,
                                gpointer data)
{
    lihat_letak(data, TRUE);
}

/* Tempatnya di desktop; FALSE selama belum terpasang. */
gboolean virtmon_geometry(Virtmon *v, int *x, int *y, int *w, int *h)
{
    if (!v->konektor || !v->w)
        return FALSE;
    *x = v->x;
    *y = v->y;
    *w = v->w;
    *h = v->h;
    return TRUE;
}

/* Ukuran monitor di tata letak desktop. */
static void ukuran_tata(const ModeInfo *m, guint32 putar, double skala, guint32 tata, int *w, int *h)
{
    double bagi = tata == 2 || skala <= 0 ? 1.0 : skala;        /* 1: sudah dibagi skala; 2: masih piksel */
    *w = m ? (int) lround((putar & 1 ? m->height : m->width) / bagi) : 0;       /* 1 dan 3: diputar 90 atau 270 derajat */
    *h = m ? (int) lround((putar & 1 ? m->width : m->height) / bagi) : 0;
}

/* Letak tersimpan, relatif terhadap monitor utama (mw x mh). GNOME menolak monitor yang
 * bertumpuk atau berjauhan, dan itu yang terjadi bila ukuran salah satunya sudah berganti:
 * percobaan kedua menempelkannya di sisi yang sama, sesudah itu letaknya dilupakan. */
static gboolean letak_tersimpan(int coba, int mw, int mh, int w, int h, int *dx, int *dy)
{
    if (coba > 1 || !layout_load(dx, dy))
        return FALSE;
    if (coba == 0 || !mw || !mh || !w || !h)
        return coba == 0;
    double kanan = (double) *dx / mw, bawah = (double) *dy / mh, kiri = (double) -*dx / w, atas = (double) -*dy / h;
    double sisi = MAX(MAX(kanan, bawah), MAX(kiri, atas));
    if (sisi == kanan || sisi == kiri) {
        *dx = sisi == kanan ? mw : -w;
        *dy = CLAMP(*dy, 1 - h, mh - 1);
    } else {
        *dy = sisi == bawah ? mh : -h;
        *dx = CLAMP(*dx, 1 - w, mw - 1);
    }
    return TRUE;
}

/* Satu monitor di tata letak desktop. */
typedef struct {
    int x, y, w, h;
    double skala;
    guint32 putar;
    gboolean utama, sendiri;    /* monitor utama; monitor virtual milik program ini */
    GVariant *isi;              /* a(ssa{sv}): konektor dan mode yang sedang dipakai */
} Petak;

static void petak_kosong(gpointer data)
{
    g_clear_pointer(&((Petak *) data)->isi, g_variant_unref);
}

static GVariant *mode_sekarang(GHashTable *modes, const char *konektor)
{
    const ModeInfo *m = g_hash_table_lookup(modes, konektor);
    return g_variant_new("(ssa{sv})", konektor, m ? m->mode : "", NULL);
}

static GArray *petak_semua(const Virtmon *v, GVariant *logical, GHashTable *modes, guint32 tata)
{
    GArray *semua = g_array_new(FALSE, TRUE, sizeof(Petak));
    g_array_set_clear_func(semua, petak_kosong);
    GVariantIter it;
    GVariant *anggota;
    Petak q = { 0 };
    g_variant_iter_init(&it, logical);
    while (g_variant_iter_next(&it, "(iidub@a(ssss)@a{sv})", &q.x, &q.y, &q.skala, &q.putar, &q.utama, &anggota, NULL)) {
        GVariantBuilder isi;
        g_variant_builder_init(&isi, G_VARIANT_TYPE("a(ssa{sv})"));
        q.w = q.h = 0;
        q.sendiri = FALSE;
        for (gsize i = 0; i < g_variant_n_children(anggota); i++) {
            const char *konektor;
            GVariant *satu = g_variant_get_child_value(anggota, i);
            g_variant_get_child(satu, 0, "&s", &konektor);
            if (!q.w)
                ukuran_tata(g_hash_table_lookup(modes, konektor), q.putar, q.skala, tata, &q.w, &q.h);
            q.sendiri |= milik_ini(v, konektor);
            g_variant_builder_add_value(&isi, mode_sekarang(modes, konektor));
            g_variant_unref(satu);
        }
        q.isi = g_variant_ref_sink(g_variant_builder_end(&isi));
        g_array_append_val(semua, q);
        g_variant_unref(anggota);
    }
    return semua;
}

static gboolean tata_pasang(Virtmon *v, guint32 serial, GArray *semua, GError **error)
{
    /* GNOME hanya menerima tata letak yang pojok kiri atasnya di titik nol. */
    int x0 = G_MAXINT, y0 = G_MAXINT;
    for (guint i = 0; i < semua->len; i++) {
        x0 = MIN(x0, g_array_index(semua, Petak, i).x);
        y0 = MIN(y0, g_array_index(semua, Petak, i).y);
    }
    GVariantBuilder b;
    g_variant_builder_init(&b, G_VARIANT_TYPE("a(iiduba(ssa{sv}))"));
    for (guint i = 0; i < semua->len; i++) {
        const Petak *q = &g_array_index(semua, Petak, i);
        g_variant_builder_add(&b, "(iidub@a(ssa{sv}))", q->x - x0, q->y - y0, q->skala, q->putar, q->utama, q->isi);
    }
    /* 1 = sementara, tidak ditulis ke monitors.xml.
     *
     * Menyimpannya sendiri justru berbahaya: setiap kali jumlah monitor berubah, GNOME
     * mencari konfigurasi tersimpan yang cocok, dan satu entri lama yang buruk bisa menarik
     * resolusi serta skala layar lain ikut berubah. */
    GVariant *r = g_dbus_connection_call_sync(
        v->bus, "org.gnome.Mutter.DisplayConfig", "/org/gnome/Mutter/DisplayConfig", "org.gnome.Mutter.DisplayConfig",
        "ApplyMonitorsConfig", g_variant_new("(uua(iiduba(ssa{sv}))a{sv})", serial, 1u, &b, NULL),
        NULL, G_DBUS_CALL_FLAGS_NONE, 5000, NULL, error);
    if (!r)
        return FALSE;
    g_variant_unref(r);
    return TRUE;
}

/* Satu percobaan. 0 selesai, 1 monitornya belum ada, 2 letak tersimpannya ditolak, -1 gagal. */
static int tempatkan(Virtmon *v, int coba, GVariant *state, GError **error)
{
    guint32 serial = 0, tata = 1;
    GVariant *monitors, *logical, *props;
    char *virt = NULL;
    g_variant_get(state, "(u@a((ssss)a(siiddada{sv})a{sv})@a(iiduba(ssss)a{sv})@a{sv})", &serial, &monitors, &logical, &props);
    g_variant_lookup(props, "layout-mode", "u", &tata);
    GHashTable *modes = current_modes(v, monitors, &virt);
    GArray *semua = petak_semua(v, logical, modes, tata);
    int hasil = 1;
    if (virt) {
        const Petak *utama = NULL;
        Petak *ini = NULL;
        for (guint i = 0; i < semua->len; i++)
            if (g_array_index(semua, Petak, i).sendiri)
                ini = &g_array_index(semua, Petak, i);
        const gboolean terpasang = ini != NULL;
        gboolean berubah = !terpasang, pindah = FALSE;
        if (!terpasang) {
            /* Ditaruh di sebelah kanan layar paling kanan. Di mesin tanpa layar sama sekali
             * (misalnya Jetson headless) monitor virtual ini satu-satunya, jadi yang utama. */
            GVariant *satu = mode_sekarang(modes, virt);
            Petak q = { .skala = 1, .utama = semua->len == 0, .sendiri = TRUE,
                        .isi = g_variant_ref_sink(g_variant_new_array(G_VARIANT_TYPE("(ssa{sv})"), &satu, 1)) };
            for (guint i = 0; i < semua->len; i++) {
                const Petak *p = &g_array_index(semua, Petak, i);
                q.x = MAX(q.x, p->x + p->w);
                q.y = p->utama ? p->y : q.y;
            }
            g_array_append_val(semua, q);
            ini = &g_array_index(semua, Petak, semua->len - 1);
        }
        for (guint i = 0; i < semua->len; i++)
            if (g_array_index(semua, Petak, i).utama)
                utama = &g_array_index(semua, Petak, i);

        /* Skala yang diminta pengguna; kalau tidak diminta, ikut monitor utama, karena skala yang
         * berbeda mengubah cara XWayland menggambar aplikasi X11 di monitor lain. Nilainya
         * dibulatkan ke pilihan terdekat yang didukung mode ini. */
        const ModeInfo *m = g_hash_table_lookup(modes, virt);
        double minta = v->want > 0 ? v->want : utama ? utama->skala : 1, skala = minta;
        for (int i = 0; m && i < m->n_scales; i++)
            if (i == 0 || ABS(m->scales[i] - minta) < ABS(skala - minta))
                skala = m->scales[i];
        if (ABS(ini->skala - skala) > 0.001 || !terpasang) {
            berubah = TRUE;
            ini->skala = skala;
            ukuran_tata(m, ini->putar, skala, tata, &ini->w, &ini->h);
        }
        int dx, dy;
        if (utama && utama != ini && letak_tersimpan(coba, utama->w, utama->h, ini->w, ini->h, &dx, &dy) &&
            (ini->x - utama->x != dx || ini->y - utama->y != dy)) {
            pindah = TRUE;
            ini->x = utama->x + dx;
            ini->y = utama->y + dy;
        }
        hasil = 0;
        if ((berubah || pindah) && !tata_pasang(v, serial, semua, pindah ? NULL : error)) {
            if (pindah)
                hasil = 2;
            else if (!terpasang)
                hasil = -1;
            else
                g_clear_error(error);   /* tetap terpasang, hanya skalanya belum sesuai keinginan */
        }
        if (hasil == 0) {
            g_free(v->konektor);
            v->konektor = g_steal_pointer(&virt);
        }
    }
    g_array_unref(semua);
    g_hash_table_destroy(modes);
    g_free(virt);
    g_variant_unref(monitors);
    g_variant_unref(logical);
    g_variant_unref(props);
    return hasil;
}

/* Menempatkan monitor virtual di tata letak desktop.
 *
 * Mutter baru membuat monitornya setelah ukuran aliran dinegosiasikan, dan
 * monitor itu belum masuk susunan layar sampai ada konfigurasi yang memuatnya.
 * Tanpa langkah ini layarnya gelap, kursor tidak pernah bisa ke sana, dan
 * susunannya hilang setiap kali sesi dimulai. Susunan layar yang sudah ada
 * disalin apa adanya; yang ditambahkan hanya monitor virtual, di sisi kanan atau di tempat
 * terakhir pengguna menaruhnya. */
gboolean virtmon_place(Virtmon *v, GError **error)
{
    int coba = 0;
    for (int kali = 0; kali < 20; kali++) {
        GVariant *state = g_dbus_connection_call_sync(
            v->bus, "org.gnome.Mutter.DisplayConfig", "/org/gnome/Mutter/DisplayConfig",
            "org.gnome.Mutter.DisplayConfig", "GetCurrentState", NULL,
            G_VARIANT_TYPE(STATE_TYPE), G_DBUS_CALL_FLAGS_NONE, 3000, NULL, NULL);
        int hasil = state ? tempatkan(v, coba, state, error) : 1;
        g_clear_pointer(&state, g_variant_unref);
        if (hasil == -1)
            return FALSE;
        if (hasil == 0) {
            lihat_letak(v, FALSE);
            if (!v->watch)
                v->watch = g_dbus_connection_signal_subscribe(
                    v->bus, "org.gnome.Mutter.DisplayConfig", "org.gnome.Mutter.DisplayConfig",
                    "MonitorsChanged", "/org/gnome/Mutter/DisplayConfig", NULL,
                    G_DBUS_SIGNAL_FLAGS_NONE, on_monitors_changed, v, NULL);
            return TRUE;
        }
        if (hasil == 2)
            coba++;
        else
            g_usleep(400 * 1000);       /* monitornya baru ada setelah aliran dinegosiasikan */
    }
    g_set_error(error, G_IO_ERROR, G_IO_ERROR_TIMED_OUT,
                _("Monitor virtual tidak muncul di tata letak"));
    return FALSE;
}

void virtmon_close(Virtmon *v)
{
    if (!v)
        return;
    mutter_jaga_bebas(v->jaga);
    if (v->bus && v->watch)
        g_dbus_connection_signal_unsubscribe(v->bus, v->watch);
    mutter_tutup(v->bus, &v->sesi);
    g_clear_object(&v->bus);
    g_free(v->konektor);
    g_free(v->susunan);
    g_free(v);
}
