/* Jendela tanpa bilah alamat untuk layar HP, Jetson, dan berkas yang ditinjau, memakai Chrome, Chromium,
 * atau Edge yang sudah terpasang (Firefox sebagai cadangan, dengan jendela biasa).
 * Browser sudah punya dekoder video dan gambar yang ringan, dan sama di Linux dan
 * Windows, jadi tidak perlu membawa pustaka tampilan sendiri.
 *
 * Profilnya terpisah dari browser sehari-hari: tidak menyentuh tab, riwayat, atau
 * akun pengguna, dan jendelanya bisa ditutup program ini begitu kabel dicabut.
 * SPDX-License-Identifier: MIT
 */
#include <gio/gio.h>
#include <stdio.h>
#include <string.h>
#ifdef G_OS_WIN32
#include <windows.h>
#include "win/win.h"
#else
#include <signal.h>
#include <sys/prctl.h>
#endif

#include "bahasa.h"
#include "jendela.h"
#include "tsunagupad.h"

#define TUNGGU_PAKSA 2000       /* browser yang tidak mau berhenti dihentikan sesudah ini, ms */
#define TUNGGU_GILIRAN 3000

struct _Jendela {
    gint ref;
    gboolean lepas;             /* pemiliknya sudah tidak peduli */
    gboolean tampil;            /* halamannya sudah tersambung */
    gboolean diulang;
    char *folder, **argv;
    gint64 batas;               /* paling lama menunggu jendela sebelumnya berhenti */
    JendelaTutup tutup;
    gpointer user;
#ifdef G_OS_WIN32
    HANDLE proses, job;
    DWORD pid;
#else
    GSubprocess *proses;
#endif
};

/* Browser yang prosesnya masih ada, termasuk yang sedang menutup. */
static GSList *berjalan;

static void proses_lepas(Jendela *j)
{
#ifdef G_OS_WIN32
    if (j->proses)
        CloseHandle(j->proses);
    if (j->job)
        CloseHandle(j->job);
    j->proses = j->job = NULL;
#else
    g_clear_object(&j->proses);
#endif
}

static void jendela_unref(Jendela *j)
{
    if (!g_atomic_int_dec_and_test(&j->ref))
        return;
    proses_lepas(j);
    g_strfreev(j->argv);
    g_free(j->folder);
    g_free(j);
}

