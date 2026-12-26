/* Teks UTF-8 <-> UTF-16, dipakai tsunagupad.exe dan tsunagupad-tray.exe.
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <wchar.h>

/* Selalu menghasilkan teks, tidak pernah NULL: nama berkas, jendela, dan perangkat di Windows
 * bisa berisi setengah emoji, dan bagian yang rusak itu diganti U+FFFD. */
wchar_t *win_utf16(const char *utf8);       /* g_free */
char *win_utf8(const wchar_t *utf16);       /* g_free */
