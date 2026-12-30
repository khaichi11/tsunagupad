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
#include <dwmapi.h>
#include <string.h>

#include "win.h"

typedef struct {
    char **kata;
    HWND hasil;
} Cari;

static gboolean cocok(HWND hwnd, char **kata)
{
    wchar_t judul[512];
    if (GetWindowTextW(hwnd, judul, G_N_ELEMENTS(judul)) <= 0)
        return FALSE;
    char *utf8 = win_utf8(judul);
    char *kecil = g_utf8_strdown(utf8, -1);
    gboolean ok = FALSE;
    for (char **k = kata; *k && !ok; k++)
        ok = **k && strstr(kecil, *k) != NULL;
    g_free(kecil);
    g_free(utf8);
    return ok;
}

/* Jendela biasa yang terlihat di Alt+Tab. */
static gboolean jendela_biasa(HWND hwnd)
{
    return IsWindowVisible(hwnd) && !GetWindow(hwnd, GW_OWNER)
        && !(GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOOLWINDOW);
}

static BOOL CALLBACK satu_jendela(HWND hwnd, LPARAM lp)
{
    Cari *c = (Cari *) lp;
    if (jendela_biasa(hwnd) && cocok(hwnd, c->kata)) {
        c->hasil = hwnd;
        return FALSE;
    }
    return TRUE;
}

static void aktifkan(HWND hwnd)
{
    HWND depan = GetForegroundWindow();
    if (depan == hwnd)
        return;
    if (IsIconic(hwnd))
        ShowWindow(hwnd, SW_RESTORE);
    DWORD saya = GetCurrentThreadId();
    DWORD dia = depan ? GetWindowThreadProcessId(depan, NULL) : 0;
    if (dia && dia != saya)
        AttachThreadInput(saya, dia, TRUE);
    SetForegroundWindow(hwnd);
    BringWindowToTop(hwnd);
    if (dia && dia != saya)
        AttachThreadInput(saya, dia, FALSE);
    if (GetForegroundWindow() != hwnd) {
        INPUT k[2] = { 0 };
        k[0].type = k[1].type = INPUT_KEYBOARD;
        k[0].ki.wVk = k[1].ki.wVk = VK_F24;
        k[1].ki.dwFlags = KEYEVENTF_KEYUP;
        SendInput(2, k, sizeof *k);
        SetForegroundWindow(hwnd);
    }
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
    if (c.hasil)
        aktifkan(c.hasil);
    g_strfreev(kata);
}

/* ---------- daftar jendela untuk mode presentasi ---------- */

typedef struct {
    JsonBuilder *b;
    HMONITOR layar;
    HWND depan;
    guint n;
} Daftar;

/* Nama program tanpa .exe, mis. "Code"; aplikasi Store berjalan di dalam ApplicationFrameHost. */
static char *nama_program(HWND hwnd)
{
    DWORD pid = 0, n = MAX_PATH;
    wchar_t jalur[MAX_PATH];
    GetWindowThreadProcessId(hwnd, &pid);
    HANDLE p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    gboolean ada = p && QueryFullProcessImageNameW(p, 0, jalur, &n);
    if (p)
        CloseHandle(p);
    if (!ada)
        return g_strdup("");
    char *utf8 = win_utf8(jalur);
    char *nama = g_path_get_basename(utf8);
    g_free(utf8);
    char *titik = strrchr(nama, '.');
    if (titik)
        *titik = 0;
    return nama;
}

static BOOL CALLBACK catat_jendela(HWND hwnd, LPARAM lp)
{
    Daftar *d = (Daftar *) lp;
    wchar_t judul[256];
    DWORD tersembunyi = 0;
    /* Aplikasi Store yang ditangguhkan tetap "terlihat"; DWM menandainya cloaked. */
    if (!jendela_biasa(hwnd) || GetWindowTextW(hwnd, judul, G_N_ELEMENTS(judul)) <= 0 || hwnd == GetShellWindow()
        || (SUCCEEDED(DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &tersembunyi, sizeof tersembunyi)) && tersembunyi))
        return TRUE;
    char *utf8 = win_utf8(judul), *program = nama_program(hwnd);
    char *sah = g_utf8_make_valid(utf8, -1), *program_sah = g_utf8_make_valid(program, -1);
    json_builder_begin_object(d->b);
    json_builder_set_member_name(d->b, "id");
    json_builder_add_int_value(d->b, (gint64) (guint32) (ULONG_PTR) hwnd);
    json_builder_set_member_name(d->b, "judul");
    json_builder_add_string_value(d->b, sah);
    json_builder_set_member_name(d->b, "aplikasi");
    json_builder_add_string_value(d->b, program_sah);
    json_builder_set_member_name(d->b, "aktif");
    json_builder_add_boolean_value(d->b, hwnd == d->depan);
    json_builder_set_member_name(d->b, "sini");
    json_builder_add_boolean_value(d->b, MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) == d->layar);
    json_builder_end_object(d->b);
    g_free(program_sah);
    g_free(sah);
    g_free(program);
    g_free(utf8);
    return ++d->n < 40;
}

char *win_jendela_daftar(int x, int y, int w, int h)
{
    POINT tengah = { x + w / 2, y + h / 2 };
    Daftar d = { json_builder_new(), MonitorFromPoint(tengah, MONITOR_DEFAULTTONEAREST), GetForegroundWindow(), 0 };
    json_builder_begin_array(d.b);
    EnumWindows(catat_jendela, (LPARAM) &d);
    json_builder_end_array(d.b);
    JsonNode *akar = json_builder_get_root(d.b);
    char *json = json_to_string(akar, FALSE);
    json_node_unref(akar);
    g_object_unref(d.b);
    return json;
}

void win_jendela_pilih(gint64 id, gboolean bawa, int x, int y, int w, int h)
{
    HWND hwnd = (HWND) (ULONG_PTR) (guint32) id;
    if (!IsWindow(hwnd) || !jendela_biasa(hwnd))
        return;
    if (bawa) {
        gboolean penuh = IsZoomed(hwnd);
        RECT r;
        if (penuh || IsIconic(hwnd))
            ShowWindow(hwnd, SW_RESTORE);
        if (GetWindowRect(hwnd, &r)) {
            int lebar = MIN(r.right - r.left, w), tinggi = MIN(r.bottom - r.top, h);
            SetWindowPos(hwnd, NULL, x + (w - lebar) / 2, y + (h - tinggi) / 2, lebar, tinggi, SWP_NOZORDER | SWP_NOACTIVATE);
        }
        if (penuh)
            ShowWindow(hwnd, SW_MAXIMIZE);
    }
    aktifkan(hwnd);
}
