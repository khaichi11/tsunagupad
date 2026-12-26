/* Encoder tiruan yang rusak di tengah jalan, untuk uji_putus.mjs: seperti milik NVIDIA yang
 * tidak bisa dibuka lagi sesudah komputernya tidur. Isinya x264enc; begitu berkas yang
 * disebut RAPUH ada, ia menolak dibuka.
 *
 *   cc -shared -fPIC -o build/libgstrapuh.so tool/encoder_rapuh.c $(pkg-config --cflags --libs gstreamer-1.0)
 *
 * SPDX-License-Identifier: MIT
 */
#include <gst/gst.h>

#define PACKAGE "tsunagupad-uji"

typedef struct { GstBin induk; } Rapuh;
typedef struct { GstBinClass induk; } RapuhClass;
G_DEFINE_TYPE(Rapuh, rapuh, GST_TYPE_BIN)

static const char *const nama[] = { "preset", "tune", "rc-mode" };
static const char *const angka[] = { "bitrate", "gop-size", "vbv-buffer-size", "bframes" };

static void atur(GObject *o, guint id, const GValue *v, GParamSpec *p) { }
static void ambil(GObject *o, guint id, GValue *v, GParamSpec *p) { }

static GstStateChangeReturn berganti(GstElement *e, GstStateChange t)
{
    const char *berkas = g_getenv("RAPUH");
    if (t == GST_STATE_CHANGE_NULL_TO_READY && berkas && g_file_test(berkas, G_FILE_TEST_EXISTS)) {
        GST_ELEMENT_ERROR(e, LIBRARY, INIT, (NULL), ("Failed to open encoder"));
        return GST_STATE_CHANGE_FAILURE;
    }
    return GST_ELEMENT_CLASS(rapuh_parent_class)->change_state(e, t);
}

static void rapuh_class_init(RapuhClass *k)
{
    GObjectClass *o = G_OBJECT_CLASS(k);
    GstElementClass *e = GST_ELEMENT_CLASS(k);
    static GstStaticPadTemplate masuk = GST_STATIC_PAD_TEMPLATE("sink", GST_PAD_SINK, GST_PAD_ALWAYS,
                                                                GST_STATIC_CAPS("video/x-raw,format=NV12"));
    static GstStaticPadTemplate keluar = GST_STATIC_PAD_TEMPLATE("src", GST_PAD_SRC, GST_PAD_ALWAYS,
                                                                 GST_STATIC_CAPS("video/x-h264"));
    guint id = 1;
    o->set_property = atur;
    o->get_property = ambil;
    for (guint i = 0; i < G_N_ELEMENTS(nama); i++)
        g_object_class_install_property(o, id++, g_param_spec_string(nama[i], nama[i], nama[i], NULL, G_PARAM_READWRITE));
    for (guint i = 0; i < G_N_ELEMENTS(angka); i++)
        g_object_class_install_property(o, id++, g_param_spec_int(angka[i], angka[i], angka[i], 0, G_MAXINT, 0, G_PARAM_READWRITE));
    g_object_class_install_property(o, id, g_param_spec_boolean("zerolatency", "zerolatency", "zerolatency", FALSE, G_PARAM_READWRITE));
    e->change_state = berganti;
    gst_element_class_add_static_pad_template(e, &masuk);
    gst_element_class_add_static_pad_template(e, &keluar);
    gst_element_class_set_static_metadata(e, "Encoder rapuh", "Codec/Encoder/Video/Hardware", "Untuk pengujian", "Tsunagu-Pad");
}

static void rapuh_init(Rapuh *r)
{
    GstElement *dalam = gst_parse_bin_from_description("x264enc tune=zerolatency speed-preset=ultrafast key-int-max=30 ! "
                                                       "video/x-h264,profile=constrained-baseline", TRUE, NULL);
    gst_bin_add(GST_BIN(r), dalam);
    for (int i = 0; i < 2; i++) {
        GstPad *p = gst_element_get_static_pad(dalam, i ? "src" : "sink");
        gst_element_add_pad(GST_ELEMENT(r), gst_ghost_pad_new(i ? "src" : "sink", p));
        gst_object_unref(p);
    }
}

static gboolean daftar(GstPlugin *p)
{
    return gst_element_register(p, "nvautogpuh264enc", GST_RANK_NONE, rapuh_get_type());
}

GST_PLUGIN_DEFINE(GST_VERSION_MAJOR, GST_VERSION_MINOR, rapuh, "Encoder tiruan", daftar, "1", "MIT", "tsunagupad", "https://github.com/khaichi11/tsunagupad")
