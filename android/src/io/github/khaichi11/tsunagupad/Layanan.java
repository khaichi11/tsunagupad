/* Memegang sambungan ke laptop dan penangkapan layar selama dipakai, dengan
 * notifikasi yang bisa menghentikannya kapan saja.
 * SPDX-License-Identifier: MIT
 */
package io.github.khaichi11.tsunagupad;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.hardware.display.DisplayManager;
import android.hardware.usb.UsbAccessory;
import android.hardware.usb.UsbManager;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.view.Display;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;

public final class Layanan extends Service implements Tautan.Pendengar, Penyandi.Keluaran {
    static final String USB = "usb", JARINGAN = "jaringan", LAYAR = "layar", BERHENTI = "berhenti";
    private static final int NOTIF = 1;
    private static final String KANAL = "layar";
    private static final long BATAS_ULANG = 20_000;

    enum Keadaan { DIAM, MENYAMBUNG, TUNGGU_IZIN, TERSAMBUNG, TAMPIL }

    /* Dibaca dan ditulis hanya di benang utama. */
    static Layanan kini;
    static Keadaan keadaan = Keadaan.DIAM;
    static String laptop = "", galat;
    static String lewat = "wifi";
    static boolean perluLayar;      // laptop menunggu gambar, pengguna belum ditanya
    static boolean sengaja;         // dihentikan pengguna: jangan menyambung sendiri
    static Runnable pemantau;

    private final Handler utama = new Handler(Looper.getMainLooper());
    private volatile Tautan tautan;
    private volatile Berkas berkas;
    private MediaProjection proyeksi;
    private volatile Penyandi penyandi;
    private JSONObject minta;
    private boolean jeda;
    private long batasUlang;
    private int lebar, tinggi, putar;
    private int laju, lajuMaks, tenang;
    private PowerManager.WakeLock nyala;
    private WifiManager.WifiLock wifi;

    static void mulai(Context c, Intent i) {
        c.startForegroundService(i.setClass(c, Layanan.class));
    }

    static void kontrolBerubah() {
        new Handler(Looper.getMainLooper()).post(() -> {
            if (kini != null)
                kini.kirimInfo();
            if (pemantau != null)
                pemantau.run();
        });
    }

    /** Untuk menu Bagikan; null bila belum tersambung. */
    static Berkas berkasAktif() {
        return kini != null && (keadaan == Keadaan.TERSAMBUNG || keadaan == Keadaan.TAMPIL) ? kini.berkas : null;
    }

    static Tautan tautanAktif() {
        return berkasAktif() == null ? null : kini.tautan;
    }

    private void ubah(Keadaan k) {
        keadaan = k;
        if (k != Keadaan.DIAM)
            latar();
        if (pemantau != null)
            pemantau.run();
    }

    @Override
    public IBinder onBind(Intent i) {
        return null;
    }

    @Override
    public void onCreate() {
        kini = this;
        NotificationChannel k = new NotificationChannel(KANAL, getString(R.string.kanal), NotificationManager.IMPORTANCE_LOW);
        k.setShowBadge(false);
        getSystemService(NotificationManager.class).createNotificationChannel(k);
        getSystemService(DisplayManager.class).registerDisplayListener(pengamat, utama);
        ukurLayar();
    }

