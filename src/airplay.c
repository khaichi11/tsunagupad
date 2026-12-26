/* iPad -> komputer lewat AirPlay: menjalankan UxPlay (open source, GPL) sebagai anak
 * proses dan menyalakannya lagi bila berhenti sendiri. Keluarannya diteruskan apa
 * adanya karena panel membaca keadaan sambungan dari situ. Port tetap (-p) supaya
 * mudah dibuka di firewall.
 *
 * Gambarnya tidak didekode UxPlay, tetapi diserahkan ke jendela Tsunagu-Pad
 * (src/ipad.c) yang sekaligus mengendalikan iPad. Hanya bila itu tidak bisa, UxPlay
 * membuka jendelanya sendiri. SPDX-License-Identifier: MIT
 */
#include <gio/gio.h>
#include <stdio.h>
#include <string.h>
#ifndef G_OS_WIN32
#include <signal.h>
#include <sys/prctl.h>
#else
#include "win/win.h"
#endif

#include "airplay.h"
#include "bahasa.h"
#include "tsunagupad.h"

#define ULANG_MAKS 30           /* detik */

struct _Airplay {
    char *uxplay, *nama;
    AirplayOpsi opsi;
    GPtrArray *args;
    gint64 mulai;
    guint gagal, ulang;
    gboolean jalan;
    gboolean sengaja;           /* sedang dihentikan untuk dinyalakan lagi */
#ifndef G_OS_WIN32
    GSubprocess *proses;
    GDataInputStream *baris;
    GCancellable *batal;
    char *akhir;                /* baris terakhir, untuk menjelaskan kegagalan */
    gboolean habis;             /* keluarannya sudah terbaca semua */
    guint susul;
#endif
};

static void mulai(Airplay *a);

static gboolean mulai_lagi(gpointer data)
{
    Airplay *a = data;
    a->ulang = 0;
    mulai(a);
    return G_SOURCE_REMOVE;
}

/* UxPlay berhenti sendiri (atau gagal dimulai): dicoba lagi, makin lama makin jarang. */
static void berhenti(Airplay *a, const char *sebab)
{
    a->jalan = FALSE;
    if (a->sengaja) {
        a->sengaja = FALSE;
        a->gagal = 0;
        mulai(a);
        return;
    }
    if (g_get_monotonic_time() - a->mulai > 20 * G_USEC_PER_SEC)
        a->gagal = 0;
    a->gagal++;
    if (a->gagal == 3) {
        char *m = g_strdup_printf(_("Penerima AirPlay berhenti terus%s%s"), sebab && *sebab ? ": " : ".", sebab ? sebab : "");
        tsunagu_event("warning", "message", m, NULL);
        g_free(m);
    }
    a->ulang = g_timeout_add_seconds(MIN(ULANG_MAKS, 1u << MIN(a->gagal, 5)), mulai_lagi, a);
}

#ifndef G_OS_WIN32

static void baca(Airplay *a);

static gboolean tak_ditunggu(gpointer data)
{
    Airplay *a = data;
    a->susul = 0;
    berhenti(a, a->akhir);
    return G_SOURCE_REMOVE;
}

static void selesai(GObject *o, GAsyncResult *r, gpointer data)
{
    GError *e = NULL;
    if (!g_subprocess_wait_finish(G_SUBPROCESS(o), r, &e) && g_error_matches(e, G_IO_ERROR, G_IO_ERROR_CANCELLED)) {
        g_error_free(e);
        return;
    }
    g_clear_error(&e);
    Airplay *a = data;
    g_clear_object(&a->proses);
    /* Baris terakhirnya, yang menjelaskan sebabnya, bisa terbaca sesudah prosesnya berakhir. */
    if (a->habis)
        berhenti(a, a->akhir);
    else
        a->susul = g_timeout_add(500, tak_ditunggu, a);
}

