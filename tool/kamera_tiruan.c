/* Kamera tiruan di PipeWire, untuk uji_layar.mjs. Tiap kali ada program yang disambungkan ke
 * sana, satu baris "dipakai" ditulis. Rekaman layar yang hilang tidak boleh diganti kamera.
 *
 *   cc -o build/kamera_tiruan tool/kamera_tiruan.c $(pkg-config --cflags --libs libpipewire-0.3)
 *
 * SPDX-License-Identifier: MIT
 */
#include <signal.h>
#include <stdio.h>
#include <string.h>

#include <pipewire/pipewire.h>
#include <spa/param/video/format-utils.h>

#define LEBAR  640
#define TINGGI 480

static struct pw_main_loop *loop;
static struct pw_stream *aliran;
static struct spa_source *jam;

static void berhenti(void *data, int sinyal)
{
    pw_main_loop_quit(loop);
}

static void keadaan(void *data, enum pw_stream_state lama, enum pw_stream_state kini, const char *galat)
{
    struct timespec jeda = { 0, 33 * 1000 * 1000 }, henti = { 0, 0 };
    const bool jalan = kini == PW_STREAM_STATE_STREAMING;
    pw_loop_update_timer(pw_main_loop_get_loop(loop), jam, jalan ? &jeda : &henti, jalan ? &jeda : &henti, false);
    if (kini == PW_STREAM_STATE_ERROR || (kini == PW_STREAM_STATE_UNCONNECTED && lama != kini))
        pw_main_loop_quit(loop);
}

static void bentuk(void *data, uint32_t id, const struct spa_pod *param)
{
    if (!param || id != SPA_PARAM_Format)
        return;
    puts("dipakai");
    fflush(stdout);
    uint8_t isi[512];
    struct spa_pod_builder b = SPA_POD_BUILDER_INIT(isi, sizeof isi);
    const struct spa_pod *p = spa_pod_builder_add_object(&b, SPA_TYPE_OBJECT_ParamBuffers, SPA_PARAM_Buffers,
        SPA_PARAM_BUFFERS_buffers, SPA_POD_CHOICE_RANGE_Int(4, 2, 8), SPA_PARAM_BUFFERS_blocks, SPA_POD_Int(1),
        SPA_PARAM_BUFFERS_size, SPA_POD_Int(LEBAR * TINGGI * 4), SPA_PARAM_BUFFERS_stride, SPA_POD_Int(LEBAR * 4));
    pw_stream_update_params(aliran, &p, 1);
}

/* Merah polos: mudah dikenali di gambar yang sampai di iPad. */
static void gambar(void *data, uint64_t kali)
{
    struct pw_buffer *b = pw_stream_dequeue_buffer(aliran);
    if (!b)
        return;
    struct spa_data *d = &b->buffer->datas[0];
    if (d->data) {
        for (int i = 0; i < LEBAR * TINGGI; i++)
            memcpy((uint8_t *) d->data + i * 4, (const uint8_t[]) { 0, 0, 255, 255 }, 4);
        d->chunk->offset = 0;
        d->chunk->stride = LEBAR * 4;
        d->chunk->size = LEBAR * TINGGI * 4;
    }
    pw_stream_queue_buffer(aliran, b);
}

static const struct pw_stream_events kejadian = {
    .version = PW_VERSION_STREAM_EVENTS, .state_changed = keadaan, .param_changed = bentuk,
};

int main(int argc, char **argv)
{
    pw_init(&argc, &argv);
    loop = pw_main_loop_new(NULL);
    struct pw_loop *l = pw_main_loop_get_loop(loop);
    pw_loop_add_signal(l, SIGTERM, berhenti, NULL);
    pw_loop_add_signal(l, SIGINT, berhenti, NULL);
    jam = pw_loop_add_timer(l, gambar, NULL);
    aliran = pw_stream_new_simple(l, "kamera-tiruan", pw_properties_new(
        PW_KEY_MEDIA_CLASS, "Video/Source", PW_KEY_MEDIA_ROLE, "Camera", PW_KEY_NODE_NAME, "kamera-tiruan",
        PW_KEY_NODE_DESCRIPTION, "Kamera tiruan", NULL), &kejadian, NULL);
    uint8_t isi[512];
    struct spa_pod_builder b = SPA_POD_BUILDER_INIT(isi, sizeof isi);
    const struct spa_pod *p = spa_format_video_raw_build(&b, SPA_PARAM_EnumFormat, &(struct spa_video_info_raw) {
        .format = SPA_VIDEO_FORMAT_BGRx, .size = { LEBAR, TINGGI }, .framerate = { 30, 1 } });
    if (pw_stream_connect(aliran, PW_DIRECTION_OUTPUT, PW_ID_ANY,
                          PW_STREAM_FLAG_MAP_BUFFERS | PW_STREAM_FLAG_DRIVER, &p, 1) < 0)
        return 1;
    pw_main_loop_run(loop);
    pw_stream_destroy(aliran);
    pw_main_loop_destroy(loop);
    pw_deinit();
    return 0;
}
