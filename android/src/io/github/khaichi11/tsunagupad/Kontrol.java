/* Kontrol dari laptop tanpa kabel, lewat layanan aksesibilitas yang dinyalakan
 * pengguna sendiri. Lewat kabel USB kelas ini tidak dipakai: laptop bertindak
 * sebagai layar sentuh dan keyboard USB.
 * SPDX-License-Identifier: MIT
 */
package io.github.khaichi11.tsunagupad;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Path;
import android.hardware.display.DisplayManager;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.util.DisplayMetrics;
import android.view.Display;
import android.view.KeyEvent;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.inputmethod.EditorInfo;

public final class Kontrol extends AccessibilityService {
    /* Nomor aksi, sama dengan web/hp.js. */
    private static final int KEMBALI = 1, BERANDA = 2, TERKINI = 3, PANEL = 4, KERAS = 10, PELAN = 11;

    static volatile Kontrol kini;

    /** Varian aplikasi ini memuat layanan aksesibilitas. */
    static boolean ada(Context c) {
        try {
            c.getPackageManager().getServiceInfo(new ComponentName(c, Kontrol.class), 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    /* Satu jari yang digerakkan terus: setiap potongan garis menyambung potongan
     * sebelumnya, jadi geser, tekan lama, dan lempar terasa seperti jari asli. */
    private GestureDescription.StrokeDescription garis;
    private float x, y, tujuX, tujuY;
    private boolean jalan, turun, mintaNaik;

    @Override
    protected void onServiceConnected() {
        kini = this;
        Layanan.kontrolBerubah();
    }

    @Override
    public void onDestroy() {
        /* Layanan yang baru bisa sudah tersambung sebelum yang lama dibuang. */
        if (kini == this)
            kini = null;
        Layanan.kontrolBerubah();
        super.onDestroy();
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent e) {
        /* tidak membaca apa pun dari layar */
    }

    @Override
    public void onInterrupt() {
    }

    /** aksi 0 turun, 1 geser, 2 naik, 3 batal; nx, ny 0..1. Dipanggil di benang utama. */
    void sentuh(int aksi, float nx, float ny) {
        DisplayMetrics m = new DisplayMetrics();
        ((DisplayManager) getSystemService(DISPLAY_SERVICE)).getDisplay(Display.DEFAULT_DISPLAY).getRealMetrics(m);
        tujuX = Math.max(0, Math.min(m.widthPixels - 1, nx * m.widthPixels));
        tujuY = Math.max(0, Math.min(m.heightPixels - 1, ny * m.heightPixels));
        if (aksi == 0) {
            garis = null;
            turun = true;
            mintaNaik = false;
            jalan = false;
            x = tujuX;
            y = tujuY;
            potong(false);
        } else if (turun) {
            if (aksi >= 2)
                mintaNaik = true;
            if (!jalan)
                lanjut();
        }
    }

    private void lanjut() {
        if (!turun || !mintaNaik && Math.abs(tujuX - x) < 1 && Math.abs(tujuY - y) < 1)
            return;
        potong(mintaNaik);
    }

    private void potong(boolean akhir) {
        Path p = new Path();
        p.moveTo(x, y);
        p.lineTo(tujuX == x && tujuY == y ? x + 0.01f : tujuX, tujuY);
        int lama = garis == null ? 1 : 12;
        GestureDescription.StrokeDescription g = garis == null
                ? new GestureDescription.StrokeDescription(p, 0, lama, !akhir)
                : garis.continueStroke(p, 0, lama, !akhir);
        garis = g;
        x = tujuX;
        y = tujuY;
        jalan = true;
        if (akhir)
            turun = false;
        boolean ok = dispatchGesture(new GestureDescription.Builder().addStroke(g).build(), new GestureResultCallback() {
            @Override
            public void onCompleted(GestureDescription d) {
                if (garis != g)
                    return;
                jalan = false;
                lanjut();
            }

            @Override
            public void onCancelled(GestureDescription d) {
                if (garis != g)
                    return;
                jalan = turun = false;
                garis = null;
            }
        }, null);
        if (!ok) {
            jalan = turun = false;
            garis = null;
        }
    }

    void aksi(int a) {
        switch (a) {
            case KEMBALI: performGlobalAction(GLOBAL_ACTION_BACK); break;
            case BERANDA: performGlobalAction(GLOBAL_ACTION_HOME); break;
            case TERKINI: performGlobalAction(GLOBAL_ACTION_RECENTS); break;
            case PANEL: performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS); break;
            case KERAS:
            case PELAN:
                ((AudioManager) getSystemService(AUDIO_SERVICE)).adjustSuggestedStreamVolume(
                        a == KERAS ? AudioManager.ADJUST_RAISE : AudioManager.ADJUST_LOWER,
                        AudioManager.USE_DEFAULT_STREAM_TYPE, AudioManager.FLAG_SHOW_UI);
                break;
            default: break;
        }
    }

    void teks(String t) {
        if (Build.VERSION.SDK_INT >= 33) {
            android.accessibilityservice.InputMethod.AccessibilityInputConnection c = masukan();
            if (c != null)
                c.commitText(t, 1, null);
            return;
        }
        ubah(t, 0);
    }

    /** Kode tombol Android (KeyEvent.KEYCODE_*). */
    void tombol(int kode) {
        if (Build.VERSION.SDK_INT >= 33) {
            android.accessibilityservice.InputMethod.AccessibilityInputConnection c = masukan();
            if (c == null)
                return;
            if (kode == KeyEvent.KEYCODE_ENTER) {
                EditorInfo e = getInputMethod().getCurrentInputEditorInfo();
                int a = e == null ? 0 : e.imeOptions & (EditorInfo.IME_MASK_ACTION | EditorInfo.IME_FLAG_NO_ENTER_ACTION);
                if (a != 0 && a != EditorInfo.IME_ACTION_NONE && (a & EditorInfo.IME_FLAG_NO_ENTER_ACTION) == 0) {
                    c.performEditorAction(a);
                    return;
                }
            }
            c.sendKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, kode));
            c.sendKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, kode));
            return;
        }
        if (kode == KeyEvent.KEYCODE_DEL)
            ubah("", 1);
        else if (kode == KeyEvent.KEYCODE_ENTER && Build.VERSION.SDK_INT >= 30) {
            AccessibilityNodeInfo n = kolom();
            if (n != null)
                n.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.getId());
        } else if (kode == KeyEvent.KEYCODE_ENTER)
            ubah("\n", 0);
    }

    @android.annotation.TargetApi(33)
    private android.accessibilityservice.InputMethod.AccessibilityInputConnection masukan() {
        android.accessibilityservice.InputMethod m = getInputMethod();
        return m == null || !m.getCurrentInputStarted() ? null : m.getCurrentInputConnection();
    }

    private AccessibilityNodeInfo kolom() {
        AccessibilityNodeInfo n = findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        return n != null && n.isEditable() ? n : null;
    }

    /** Android 12 ke bawah: isi kolom ditulis ulang di sekitar kursornya. */
    private void ubah(String sisip, int hapus) {
        AccessibilityNodeInfo n = kolom();
        if (n == null)
            return;
        boolean petunjuk = n.isShowingHintText();
        String t = petunjuk || n.getText() == null ? "" : n.getText().toString();
        int a = petunjuk ? 0 : n.getTextSelectionStart(), b = petunjuk ? 0 : n.getTextSelectionEnd();
        if (a < 0 || b < 0 || a > t.length() || b > t.length())
            a = b = t.length();
        int dari = Math.min(a, b), sampai = Math.max(a, b);
        if (hapus > 0 && dari == sampai && dari > 0)
            dari = t.offsetByCodePoints(dari, -1);
        Bundle isi = new Bundle();
        isi.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
                t.substring(0, dari) + sisip + t.substring(sampai));
        n.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, isi);
        Bundle kursor = new Bundle();
        kursor.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, dari + sisip.length());
        kursor.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, dari + sisip.length());
        n.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, kursor);
    }
}
