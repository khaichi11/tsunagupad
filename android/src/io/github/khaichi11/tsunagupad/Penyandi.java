/* Layar HP -> H.264, disetel untuk jeda sependek mungkin: gambar langsung dari
 * MediaProjection ke encoder perangkat keras tanpa disalin lewat memori aplikasi.
 * Layar yang diam tidak menghasilkan apa pun.
 * SPDX-License-Identifier: MIT
 */
package io.github.khaichi11.tsunagupad;

import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.projection.MediaProjection;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.view.Surface;

import java.io.IOException;
import java.nio.ByteBuffer;

final class Penyandi extends MediaCodec.Callback {
    interface Keluaran {
        void konfig(int w, int h, ByteBuffer b);
        void bingkai(ByteBuffer b, boolean kunci, long ms);
        void gagal(String sebab);
    }

    /** Sebagian encoder menolak ukuran besar; dicoba lagi lebih kecil. */
    private static final int[] SISI = { Integer.MAX_VALUE, 1600, 1280, 1024, 800 };

    private final MediaProjection proyeksi;
    private final int dpi;
    private final Keluaran keluaran;
    private final HandlerThread benang = new HandlerThread("penyandi", android.os.Process.THREAD_PRIORITY_DISPLAY);
    private final Handler h;

    private VirtualDisplay layar;
    private MediaCodec codec;
    private Surface muka;
    private int w, hh, bps, fps, mintaW, mintaH, sisi;

    Penyandi(MediaProjection proyeksi, int dpi, Keluaran k) {
        this.proyeksi = proyeksi;
        this.dpi = dpi;
        keluaran = k;
        benang.start();
        h = new Handler(benang.getLooper());
    }

    void mulai(int w, int hh, int bps, int fps) {
        h.post(() -> {
            if (codec != null && mintaW == w && mintaH == hh && this.fps == fps) {
                kunci();
                return;
            }
            mintaW = w;
            mintaH = hh;
            this.bps = bps;
            this.fps = fps;
            buka();
        });
    }

    /** Berhenti menyandi tetapi izin menangkap layarnya tetap dipegang. */
    void jeda() {
        h.post(() -> {
            mintaW = 0;
            lepas();
        });
    }

    void mintaKunci() {
        h.post(this::kunci);
    }

    void laju(int bps) {
        h.post(() -> {
            this.bps = bps;
            atur(MediaCodec.PARAMETER_KEY_VIDEO_BITRATE, bps);
        });
    }

    void berhenti() {
        h.post(() -> {
            lepas();
            if (layar != null)
                layar.release();
            layar = null;
            benang.quitSafely();
        });
    }

    private void kunci() {
        atur(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0);
    }

    private void atur(String nama, int nilai) {
        if (codec == null)
            return;
        Bundle b = new Bundle();
        b.putInt(nama, nilai);
        try {
            codec.setParameters(b);
        } catch (IllegalStateException e) {
            /* encoder sedang diganti */
        }
    }

    private void buka() {
        while (sisi < SISI.length) {
            for (int lengkap = 1; lengkap >= 0; lengkap--) {
                lepas();
                try {
                    siapkan(lengkap == 1);
                    return;
                } catch (IOException | RuntimeException e) {
                    if (sisi == SISI.length - 1 && lengkap == 0) {
                        lepas();
                        keluaran.gagal(String.valueOf(e.getMessage()));
                        return;
                    }
                }
            }
            sisi++;
        }
    }

    private void siapkan(boolean lengkap) throws IOException {
        double s = Math.min(1, SISI[sisi] / (double) Math.max(mintaW, mintaH));
        MediaCodec c = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
        codec = c;
        MediaCodecInfo.CodecCapabilities kap = c.getCodecInfo().getCapabilitiesForType(MediaFormat.MIMETYPE_VIDEO_AVC);
        int rw = Math.max(8, kap.getVideoCapabilities().getWidthAlignment());
        int rh = Math.max(8, kap.getVideoCapabilities().getHeightAlignment());
        w = Math.max(rw * 8, (int) Math.round(mintaW * s / rw) * rw);
        hh = Math.max(rh * 8, (int) Math.round(mintaH * s / rh) * rh);

        MediaFormat f = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, w, hh);
        f.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
        f.setInteger(MediaFormat.KEY_BIT_RATE, bps);
        f.setInteger(MediaFormat.KEY_FRAME_RATE, fps);
        f.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 10);
        /* Gambar terakhir disandi sekali lagi saat layar diam, supaya tulisannya tajam. */
        f.setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, 100_000);
        if (lengkap) {
            f.setInteger(MediaFormat.KEY_PRIORITY, 0);
            f.setInteger(MediaFormat.KEY_LATENCY, 1);
            f.setFloat("max-fps-to-encoder", fps);
            f.setInteger(MediaFormat.KEY_COLOR_STANDARD, MediaFormat.COLOR_STANDARD_BT709);
            f.setInteger(MediaFormat.KEY_COLOR_RANGE, MediaFormat.COLOR_RANGE_LIMITED);
            f.setInteger(MediaFormat.KEY_COLOR_TRANSFER, MediaFormat.COLOR_TRANSFER_SDR_VIDEO);
            if (Build.VERSION.SDK_INT >= 29)
                f.setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0);
        }
        c.setCallback(this, h);
        c.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
        muka = c.createInputSurface();
        c.start();

        /* Android 14 ke atas hanya mengizinkan satu layar virtual per izin, jadi
         * layarnya dipakai terus dan hanya ukuran serta permukaannya yang diganti. */
        if (layar == null) {
            layar = proyeksi.createVirtualDisplay("Tsunagu-Pad", w, hh, dpi,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, muka, null, h);
        } else {
            layar.resize(w, hh, dpi);
            layar.setSurface(muka);
        }
    }

    private void lepas() {
        if (layar != null)
            layar.setSurface(null);
        if (codec != null) {
            try {
                codec.stop();
            } catch (IllegalStateException e) {
                /* belum sempat mulai */
            }
            codec.release();
            codec = null;
        }
        if (muka != null)
            muka.release();
        muka = null;
    }

    @Override
    public void onInputBufferAvailable(MediaCodec c, int i) {
        /* masukannya lewat Surface */
    }

    @Override
    public void onOutputBufferAvailable(MediaCodec c, int i, MediaCodec.BufferInfo info) {
        if (c != codec)
            return;
        try {
            ByteBuffer b = c.getOutputBuffer(i);
            if (b != null && info.size > 0) {
                b.position(info.offset).limit(info.offset + info.size);
                if ((info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0)
                    keluaran.konfig(w, hh, b);
                else
                    keluaran.bingkai(b, (info.flags & MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0,
                            info.presentationTimeUs / 1000);
            }
            c.releaseOutputBuffer(i, false);
        } catch (IllegalStateException e) {
            /* encoder sedang diganti */
        }
    }

    @Override
    public void onError(MediaCodec c, MediaCodec.CodecException e) {
        if (c != codec)
            return;
        if (sisi < SISI.length - 1) {
            sisi++;
            buka();
        } else {
            lepas();
            keluaran.gagal(e.getMessage());
        }
    }

    @Override
    public void onOutputFormatChanged(MediaCodec c, MediaFormat f) {
        /* SPS/PPS sudah datang sebagai buffer konfigurasi */
    }
}
