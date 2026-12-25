/* Mencapai laptop lewat jalur tercepat. Semua alamat dari kode QR dicoba hampir bersamaan.
 * Alamat laptop berganti setiap kali pindah jaringan, jadi sementara itu laptop juga dicari
 * lewat siaran UDP; yang bisa menjawab hanya laptop dengan kode yang sama (src/cari.c).
 * SPDX-License-Identifier: MIT
 */
package io.github.khaichi11.tsunagupad;

import java.io.Closeable;
import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

final class Hubung {
    /** Jaringan selain yang utama di HP, mis. Wi-Fi laptop yang tidak punya internet. */
    interface Jalur {
        void ikat(Socket s) throws IOException;

        void ikat(DatagramSocket s) throws IOException;
    }

    private static final int BATAS = 7000, JEDA = 150, SAMBUNG = 5000;
    private static final int SIARAN = 5, TUNGGU = 350;
    private static final Object GAGAL = new Object();
    private static final byte[] TANYA = "TSUNAGU?".getBytes(StandardCharsets.US_ASCII);
    private static final byte[] JAWAB = "TSUNAGU!".getBytes(StandardCharsets.US_ASCII);

    private final String kode;
    private final int port;
    private final List<Jalur> jalur;
    private final BlockingQueue<Object> hasil = new LinkedBlockingQueue<>();
    private final Set<String> dicoba = new HashSet<>();
    private final Set<Closeable> terbuka = new HashSet<>();
    private int jalan;
    private volatile boolean selesai;

    /** Isi jalur boleh null: jaringan bawaan HP. */
    Hubung(String kode, int port, List<Jalur> jalur) {
        this.kode = kode;
        this.port = port;
        this.jalur = jalur;
    }

    /** Soket pertama yang tersambung ke salah satu alamat, atau ke laptop yang ditemukan. */
    Socket ke(List<String> alamat) throws IOException {
        try {
            for (Jalur j : jalur) {
                jalan++;
                new Thread(() -> cari(j), "cari").start();
            }
            int urut = 0;
            for (String h : alamat)
                coba(h, JEDA * urut++);
            long batas = System.nanoTime() + BATAS * 1000000L;
            while (jalan > 0 && !selesai) {
                Object o = hasil.poll(Math.max(0, batas - System.nanoTime()), TimeUnit.NANOSECONDS);
                if (o == null)
                    break;
                if (o instanceof Socket) {
                    synchronized (terbuka) {
                        if (!terbuka.remove(o))
                            continue;
                    }
                    return (Socket) o;
                }
                if (o instanceof String)
                    coba((String) o, 0);
                else
                    jalan--;
            }
            throw new IOException("tidak terjangkau");
        } catch (InterruptedException e) {
            throw new IOException(e);
        } finally {
            batal();
        }
    }

    /** Boleh dipanggil dari benang mana pun. */
    void batal() {
        List<Closeable> semua;
        synchronized (terbuka) {
            selesai = true;
            semua = new ArrayList<>(terbuka);
            terbuka.clear();
        }
        for (Closeable c : semua)
            tutup(c);
        hasil.add(GAGAL);
    }

    private static void tutup(Closeable c) {
        try {
            c.close();
        } catch (IOException e) {
            /* sudah tertutup */
        }
    }

    private void catat(Closeable c) throws IOException {
        synchronized (terbuka) {
            if (selesai)
                throw new IOException("batal");
            terbuka.add(c);
        }
    }

    private void coba(String h, int tunda) {
        if (!dicoba.add(h))
            return;
        for (Jalur j : jalur) {
            jalan++;
            new Thread(() -> {
                Socket s = new Socket();
                try {
                    if (tunda > 0)
                        Thread.sleep(tunda);
                    catat(s);
                    /* Penyangga kecil: jalur yang lambat harus terasa di antrean gambar,
                     * bukan menumpuk diam-diam di dalam kernel. */
                    s.setSendBufferSize(128 * 1024);
                    s.setTcpNoDelay(true);
                    if (j != null)
                        j.ikat(s);
                    s.connect(new InetSocketAddress(h, port), SAMBUNG);
                    hasil.add(s);
                } catch (IOException | RuntimeException | InterruptedException e) {
                    tutup(s);
                    hasil.add(GAGAL);
                }
            }, "hubung").start();
        }
    }

    /* ---------- mencari ---------- */

    private byte[] bukti(char arah, byte[] nonce) throws GeneralSecurityException {
        return Kanal.turunan(kode.getBytes(StandardCharsets.UTF_8), "tsunagupad cari", new byte[]{(byte) arah}, nonce);
    }

    private void cari(Jalur j) {
        try (DatagramSocket s = new DatagramSocket()) {
            catat(s);
            if (j != null)
                j.ikat(s);
            s.setBroadcast(true);
            byte[] nonce = Kanal.acak(16), harap = bukti('!', nonce), b = new byte[256];
            byte[] tanya = new byte[TANYA.length + nonce.length + 32];
            System.arraycopy(TANYA, 0, tanya, 0, TANYA.length);
            System.arraycopy(nonce, 0, tanya, TANYA.length, nonce.length);
            System.arraycopy(bukti('?', nonce), 0, tanya, TANYA.length + nonce.length, 32);
            for (int kali = 0; kali < SIARAN + 2 && !selesai; kali++) {
                if (kali < SIARAN)
                    siarkan(s, tanya);
                long sampai = System.nanoTime() + TUNGGU * 1000000L;
                for (long sisa = TUNGGU; sisa > 0; sisa = (sampai - System.nanoTime()) / 1000000L) {
                    s.setSoTimeout((int) sisa);
                    DatagramPacket p = new DatagramPacket(b, b.length);
                    try {
                        s.receive(p);
                    } catch (SocketTimeoutException e) {
                        break;
                    }
                    if (cocok(p, harap))
                        hasil.add(p.getAddress().getHostAddress());
                }
            }
        } catch (IOException | GeneralSecurityException | RuntimeException e) {
            /* tidak ada jaringan di jalur ini */
        }
        hasil.add(GAGAL);
    }

    private static boolean cocok(DatagramPacket p, byte[] harap) {
        if (p.getLength() != JAWAB.length + harap.length)
            return false;
        byte[] d = p.getData(), b = new byte[harap.length];
        for (int i = 0; i < JAWAB.length; i++)
            if (d[i] != JAWAB[i])
                return false;
        System.arraycopy(d, JAWAB.length, b, 0, b.length);
        return MessageDigest.isEqual(b, harap);
    }

    /** Ke semua perangkat di setiap jaringan HP ini. */
    private void siarkan(DatagramSocket s, byte[] tanya) throws IOException {
        Set<InetAddress> tujuan = new LinkedHashSet<>();
        tujuan.add(InetAddress.getByAddress(new byte[]{-1, -1, -1, -1}));
        for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces()))
            if (n.isUp() && !n.isLoopback())
                for (InterfaceAddress a : n.getInterfaceAddresses())
                    if (a != null && a.getBroadcast() != null)
                        tujuan.add(a.getBroadcast());
        for (InetAddress a : tujuan) {
            try {
                s.send(new DatagramPacket(tanya, tanya.length, a, port));
            } catch (IOException e) {
                if (selesai)
                    throw e;        /* selain itu: jaringan yang satu ini saja yang tidak bisa */
            }
        }
    }
}
