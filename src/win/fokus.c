/* Windows: aktifkan jendela presentasi sebelum tombol slide dari mode presentasi
 * disuntik, supaya Next tidak masuk ke WhatsApp atau editor yang kebetulan aktif.
 * Padanan fokusJendela() di extension GNOME.
 *
 * Jendela dicari menurut urutan Z (EnumWindows menyebut yang paling atas dulu),
 * jadi jendela cocok yang terakhir dipakai yang menang. Windows menolak
 * SetForegroundWindow dari proses latar, jadi antrean masukan disambungkan dulu ke
 * jendela depan (AttachThreadInput). Bila masih ditolak, tombol F24 (tidak dipakai
 * aplikasi umum; Alt tidak dipakai karena membuka menu peramban) ditekan sekali
 * lewat SendInput supaya proses ini dianggap baru menerima masukan.
 * SPDX-License-Identifier: MIT
 */
#include <windows.h>
#include <string.h>

#include "win.h"

typedef struct {
    char **kata;
    HWND hasil;
} Cari;

static gboolean cocok(HWND hwnd, char **kata)
{
    wchar_t judul[512];
    int n = GetWindowTextW(hwnd, judul, G_N_ELEMENTS(judul));
    if (n <= 0)
        return FALSE;
    char *utf8 = g_utf16_to_utf8((const gunichar2 *) judul, n, NULL, NULL, NULL);
    if (!utf8)
        return FALSE;
    char *kecil = g_utf8_strdown(utf8, -1);
    gboolean ok = FALSE;
    for (char **k = kata; *k && !ok; k++)
        ok = **k && strstr(kecil, *k) != NULL;
    g_free(kecil);
    g_free(utf8);
    return ok;
}

static BOOL CALLBACK satu_jendela(HWND hwnd, LPARAM lp)
{
    Cari *c = (Cari *) lp;
    if (!IsWindowVisible(hwnd) || GetWindow(hwnd, GW_OWNER))
        return TRUE;
    LONG_PTR ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
    if (ex & WS_EX_TOOLWINDOW)
        return TRUE;
    if (cocok(hwnd, c->kata)) {
        c->hasil = hwnd;
        return FALSE;
    }
    return TRUE;
}

void win_fokus_jendela(const char *target)
{
    if (!target || !*target)
        return;
    char *kecil = g_utf8_strdown(target, -1);
    char **kata = g_strsplit(kecil, ",", -1);
    g_free(kecil);
    for (char **k = kata; *k; k++)
        g_strstrip(*k);

    HWND depan = GetForegroundWindow();
    if (depan && cocok(depan, kata)) {
        g_strfreev(kata);
        return;
    }

    Cari c = { kata, NULL };
    EnumWindows(satu_jendela, (LPARAM) &c);
    if (c.hasil) {
        if (IsIconic(c.hasil))
            ShowWindow(c.hasil, SW_RESTORE);
        DWORD saya = GetCurrentThreadId();
        DWORD dia = depan ? GetWindowThreadProcessId(depan, NULL) : 0;
        if (dia && dia != saya)
            AttachThreadInput(saya, dia, TRUE);
        SetForegroundWindow(c.hasil);
        BringWindowToTop(c.hasil);
        if (dia && dia != saya)
            AttachThreadInput(saya, dia, FALSE);
        if (GetForegroundWindow() != c.hasil) {
            INPUT k[2] = { 0 };
            k[0].type = k[1].type = INPUT_KEYBOARD;
            k[0].ki.wVk = k[1].ki.wVk = VK_F24;
            k[1].ki.dwFlags = KEYEVENTF_KEYUP;
            SendInput(2, k, sizeof *k);
            SetForegroundWindow(c.hasil);
        }
    }
    g_strfreev(kata);
}
