/* Daftar monitor yang menyala di sesi Wayland GNOME, langsung dari kompositornya.
 * SPDX-License-Identifier: MIT
 */
#include "bahasa.h"
#include "tsunagupad.h"

#include <math.h>
#include <stdio.h>
#include <string.h>

#define DC "org.gnome.Mutter.DisplayConfig"
#define STATE_TYPE "(ua((ssss)a(siiddada{sv})a{sv})a(iiduba(ssss)a{sv})a{sv})"

static void layar_bebas(gpointer data)
{
    Layar *l = data;
    g_free(l->konektor);
    g_free(l->nama);
    g_free(l);
}

/* Mode yang sedang dipakai dan nama yang dikenal orang, menurut nama konektor. */
static void isi_monitor(Layar *l, GVariant *monitors)
{
    GVariantIter it;
    GVariant *spec, *modes, *props;
    g_variant_iter_init(&it, monitors);
    while (g_variant_iter_next(&it, "(@(ssss)@a(siiddada{sv})@a{sv})", &spec, &modes, &props)) {
        const char *konektor;
        g_variant_get_child(spec, 0, "&s", &konektor);
        if (g_strcmp0(konektor, l->konektor) == 0) {
            GVariantIter mi;
            GVariant *mode;
            g_variant_iter_init(&mi, modes);
            while ((mode = g_variant_iter_next_value(&mi))) {
                GVariant *mp = g_variant_get_child_value(mode, 6);
                gboolean current = FALSE;
                if (g_variant_lookup(mp, "is-current", "b", &current) && current) {
                    g_variant_get_child(mode, 1, "i", &l->pw);
                    g_variant_get_child(mode, 2, "i", &l->ph);
                    g_variant_get_child(mode, 3, "d", &l->hz);
                }
                g_variant_unref(mp);
                g_variant_unref(mode);
            }
            const char *nama = NULL;
            g_variant_lookup(props, "is-builtin", "b", &l->bawaan);
            g_variant_lookup(props, "display-name", "&s", &nama);
            l->nama = g_strdup(l->bawaan ? _("Layar laptop") : nama && *nama ? nama : l->konektor);
        }
        g_variant_unref(spec);
        g_variant_unref(modes);
        g_variant_unref(props);
    }
}

/* Kosong bila kompositornya bukan GNOME. Monitor utama ada di urutan pertama. */
GPtrArray *layar_daftar(void)
{
    GPtrArray *daftar = g_ptr_array_new_with_free_func(layar_bebas);
    GDBusConnection *bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, NULL);
    GVariant *state = bus ? g_dbus_connection_call_sync(bus, DC, "/org/gnome/Mutter/DisplayConfig", DC,
                                                        "GetCurrentState", NULL, G_VARIANT_TYPE(STATE_TYPE),
                                                        G_DBUS_CALL_FLAGS_NO_AUTO_START, 3000, NULL, NULL) : NULL;
    if (state) {
        GVariant *monitors, *logical, *props;
        g_variant_get(state, "(u@a((ssss)a(siiddada{sv})a{sv})@a(iiduba(ssss)a{sv})@a{sv})", NULL,
                      &monitors, &logical, &props);
        guint32 tata = 1;       /* 1: letak dan ukuran sudah dibagi skala; 2: masih piksel */
        g_variant_lookup(props, "layout-mode", "u", &tata);

        GVariantIter it;
        GVariant *lm;
        g_variant_iter_init(&it, logical);
        while ((lm = g_variant_iter_next_value(&it))) {
            GVariant *anggota = g_variant_get_child_value(lm, 5);
            if (g_variant_n_children(anggota) > 0) {
                Layar *l = g_new0(Layar, 1);
                guint32 putar = 0;
                GVariant *spec = g_variant_get_child_value(anggota, 0);
                g_variant_get_child(lm, 0, "i", &l->x);
                g_variant_get_child(lm, 1, "i", &l->y);
                g_variant_get_child(lm, 2, "d", &l->skala);
                g_variant_get_child(lm, 3, "u", &putar);
                g_variant_get_child(lm, 4, "b", &l->utama);
                g_variant_get_child(spec, 0, "s", &l->konektor);
                g_variant_unref(spec);
                isi_monitor(l, monitors);
                if (putar & 1) {        /* diputar 90 atau 270 derajat */
                    int t = l->pw;
                    l->pw = l->ph;
                    l->ph = t;
                }
                double bagi = tata == 2 || l->skala <= 0 ? 1.0 : l->skala;
                l->w = (int) lround(l->pw / bagi);
                l->h = (int) lround(l->ph / bagi);
                if (l->pw >= 16 && l->ph >= 16)
                    g_ptr_array_insert(daftar, l->utama ? 0 : -1, l);
                else
                    layar_bebas(l);
            }
            g_variant_unref(anggota);
            g_variant_unref(lm);
        }
        g_variant_unref(monitors);
        g_variant_unref(logical);
        g_variant_unref(props);
        g_variant_unref(state);
    }
    g_clear_object(&bus);
    return daftar;
}

/* nama: NULL atau "primary" untuk monitor utama, selain itu nama konektor. */
Layar *layar_cari(GPtrArray *daftar, const char *nama)
{
    if (!nama || !*nama || g_ascii_strcasecmp(nama, "primary") == 0)
        return daftar->len ? g_ptr_array_index(daftar, 0) : NULL;
    for (guint i = 0; i < daftar->len; i++) {
        Layar *l = g_ptr_array_index(daftar, i);
        if (g_ascii_strcasecmp(l->konektor, nama) == 0)
            return l;
    }
    return NULL;
}

/* Satu baris JSON, sama bentuknya dengan di Windows. */
int layar_cetak(void)
{
    GPtrArray *daftar = layar_daftar();
    JsonBuilder *b = json_builder_new();
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "event");
    json_builder_add_string_value(b, "monitors");
    json_builder_set_member_name(b, "monitors");
    json_builder_begin_array(b);
    for (guint i = 0; i < daftar->len; i++) {
        const Layar *l = g_ptr_array_index(daftar, i);
        const struct { const char *kunci; int nilai; } angka[] = {
            { "index", (int) i + 1 }, { "x", l->x }, { "y", l->y }, { "width", l->pw }, { "height", l->ph },
        };
        json_builder_begin_object(b);
        json_builder_set_member_name(b, "device");
        json_builder_add_string_value(b, l->konektor);
        json_builder_set_member_name(b, "name");
        json_builder_add_string_value(b, l->nama);
        for (guint j = 0; j < G_N_ELEMENTS(angka); j++) {
            json_builder_set_member_name(b, angka[j].kunci);
            json_builder_add_int_value(b, angka[j].nilai);
        }
        json_builder_set_member_name(b, "primary");
        json_builder_add_boolean_value(b, l->utama);
        json_builder_set_member_name(b, "internal");
        json_builder_add_boolean_value(b, l->bawaan);
        json_builder_end_object(b);
    }
    json_builder_end_array(b);
    json_builder_end_object(b);
    JsonNode *root = json_builder_get_root(b);
    char *baris = json_to_string(root, FALSE);
    printf("%s\n", baris);
    g_free(baris);
    json_node_unref(root);
    g_object_unref(b);
    gboolean ada = daftar->len > 0;
    g_ptr_array_unref(daftar);
    return ada ? 0 : 1;
}