/* Browser yang dipakai. *chromium = TRUE bila memahami --app. */
static char *cari_browser(gboolean *chromium)
{
    *chromium = TRUE;
    const char *paksa = g_getenv("TSUNAGUPAD_BROWSER");
    if (paksa && *paksa) {
        char *dasar = g_path_get_basename(paksa);
        *chromium = !strstr(dasar, "firefox");
        g_free(dasar);
        return g_strdup(paksa);
    }
#ifdef G_OS_WIN32
    static const wchar_t *const nama[] = { L"chrome.exe", L"msedge.exe", L"brave.exe", L"firefox.exe" };
    static const HKEY akar[] = { HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE };
    for (guint i = 0; i < G_N_ELEMENTS(nama); i++)
        for (guint r = 0; r < G_N_ELEMENTS(akar); r++) {
            wchar_t kunci[128], isi[MAX_PATH * 2];
            DWORD n = sizeof isi;
            _snwprintf(kunci, G_N_ELEMENTS(kunci), L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\%ls", nama[i]);
            if (RegGetValueW(akar[r], kunci, NULL, RRF_RT_REG_SZ, NULL, isi, &n) != ERROR_SUCCESS)
                continue;
            char *path = win_utf8(isi);
            if (g_file_test(path, G_FILE_TEST_IS_REGULAR)) {
                *chromium = i != 3;
                return path;
            }
            g_free(path);
        }
    return NULL;
#else
    static const char *const nama[] = { "google-chrome-stable", "google-chrome", "chromium", "chromium-browser",
                                        "microsoft-edge-stable", "microsoft-edge", "brave-browser", "vivaldi-stable",
                                        "firefox" };
    for (guint i = 0; i < G_N_ELEMENTS(nama); i++) {
        char *p = g_find_program_in_path(nama[i]);
        if (p) {
            *chromium = i + 1 < G_N_ELEMENTS(nama);
            return p;
        }
    }
    return NULL;
#endif
}

gboolean jendela_bisa(void)
{
    gboolean chromium;
    char *browser = cari_browser(&chromium);
    g_free(browser);
    return browser != NULL;
}

static char *folder_profil(const char *browser, const char *profil)
{
    const char *dasar = g_get_user_cache_dir();
    char *d;
#ifndef G_OS_WIN32
    /* Browser dari snap hanya boleh menulis di foldernya sendiri. Di Ubuntu, /usr/bin/firefox dan
     * /usr/bin/chromium-browser hanyalah skrip yang menjalankan snap-nya. */
    const char *nama = strstr(browser, "firefox") ? "firefox" : strstr(browser, "chromium") ? "chromium" : "";
    char *asli = g_file_read_link(browser, NULL), *di_snap = g_build_filename("/snap/bin", nama, NULL);
    gboolean snap = g_str_has_prefix(browser, "/snap/") || (asli && strstr(asli, "snap")) ||
                    (*nama && g_file_test(di_snap, G_FILE_TEST_EXISTS));
    g_free(asli);
    g_free(di_snap);
    if (snap) {
        d = g_build_filename(g_get_home_dir(), "snap", *nama ? nama : "chromium", "common", "tsunagupad", profil, NULL);
        g_mkdir_with_parents(d, 0700);
        return d;
    }
#endif
    d = g_build_filename(dasar, "tsunagupad", "jendela", profil, NULL);
    g_mkdir_with_parents(d, 0700);
    return d;
}

/* Profil Firefox yang baru menampilkan sambutan, kebijakan data, dan tawaran menjadi browser utama
 * di tab lain, dan menahan gambar bergerak yang belum disentuh. */
static void setelan_firefox(const char *folder)
{
    static const char isi[] =
        "user_pref(\"browser.aboutwelcome.enabled\", false);\n"
        "user_pref(\"browser.shell.checkDefaultBrowser\", false);\n"
        "user_pref(\"browser.startup.homepage_override.mstone\", \"ignore\");\n"
        "user_pref(\"browser.sessionstore.resume_from_crash\", false);\n"
        "user_pref(\"datareporting.policy.dataSubmissionEnabled\", false);\n"
        "user_pref(\"datareporting.healthreport.uploadEnabled\", false);\n"
        "user_pref(\"media.autoplay.default\", 0);\n"
        "user_pref(\"signon.rememberSignons\", false);\n"
        "user_pref(\"termsofuse.bypassNotification\", true);\n"
        "user_pref(\"toolkit.telemetry.reportingpolicy.firstRun\", false);\n"
        "user_pref(\"trailhead.firstrun.didSeeAboutWelcome\", true);\n";
    char *path = g_build_filename(folder, "user.js", NULL);
    g_file_set_contents(path, isi, -1, NULL);
    g_free(path);
}

static gboolean giliran(gpointer data);

/* Browsernya berhenti. */
static gboolean selesai(gpointer data)
{
    Jendela *j = data;
    berjalan = g_slist_remove(berjalan, j);
    if (!j->lepas && !j->tampil && !j->diulang) {
        /* Belum sempat menampilkan apa pun, jadi bukan ditutup pengguna. */
        j->diulang = TRUE;
        proses_lepas(j);
        g_timeout_add(300, giliran, j);
        return G_SOURCE_REMOVE;
    }
    if (!j->lepas && j->tutup)
        j->tutup(j->user);
    jendela_unref(j);
    return G_SOURCE_REMOVE;
}

#ifdef G_OS_WIN32
static gpointer tunggu(gpointer data)
{
    Jendela *j = data;
    WaitForSingleObject(j->proses, INFINITE);
    g_idle_add(selesai, j);
    return NULL;
}
#else
static void tunggu(GObject *o, GAsyncResult *r, gpointer data)
{
    g_subprocess_wait_finish(G_SUBPROCESS(o), r, NULL);
    selesai(data);
}

static void anak(gpointer data)
{
    prctl(PR_SET_PDEATHSIG, SIGTERM);
}
#endif

/* Berhasil: acuan milik penunggu prosesnya dipegang sampai browsernya berhenti. */
static gboolean luncurkan(Jendela *j, GError **error)
{
#ifdef G_OS_WIN32
    char *baris = win_quote_args((const char *const *) j->argv);
    wchar_t *w = win_utf16(baris);
    STARTUPINFOW si = { .cb = sizeof si };
    PROCESS_INFORMATION pi = { 0 };
    BOOL ok = CreateProcessW(NULL, w, NULL, NULL, FALSE, CREATE_SUSPENDED | CREATE_BREAKAWAY_FROM_JOB, NULL, NULL, &si, &pi);
    if (!ok)
        ok = CreateProcessW(NULL, w, NULL, NULL, FALSE, CREATE_SUSPENDED, NULL, NULL, &si, &pi);
    DWORD galat = GetLastError();
    g_free(w);
    g_free(baris);
    if (!ok) {
        char *m = g_win32_error_message(galat);
        g_set_error(error, G_IO_ERROR, G_IO_ERROR_FAILED, _("Browser tidak bisa dibuka: %s"), m);
        g_free(m);
        return FALSE;
    }
    j->proses = pi.hProcess;
    j->pid = pi.dwProcessId;
    j->job = CreateJobObjectW(NULL, NULL);
    if (j->job) {
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION batas;
        memset(&batas, 0, sizeof batas);
        batas.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(j->job, JobObjectExtendedLimitInformation, &batas, sizeof batas);
        AssignProcessToJobObject(j->job, pi.hProcess);
    }
    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);
    g_thread_unref(g_thread_new("jendela", tunggu, j));
#else
    GSubprocessLauncher *l = g_subprocess_launcher_new(G_SUBPROCESS_FLAGS_STDOUT_SILENCE | G_SUBPROCESS_FLAGS_STDERR_SILENCE);
    g_subprocess_launcher_set_child_setup(l, anak, NULL, NULL);
    j->proses = g_subprocess_launcher_spawnv(l, (const char *const *) j->argv, error);
    g_object_unref(l);
    if (!j->proses)
        return FALSE;
    g_subprocess_wait_async(j->proses, NULL, tunggu, j);
#endif
    berjalan = g_slist_prepend(berjalan, j);
    return TRUE;
}

