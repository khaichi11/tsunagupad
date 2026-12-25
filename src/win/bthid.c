/* Mouse dan keyboard Bluetooth untuk iPad di Windows. Perannya hanya terbuka lewat WinRT,
 * jadi dikerjakan program kecil tsunagupad-bluetooth.exe (windows/bluetooth/), yang juga
 * menjelaskan bentuk baris yang lewat di antara keduanya. Di sini program itu dijalankan,
 * diberi laporan, dan keadaannya diteruskan. Pasangannya di Linux src/bthid.c.
 *
 * Pipanya dibaca dan ditulis dari thread sendiri supaya Bluetooth yang macet tidak ikut
 * menahan gambar. SPDX-License-Identifier: MIT
 */
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../bthid.h"
#include "win.h"

/* Sesudah jendelanya ditutup, iPad masih terhubung sebentar: membukanya lagi tidak perlu
 * menyambung dari awal. Selama itu iPad menyembunyikan papan ketik layarnya, jadi singkat. */
#define ISTIRAHAT 15
#define SELESAI ""              /* baris yang menutup pipanya */
#define ULANGI 3                /* kode keluar: minta dijalankan lagi */

/* Satu program yang berjalan, dipegang bersama oleh kedua thread-nya. */
typedef struct {
    HANDLE proses, masuk, keluar;
    GAsyncQueue *antre;
    Bthid *pemilik;             /* hanya disentuh thread utama; NULL = sudah tidak dipedulikan */
} Jalur;

struct _Bthid {
    BthidKabar kabar;
    gpointer user;
    Jalur *jalur;
    BthidKeadaan keadaan;
    char *teks;
    int ulang;
    guint tunda;
};

typedef struct {
    Jalur *jalur;
    char *baris;                /* NULL = programnya berhenti */
    DWORD kode;
} Kabar;

static Bthid *istirahat;
static guint istirahat_timer;

/* ---------- programnya ---------- */

/* TSUNAGUPAD_BLUETOOTH menggantinya saat diuji: program dan argumennya, dipisah "|". */
static GPtrArray *perintah(void)
{
    GPtrArray *a = g_ptr_array_new_with_free_func(g_free);
    const char *ganti = g_getenv("TSUNAGUPAD_BLUETOOTH");
    if (ganti && *ganti) {
        char **w = g_strsplit(ganti, "|", -1);
        for (int i = 0; w[i]; i++)
            g_ptr_array_add(a, g_strdup(w[i]));
        g_strfreev(w);
    } else {
        char *exe = win_exe_path(), *dir = exe ? g_path_get_dirname(exe) : g_strdup(".");
        g_ptr_array_add(a, g_build_filename(dir, "tsunagupad-bluetooth.exe", NULL));
        g_free(dir);
        g_free(exe);
    }
    return a;
}

static gpointer periksa(gpointer data)
{
    GPtrArray *a = perintah();
    g_ptr_array_add(a, g_strdup("--cek"));
    g_ptr_array_add(a, NULL);
    char *hasil = NULL;
    gboolean ada = win_run((const char *const *) a->pdata, NULL, &hasil, NULL, NULL) && strstr(hasil, "ada ya");
    g_free(hasil);
    g_ptr_array_free(a, TRUE);
    return GINT_TO_POINTER(ada);
}

/* Ditanyakan sekali saja, sebab perlu sampai sedetik; main.c memulainya lebih dulu di
 * thread lain supaya jawabannya sudah ada saat jendelanya dibuka. */
gboolean bthid_ada(void)
{
    static GOnce sekali = G_ONCE_INIT;
    return GPOINTER_TO_INT(g_once(&sekali, periksa, NULL));
}

static void jalur_bebas(gpointer data)
{
    Jalur *j = data;
    CloseHandle(j->proses);
    CloseHandle(j->keluar);
    if (j->masuk)
        CloseHandle(j->masuk);
    g_async_queue_unref(j->antre);
}