    @Override
    public int onStartCommand(Intent i, int flags, int id) {
        String aksi = i == null || i.getAction() == null ? "" : i.getAction();
        if (aksi.equals(LAYAR)) {
            mulaiLayar(i.getIntExtra("kode", 0), i.getParcelableExtra("data"));
            return START_NOT_STICKY;
        }
        latar();
        if (aksi.equals(USB)) {
            sengaja = false;
            sambungUsb(i.getParcelableExtra(UsbManager.EXTRA_ACCESSORY));
        } else if (aksi.equals(JARINGAN)) {
            sengaja = false;
            sambungJaringan();
        } else {
            sengaja = true;
            selesai(null);
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        getSystemService(DisplayManager.class).unregisterDisplayListener(pengamat);
        lepasSemua();
        if (kini == this)
            kini = null;
        keadaan = Keadaan.DIAM;
        if (pemantau != null)
            pemantau.run();
        super.onDestroy();
    }

    /* ---------- notifikasi ---------- */

    private void latar() {
        Intent buka = new Intent(this, Utama.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        Intent henti = new Intent(BERHENTI).setClass(this, Layanan.class);
        PendingIntent pb = PendingIntent.getActivity(this, 0, buka, PendingIntent.FLAG_IMMUTABLE);
        PendingIntent ph = PendingIntent.getService(this, 1, henti, PendingIntent.FLAG_IMMUTABLE);
        String nama = laptop.isEmpty() ? "laptop" : laptop;
        Notification n = new Notification.Builder(this, KANAL)
                .setSmallIcon(R.drawable.ikon_notif)
                .setContentTitle(getString(keadaan == Keadaan.TAMPIL ? R.string.notif_layar
                        : keadaan == Keadaan.TERSAMBUNG ? R.string.notif_sambung : R.string.menyambung, nama))
                .setContentText(keadaan == Keadaan.TAMPIL || keadaan == Keadaan.TERSAMBUNG
                        ? getString(teksLewat()) : null)
                .setContentIntent(pb)
                .setOngoing(true)
                .addAction(new Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ikon_notif),
                        getString(R.string.berhenti), ph).build())
                .build();
        if (Build.VERSION.SDK_INT < 29) {
            startForeground(NOTIF, n);
            return;
        }
        int jenis = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE;
        try {
            startForeground(NOTIF, n, proyeksi != null || bolehLayar
                    ? jenis | ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION : jenis);
        } catch (SecurityException e) {
            startForeground(NOTIF, n, jenis);       // izin layarnya dicabut tepat sebelum ini
        }
    }

    private boolean bolehLayar;

    /** Lewat kabel atau tanpa kabel, untuk ditulis di layar. */
    static int teksLewat() {
        switch (lewat) {
            case "usb":
                return R.string.lewat_usb;
            case "hotspot":
                return R.string.lewat_hotspot;
            case "tailscale":
                return R.string.lewat_tailscale;
            default:
                return R.string.lewat_wifi;
        }
    }

    private void beritahu(String teks) {
        getSystemService(NotificationManager.class).notify(teks.hashCode() | 0x100, new Notification.Builder(this, KANAL)
                .setSmallIcon(R.drawable.ikon_notif).setContentTitle(teks).setAutoCancel(true)
                .setContentIntent(PendingIntent.getActivity(this, 2,
                        new Intent(android.app.DownloadManager.ACTION_VIEW_DOWNLOADS), PendingIntent.FLAG_IMMUTABLE))
                .build());
    }

    /* ---------- sambungan ---------- */

    private void sambungUsb(UsbAccessory a) {
        if (a == null || tautan != null && tautan.usb() && tautan.hidup)
            return;
        lepasTautan();
        galat = null;
        laptop = "";
        try {
            pasang(new TautanUsb(getSystemService(UsbManager.class), a, this));
        } catch (IOException e) {
            selesai(getString(R.string.putus));
        }
    }

    private void sambungJaringan() {
        Laptop l = Laptop.muat(this);
        if (l == null) {
            selesai(null);
            return;
        }
        lepasTautan();
        galat = null;
        laptop = l.nama;
        pasang(new TautanJaringan(this, l, "hp", Laptop.namaHp(), Laptop.rahasia(this), this));
    }

    private void pasang(Tautan t) {
        tautan = t;
        berkas = new Berkas(this, t, nama -> utama.post(() -> beritahu(getString(R.string.diterima, nama))));
        minta = null;
        jeda = false;
        ubah(Keadaan.MENYAMBUNG);
        t.mulai();
    }

    @Override
    public void siap(Tautan t) {
        utama.post(() -> {
            if (t != tautan)
                return;
            batasUlang = 0;
            lewat = t.lewat;
            ubah(proyeksi != null ? Keadaan.TAMPIL : Keadaan.TERSAMBUNG);
            kirimInfo();
        });
    }

