/* Lihat teks.h.
 * SPDX-License-Identifier: MIT
 */
#include <glib.h>
#include <windows.h>

#include "teks.h"

wchar_t *win_utf16(const char *utf8)
{
    if (!utf8)
        utf8 = "";
    int n = MultiByteToWideChar(CP_UTF8, 0, utf8, -1, NULL, 0);
    wchar_t *w = g_new0(wchar_t, MAX(n, 1));
    MultiByteToWideChar(CP_UTF8, 0, utf8, -1, w, n);
    return w;
}

char *win_utf8(const wchar_t *utf16)
{
    if (!utf16)
        utf16 = L"";
    int n = WideCharToMultiByte(CP_UTF8, 0, utf16, -1, NULL, 0, NULL, NULL);
    char *s = g_malloc0(MAX(n, 1));
    WideCharToMultiByte(CP_UTF8, 0, utf16, -1, s, n, NULL, NULL);
    return s;
}