static gpointer tulis(gpointer data)
{
    Jalur *j = data;
    for (gboolean habis = FALSE; !habis;) {
        char *b = g_async_queue_pop(j->antre);
        DWORD n;
        habis = g_str_equal(b, SELESAI);
        if (!habis)
            WriteFile(j->masuk, b, (DWORD) strlen(b), &n, NULL);    /* gagal = programnya sudah berhenti */
        g_free(b);
    }
    CloseHandle(g_steal_pointer(&j->masuk));
    g_atomic_rc_box_release_full(j, jalur_bebas);
    return NULL;
}

static gboolean sampai(gpointer data);

static void sampaikan(Jalur *j, const char *baris, gsize n, DWORD kode)
{
    Kabar *k = g_new0(Kabar, 1);
    k->jalur = g_atomic_rc_box_acquire(j);
    k->baris = baris ? g_strchomp(g_strndup(baris, n)) : NULL;
    k->kode = kode;
    g_idle_add(sampai, k);
}

static gpointer baca(gpointer data)
{
    Jalur *j = data;
    GString *sisa = g_string_new(NULL);
    char isi[512];
    DWORD n;
    while (ReadFile(j->keluar, isi, sizeof isi, &n, NULL) && n > 0) {
        g_string_append_len(sisa, isi, n);
        for (char *akhir; (akhir = memchr(sisa->str, '\n', sisa->len));) {
            sampaikan(j, sisa->str, (gsize) (akhir - sisa->str), 0);
            g_string_erase(sisa, 0, akhir - sisa->str + 1);
        }
    }
    g_string_free(sisa, TRUE);
    DWORD kode = 1;
    if (WaitForSingleObject(j->proses, 5000) != WAIT_OBJECT_0)
        TerminateProcess(j->proses, 1);
    GetExitCodeProcess(j->proses, &kode);
    sampaikan(j, NULL, 0, kode);
    g_atomic_rc_box_release_full(j, jalur_bebas);
    return NULL;
}

/* Hanya ketiga pegangan ini yang diwariskan. Pipa program ini sendiri tidak ikut, supaya
 * panel langsung tahu bila program ini berhenti. */
static gboolean lahirkan(wchar_t *baris, HANDLE masuk, HANDLE keluar, PROCESS_INFORMATION *pi)
{
    SECURITY_ATTRIBUTES sa = { sizeof sa, NULL, TRUE };
    HANDLE galat;
    if (!DuplicateHandle(GetCurrentProcess(), GetStdHandle(STD_ERROR_HANDLE), GetCurrentProcess(), &galat, 0, TRUE, DUPLICATE_SAME_ACCESS))
        galat = CreateFileW(L"NUL", GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &sa, OPEN_EXISTING, 0, NULL);
    HANDLE waris[] = { masuk, keluar, galat };
    SIZE_T n = 0;
    InitializeProcThreadAttributeList(NULL, 1, 0, &n);
    LPPROC_THREAD_ATTRIBUTE_LIST sifat = g_malloc(n);
    STARTUPINFOEXW si = { .StartupInfo.cb = sizeof si, .lpAttributeList = sifat };
    si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    si.StartupInfo.hStdInput = masuk;
    si.StartupInfo.hStdOutput = keluar;
    si.StartupInfo.hStdError = galat;
    BOOL ok = InitializeProcThreadAttributeList(sifat, 1, 0, &n);
    if (ok) {
        ok = UpdateProcThreadAttribute(sifat, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, waris, sizeof waris, NULL, NULL) &&
             CreateProcessW(NULL, baris, NULL, NULL, TRUE, CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT, NULL, NULL,
                            &si.StartupInfo, pi);
        DeleteProcThreadAttributeList(sifat);
    }
    g_free(sifat);
    CloseHandle(galat);
    return ok;
}

