/* Laptop yang pernah disambung lewat QR, disimpan di HP ini saja.
 * SPDX-License-Identifier: MIT
 */
package io.github.khaichi11.tsunagupad;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

final class Laptop {
    private static final int MAKS = 8;

    final String nama, kode;
    final int port;
    private final List<String> alamat;
    private SharedPreferences simpanan;

    private Laptop(String nama, List<String> alamat, int port, String kode) {
        this.nama = nama;
        this.alamat = alamat;
        this.port = port;
        this.kode = kode;
    }

    /** tsunagupad://sambung?h=192.168.1.5,10.0.0.2&p=8765&n=Laptop&k=KODE */
    static Laptop dariTautan(Uri u) {
        if (u == null || !"tsunagupad".equals(u.getScheme()) || u.isOpaque())
            return null;
        String h = u.getQueryParameter("h"), k = u.getQueryParameter("k"), n = u.getQueryParameter("n");
        int p;
        try {
            p = Integer.parseInt(String.valueOf(u.getQueryParameter("p")));
        } catch (NumberFormatException e) {
            return null;
        }
        if (h == null || k == null || k.length() < 8 || k.length() > 64 || p < 1 || p > 65535)
            return null;
        List<String> a = new ArrayList<>();
        for (String x : h.split(","))
            if (x.matches("[0-9A-Za-z.:-]{3,64}") && a.size() < MAKS)
                a.add(x);
        if (a.isEmpty())
            return null;
        return new Laptop(n == null || n.trim().isEmpty() ? "laptop" : n.trim(), a, p, k);
    }

    synchronized List<String> semuaAlamat() {
        return new ArrayList<>(alamat);
    }

    /** Alamat yang berhasil dicoba lebih dulu lain kali, juga yang baru ditemukan. */
    synchronized void utamakan(String h) {
        if (h == null || !alamat.isEmpty() && alamat.get(0).equals(h))
            return;
        alamat.remove(h);
        alamat.add(0, h);
        if (alamat.size() > MAKS)
            alamat.remove(alamat.size() - 1);
        if (simpanan != null)
            simpanan.edit().putString("alamat", String.join(",", alamat)).apply();
    }

    private static SharedPreferences simpanan(Context c) {
        return c.getSharedPreferences("laptop", Context.MODE_PRIVATE);
    }

    synchronized void simpan(Context c) {
        simpanan = simpanan(c);
        simpanan.edit().putString("nama", nama).putString("kode", kode).putInt("port", port)
                .putString("alamat", String.join(",", alamat)).apply();
    }

    static Laptop muat(Context c) {
        SharedPreferences s = simpanan(c);
        String kode = s.getString("kode", null), a = s.getString("alamat", "");
        if (kode == null || a.isEmpty())
            return null;
        Laptop l = new Laptop(s.getString("nama", "laptop"), new ArrayList<>(Arrays.asList(a.split(","))),
                s.getInt("port", 8765), kode);
        l.simpanan = s;
        return l;
    }

    /** Rahasia HP ini: laptop hanya menerima perangkat yang pernah diizinkan di layarnya. */
    static synchronized byte[] rahasia(Context c) {
        SharedPreferences s = simpanan(c);
        String t = s.getString("rahasia", null);
        byte[] r = t == null ? null : Base64.decode(t, Base64.DEFAULT);
        if (r == null || r.length != 32) {
            r = Kanal.acak(32);
            s.edit().putString("rahasia", Base64.encodeToString(r, Base64.NO_WRAP)).apply();
        }
        return r;
    }

    static String namaHp() {
        String m = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER, d = Build.MODEL == null ? "HP" : Build.MODEL;
        if (!m.isEmpty())
            m = m.substring(0, 1).toUpperCase(java.util.Locale.ROOT) + m.substring(1);
        return m.isEmpty() || d.toLowerCase(java.util.Locale.ROOT).startsWith(m.toLowerCase(java.util.Locale.ROOT)) ? d : m + " " + d;
    }
}