    @Override
    public void kabar(Tautan t, int kode, String sebab) {
        utama.post(() -> {
            if (t != tautan)
                return;
            if (kode == Tautan.TUNGGU_IZIN) {
                ubah(Keadaan.TUNGGU_IZIN);
                return;
            }
            lepasTautan();
            if (kode == Tautan.DITOLAK) {
                selesai(sebab == null || sebab.isEmpty() ? getString(R.string.ditolak) : sebab);
                return;
            }
            /* Wi-Fi yang putus sebentar disambung lagi tanpa meminta izin layar ulang. */
            long kini = SystemClock.elapsedRealtime();
            if (!t.usb() && proyeksi != null && (batasUlang == 0 || kini < batasUlang)) {
                if (batasUlang == 0)
                    batasUlang = kini + BATAS_ULANG;
                if (penyandi != null)
                    penyandi.jeda();
                ubah(Keadaan.MENYAMBUNG);
                utama.postDelayed(ulang, 1000);
                return;
            }
            selesai(getString(kode == Tautan.TAK_SAMPAI ? R.string.gagal_sambung : R.string.putus));
        });
    }

    private final Runnable ulang = () -> {
        if (tautan == null && proyeksi != null)
            sambungJaringan();
    };

    @Override
    public void pesan(Tautan t, byte jenis, byte[] b, int off, int len) {
        if (jenis == Tautan.BERKAS) {
            Berkas k = berkas;
            if (k != null && t == tautan)
                k.pesan(b, off, len);
            return;
        }
        byte[] isi = new byte[len];
        System.arraycopy(b, off, isi, 0, len);
        utama.post(() -> {
            if (t == tautan)
                perintah(jenis, isi);
        });
    }

    private void perintah(byte jenis, byte[] d) {
        Kontrol k = Kontrol.kini;
        switch (jenis) {
            case Tautan.MULAI:
                try {
                    minta = new JSONObject(new String(d, StandardCharsets.UTF_8));
                } catch (JSONException e) {
                    return;
                }
                laptop = minta.optString("nama", laptop);
                jeda = false;
                if (proyeksi != null) {
                    ubah(Keadaan.TAMPIL);
                    terapkan();
                } else {
                    ubah(Keadaan.TERSAMBUNG);
                    perluLayar = true;
                    if (Utama.tampak != null)
                        Utama.tampak.mintaLayar();
                }
                break;
            case Tautan.JEDA:
                jeda = true;
                if (penyandi != null)
                    penyandi.jeda();
                break;
            case Tautan.KUNCI:
                if (penyandi != null)
                    penyandi.mintaKunci();
                break;
            case Tautan.SENTUH:
                if (k != null && d.length >= 6)
                    k.sentuh(d[0], (d[2] & 0xff | (d[3] & 0xff) << 8) / 65535f, (d[4] & 0xff | (d[5] & 0xff) << 8) / 65535f);
                break;
            case Tautan.AKSI:
                if (k != null && d.length >= 1)
                    k.aksi(d[0]);
                break;
            case Tautan.TEKS:
                if (k != null)
                    k.teks(new String(d, StandardCharsets.UTF_8));
                break;
            case Tautan.TOMBOL:
                if (k != null && d.length >= 1)
                    k.tombol(d[0] & 0xff);
                break;
            case Tautan.KLIP:
                getSystemService(ClipboardManager.class).setPrimaryClip(
                        ClipData.newPlainText("Tsunagu-Pad", new String(d, StandardCharsets.UTF_8)));
                break;
            default:
                break;
        }
    }

