/* JSON yang datang dari jaringan.
 *
 * json-glib sebelum 1.10 (Ubuntu 24.04 dan yang lebih lama) memanggil dirinya sendiri
 * untuk setiap tingkat "[[[[…", jadi satu pesan 256 KB menghabiskan tumpukan dan
 * mematikan program, bahkan sebelum kode aksesnya diperiksa. Karena itu kedalamannya
 * dihitung dulu di sini.
 * SPDX-License-Identifier: MIT
 */
#include <string.h>

#include "tsunagupad.h"

#define DALAM_MAKS 64

/* Di luar teks hanya diterima tanda JSON yang sah: komentar dan petik tunggal, yang juga
 * dibaca json-glib lama, bisa menyembunyikan kurung dari hitungan ini. */
static gboolean wajar(const char *d, gsize n)
{
    guint dalam = 0;
    for (gsize i = 0; i < n; i++) {
        char c = d[i];
        if (c == '"') {
            for (i++; i < n && d[i] != '"'; i++)
                if (d[i] == '\\')
                    i++;
        } else if (c == '[' || c == '{') {
            if (++dalam > DALAM_MAKS)
                return FALSE;
        } else if (c == ']' || c == '}') {
            if (!dalam--)
                return FALSE;
        } else if (!c || (!g_ascii_isalnum(c) && !strchr(" \t\r\n,:.+-", c))) {
            return FALSE;
        }
    }
    return TRUE;
}

/* Objek terluar, milik parser; NULL bila bukan JSON atau bukan objek. */
JsonObject *tsunagu_json(JsonParser *p, const char *d, gsize n)
{
    if (!n || !wajar(d, n) || !json_parser_load_from_data(p, d, (gssize) n, NULL))
        return NULL;
    JsonNode *r = json_parser_get_root(p);
    return r && JSON_NODE_HOLDS_OBJECT(r) ? json_node_get_object(r) : NULL;
}
