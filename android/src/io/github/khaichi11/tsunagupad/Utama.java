/* Satu layar: keadaan sambungan dan satu tombol.
 * SPDX-License-Identifier: MIT
 */
package io.github.khaichi11.tsunagupad;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.hardware.usb.UsbAccessory;
import android.hardware.usb.UsbManager;
import android.media.projection.MediaProjectionConfig;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup.LayoutParams;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

public final class Utama extends Activity {
    private static final int LAYAR = 1;
    private static final String IZIN_USB = "io.github.khaichi11.tsunagupad.IZIN_USB";

    /** Terisi selama layar ini terlihat; benang utama. */
    static Utama tampak;

    private TextView status, galat, kontrolKet;
    private ProgressBar putaran;
    private Button tombol, berhenti, kontrol;
    private boolean bertanya;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        bangun();
        bertanya = b != null && b.getBoolean("bertanya");
        if (b == null)
            terima(getIntent());
        if (Build.VERSION.SDK_INT >= 33 && b == null
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                && !UsbManager.ACTION_USB_ACCESSORY_ATTACHED.equals(getIntent().getAction()))
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 2);
    }

    @Override
    protected void onSaveInstanceState(Bundle b) {
        super.onSaveInstanceState(b);
        b.putBoolean("bertanya", bertanya);
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        terima(i);
    }

    private void terima(Intent i) {
        /* Dibuka lagi dari daftar aplikasi terakhir: Android mengulang tautan QR yang lama. */
        if (i == null || i.getAction() == null || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0)
            return;
        switch (i.getAction()) {
            case UsbManager.ACTION_USB_ACCESSORY_ATTACHED:
            case IZIN_USB: {
                UsbAccessory a = i.getParcelableExtra(UsbManager.EXTRA_ACCESSORY);
                if (a != null && getSystemService(UsbManager.class).hasPermission(a))
                    Layanan.mulai(this, new Intent(Layanan.USB).putExtra(UsbManager.EXTRA_ACCESSORY, a));
                break;
            }
            case Intent.ACTION_VIEW: {
                /* Halaman web mana pun bisa memuat tautan ini, jadi laptop yang tersimpan tidak
                 * diganti diam-diam, dan alamat di luar jaringan sendiri selalu ditanyakan. */
                Laptop l = Laptop.dariTautan(i.getData()), lama = Laptop.muat(this);
                if (l == null)
                    break;
                if (l.lokal() && (lama == null || lama.kode.equals(l.kode)))
                    sambung(l);
                else
                    new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                            .setTitle(getString(R.string.tanya_laptop, l.nama))
                            .setMessage(getString(R.string.tanya_laptop_ket, l.semuaAlamat().get(0)))
                            .setPositiveButton(R.string.sambungkan, (d, w) -> sambung(l))
                            .setNegativeButton(R.string.batal, null).show();
                break;
            }
            default:
                break;
        }
    }

    private void sambung(Laptop l) {
        l.simpan(this);
        Layanan.mulai(this, new Intent(Layanan.JARINGAN));
    }

    @Override
    protected void onResume() {
        super.onResume();
        tampak = this;
        Layanan.pemantau = this::segarkan;
        segarkan();
        if (Layanan.keadaan == Layanan.Keadaan.DIAM && !Layanan.sengaja) {
            UsbAccessory a = aksesori();
            if (a != null && getSystemService(UsbManager.class).hasPermission(a))
                sambungUsb(a);
        }
        if (Layanan.perluLayar)
            mintaLayar();
    }

    @Override
    protected void onPause() {
        tampak = null;
        Layanan.pemantau = null;
        super.onPause();
    }

    private UsbAccessory aksesori() {
        UsbManager u = getSystemService(UsbManager.class);
        UsbAccessory[] l = u == null ? null : u.getAccessoryList();     // tidak semua perangkat punya USB
        if (l != null)
            for (UsbAccessory a : l)
                if (TautanUsb.PEMBUAT.equals(a.getManufacturer()))
                    return a;
        return null;
    }

    private void sambungUsb(UsbAccessory a) {
        UsbManager u = getSystemService(UsbManager.class);
        if (u.hasPermission(a))
            Layanan.mulai(this, new Intent(Layanan.USB).putExtra(UsbManager.EXTRA_ACCESSORY, a));
        else
            u.requestPermission(a, PendingIntent.getActivity(this, 3, new Intent(IZIN_USB).setClass(this, Utama.class),
                    PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0)));
    }

    /** Jendela izin Android; tidak ada cara (dan tidak boleh ada) untuk melewatinya. */
    void mintaLayar() {
        if (bertanya || isFinishing())
            return;
        bertanya = true;
        Layanan.perluLayar = false;
        MediaProjectionManager m = getSystemService(MediaProjectionManager.class);
        startActivityForResult(Build.VERSION.SDK_INT >= 34
                ? m.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
                : m.createScreenCaptureIntent(), LAYAR);
    }

    @Override
    protected void onActivityResult(int minta, int hasil, Intent data) {
        super.onActivityResult(minta, hasil, data);
        if (minta != LAYAR)
            return;
        bertanya = false;
        Layanan.perluLayar = false;
        if (hasil == RESULT_OK && data != null && Layanan.kini != null) {
            Layanan.mulai(this, new Intent(Layanan.LAYAR).putExtra("kode", hasil).putExtra("data", data));
            moveTaskToBack(true);
        }
    }

    private void utama() {
        switch (Layanan.keadaan) {
            case DIAM: {
                UsbAccessory a = aksesori();
                if (a != null)
                    sambungUsb(a);
                else
                    Layanan.mulai(this, new Intent(Layanan.JARINGAN));
                break;
            }
            case TERSAMBUNG:
                mintaLayar();
                break;
            default:
                break;
        }
    }

    private void segarkan() {
        Laptop l = Laptop.muat(this);
        boolean kabel = aksesori() != null;
        String nama = Layanan.laptop.isEmpty() ? "laptop" : Layanan.laptop;
        boolean jalan = false, bisa = false;
        switch (Layanan.keadaan) {
            case DIAM:
                bisa = kabel || l != null;
                status.setText(R.string.belum);
                tombol.setText(kabel ? getString(R.string.mulai) : getString(R.string.sambung_lagi, l == null ? "" : l.nama));
                break;
            case MENYAMBUNG:
                jalan = true;
                status.setText(getString(R.string.menyambung, nama));
                break;
            case TUNGGU_IZIN:
                jalan = true;
                status.setText(R.string.tunggu_izin);
                break;
            case TERSAMBUNG:
                bisa = true;
                status.setText(getString(R.string.tersambung, nama) + "\n" + getString(Layanan.teksLewat()));
                tombol.setText(R.string.mulai);
                break;
            case TAMPIL:
                status.setText(getString(R.string.tampil, nama) + "\n" + getString(Layanan.teksLewat()));
                break;
        }
        putaran.setVisibility(jalan ? View.VISIBLE : View.GONE);
        tombol.setVisibility(bisa ? View.VISIBLE : View.GONE);
        berhenti.setVisibility(Layanan.keadaan == Layanan.Keadaan.DIAM ? View.GONE : View.VISIBLE);
        galat.setText(Layanan.galat);
        galat.setVisibility(Layanan.galat == null ? View.GONE : View.VISIBLE);
        boolean ada = Kontrol.ada(this);
        kontrolKet.setVisibility(ada ? View.VISIBLE : View.GONE);
        kontrol.setVisibility(ada && Kontrol.kini == null ? View.VISIBLE : View.GONE);
        kontrolKet.setText(Kontrol.kini == null ? R.string.kontrol_ket : R.string.kontrol_aktif);
    }

    /* ---------- tampilan ---------- */

    private int dp(float v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private TextView teks(LinearLayout wadah, float ukuran, int warna, int atas) {
        TextView t = new TextView(this);
        t.setTextSize(ukuran);
        t.setTextColor(warna);
        t.setGravity(Gravity.CENTER_HORIZONTAL);
        t.setLineSpacing(0, 1.2f);
        tambah(wadah, t, atas);
        return t;
    }

    private Button tombol(LinearLayout wadah, int warna, int huruf, int atas, View.OnClickListener klik) {
        Button b = new Button(this);
        b.setAllCaps(false);
        b.setTextSize(16);
        b.setTextColor(huruf);
        b.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        b.setStateListAnimator(null);
        b.setPadding(dp(20), dp(15), dp(20), dp(15));
        GradientDrawable g = new GradientDrawable();
        g.setCornerRadius(dp(16));
        g.setColor(warna);
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33ffffff), g, null));
        b.setOnClickListener(klik);
        tambah(wadah, b, atas);
        return b;
    }

    private void tambah(LinearLayout wadah, View v, int atas) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        p.topMargin = dp(atas);
        wadah.addView(v, p);
    }

    private void bangun() {
        int aksen = getColor(R.color.aksen), gelap = getColor(R.color.latar);
        LinearLayout k = new LinearLayout(this);
        k.setOrientation(LinearLayout.VERTICAL);
        k.setGravity(Gravity.CENTER);
        k.setPadding(dp(28), dp(48), dp(28), dp(48));
        TextView judul = teks(k, 28, Color.WHITE, 0);
        judul.setText(R.string.nama);
        judul.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        status = teks(k, 17, 0xffdbe4f0, 18);
        putaran = new ProgressBar(this);
        putaran.setIndeterminateTintList(ColorStateList.valueOf(aksen));
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(dp(32), dp(32));
        p.topMargin = dp(22);
        k.addView(putaran, p);
        galat = teks(k, 15, 0xffffb4a9, 16);
        tombol = tombol(k, aksen, gelap, 26, v -> utama());
        berhenti = tombol(k, 0x33ffffff, Color.WHITE, 12, v -> Layanan.mulai(this, new Intent(Layanan.BERHENTI)));
        berhenti.setText(R.string.berhenti);
        kontrolKet = teks(k, 14, 0xff9fb0c6, 34);
        kontrol = tombol(k, 0x33ffffff, Color.WHITE, 12, v -> startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)));
        kontrol.setText(R.string.buka_setelan);

        ScrollView s = new ScrollView(this);
        s.setFillViewport(true);
        s.setFitsSystemWindows(true);
        s.addView(k, new ScrollView.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));
        setContentView(s);
    }
}
