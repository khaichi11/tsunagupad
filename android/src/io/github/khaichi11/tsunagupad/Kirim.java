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
    private TextView teks;
    private ProgressBar bilah;
    private final List<Uri> daftar = new ArrayList<>();
    private String tulisan;
    private Tautan sendiri;         // sambungan yang dibuka khusus untuk kiriman ini
    private Berkas berkas;
    private volatile boolean batal;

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

        Berkas k = Layanan.berkasAktif();
        if (k != null) {
            jalan(k, Layanan.tautanAktif());
            return;
        }
        Laptop l = Laptop.muat(this);
        if (l == null) {
            teks.setText(R.string.kirim_belum);
            return;
        }
        teks.setText(getString(R.string.menyambung, l.nama));
        sendiri = new TautanJaringan(this, l, "berkas", Laptop.namaHp(), Laptop.rahasia(this), this);
        berkas = new Berkas(this, sendiri, n -> { });
        sendiri.mulai();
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
        runOnUiThread(() -> jalan(berkas, t));
    }

    @Override
    public void pesan(Tautan t, byte jenis, byte[] b, int off, int len) {
        if (jenis == Tautan.BERKAS)
            berkas.pesan(b, off, len);
    }

    @Override
    public void kabar(Tautan t, int kode, String sebab) {
        berkas.putus();
        runOnUiThread(() -> {
            if (kode == Tautan.TUNGGU_IZIN)
                teks.setText(R.string.tunggu_izin);
            else if (!batal && !beres)
                teks.setText(kode == Tautan.TAK_SAMPAI ? getString(R.string.gagal_sambung)
                        : sebab == null || kode == Tautan.PUTUS ? getString(R.string.putus) : sebab);
        });
    }

    private boolean beres;

    private void jalan(Berkas k, Tautan t) {
        if (tulisan != null) {
            t.kirim(Tautan.KLIP, tulisan);
            selesai(getString(R.string.klip_terkirim));
            return;
        }
        new Thread(() -> {
            String gagal = null;
            int n = 0;
            for (Uri u : daftar) {
                n++;
                if (batal)
                    return;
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
                String judul = getString(R.string.kirim_jalan, nama, n, daftar.size());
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
                } catch (IOException | RuntimeException e) {
                    if (batal)
                        return;
                    gagal = getString(R.string.kirim_gagal, nama);
                    break;
                }
            }
            String hasil = gagal == null ? getString(R.string.kirim_selesai) : gagal;
            runOnUiThread(() -> selesai(hasil));
        }, "kirim-berkas").start();
    }

    private void selesai(String pesan) {
        beres = true;
        teks.setText(pesan);
        bilah.setVisibility(android.view.View.GONE);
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