static gboolean jalankan(Bthid *b)
{
    SECURITY_ATTRIBUTES sa = { sizeof sa, NULL, TRUE };
    HANDLE masuk_r, masuk_w, keluar_r, keluar_w;
    if (!CreatePipe(&masuk_r, &masuk_w, &sa, 0))
        return FALSE;
    if (!CreatePipe(&keluar_r, &keluar_w, &sa, 0)) {
        CloseHandle(masuk_r);
        CloseHandle(masuk_w);
        return FALSE;
    }
    SetHandleInformation(masuk_w, HANDLE_FLAG_INHERIT, 0);
    SetHandleInformation(keluar_r, HANDLE_FLAG_INHERIT, 0);

    GPtrArray *a = perintah();
    char *dir = win_state_dir();
    g_ptr_array_add(a, g_strdup("--ulang"));
    g_ptr_array_add(a, g_strdup_printf("%d", b->ulang));
    g_ptr_array_add(a, g_strdup("--ingat"));
    g_ptr_array_add(a, g_build_filename(dir, "ipad-bluetooth", NULL));
    g_ptr_array_add(a, NULL);
    char *baris = win_quote_args((const char *const *) a->pdata);
    wchar_t *w = win_utf16(baris);
    PROCESS_INFORMATION pi = { 0 };
    gboolean ok = lahirkan(w, masuk_r, keluar_w, &pi);
    g_free(w);
    g_free(baris);
    g_free(dir);
    g_ptr_array_free(a, TRUE);
    CloseHandle(masuk_r);
    CloseHandle(keluar_w);
    if (!ok) {
        CloseHandle(masuk_w);
        CloseHandle(keluar_r);
        return FALSE;
    }
    CloseHandle(pi.hThread);

    Jalur *j = g_atomic_rc_box_new0(Jalur);
    j->proses = pi.hProcess;
    j->masuk = masuk_w;
    j->keluar = keluar_r;
    j->antre = g_async_queue_new_full(g_free);
    j->pemilik = b;
    b->jalur = j;
    GString *peta = g_string_new("peta ");
    for (gsize i = 0; i < bthid_peta_n; i++)
        g_string_append_printf(peta, "%02x", bthid_peta[i]);
    g_async_queue_push(j->antre, g_string_free(g_string_append_c(peta, '\n'), FALSE));
    g_thread_unref(g_thread_new("bluetooth-tulis", tulis, g_atomic_rc_box_acquire(j)));
    g_thread_unref(g_thread_new("bluetooth-baca", baca, g_atomic_rc_box_acquire(j)));
    return TRUE;
}

/* Yang sudah masuk antrean, mis. tombol yang dilepas, masih dikirim program itu sebelum
 * berhenti. */
static void lepaskan(Bthid *b)
{
    Jalur *j = g_steal_pointer(&b->jalur);
    if (!j)
        return;
    j->pemilik = NULL;
    g_async_queue_push(j->antre, g_strdup(SELESAI));
    g_atomic_rc_box_release_full(j, jalur_bebas);
}

/* ---------- keadaannya ---------- */

static void ganti(Bthid *b, BthidKeadaan keadaan, const char *teks)
{
    char *lama = b->teks;
    b->keadaan = keadaan;
    b->teks = g_strdup(teks);
    g_free(lama);
    if (b->kabar)
        b->kabar(keadaan, b->teks, b->user);
}

static gboolean sampai(gpointer data)
{
    static const struct { const char *kata; BthidKeadaan keadaan; } daftar[] = {
        { "menunggu", BTHID_MENUNGGU }, { "hampir", BTHID_HAMPIR }, { "tersambung", BTHID_TERSAMBUNG },
        { "lupa", BTHID_LUPA }, { "gagal", BTHID_GAGAL },
    };
    Kabar *k = data;
    Bthid *b = k->jalur->pemilik;
    if (b && k->baris) {
        const char *spasi = strchr(k->baris, ' ');
        gsize n = spasi ? (gsize) (spasi - k->baris) : strlen(k->baris);
        for (guint i = 0; i < G_N_ELEMENTS(daftar); i++) {
            if (strlen(daftar[i].kata) != n || strncmp(k->baris, daftar[i].kata, n) != 0)
                continue;
            if (daftar[i].keadaan == BTHID_TERSAMBUNG)
                b->ulang = 0;
            ganti(b, daftar[i].keadaan, spasi ? spasi + 1 : "");
            break;
        }
    } else if (b) {
        lepaskan(b);
        if (k->kode == ULANGI && b->keadaan != BTHID_GAGAL) {
            b->ulang++;
            if (!jalankan(b))
                ganti(b, BTHID_GAGAL, "berhenti");
        } else if (b->keadaan != BTHID_GAGAL) {
            ganti(b, BTHID_GAGAL, "berhenti");
        }
    }
    g_atomic_rc_box_release_full(k->jalur, jalur_bebas);
    g_free(k->baris);
    g_free(k);
    return G_SOURCE_REMOVE;
}

