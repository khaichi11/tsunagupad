/* Monitor lain yang "dicolok" selama program ini jalan, untuk menguji berbagi layar di GNOME
 * tanpa layar: monitor virtual Mutter milik program lain, tanpa ditata sendiri.
 *
 *   cc -O1 -Wall -o build/monitor_colok tool/monitor_colok.c $(pkg-config --cflags --libs gio-2.0 gstreamer-1.0)
 *   build/monitor_colok 1024 768
 * SPDX-License-Identifier: MIT
 */
#include <gio/gio.h>
#include <gst/gst.h>
#include <stdlib.h>

#define RD "org.gnome.Mutter.RemoteDesktop"
#define SC "org.gnome.Mutter.ScreenCast"

static GVariant *panggil(GDBusConnection *bus, const char *nama, const char *jalur, const char *iface,
                         const char *metode, GVariant *isi)
{
    GError *e = NULL;
    GVariant *r = g_dbus_connection_call_sync(bus, nama, jalur, iface, metode, isi, NULL, G_DBUS_CALL_FLAGS_NONE, 5000, NULL, &e);
    if (!r)
        g_error("%s: %s", metode, e->message);
    return r;
}

static void ada_aliran(GDBusConnection *bus, const char *s, const char *p, const char *i, const char *n, GVariant *isi, gpointer data)
{
    guint32 node;
    const char *const *ukuran = data;
    g_variant_get(isi, "(u)", &node);
    char *baris = g_strdup_printf("pipewiresrc path=%u ! video/x-raw,width=%s,height=%s ! fakesink sync=false enable-last-sample=false", node, ukuran[1], ukuran[2]);
    GError *e = NULL;
    GstElement *pipa = gst_parse_launch(baris, &e);
    if (!pipa)
        g_error("%s", e->message);
    /* Tanpa jam: sesudah letaknya berganti pipewiresrc menunggu waktu yang tidak pernah tiba,
     * buffernya habis, dan GNOME menggambar monitor ini terus-menerus. */
    gst_pipeline_use_clock(GST_PIPELINE(pipa), NULL);
    gst_element_set_state(pipa, GST_STATE_PLAYING);
    g_free(baris);
}

int main(int argc, char **argv)
{
    if (argc != 3)
        return 2;
    gst_init(NULL, NULL);
    GDBusConnection *bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, NULL);
    char *sesi, *rekam, *aliran, *id;
    GVariant *v;
    g_variant_get(panggil(bus, RD, "/org/gnome/Mutter/RemoteDesktop", RD, "CreateSession", NULL), "(o)", &sesi);
    g_variant_get(panggil(bus, RD, sesi, "org.freedesktop.DBus.Properties", "Get", g_variant_new("(ss)", RD ".Session", "SessionId")), "(v)", &v);
    g_variant_get(v, "s", &id);
    GVariantBuilder b;
    g_variant_builder_init(&b, G_VARIANT_TYPE_VARDICT);
    g_variant_builder_add(&b, "{sv}", "remote-desktop-session-id", g_variant_new_string(id));
    g_variant_get(panggil(bus, SC, "/org/gnome/Mutter/ScreenCast", SC, "CreateSession", g_variant_new("(a{sv})", &b)), "(o)", &rekam);
    g_variant_builder_init(&b, G_VARIANT_TYPE_VARDICT);
    g_variant_builder_add(&b, "{sv}", "cursor-mode", g_variant_new_uint32(1));
    g_variant_get(panggil(bus, SC, rekam, SC ".Session", "RecordVirtual", g_variant_new("(a{sv})", &b)), "(o)", &aliran);
    g_dbus_connection_signal_subscribe(bus, SC, SC ".Stream", "PipeWireStreamAdded", aliran, NULL, G_DBUS_SIGNAL_FLAGS_NONE, ada_aliran, argv, NULL);
    panggil(bus, RD, sesi, RD ".Session", "Start", NULL);
    g_main_loop_run(g_main_loop_new(NULL, FALSE));
    return 0;
}
