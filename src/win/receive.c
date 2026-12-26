/* iPad -> Windows: menjalankan UxPlay (penerima AirPlay open source, GPL)
 * yang ikut terpasang bersama Tsunagu-Pad. Yang menjaganya tetap jalan ada di
 * src/airplay.c.
 *
 * UxPlay versi ini membawa penyiar mDNS sendiri, jadi Bonjour dari Apple
 * tidak perlu dipasang. Penyiar itu hanya mengumumkan di satu adaptor
 * jaringan; lewat tambalan kecil (windows/uxplay-mdns-interface.patch)
 * adaptornya dipilih di sini. UxPlay dijalankan di dalam job object: bila
 * proses ini dihentikan dengan cara apa pun, UxPlay ikut berhenti.
 * SPDX-License-Identifier: MIT
 */
#include <windows.h>
#include <gio/gio.h>
#include <psapi.h>
#include <string.h>
#include <tlhelp32.h>

#include "../bahasa.h"
#include "lahirkan.h"
#include "win.h"

static HANDLE child, job;
static WinSelesai child_selesai;
static gpointer child_user;
static guint child_gen;

/* UxPlay yang tertinggal (mis. setelah panel ditutup paksa) masih memegang
 * port AirPlay dan nama penerimanya; dihentikan dulu sebelum mulai. Hanya
 * UxPlay milik Tsunagu-Pad sendiri yang disentuh. */
void win_stop_stale_uxplay(const char *uxplay)
{
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE)
        return;
    PROCESSENTRY32W e = { .dwSize = sizeof e };
    for (BOOL ok = Process32FirstW(snap, &e); ok; ok = Process32NextW(snap, &e)) {
        if (_wcsicmp(e.szExeFile, L"uxplay.exe") != 0)
            continue;
        HANDLE p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE | SYNCHRONIZE,
                               FALSE, e.th32ProcessID);
        if (!p)
            continue;
        wchar_t path[MAX_PATH * 2];
        DWORD n = G_N_ELEMENTS(path);
        if (QueryFullProcessImageNameW(p, 0, path, &n)) {
            char *utf8 = win_utf8(path);
            if (g_ascii_strcasecmp(utf8, uxplay) == 0 && TerminateProcess(p, 1))
                WaitForSingleObject(p, 3000);
            g_free(utf8);
        }
        CloseHandle(p);
    }
    CloseHandle(snap);
}

typedef struct {
    HANDLE proses;
    guint gen;
    DWORD kode;
} Tunggu;

static gboolean child_habis(gpointer data)
{
    Tunggu *t = data;
    /* Yang sudah dihentikan sendiri tidak dilaporkan. */
    if (t->gen == child_gen && child) {
        CloseHandle(child);
        child = NULL;
        child_selesai((int) t->kode, child_user);
    }
    CloseHandle(t->proses);
    g_free(t);
    return G_SOURCE_REMOVE;
}

static gpointer tunggu(gpointer data)
{
    Tunggu *t = data;
    WaitForSingleObject(t->proses, INFINITE);
    GetExitCodeProcess(t->proses, &t->kode);
    g_idle_add(child_habis, t);
    return NULL;
}

