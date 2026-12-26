/* Kirim dan terima berkas lewat sambungan yang sama dengan gambar layar.
 *
 * F, operasi (1 byte), nomor (4 byte), isi:
 *   1 tawar   {"nama","ukuran"}      pengirim
 *   2 isi     byte berkas            pengirim
 *   3 habis                          pengirim
 *   4 terima  jumlah byte (8 byte)   penerima; pengirim paling jauh JENDELA di depan
 *   5 selesai {"nama"}               penerima
 *   6 gagal   sebab                  penerima
 *   7 batal                          pengirim
 *
 * SPDX-License-Identifier: MIT
 */
package io.github.khaichi11.tsunagupad;

import android.app.DownloadManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.webkit.MimeTypeMap;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

final class Berkas {
    private static final int TAWAR = 1, ISI = 2, HABIS = 3, TERIMA = 4, SELESAI = 5, GAGAL = 6, BATAL = 7;
    private static final int POTONG = 60 * 1024, JENDELA = 1 << 20;
    private static final String FOLDER = "Tsunagu-Pad";

    interface Pendengar {
        void diterima(String nama);
    }

    /** Sambungannya hilang di tengah kiriman; bukan berkasnya yang bermasalah. */
    static final class Putus extends IOException {
    }

    private static final class Kirim {
        long diterima = -1;
        String selesai, gagal;
    }

    private static final class Masuk {
        String nama, mime;
        Uri uri;
        File file;
        OutputStream out;
        long n, lapor;
    }

    private final Context ctx;
    private final Tautan tautan;
    private final Pendengar pendengar;
    private final Map<Integer, Kirim> kirim = new HashMap<>();
    private final Map<Integer, Masuk> masuk = new HashMap<>();
    private int nomor;
    private volatile boolean tutup;
    /** Kiriman terakhir ditahan laptop sampai ditinjau pemiliknya. */
    volatile boolean ditinjau;

    Berkas(Context c, Tautan t, Pendengar p) {
        ctx = c;
        tautan = t;
        pendengar = p;
    }

    /* ---------- mengirim ---------- */

    /** Dipanggil dari benang sendiri; nama berkas di laptop, atau IOException. */
    String kirim(String nama, long ukuran, InputStream in, java.util.function.LongConsumer maju) throws IOException {
        int id;
        Kirim k = new Kirim();
        synchronized (kirim) {
            id = ++nomor;
            kirim.put(id, k);
        }
        try {
            byte[] tawar = new JSONObject().put("nama", nama).put("ukuran", ukuran).toString()
                    .getBytes(StandardCharsets.UTF_8);
            tautan.kirim(Tautan.BERKAS, bungkus(TAWAR, id, tawar, tawar.length));
            byte[] b = new byte[POTONG];
            long n = 0;
            while (true) {
                synchronized (kirim) {
                    while (k.gagal == null && !tutup && n - k.diterima > JENDELA - POTONG || k.diterima < 0 && k.gagal == null && !tutup)
                        kirim.wait();
                    periksa(k);
                }
                int r = in.read(b);
                if (r < 0)
                    break;
                tautan.kirim(Tautan.BERKAS, bungkus(ISI, id, b, r));
                n += r;
                maju.accept(n);
            }
            tautan.kirim(Tautan.BERKAS, bungkus(HABIS, id, b, 0));
            synchronized (kirim) {
                while (k.selesai == null && k.gagal == null && !tutup)
                    kirim.wait();
                periksa(k);
                return k.selesai;
            }
        } catch (InterruptedException | JSONException | RuntimeException e) {
            tautan.kirim(Tautan.BERKAS, bungkus(BATAL, id, new byte[0], 0));
            throw new IOException(e);
        } catch (IOException e) {
            if (k.gagal == null)
                tautan.kirim(Tautan.BERKAS, bungkus(BATAL, id, new byte[0], 0));
            throw e;
        } finally {
            synchronized (kirim) {
                kirim.remove(id);
            }
        }
    }

    private void periksa(Kirim k) throws IOException {
        if (k.gagal != null)
            throw new IOException(k.gagal);
        if (tutup)
            throw new Putus();
    }

    private static byte[] bungkus(int op, int id, byte[] isi, int len) {
        byte[] b = new byte[5 + len];
        b[0] = (byte) op;
        for (int i = 0; i < 4; i++)
            b[1 + i] = (byte) (id >> 8 * i);
        System.arraycopy(isi, 0, b, 5, len);
        return b;
    }

    /* ---------- pesan dari laptop ---------- */

    void pesan(byte[] b, int off, int len) {
        if (len < 5)
            return;
        int op = b[off];
        int id = b[off + 1] & 0xff | (b[off + 2] & 0xff) << 8 | (b[off + 3] & 0xff) << 16 | b[off + 4] << 24;
        off += 5;
        len -= 5;
        if (op == TERIMA || op == SELESAI || op == GAGAL) {
            synchronized (kirim) {
                Kirim k = kirim.get(id);
                if (k == null)
                    return;
                if (op == TERIMA && len >= 8) {
                    long n = 0;
                    for (int i = 7; i >= 0; i--)
                        n = n << 8 | b[off + i] & 0xff;
                    k.diterima = Math.max(k.diterima, n);
                } else if (op == SELESAI) {
                    JSONObject o = json(b, off, len);
                    ditinjau = o.optBoolean("ditinjau");
                    k.selesai = o.optString("nama");
                } else if (op == GAGAL) {
                    k.gagal = len > 0 ? new String(b, off, len, StandardCharsets.UTF_8) : "gagal";
                }
                kirim.notifyAll();
            }
            return;
        }
        synchronized (masuk) {
            if (!tutup)
                masuk(op, id, b, off, len);
        }
    }

