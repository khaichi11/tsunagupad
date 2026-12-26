/* Wi-Fi, hotspot, atau tethering USB: WebSocket biasa ke laptop, isinya lewat
 * kanal aman (Kanal.java) yang kuncinya berasal dari kode QR.
 * SPDX-License-Identifier: MIT
 */
package io.github.khaichi11.tsunagupad;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.util.Base64;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;

final class TautanJaringan extends Tautan {
    private static final int MAKS = 8 << 20, MAKS_AWAL = 1 << 16;     // sebelum laptop terbukti

    private final Context konteks;
    private final Laptop laptop;
    private final String mode, nama;
    private final byte[] rahasia;
    private volatile Hubung hubung;
    private volatile Socket soket;
    private OutputStream keluar;
    private Kanal kanal;
    private byte[] isi = new byte[65536];

    /** mode: "hp" untuk menampilkan layar, "berkas" hanya mengirim berkas. */
    TautanJaringan(Context c, Laptop laptop, String mode, String nama, byte[] rahasia, Pendengar p) {
        super(p);
        konteks = c;
        this.laptop = laptop;
        this.mode = mode;
        this.nama = nama;
        this.rahasia = rahasia;
    }

    @Override
    boolean usb() {
        return false;
    }

    @Override
    void mulai() {
        new Thread(this::jalan, "jaringan").start();
    }