static void sebaris(GObject *o, GAsyncResult *r, gpointer data)
{
    GError *e = NULL;
    char *t = g_data_input_stream_read_line_finish(G_DATA_INPUT_STREAM(o), r, NULL, &e);
    if (g_error_matches(e, G_IO_ERROR, G_IO_ERROR_CANCELLED)) {
        g_error_free(e);
        return;
    }
    g_clear_error(&e);
    Airplay *a = data;
    if (G_DATA_INPUT_STREAM(o) != a->baris) {       /* milik proses yang sudah diganti */
        g_free(t);
        return;
    }
    if (!t) {
        a->habis = TRUE;
        if (a->susul) {
            g_source_remove(a->susul);
            tak_ditunggu(a);
        }
        return;
    }
    /* Nama perangkat di catatan UxPlay ditulis orang lain dan belum tentu UTF-8. */
    if (!g_utf8_validate(t, -1, NULL)) {
        char *sah = g_utf8_make_valid(t, -1);
        g_free(t);
        t = sah;
    }
    fprintf(stdout, "%s\n", t);
    fflush(stdout);
    if (*t) {
        g_free(a->akhir);
        a->akhir = t;
    } else {
        g_free(t);
    }
    baca(a);
}

static void baca(Airplay *a)
{
    g_data_input_stream_read_line_async(a->baris, G_PRIORITY_DEFAULT, a->batal, sebaris, a);
}

static void anak(gpointer data)
{
    prctl(PR_SET_PDEATHSIG, SIGTERM);
}

static void mulai(Airplay *a)
{
    a->mulai = g_get_monotonic_time();
    GError *e = NULL;
    GSubprocessLauncher *l = g_subprocess_launcher_new(G_SUBPROCESS_FLAGS_STDOUT_PIPE | G_SUBPROCESS_FLAGS_STDERR_MERGE);
    g_subprocess_launcher_set_child_setup(l, anak, NULL, NULL);
    a->proses = g_subprocess_launcher_spawnv(l, (const char *const *) a->args->pdata, &e);
    g_object_unref(l);
    if (!a->proses) {
        berhenti(a, e->message);
        g_error_free(e);
        return;
    }
    a->jalan = TRUE;
    a->habis = FALSE;
    g_clear_object(&a->baris);
    a->baris = g_data_input_stream_new(g_subprocess_get_stdout_pipe(a->proses));
    baca(a);
    g_subprocess_wait_async(a->proses, a->batal, selesai, a);
}

static void henti(Airplay *a)
{
    g_cancellable_cancel(a->batal);
    if (a->susul)
        g_source_remove(a->susul);
    if (a->proses) {
        g_subprocess_send_signal(a->proses, SIGTERM);
        for (int i = 0; i < 30 && g_subprocess_get_identifier(a->proses); i++) {
            g_main_context_iteration(NULL, FALSE);
            g_usleep(100 * 1000);
        }
        if (g_subprocess_get_identifier(a->proses))
            g_subprocess_force_exit(a->proses);
    }
    /* Panggilan yang dibatalkan harus selesai sebelum datanya dibebaskan. */
    for (int i = 0; i < 1000 && g_main_context_iteration(NULL, FALSE); i++)
        ;
    g_clear_object(&a->proses);
    g_clear_object(&a->baris);
    g_object_unref(a->batal);
    g_free(a->akhir);
}

#else

static void selesai(int kode, gpointer data)
{
    char *t = g_strdup_printf("kode %d", kode);
    berhenti(data, t);
    g_free(t);
}

static void mulai(Airplay *a)
{
    a->mulai = g_get_monotonic_time();
    GError *e = NULL;
    a->jalan = win_uxplay_mulai((const char *const *) a->args->pdata, selesai, a, &e);
    if (!a->jalan) {
        berhenti(a, e->message);
        g_error_free(e);
    }
}

static void henti(Airplay *a)
{
    if (a->jalan)
        win_uxplay_henti(TRUE);
}

#endif

static void tambah(GPtrArray *p, const char *satu, ...)
{
    va_list ap;
    va_start(ap, satu);
    for (const char *s = satu; s; s = va_arg(ap, const char *))
        g_ptr_array_add(p, g_strdup(s));
    va_end(ap);
}