    private void masuk(int op, int id, byte[] b, int off, int len) {
        Masuk m = masuk.get(id);
        try {
            if (op == TAWAR && m == null) {
                JSONObject o = json(b, off, len);
                m = buat(o.optString("nama"));
                masuk.put(id, m);
                lapor(id, 0);
            } else if (op == ISI && m != null) {
                m.out.write(b, off, len);
                m.n += len;
                if (m.n - m.lapor >= 256 * 1024) {
                    m.lapor = m.n;
                    lapor(id, m.n);
                }
            } else if (op == HABIS && m != null) {
                masuk.remove(id);
                jadi(m);
                byte[] s = new JSONObject().put("nama", m.nama).toString().getBytes(StandardCharsets.UTF_8);
                tautan.kirim(Tautan.BERKAS, bungkus(SELESAI, id, s, s.length));
                pendengar.diterima(m.nama);
            } else if (op == BATAL && m != null) {
                masuk.remove(id);
                buang(m);
            }
        } catch (IOException | JSONException | RuntimeException e) {
            masuk.remove(id);
            if (m != null)
                buang(m);
            byte[] s = String.valueOf(e.getMessage()).getBytes(StandardCharsets.UTF_8);
            tautan.kirim(Tautan.BERKAS, bungkus(GAGAL, id, s, s.length));
        }
    }

    private void lapor(int id, long n) {
        byte[] j = new byte[8];
        for (int i = 0; i < 8; i++)
            j[i] = (byte) (n >> 8 * i);
        tautan.kirim(Tautan.BERKAS, bungkus(TERIMA, id, j, 8));
    }

    private static JSONObject json(byte[] b, int off, int len) {
        try {
            return new JSONObject(new String(b, off, len, StandardCharsets.UTF_8));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    /** Hanya nama berkas, tanpa folder; karakter yang tidak boleh ada diganti. */
    static String aman(String nama) {
        String n = nama == null ? "" : nama.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        while (n.startsWith("."))
            n = n.substring(1);
        /* Batas nama berkas dihitung dalam byte; akhirnya yang dipertahankan, di situ jenisnya. */
        if (n.length() > 200)
            n = n.substring(n.length() - 200);
        while (n.getBytes(StandardCharsets.UTF_8).length > 200)
            n = n.substring(Character.charCount(n.codePointAt(0)));
        if (!n.isEmpty() && Character.isLowSurrogate(n.charAt(0)))
            n = n.substring(1);
        return n.isEmpty() ? "berkas" : n;
    }

    private Masuk buat(String nama) throws IOException {
        Masuk m = new Masuk();
        m.nama = aman(nama);
        int titik = m.nama.lastIndexOf('.');
        String t = titik < 0 ? null
                : MimeTypeMap.getSingleton().getMimeTypeFromExtension(m.nama.substring(titik + 1).toLowerCase(Locale.ROOT));
        m.mime = t == null ? "application/octet-stream" : t;
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, m.nama);
            v.put(MediaStore.MediaColumns.MIME_TYPE, m.mime);
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + FOLDER);
            v.put(MediaStore.MediaColumns.IS_PENDING, 1);
            ContentResolver r = ctx.getContentResolver();
            m.uri = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            try {
                m.out = m.uri == null ? null : r.openOutputStream(m.uri);
            } finally {
                if (m.uri != null && m.out == null)
                    r.delete(m.uri, null, null);
            }
        } else {
            File d = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            m.file = new File(d, m.nama);
            for (int i = 1; m.file.exists(); i++)
                m.file = new File(d, titik < 0 ? m.nama + " (" + i + ")"
                        : m.nama.substring(0, titik) + " (" + i + ")" + m.nama.substring(titik));
            m.out = new FileOutputStream(m.file);
        }
        if (m.out == null)
            throw new IOException("penyimpanan");
        return m;
    }

    private void jadi(Masuk m) throws IOException {
        m.out.close();
        if (m.uri != null) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.IS_PENDING, 0);
            ctx.getContentResolver().update(m.uri, v, null, null);
        } else {
            m.nama = m.file.getName();
            DownloadManager d = (DownloadManager) ctx.getSystemService(Context.DOWNLOAD_SERVICE);
            d.addCompletedDownload(m.nama, FOLDER, true, m.mime, m.file.getPath(), m.file.length(), true);
        }
    }

    private void buang(Masuk m) {
        try {
            m.out.close();
        } catch (IOException e) {
            /* tetap dihapus di bawah */
        }
        if (m.uri != null)
            ctx.getContentResolver().delete(m.uri, null, null);
        else if (m.file != null)
            m.file.delete();
    }

    void putus() {
        synchronized (kirim) {
            tutup = true;
            kirim.notifyAll();
        }
        synchronized (masuk) {
            for (Masuk m : masuk.values())
                buang(m);
            masuk.clear();
        }
    }
}
