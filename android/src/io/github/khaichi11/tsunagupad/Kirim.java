/* Menu Bagikan -> Tsunagu-Pad: foto, video, dan berkas apa pun ditunjukkan dulu, lalu
 * dikirim ke laptop lewat sambungan yang sedang aktif atau langsung ke laptop yang
 * pernah disambung.
 * SPDX-License-Identifier: MIT
 */
package io.github.khaichi11.tsunagupad;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.OpenableColumns;
import android.text.TextUtils;
import android.text.format.Formatter;
import android.util.Size;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public final class Kirim extends Activity implements Tautan.Pendengar {
    /** Selama ini kiriman yang terputus di tengah masih dicoba lagi. */
    private static final long BATAS_ULANG = 30_000;
    /** Yang ditunjukkan satu per satu sebelum dikirim; sisanya cukup jumlahnya. */
    private static final int CONTOH = 4;

    private static final class Info {
        String nama = "berkas";
        long ukuran = -1;
    }

    private float d;
    private TextView teks;
    private LinearLayout rinci;
    private View gulung;
    private ProgressBar bilah;
    private Button tutup, setuju;
    private final List<Uri> daftar = new ArrayList<>();
    private String tulisan;
    private volatile Tautan sendiri;    // sambungan yang dibuka khusus untuk kiriman ini
    private volatile Berkas berkas;
    private volatile boolean batal;
    private volatile int terkirim;      // banyaknya berkas yang sudah sampai
    private volatile int putusKe;       // terputus berapa kali selama berkas yang sama
    private long batasUlang;            // 0 selama belum pernah terputus di tengah kiriman
    private boolean mengirim, beres;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        bangun();
        getWindow().setLayout(Math.min(dp(432), getResources().getDisplayMetrics().widthPixels), WindowManager.LayoutParams.WRAP_CONTENT);
        setFinishOnTouchOutside(false);

        Intent i = getIntent();
        if (Intent.ACTION_SEND_MULTIPLE.equals(i.getAction())) {
            ArrayList<Uri> l = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (l != null)
                daftar.addAll(l);
        } else {
            Uri u = i.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null)
                daftar.add(u);
        }
        daftar.removeIf(u -> u == null || !ContentResolver.SCHEME_CONTENT.equals(u.getScheme()));
        if (daftar.isEmpty() && i.getCharSequenceExtra(Intent.EXTRA_TEXT) != null)
            tulisan = i.getCharSequenceExtra(Intent.EXTRA_TEXT).toString();
        if (daftar.isEmpty() && tulisan == null) {
            finish();
            return;
        }
        if (tulisan != null || Layanan.berkasAktif() == null && Laptop.muat(this) == null)
            mulai();
        else
            tinjau();
    }

    /** Yang akan dikirim ditunjukkan dulu, dan baru jalan sesudah disetujui. */
    private void tinjau() {
        int n = daftar.size();
        teks.setText(getResources().getQuantityString(R.plurals.kirim_tanya, n, n));
        bilah.setVisibility(View.GONE);
        setuju.setVisibility(View.VISIBLE);
        tutup.setText(R.string.batal);
        setuju.setOnClickListener(v -> {
            gulung.setVisibility(View.GONE);
            setuju.setVisibility(View.GONE);
            tutup.setText(R.string.tutup);
            bilah.setVisibility(View.VISIBLE);
            mulai();
        });
        /* Tempatnya sudah ada sejak awal, supaya tombolnya tidak bergeser selagi akan ditekan. */
        int contoh = Math.min(n, CONTOH);
        for (int i = 0; i < contoh; i++)
            rinci.addView(baris("", "", null));
        if (n > contoh)
            rinci.addView(tulisan(getString(R.string.dan_lainnya, n - contoh), 14, 0x99ebebf5));
        new Thread(() -> {
            for (int i = 0; i < contoh; i++) {
                int ke = i;
                Info f = info(daftar.get(i));
                Bitmap g = kecil(daftar.get(i));
                String ket = f.ukuran < 0 ? "" : Formatter.formatShortFileSize(this, f.ukuran);
                runOnUiThread(() -> {
                    rinci.removeViewAt(ke);
                    rinci.addView(baris(f.nama, ket, g), ke);
                });
            }
        }, "tinjau-kiriman").start();
    }

    private Info info(Uri u) {
        Info i = new Info();
        try (Cursor c = getContentResolver().query(u, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE },
                null, null, null)) {
            /* Sebagian aplikasi mengembalikan kolomnya dalam susunan sendiri, atau hanya sebagian. */
            if (c != null && c.moveToFirst()) {
                int nama = c.getColumnIndex(OpenableColumns.DISPLAY_NAME), ukuran = c.getColumnIndex(OpenableColumns.SIZE);
                if (nama >= 0 && !c.isNull(nama))
                    i.nama = c.getString(nama);
                if (ukuran >= 0 && !c.isNull(ukuran))
                    i.ukuran = c.getLong(ukuran);
            }
        } catch (RuntimeException e) {
            /* penyedia yang tidak mendukung pertanyaan ini */
        }
        return i;
    }

    private Bitmap kecil(Uri u) {
        try {
            return Build.VERSION.SDK_INT >= 29 ? getContentResolver().loadThumbnail(u, new Size(160, 160), null) : null;
        } catch (IOException | RuntimeException e) {
            return null;    /* bukan foto atau video */
        }
    }

    private void mulai() {
        if (batal)
            return;
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        Berkas k = Layanan.berkasAktif();
        if (k != null) {
            jalan(k, Layanan.tautanAktif());
            return;
        }
        Laptop l = Laptop.muat(this);
        if (l == null) {
            if (batasUlang == 0)
                berhenti(getString(R.string.kirim_belum));
            else
                ulangi(R.string.putus);
            return;
        }
        teks.setText(getString(R.string.menyambung, l.nama));
        Tautan t = new TautanJaringan(this, l, "berkas", Laptop.namaHp(), Laptop.rahasia(this), this);
        berkas = new Berkas(this, t, n -> { });
        sendiri = t;
        t.mulai();
    }

    /** Berkas yang belum selesai dikirim lagi dari awal; sisa potongannya dibuang laptop. */
    private void ulangi(int pesan) {
        if (SystemClock.elapsedRealtime() >= batasUlang) {
            berhenti(getString(pesan));
            return;
        }
        teks.setText(R.string.putus_ulang);
        bilah.setIndeterminate(true);
        teks.postDelayed(this::mulai, 1000);
    }

    @Override
    protected void onDestroy() {
        batal = true;
        if (sendiri != null)
            sendiri.tutup();
        if (berkas != null)
            berkas.putus();
        super.onDestroy();
    }

    @Override
    public void siap(Tautan t) {
        runOnUiThread(() -> {
            if (t == sendiri && !batal)
                jalan(berkas, t);
        });
    }

    @Override
    public void pesan(Tautan t, byte jenis, byte[] b, int off, int len) {
        if (jenis == Tautan.BERKAS && t == sendiri)
            berkas.pesan(b, off, len);
    }

    @Override
    public void kabar(Tautan t, int kode, String sebab) {
        if (t != sendiri)
            return;
        if (kode != Tautan.TUNGGU_IZIN)
            berkas.putus();
        runOnUiThread(() -> {
            if (batal || beres || mengirim)
                return;     /* kiriman yang sedang jalan tahu sendiri kalau sambungannya hilang */
            if (kode == Tautan.TUNGGU_IZIN)
                teks.setText(R.string.tunggu_izin);
            else if (kode == Tautan.DITOLAK && sebab != null && !sebab.isEmpty())
                berhenti(sebab);
            else
                ulangi(kode == Tautan.TAK_SAMPAI ? R.string.gagal_sambung : R.string.putus);
        });
    }

    private void jalan(Berkas k, Tautan t) {
        if (tulisan != null) {
            t.kirim(Tautan.KLIP, tulisan);
            selesai(getString(R.string.klip_terkirim));
            return;
        }
        mengirim = true;
        new Thread(() -> {
            String gagal = null;
            boolean putus = false;
            while (gagal == null && !putus && terkirim < daftar.size()) {
                if (batal)
                    return;
                Uri u = daftar.get(terkirim);
                Info i = info(u);
                String judul = getString(R.string.kirim_jalan, i.nama, terkirim + 1, daftar.size());
                long total = i.ukuran;
                runOnUiThread(() -> {
                    teks.setText(judul);
                    bilah.setIndeterminate(total <= 0);
                    bilah.setProgress(0);
                });
                int[] lama = { -1 };
                try (InputStream in = getContentResolver().openInputStream(u)) {
                    if (in == null)
                        throw new FileNotFoundException();
                    k.kirim(i.nama, i.ukuran, in, n -> {
                        int p = total > 0 ? (int) (n * 1000 / total) : 0;
                        if (batal)
                            throw new java.util.concurrent.CancellationException();
                        if (p != lama[0]) {
                            lama[0] = p;
                            runOnUiThread(() -> bilah.setProgress(p));
                        }
                    });
                    terkirim++;
                    putusKe = 0;
                } catch (Berkas.Putus e) {
                    putus = true;
                } catch (IOException | RuntimeException e) {
                    if (batal)
                        return;
                    gagal = getString(R.string.kirim_gagal, i.nama);
                }
            }
            String hasil = gagal != null ? gagal : getString(k.ditinjau ? R.string.kirim_ditinjau : R.string.kirim_selesai);
            boolean lagi = putus;
            runOnUiThread(() -> {
                mengirim = false;
                if (batal)
                    return;
                if (!lagi) {
                    selesai(hasil);
                    return;
                }
                if (++putusKe < 5)
                    batasUlang = SystemClock.elapsedRealtime() + BATAS_ULANG;
                ulangi(R.string.putus);
            });
        }, "kirim-berkas").start();
    }

    /** Tidak ada lagi yang berjalan; pesannya tinggal sampai jendela ditutup. */
    private void berhenti(String pesan) {
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        teks.setText(pesan);
        bilah.setVisibility(View.GONE);
    }

    private void selesai(String pesan) {
        beres = true;
        berhenti(pesan);
        teks.postDelayed(this::finish, 2500);
    }

    private TextView tulisan(String isi, int besar, int warna) {
        TextView t = new TextView(this);
        t.setText(isi);
        t.setTextSize(besar);
        t.setTextColor(warna);
        return t;
    }

    private int dp(int n) {
        return Math.round(n * d);
    }

    /** Gambar kecil di depan nama; yang bukan foto atau video cukup jenisnya. */
    private View muka(String nama, Bitmap g) {
        View v;
        if (g != null) {
            ImageView i = new ImageView(this);
            i.setImageBitmap(g);
            i.setScaleType(ImageView.ScaleType.CENTER_CROP);
            v = i;
        } else {
            String j = nama.substring(nama.lastIndexOf('.') + 1);
            TextView t = tulisan(j.length() < nama.length() ? j.substring(0, Math.min(4, j.length())).toUpperCase(Locale.ROOT) : "",
                    11, 0x99ebebf5);
            t.setGravity(Gravity.CENTER);
            v = t;
        }
        GradientDrawable alas = new GradientDrawable();
        alas.setColor(0x3d767680);
        alas.setCornerRadius(dp(10));
        v.setBackground(alas);
        v.setClipToOutline(true);
        return v;
    }

    private View baris(String nama, String ket, Bitmap g) {
        LinearLayout b = new LinearLayout(this);
        b.setGravity(Gravity.CENTER_VERTICAL);
        b.setPadding(0, dp(6), 0, dp(6));
        b.addView(muka(nama, g), new LinearLayout.LayoutParams(dp(44), dp(44)));
        LinearLayout t = new LinearLayout(this);
        t.setOrientation(LinearLayout.VERTICAL);
        t.setPadding(dp(12), 0, 0, 0);
        TextView n = tulisan(nama, 15, 0xffffffff);
        n.setSingleLine(true);
        n.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        t.addView(n);
        t.addView(tulisan(ket, 13, 0x99ebebf5));
        b.addView(t, new LinearLayout.LayoutParams(0, -2, 1));
        return b;
    }

    private void bangun() {
        d = getResources().getDisplayMetrics().density;
        LinearLayout k = new LinearLayout(this);
        k.setOrientation(LinearLayout.VERTICAL);
        k.setPadding(dp(24), dp(22), dp(24), dp(10));
        teks = tulisan("", 16, 0xffffffff);
        k.addView(teks);
        rinci = new LinearLayout(this);
        rinci.setOrientation(LinearLayout.VERTICAL);
        rinci.setPadding(0, dp(8), 0, 0);
        /* Di layar yang rebah daftarnya digulung, supaya tombolnya tetap tampak. */
        ScrollView s = new ScrollView(this);
        s.addView(rinci);
        k.addView(s, new LinearLayout.LayoutParams(-1, 0, 1));
        gulung = s;
        bilah = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bilah.setMax(1000);
        bilah.setIndeterminate(true);
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
        p.topMargin = dp(14);
        k.addView(bilah, p);
        LinearLayout tombol = new LinearLayout(this);
        tombol.setGravity(Gravity.END);
        tutup = new Button(this, null, android.R.attr.borderlessButtonStyle);
        tutup.setText(R.string.tutup);
        tutup.setOnClickListener(v -> finish());
        tombol.addView(tutup);
        setuju = new Button(this, null, android.R.attr.borderlessButtonStyle);
        setuju.setText(R.string.kirim);
        setuju.setTextColor(0xff64b5ff);
        setuju.setVisibility(View.GONE);
        tombol.addView(setuju);
        LinearLayout.LayoutParams q = new LinearLayout.LayoutParams(-1, -2);
        q.topMargin = dp(6);
        k.addView(tombol, q);
        setContentView(k);
    }
}