/* Browser baru dengan profil yang sama menitipkan halamannya kepada yang lama. Bila yang lama
 * sedang menutup, halaman itu tidak pernah tampil, jadi yang baru menunggu gilirannya. */
static gboolean yang_lama_menutup(const char *folder)
{
    for (GSList *l = berjalan; l; l = l->next)
        if (((Jendela *) l->data)->lepas && g_str_equal(((Jendela *) l->data)->folder, folder))
            return TRUE;
    return FALSE;
}

static gboolean giliran(gpointer data)
{
    Jendela *j = data;
    if (!j->lepas) {
        if (yang_lama_menutup(j->folder) && g_get_monotonic_time() < j->batas)
            return G_SOURCE_CONTINUE;
        GError *e = NULL;
        if (luncurkan(j, &e))
            return G_SOURCE_REMOVE;
        tsunagu_event("error", "message", e->message, NULL);
        g_error_free(e);
        if (j->tutup)
            j->tutup(j->user);
    }
    jendela_unref(j);
    return G_SOURCE_REMOVE;
}

Jendela *jendela_buka(const char *url, const char *profil, int lebar, int tinggi, const char *tambahan,
                      JendelaTutup tutup, gpointer user, GError **error)
{
    gboolean chromium;
    char *browser = cari_browser(&chromium);
    if (!browser) {
        g_set_error_literal(error, G_IO_ERROR, G_IO_ERROR_NOT_FOUND,
                            _("Pasang Google Chrome, Chromium, atau Edge untuk membuka jendelanya."));
        return NULL;
    }
    char *folder = folder_profil(browser, profil);
    GPtrArray *a = g_ptr_array_new_with_free_func(g_free);
    g_ptr_array_add(a, g_strdup(browser));
    if (chromium) {
        g_ptr_array_add(a, g_strdup_printf("--app=%s", url));
        g_ptr_array_add(a, g_strdup_printf("--user-data-dir=%s", folder));
        g_ptr_array_add(a, g_strdup_printf("--window-size=%d,%d", lebar, tinggi));
        static const char *const lain[] = {
            "--no-first-run", "--no-default-browser-check", "--disable-sync", "--disable-extensions",
            "--disable-component-update", "--disable-background-networking", "--disable-default-apps",
            "--password-store=basic", "--autoplay-policy=no-user-gesture-required",
            /* Jendela yang diperkecil tidak boleh dibekukan: gambarnya terus datang. */
            "--disable-features=Translate,MediaRouter,OptimizationHints,FreezingOnBatterySaver,InfiniteTabsFreezing",
#ifndef G_OS_WIN32
            "--class=tsunagu-pad",
#endif
        };
        for (guint i = 0; i < G_N_ELEMENTS(lain); i++)
            g_ptr_array_add(a, g_strdup(lain[i]));
        if (tambahan)
            g_ptr_array_add(a, g_strdup(tambahan));
    } else {
        setelan_firefox(folder);
        g_ptr_array_add(a, g_strdup("--no-remote"));
        g_ptr_array_add(a, g_strdup("--profile"));
        g_ptr_array_add(a, g_strdup(folder));
        g_ptr_array_add(a, g_strdup("--new-window"));
        g_ptr_array_add(a, g_strdup(url));
    }
    const char *uji = g_getenv("TSUNAGUPAD_BROWSER_ARGS");
    if (uji) {
        char **t = g_strsplit(uji, " ", -1);
        for (int i = 0; t[i]; i++)
            g_ptr_array_add(a, g_strdup(t[i]));
        g_strfreev(t);
    }
    g_ptr_array_add(a, NULL);
    g_free(browser);

    Jendela *j = g_new0(Jendela, 1);
    j->ref = 2;                     /* pemilik dan penunggu prosesnya */
    j->folder = folder;
    j->argv = (char **) g_ptr_array_free(a, FALSE);
    j->tutup = tutup;
    j->user = user;
    if (yang_lama_menutup(folder)) {
        j->batas = g_get_monotonic_time() + TUNGGU_GILIRAN * 1000;
        g_timeout_add(50, giliran, j);
    } else if (!luncurkan(j, error)) {
        j->ref = 1;
        jendela_unref(j);
        return NULL;
    }
    return j;
}

