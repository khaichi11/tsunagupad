/* Menu Bagikan -> Tsunagu-Pad: foto, video, dan berkas apa pun dikirim ke folder
 * Unduhan laptop, lewat sambungan yang sedang aktif atau langsung ke laptop yang
 * pernah disambung.
 * SPDX-License-Identifier: MIT
 */
package io.github.khaichi11.tsunagupad;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.OpenableColumns;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

public final class Kirim extends Activity implements Tautan.Pendengar {
    /** Selama ini kiriman yang terputus di tengah masih dicoba lagi. */
    private static final long BATAS_ULANG = 30_000;

    private TextView teks;
    private ProgressBar bilah;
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
        setFinishOnTouchOutside(false);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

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
        mulai();
    }

    private void mulai() {
        if (batal)
            return;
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
                String nama = "berkas";
                long ukuran = -1;
                try (Cursor c = getContentResolver().query(u, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE },
                        null, null, null)) {
                    if (c != null && c.moveToFirst()) {
                        nama = c.isNull(0) ? nama : c.getString(0);
                        ukuran = c.isNull(1) ? -1 : c.getLong(1);
                    }
                } catch (RuntimeException e) {
                    /* penyedia yang tidak mendukung pertanyaan ini */
                }
                String judul = getString(R.string.kirim_jalan, nama, terkirim + 1, daftar.size());
                long total = ukuran;
                runOnUiThread(() -> {
                    teks.setText(judul);
                    bilah.setIndeterminate(total <= 0);
                    bilah.setProgress(0);
                });
                int[] lama = { -1 };
                try (InputStream in = getContentResolver().openInputStream(u)) {
                    if (in == null)
                        throw new FileNotFoundException();
                    k.kirim(nama, ukuran, in, d -> {
                        int p = total > 0 ? (int) (d * 1000 / total) : 0;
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
                    gagal = getString(R.string.kirim_gagal, nama);
                }
            }
            String hasil = gagal == null ? getString(R.string.kirim_selesai) : gagal;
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
        teks.setText(pesan);
        bilah.setVisibility(android.view.View.GONE);
    }

    private void selesai(String pesan) {
        beres = true;
        berhenti(pesan);
        teks.postDelayed(this::finish, 2500);
    }

    private void bangun() {
        float d = getResources().getDisplayMetrics().density;
        LinearLayout k = new LinearLayout(this);
        k.setOrientation(LinearLayout.VERTICAL);
        k.setPadding(Math.round(24 * d), Math.round(22 * d), Math.round(24 * d), Math.round(10 * d));
        teks = new TextView(this);
        teks.setTextSize(16);
        teks.setTextColor(0xffffffff);
        k.addView(teks);
        bilah = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bilah.setMax(1000);
        bilah.setIndeterminate(true);
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
        p.topMargin = Math.round(14 * d);
        k.addView(bilah, p);
        Button b = new Button(this, null, android.R.attr.borderlessButtonStyle);
        b.setText(R.string.tutup);
        b.setOnClickListener(v -> finish());
        LinearLayout.LayoutParams q = new LinearLayout.LayoutParams(-2, -2);
        q.gravity = android.view.Gravity.END;
        q.topMargin = Math.round(6 * d);
        k.addView(b, q);
        setContentView(k);
    }
}
