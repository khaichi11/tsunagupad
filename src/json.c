/* JSON dan nama perangkat yang datang dari jaringan.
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

/* Tanda arah tulisan bisa membalik urutan huruf yang terlihat: "foto\u202Egnp.exe" tampak
 * seperti "fotoexe.png". */
gboolean tsunagu_tanda_arah(gunichar c)
{
    return (c >= 0x202A && c <= 0x202E) || (c >= 0x2066 && c <= 0x2069) || c == 0x200E || c == 0x200F || c == 0x061C;
}

/* Nama yang ditulis perangkatnya sendiri, untuk ditampilkan: satu baris, paling panjang 60 huruf. */
char *tsunagu_nama(const char *s, const char *bawaan)
{
    char *t = g_utf8_make_valid(s ? s : "", -1);
    GString *b = g_string_new(NULL);
    int n = 0;
    for (const char *p = t; *p && n < 60; p = g_utf8_next_char(p)) {
        gunichar c = g_utf8_get_char(p);
        if (tsunagu_tanda_arah(c))
            continue;
        g_string_append_unichar(b, g_unichar_iscntrl(c) || c == 0x2028 || c == 0x2029 ? ' ' : c);
        n++;
    }
    g_free(t);
    g_strstrip(b->str);
    if (!*b->str) {
        g_string_free(b, TRUE);
        return g_strdup(bawaan);
    }
    return g_string_free(b, FALSE);
}