static void susun(Airplay *a)
{
    const AirplayOpsi *o = &a->opsi;
    g_clear_pointer(&a->args, g_ptr_array_unref);
    a->args = g_ptr_array_new_with_free_func(g_free);
#ifndef G_OS_WIN32
    /* UxPlay menahan log bila keluarannya pipe; stdbuf membuatnya per baris. */
    char *stdbuf = g_find_program_in_path("stdbuf");
    if (stdbuf)
        tambah(a->args, stdbuf, "-oL", "-eL", NULL);
    g_free(stdbuf);
#endif
    char fps[16];
    g_snprintf(fps, sizeof fps, "%d", CLAMP(o->fps, 10, 60));
    /* -reset 0: iPad kadang menghentikan paket sebentar saat layar dikunci atau pindah
     * aplikasi. Jeda itu bukan tanda sesi mati. */
    tambah(a->args, a->uxplay, "-n", a->nama, "-nh", "-p", "-fps", fps, "-vsync", "no", "-nohold", "-reset", "0", NULL);
    if (o->gambar) {
        /* Tiap sesi menyambung sendiri ke port itu, dan putus begitu sesinya selesai. */
        char *kirim = g_strdup_printf("config-interval=-1 mtu=60000 pt=96 ! rtpstreampay ! "
                                      "tcpclientsink host=127.0.0.1 port=%d sync=false", o->gambar);
        tambah(a->args, "-vs", "fakesink", "-vrtp", kirim, NULL);
        g_free(kirim);
    } else {
        /* Jendelanya tetap ada supaya sambungan berikutnya langsung terlihat. */
        tambah(a->args, "-nc", NULL);
#ifdef G_OS_WIN32
        /* Direct3D 11: dekoder perangkat keras dan jendela biasa yang bisa dijadikan
         * layar penuh (juga dengan Alt+Enter). */
        tambah(a->args, "-vs", "d3d11videosink", NULL);
#else
        /* Di X11, XVideo memberi jendela terkelola GNOME yang lebih andal daripada
         * overlay OpenGL/VAAPI. Decoder software juga menghindari driver Intel
         * yang kadang berhasil menerima stream tetapi gagal mempresentasikan frame. */
        tambah(a->args, "-avdec", "-vs", "xvimagesink", NULL);
#endif
        if (o->penuh)
            tambah(a->args, "-fs", NULL);
    }
    if (o->pin)
        tambah(a->args, "-pin", NULL);
    if (o->tanpa_suara)
        tambah(a->args, "-a", NULL);
    g_ptr_array_add(a->args, NULL);
}

/* UxPlay sebelum 1.70 belum bisa menyerahkan gambarnya. */
static gboolean bisa_serahkan(const char *uxplay)
{
#ifdef G_OS_WIN32
    return TRUE;                /* bawaan pemasang, versinya sudah pasti */
#else
    const char *const args[] = { "timeout", "3", uxplay, "-h", NULL };
    char *teks = NULL;
    g_spawn_sync(NULL, (char **) args, NULL, G_SPAWN_SEARCH_PATH | G_SPAWN_STDERR_TO_DEV_NULL, NULL, NULL, &teks, NULL, NULL,
                 NULL);
    gboolean ya = teks && strstr(teks, "-vrtp");
    g_free(teks);
    return ya;
#endif
}

Airplay *airplay_new(const char *uxplay, const AirplayOpsi *o)
{
    Airplay *a = g_new0(Airplay, 1);
    a->uxplay = g_strdup(uxplay);
    a->nama = g_strdup(o->nama);
    a->opsi = *o;
    if (a->opsi.gambar && !bisa_serahkan(uxplay))
        a->opsi.gambar = 0;
#ifndef G_OS_WIN32
    a->batal = g_cancellable_new();
#endif
    susun(a);
    mulai(a);
    return a;
}

static void ulangi(Airplay *a)
{
    if (!a->jalan || a->sengaja)
        return;
    a->sengaja = TRUE;
#ifdef G_OS_WIN32
    win_uxplay_henti(FALSE);
    berhenti(a, NULL);
#else
    g_subprocess_send_signal(a->proses, SIGTERM);
#endif
}

/* AirPlay tidak punya cara meminta iPad berhenti; sesinya diputus dari sisi ini. */
void airplay_putus(Airplay *a)
{
    if (a && a->opsi.gambar)
        ulangi(a);
}

void airplay_jendela_sendiri(Airplay *a)
{
    if (!a || !a->opsi.gambar)
        return;
    a->opsi.gambar = 0;
    susun(a);
    ulangi(a);
}

void airplay_free(Airplay *a)
{
    if (!a)
        return;
    if (a->ulang)
        g_source_remove(a->ulang);
    henti(a);
    g_ptr_array_unref(a->args);
    g_free(a->uxplay);
    g_free(a->nama);
    g_free(a);
}