static gboolean kabari(gpointer data)
{
    Bthid *b = data;
    b->tunda = 0;
    b->kabar(b->keadaan, b->teks, b->user);
    return G_SOURCE_REMOVE;
}

Bthid *bthid_new(BthidKabar kabar, gpointer user)
{
    if (istirahat && !istirahat->jalur)     /* berhenti selagi beristirahat */
        bthid_habis();
    Bthid *b = g_steal_pointer(&istirahat);
    if (istirahat_timer)
        g_source_remove(istirahat_timer);
    istirahat_timer = 0;
    if (!b) {
        b = g_new0(Bthid, 1);
        b->teks = g_strdup(jalankan(b) ? "" : "tidak-ada");
        b->keadaan = b->jalur ? BTHID_MULAI : BTHID_GAGAL;
    }
    b->kabar = kabar;
    b->user = user;
    b->tunda = g_idle_add(kabari, b);
    return b;
}

/* iPad melihat nama komputernya sendiri: Windows tidak menyediakan nama lain. */
const char *bthid_nama(void)
{
    static char *nama;
    wchar_t w[256];
    DWORD n = G_N_ELEMENTS(w);
    if (!nama)
        nama = GetComputerNameExW(ComputerNamePhysicalDnsHostname, w, &n) ? win_utf8(w) : g_strdup(g_get_host_name());
    return nama;
}

const char *bthid_alias(Bthid *b)
{
    return "";
}

void bthid_jawab(Bthid *b, gboolean cocok)
{
    /* Pemasangannya ditanyakan Windows sendiri. */
}

void bthid_kirim(Bthid *b, int laporan, const guint8 *isi)
{
    if (!b->jalur || b->keadaan != BTHID_TERSAMBUNG)
        return;
    char baris[2 * BTHID_MAKS + 8];
    int n = g_snprintf(baris, sizeof baris, "%d ", laporan);
    for (gsize i = 0; i < bthid_ukuran[laporan]; i++)
        n += g_snprintf(baris + n, sizeof baris - (gsize) n, "%02x", isi[i]);
    g_snprintf(baris + n, sizeof baris - (gsize) n, "\n");
    g_async_queue_push(b->jalur->antre, g_strdup(baris));
}

void bthid_free(Bthid *b)
{
    if (b->tunda)
        g_source_remove(b->tunda);
    lepaskan(b);
    g_free(b->teks);
    g_free(b);
}

static gboolean istirahat_habis(gpointer data)
{
    istirahat_timer = 0;
    bthid_habis();
    return G_SOURCE_REMOVE;
}

void bthid_istirahat(Bthid *b)
{
    if (!b->jalur || b->keadaan != BTHID_TERSAMBUNG) {
        bthid_free(b);
        return;
    }
    if (b->tunda)
        g_source_remove(b->tunda);
    b->tunda = 0;
    b->kabar = NULL;
    istirahat = b;
    istirahat_timer = g_timeout_add_seconds(ISTIRAHAT, istirahat_habis, NULL);
}

void bthid_habis(void)
{
    if (istirahat_timer)
        g_source_remove(istirahat_timer);
    istirahat_timer = 0;
    if (istirahat)
        bthid_free(g_steal_pointer(&istirahat));
}