    /** Jaringan bawaan HP (null), dan Wi-Fi atau kabel jaringan yang bukan bawaannya: tanpa ini
     *  hotspot laptop yang tidak punya internet dilewati, karena HP memilih data seluler. */
    private List<Hubung.Jalur> jalur() {
        List<Hubung.Jalur> l = new ArrayList<>();
        l.add(null);
        try {
            ConnectivityManager m = konteks.getSystemService(ConnectivityManager.class);
            Network utama = m.getActiveNetwork();
            for (Network n : m.getAllNetworks()) {
                NetworkCapabilities k = m.getNetworkCapabilities(n);
                if (n.equals(utama) || k == null || k.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
                        || !k.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                        && !k.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
                    continue;
                l.add(new Hubung.Jalur() {
                    @Override
                    public void ikat(Socket s) throws IOException {
                        n.bindSocket(s);
                    }

                    @Override
                    public void ikat(DatagramSocket s) throws IOException {
                        n.bindSocket(s);
                    }
                });
            }
        } catch (RuntimeException e) {
            /* Sebagian HP Android 11 menolak pertanyaan ini; jaringan bawaannya tetap dicoba. */
        }
        return l;
    }

    private Socket hubungi() throws IOException {
        Hubung h = new Hubung(laptop.kode, laptop.port, jalur());
        hubung = h;
        if (!hidup)
            throw new IOException("batal");
        Socket s = h.ke(laptop.semuaAlamat());
        laptop.utamakan(s.getInetAddress().getHostAddress());
        return s;
    }

    private void jalan() {
        try {
            Socket s = hubungi();
            soket = s;
            if (!hidup) {
                s.close();
                return;
            }
            keluar = s.getOutputStream();
            InputStream in = new BufferedInputStream(s.getInputStream(), 65536);
            s.setSoTimeout(15000);
            jabat(s, in);
            while (hidup)
                terima(in, s);
        } catch (IOException | GeneralSecurityException | JSONException | RuntimeException | StackOverflowError e) {
            /* Dua yang terakhir dari isi pesan yang dirancang merusak: cukup diputus. */
            putus(kanal == null && soket == null ? TAK_SAMPAI : PUTUS, e.getMessage());
        }
    }

    private void jabat(Socket s, InputStream in) throws IOException, GeneralSecurityException {
        String kunci = Base64.encodeToString(Kanal.acak(16), Base64.NO_WRAP);
        String host = s.getInetAddress().getHostAddress() + ":" + laptop.port;
        keluar.write(("GET /ws HTTP/1.1\r\nHost: " + host + "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                + "Sec-WebSocket-Key: " + kunci + "\r\nSec-WebSocket-Version: 13\r\n\r\n")
                .getBytes(StandardCharsets.US_ASCII));
        String baris = barisHttp(in);
        if (!baris.startsWith("HTTP/1.1 101"))
            throw new IOException(baris);
        String harap = Base64.encodeToString(MessageDigest.getInstance("SHA-1").digest(
                (kunci + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.US_ASCII)), Base64.NO_WRAP);
        boolean cocok = false;
        while (!(baris = barisHttp(in)).isEmpty()) {
            int t = baris.indexOf(':');
            if (t > 0 && baris.substring(0, t).trim().equalsIgnoreCase("Sec-WebSocket-Accept"))
                cocok = baris.substring(t + 1).trim().equals(harap);
        }
        if (!cocok)
            throw new IOException("WebSocket");
    }

    private static String barisHttp(InputStream in) throws IOException {
        StringBuilder b = new StringBuilder();
        int c;
        while ((c = in.read()) != '\n') {
            if (c < 0 || b.length() > 4096)
                throw new EOFException();
            if (c != '\r')
                b.append((char) c);
        }
        return b.toString();
    }

    private static void penuh(InputStream in, byte[] b, int len) throws IOException {
        for (int o = 0; o < len; ) {
            int n = in.read(b, o, len - o);
            if (n < 0)
                throw new EOFException();
            o += n;
        }
    }

    private final byte[] kepala = new byte[8];

    private void terima(InputStream in, Socket s) throws IOException, GeneralSecurityException, JSONException {
        penuh(in, kepala, 2);
        int op = kepala[0] & 15;
        boolean akhir = (kepala[0] & 0x80) != 0;
        long len = kepala[1] & 127;
        if (len == 126) {
            penuh(in, kepala, 2);
            len = (kepala[0] & 0xff) << 8 | kepala[1] & 0xff;
        } else if (len == 127) {
            penuh(in, kepala, 8);
            len = 0;
            for (int i = 0; i < 8; i++)
                len = len << 8 | kepala[i] & 0xff;
        }
        if (len < 0 || len > (siap ? MAKS : MAKS_AWAL) || !akhir)
            throw new IOException("bingkai");
        if (isi.length < len)
            isi = new byte[(int) len];
        penuh(in, isi, (int) len);
        int n = (int) len;
        switch (op) {
            case 1:
                if (kanal == null || !siap)
                    terbuka(new JSONObject(new String(isi, 0, n, StandardCharsets.UTF_8)));
                break;
            case 2:
                if (kanal == null)
                    break;
                int buka = kanal.buka(isi, 0, n);
                if (buka < 0)
                    throw new IOException("kanal");
                if (buka > 0 && isi[Kanal.KEPALA] == '{')
                    aman(new JSONObject(new String(isi, Kanal.KEPALA, buka, StandardCharsets.UTF_8)), s);
                else if (buka > 0 && siap)
                    pendengar.pesan(this, isi[Kanal.KEPALA], isi, Kanal.KEPALA + 1, buka - 1);
                break;
            case 8:
                throw new IOException("ditutup");
            case 9:
                Pong p = new Pong(isi, n);
                if (siap)
                    kirimKendali(p);
                else
                    tulis(p);
                break;
            default:
                break;
        }
    }

    private boolean siap;

    /** Balasan ping lewat antrean pengirim: benang penerima tidak boleh ikut tertahan saat
     *  jalurnya penuh, karena dari sanalah diamnya laptop ketahuan. */
    private static final class Pong extends Paket {
        Pong(byte[] isi, int len) {
            super(java.util.Arrays.copyOf(isi, len), len, false);
        }
    }

    /** Sebelum kode terbukti, pesan laptop masih teks biasa. */
    private void terbuka(JSONObject o) throws JSONException, GeneralSecurityException, IOException {
        String jenis = o.optString("type");
        if (jenis.equals("challenge") && kanal == null) {
            byte[] sn = Base64.decode(o.getString("nonce"), Base64.DEFAULT);
            if (sn.length != 32)
                throw new IOException("nonce");
            Kanal k = new Kanal(laptop.kode, sn, Kanal.acak(32));
            JSONObject h = new JSONObject();
            h.put("type", "hello").put("v", 2).put("mode", mode).put("nama", nama)
                    .put("nonce", Base64.encodeToString(k.cn, Base64.NO_WRAP))
                    .put("proof", Base64.encodeToString(k.bukti, Base64.NO_WRAP))
                    .put("pid", Kanal.sidik(rahasia))
                    .put("pproof", Base64.encodeToString(k.buktiPerangkat(rahasia), Base64.NO_WRAP));
            byte[] b = h.toString().getBytes(StandardCharsets.UTF_8);
            bingkai(1, b, 0, b.length);
            kanal = k;
        } else if (jenis.equals("error")) {
            putus(DITOLAK, o.optString("message"));
        }
    }

    private void aman(JSONObject o, Socket s) throws GeneralSecurityException, IOException, JSONException {
        switch (o.optString("type")) {
            case "menunggu_izin": {
                s.setSoTimeout(130000);
                pendengar.kabar(this, TUNGGU_IZIN, null);
                byte[] b = new JSONObject().put("type", "daftar")
                        .put("secret", Base64.encodeToString(rahasia, Base64.NO_WRAP))
                        .toString().getBytes(StandardCharsets.UTF_8);
                byte[] p = new byte[DEPAN + b.length];
                System.arraycopy(b, 0, p, DEPAN, b.length);
                tulis(new Paket(p, b.length, false));
                break;
            }
            case "welcome":
                /* Server mengirim ping tiap 5 detik; diam 15 detik berarti putus. */
                s.setSoTimeout(15000);
                siap = true;
                lewat = o.optString("lewat", lewat);
                mulaiPengirim();
                pendengar.siap(this);
                break;
            case "error":
                putus(DITOLAK, o.optString("message"));
                break;
            default:
                break;
        }
    }

    @Override
    void tulis(Paket p) throws IOException {
        if (p instanceof Pong) {
            bingkai(10, p.b, 0, p.len);
            return;
        }
        int o = DEPAN - Kanal.KEPALA;
        try {
            kanal.segel(p.b, o, p.len);
        } catch (GeneralSecurityException e) {
            throw new IOException(e);
        }
        int len = p.len + Kanal.KEPALA;
        /* Isinya sudah acak, jadi topeng WebSocket cukup nol: server menerimanya
         * dan HP tidak perlu menulis ulang setiap byte. */
        int k = kepalaBingkai(p.b, o, 2, len);
        keluar.write(p.b, k, o - k + len);
    }

    /** Menulis kepala bingkai tepat sebelum b[o]; mengembalikan awalnya. */
    private static int kepalaBingkai(byte[] b, int o, int op, int len) {
        int k = o - (len < 126 ? 6 : len < 65536 ? 8 : 14);
        b[k] = (byte) (0x80 | op);
        if (len < 126) {
            b[k + 1] = (byte) (0x80 | len);
        } else if (len < 65536) {
            b[k + 1] = (byte) (0x80 | 126);
            b[k + 2] = (byte) (len >> 8);
            b[k + 3] = (byte) len;
        } else {
            b[k + 1] = (byte) (0x80 | 127);
            for (int i = 0; i < 8; i++)
                b[k + 2 + i] = (byte) (i < 4 ? 0 : len >> 8 * (7 - i));
        }
        for (int i = o - 4; i < o; i++)
            b[i] = 0;
        return k;
    }

    private void bingkai(int op, byte[] d, int off, int len) throws IOException {
        byte[] b = new byte[16 + len];
        System.arraycopy(d, off, b, 16, len);
        int k = kepalaBingkai(b, 16, op, len);
        keluar.write(b, k, 16 - k + len);
    }

    @Override
    void tutupJalur() {
        Hubung h = hubung;
        if (h != null)
            h.batal();
        Socket s = soket;
        if (s == null)
            return;
        try {
            s.close();
        } catch (IOException e) {
            /* sudah tertutup */
        }
    }
}