/* args[0] = uxplay.exe. selesai dipanggil di thread utama bila UxPlay berhenti sendiri. */
gboolean win_uxplay_mulai(const char *const *args, WinSelesai selesai, gpointer user, GError **error)
{
    /* Bila Mobile Hotspot menyala, iPad hampir pasti tersambung lewat situ
     * (jaringan kampus seperti eduroam memblokir perangkat saling melihat),
     * jadi iPad hanya bisa menemukan penerima ini bila diumumkan di sana.
     * Tanpa tambalan, UxPlay selalu melewati adaptor hotspot. */
    static char *sendiri;               /* nilai yang dipasang program ini, bukan pengguna */
    const char *network = "lan";
    const char *preset = g_getenv("UXPLAY_MDNS_IPV4");
    if (preset && *preset && g_strcmp0(preset, sendiri) != 0) {
        network = "custom";
    } else {
        char *hotspot = win_hotspot_address();
        g_free(sendiri);
        sendiri = hotspot;
        if (hotspot) {
            g_setenv("UXPLAY_MDNS_IPV4", hotspot, TRUE);
            network = "hotspot";
        } else {
            g_unsetenv("UXPLAY_MDNS_IPV4");
        }
    }

    if (!job) {
        job = CreateJobObjectW(NULL, NULL);
        if (job) {
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION limit;
            memset(&limit, 0, sizeof limit);
            limit.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limit, sizeof limit);
        }
    }

    /* stdin milik panel hanya untuk program ini; UxPlay diberi NUL. */
    HANDLE nul = CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL);
    PROCESS_INFORMATION pi = { 0 };
    char *cmdline = win_quote_args(args);
    wchar_t *wcmd = win_utf16(cmdline);
    BOOL ok = win_lahirkan(wcmd, CREATE_SUSPENDED, nul, GetStdHandle(STD_OUTPUT_HANDLE), GetStdHandle(STD_ERROR_HANDLE), &pi);
    DWORD galat = GetLastError();
    g_free(wcmd);
    g_free(cmdline);
    if (nul != INVALID_HANDLE_VALUE)
        CloseHandle(nul);
    if (!ok) {
        char *msg = g_win32_error_message(galat);
        g_set_error(error, G_IO_ERROR, G_IO_ERROR_FAILED, _("UxPlay gagal dijalankan: %s"), msg);
        g_free(msg);
        return FALSE;
    }
    if (job)
        AssignProcessToJobObject(job, pi.hProcess);
    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);
    child = pi.hProcess;
    child_selesai = selesai;
    child_user = user;
    tsunagu_event("receiver", "state", "starting", "network", network, NULL);

    Tunggu *t = g_new0(Tunggu, 1);
    t->gen = ++child_gen;
    if (!DuplicateHandle(GetCurrentProcess(), child, GetCurrentProcess(), &t->proses, 0, FALSE, DUPLICATE_SAME_ACCESS)) {
        g_free(t);
        return TRUE;                    /* tetap jalan, hanya tidak dijaga */
    }
    g_thread_unref(g_thread_new("uxplay", tunggu, t));
    return TRUE;
}

/* Konsolnya hanya dipakai program ini dan yang dijalankannya, seperti dari panel. */
static gboolean konsol_sendiri(void)
{
    DWORD id[16], n = GetConsoleProcessList(id, G_N_ELEMENTS(id));
    HANDLE snap = n && n <= G_N_ELEMENTS(id) ? CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) : INVALID_HANDLE_VALUE;
    if (snap == INVALID_HANDLE_VALUE) {
        g_printerr("UxPlay dihentikan tanpa pamit: %lu proses di konsol ini\n", (unsigned long) n);
        return FALSE;
    }
    DWORD ini = GetCurrentProcessId();
    char *asing = NULL;
    PROCESSENTRY32W e = { .dwSize = sizeof e };
    for (BOOL ok = Process32FirstW(snap, &e); ok && !asing; ok = Process32NextW(snap, &e))
        for (DWORD i = 0; i < n; i++)
            if (id[i] == e.th32ProcessID && id[i] != ini && e.th32ParentProcessID != ini)
                asing = win_utf8(e.szExeFile);
    CloseHandle(snap);
    if (asing)
        g_printerr("UxPlay dihentikan tanpa pamit: konsol ini juga dipakai %s\n", asing);
    gboolean ya = !asing;
    g_free(asing);
    return ya;
}

/* pamit: UxPlay mengirim kabar mDNS supaya namanya langsung hilang dari daftar Screen
 * Mirroring di iPad. Ctrl+C sampai ke semua proses di konsol yang sama: program ini
 * mengabaikannya (win_quit_watch), tetapi yang lain di terminal pengguna akan ikut mati.
 * Tanpa pamit bila akan langsung dinyalakan lagi. */
void win_uxplay_henti(gboolean pamit)
{
    if (!child)
        return;
    child_gen++;
    BOOL tahu = pamit && (win_dihentikan_konsol() ||
                          (konsol_sendiri() && GenerateConsoleCtrlEvent(CTRL_C_EVENT, 0)));
    if (!tahu || WaitForSingleObject(child, 3000) != WAIT_OBJECT_0) {
        TerminateProcess(child, 0);
        WaitForSingleObject(child, 2000);
    }
    CloseHandle(child);
    child = NULL;
}