    private void kirimInfo() {
        if (tautan == null || keadaan != Keadaan.TERSAMBUNG && keadaan != Keadaan.TAMPIL)
            return;
        try {
            tautan.kirim(Tautan.INFO, new JSONObject().put("v", 1).put("nama", Laptop.namaHp())
                    .put("sdk", Build.VERSION.SDK_INT).put("w", lebar).put("h", tinggi).put("rot", putar)
                    .put("layar", proyeksi != null).put("kontrol", Kontrol.kini != null)
                    .put("bisa_kontrol", Kontrol.ada(this)).toString());
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    /* ---------- layar ---------- */

    private final DisplayManager.DisplayListener pengamat = new DisplayManager.DisplayListener() {
        @Override
        public void onDisplayAdded(int id) {
        }

        @Override
        public void onDisplayRemoved(int id) {
        }

        @Override
        public void onDisplayChanged(int id) {
            if (id == Display.DEFAULT_DISPLAY && ukurLayar()) {
                kirimInfo();
                terapkan();
            }
        }
    };

    private int dpi;

    private boolean ukurLayar() {
        Display d = getSystemService(DisplayManager.class).getDisplay(Display.DEFAULT_DISPLAY);
        DisplayMetrics m = new DisplayMetrics();
        d.getRealMetrics(m);
        int r = d.getRotation();
        if (m.widthPixels == lebar && m.heightPixels == tinggi && r == putar)
            return false;
        lebar = m.widthPixels;
        tinggi = m.heightPixels;
        putar = r;
        dpi = m.densityDpi;
        return true;
    }

    private MediaProjection tukar(int kode, Intent data) {
        try {
            return getSystemService(MediaProjectionManager.class).getMediaProjection(kode, data);
        } catch (SecurityException e) {
            return null;        // izinnya dicabut sebelum sempat dipakai
        }
    }

    private void mulaiLayar(int kode, Intent data) {
        perluLayar = false;
        if (data == null || tautan == null) {
            latar();
            if (tautan == null)
                selesai(null);
            return;
        }
        /* Jenis layanan "mediaProjection" baru boleh dipakai setelah izinnya diberikan,
         * dan harus sudah dipakai sebelum izinnya ditukar menjadi MediaProjection. */
        bolehLayar = true;
        latar();
        MediaProjection p = tukar(kode, data);
        if (p == null) {
            bolehLayar = false;
            return;
        }
        lepasLayar();
        proyeksi = p;
        p.registerCallback(new MediaProjection.Callback() {
            @Override
            public void onStop() {
                if (proyeksi != p)
                    return;
                lepasLayar();
                if (tautan != null && keadaan == Keadaan.TAMPIL)
                    ubah(Keadaan.TERSAMBUNG);
                kirimInfo();
            }
        }, utama);
        penyandi = new Penyandi(p, dpi, this);
        nyala = getSystemService(PowerManager.class).newWakeLock(PowerManager.SCREEN_DIM_WAKE_LOCK, "tsunagupad:layar");
        nyala.acquire();
        if (Build.VERSION.SDK_INT >= 29 && !tautan.usb()) {
            wifi = ((WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE))
                    .createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, "tsunagupad:layar");
            wifi.acquire();
        }
        ubah(Keadaan.TAMPIL);
        kirimInfo();
        terapkan();
        utama.removeCallbacks(ukur);
        utama.postDelayed(ukur, 500);
    }

    /** Ukuran dan laju mengikuti layar laptop: lebih besar dari itu tidak terlihat. */
    private void terapkan() {
        if (penyandi == null || minta == null || jeda || tautan == null)
            return;
        double lw = minta.optInt("lw", 1920), lh = minta.optInt("lh", 1080);
        double s = Math.min(1, Math.min(lw / lebar, lh / tinggi) * (tinggi > lebar ? 1.5 : 1));
        int w = (int) Math.round(lebar * s), h = (int) Math.round(tinggi * s);
        int maks = minta.optInt("maks", tautan.usb() ? 20000 : 10000) * 1000;
        int fps = Math.max(5, Math.min(60, minta.optInt("fps", 60)));
        lajuMaks = Math.max(1_000_000, (int) Math.min(maks, (double) w * h * fps * 0.16));
        if (laju == 0 || laju > lajuMaks)
            laju = tautan.usb() ? lajuMaks : Math.min(lajuMaks, 5_000_000);
        penyandi.mulai(w, h, laju, fps);
    }

    /* Laju mengikuti jalurnya: turun begitu gambar tertahan, naik perlahan saat lega. */
    private final Runnable ukur = new Runnable() {
        @Override
        public void run() {
            if (penyandi == null)
                return;
            if (tautan != null && keadaan == Keadaan.TAMPIL && !jeda) {
                long t = tautan.telat();
                int baru = laju;
                if (t > 50) {
                    baru = Math.max(700_000, (int) (laju * (t > 120 ? 0.6 : 0.85)));
                    tenang = 0;
                } else if (++tenang >= 4) {
                    baru = Math.min(lajuMaks, laju / 4 * 5);
                    tenang = 2;
                }
                if (baru != laju && lajuMaks > 0) {
                    laju = baru;
                    penyandi.laju(laju);
                }
            }
            utama.postDelayed(this, 500);
        }
    };

    @Override
    public void konfig(int w, int h, ByteBuffer b) {
        Tautan t = tautan;
        if (t == null)
            return;
        int n = b.remaining();
        byte[] d = new byte[Tautan.DEPAN + 5 + n];
        int o = Tautan.DEPAN;
        d[o] = Tautan.KONFIG;
        d[o + 1] = (byte) w;
        d[o + 2] = (byte) (w >> 8);
        d[o + 3] = (byte) h;
        d[o + 4] = (byte) (h >> 8);
        b.get(d, o + 5, n);
        t.kirimGambar(new Tautan.Paket(d, 5 + n, false), true);
    }

    @Override
    public void bingkai(ByteBuffer b, boolean kunci, long ms) {
        Tautan t = tautan;
        if (t == null)
            return;
        int n = b.remaining();
        byte[] d = new byte[Tautan.DEPAN + 6 + n];
        int o = Tautan.DEPAN;
        d[o] = Tautan.GAMBAR;
        d[o + 1] = (byte) (kunci ? 1 : 0);
        for (int i = 0; i < 4; i++)
            d[o + 2 + i] = (byte) (ms >> 8 * i);
        b.get(d, o + 6, n);
        Penyandi p = penyandi;
        if (t.kirimGambar(new Tautan.Paket(d, 6 + n, kunci), false) && p != null)
            p.mintaKunci();
    }

    @Override
    public void gagal(String sebab) {
        utama.post(() -> {
            galat = sebab;
            if (proyeksi != null)
                proyeksi.stop();
        });
    }

    /* ---------- berhenti ---------- */

    private void lepasLayar() {
        bolehLayar = false;
        utama.removeCallbacks(ukur);
        if (penyandi != null)
            penyandi.berhenti();
        penyandi = null;
        MediaProjection p = proyeksi;
        proyeksi = null;
        if (p != null)
            p.stop();
        if (nyala != null && nyala.isHeld())
            nyala.release();
        nyala = null;
        if (wifi != null && wifi.isHeld())
            wifi.release();
        wifi = null;
        laju = 0;
    }

    private void lepasTautan() {
        utama.removeCallbacks(ulang);
        perluLayar = false;
        Tautan t = tautan;
        tautan = null;
        if (berkas != null)
            berkas.putus();
        berkas = null;
        if (t != null)
            t.tutup();
    }

    private void lepasSemua() {
        lepasLayar();
        lepasTautan();
    }

    private void selesai(String sebab) {
        galat = sebab;
        if (tautan != null && tautan.hidup)
            tautan.kirim(Tautan.PAMIT, new byte[0]);
        /* Pesan pamit diberi waktu keluar sebelum jalurnya ditutup. */
        Tautan t = tautan;
        tautan = null;
        if (berkas != null)
            berkas.putus();
        berkas = null;
        if (t != null)
            utama.postDelayed(t::tutup, 150);
        lepasLayar();
        perluLayar = false;
        utama.removeCallbacks(ulang);
        keadaan = Keadaan.DIAM;
        stopForeground(true);
        utama.postDelayed(() -> {
            if (tautan == null)
                stopSelf();
        }, 200);
        if (pemantau != null)
            pemantau.run();
    }
}