void jendela_tampil(Jendela *j)
{
    if (j)
        j->tampil = TRUE;
}

#ifdef G_OS_WIN32
static BOOL CALLBACK tutup_jendela(HWND h, LPARAM pid)
{
    DWORD p = 0;
    GetWindowThreadProcessId(h, &p);
    if (p == (DWORD) pid && IsWindowVisible(h))
        PostMessageW(h, WM_CLOSE, 0, 0);
    return TRUE;
}
#endif

static gboolean paksa(gpointer data)
{
    Jendela *j = data;
#ifdef G_OS_WIN32
    if (WaitForSingleObject(j->proses, 0) != WAIT_OBJECT_0) {
        if (j->job)
            TerminateJobObject(j->job, 0);
        else
            TerminateProcess(j->proses, 0);
    }
#else
    g_subprocess_force_exit(j->proses);
#endif
    jendela_unref(j);
    return G_SOURCE_REMOVE;
}

void jendela_tutup(Jendela *j)
{
    if (!j)
        return;
    j->lepas = TRUE;
    if (g_slist_find(berjalan, j)) {
#ifdef G_OS_WIN32
        EnumWindows(tutup_jendela, (LPARAM) j->pid);
#else
        g_subprocess_send_signal(j->proses, SIGTERM);
#endif
        g_atomic_int_inc(&j->ref);
        g_timeout_add(TUNGGU_PAKSA, paksa, j);
    }
    jendela_unref(j);
}
