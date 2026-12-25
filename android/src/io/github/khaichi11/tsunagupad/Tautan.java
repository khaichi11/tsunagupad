/* Satu sambungan ke laptop, lewat kabel USB atau jaringan. Isinya pesan pendek:
 * satu byte jenis lalu isinya (daftarnya sama dengan src/hp.h di laptop).
 * SPDX-License-Identifier: MIT
 */
package io.github.khaichi11.tsunagupad;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;

abstract class Tautan {
    /* HP -> laptop */
    static final byte INFO = 'I', KONFIG = 'K', GAMBAR = 'V', PAMIT = 'Q';
    /* laptop -> HP */
    static final byte MULAI = 'M', JEDA = 'P', KUNCI = 'R', SENTUH = 'T', AKSI = 'G', TEKS = 'X', TOMBOL = 'B';
    /* dua arah */
    static final byte BERKAS = 'F', KLIP = 'C';

    /** Ruang di depan setiap paket untuk kepala WebSocket dan kanal aman. */
    static final int DEPAN = 64;

    interface Pendengar {
        void siap(Tautan t);
        void pesan(Tautan t, byte jenis, byte[] b, int off, int len);
        /** kode: 0 terputus, 1 tidak terjangkau, 2 ditolak, 3 menunggu izin (belum putus) */
        void kabar(Tautan t, int kode, String sebab);
    }

    static final int PUTUS = 0, TAK_SAMPAI = 1, DITOLAK = 2, TUNGGU_IZIN = 3;

    static class Paket {
        final byte[] b;
        final int len;          // panjang isi mulai DEPAN, termasuk byte jenis
        final boolean kunci;    // gambar utuh, bisa dibuka tanpa gambar sebelumnya
        final long waktu = System.nanoTime();

        Paket(byte[] b, int len, boolean kunci) {
            this.b = b;
            this.len = len;
            this.kunci = kunci;
        }
    }

    final Pendengar pendengar;
    volatile boolean hidup = true;
    /** Penanda untuk pengguna: usb, wifi, hotspot, atau tailscale. */
    volatile String lewat = "wifi";
    private boolean sudahKabar;

    private final Object gembok = new Object();
    private final ArrayDeque<Paket> kendali = new ArrayDeque<>(), gambar = new ArrayDeque<>(),
            berkas = new ArrayDeque<>();
    private boolean tungguKunci;
    private int terbuang;
    private long telatMaks;

    Tautan(Pendengar p) {
        pendengar = p;
    }

    abstract boolean usb();
    abstract void mulai();
    /** Menulis satu paket; dipanggil hanya dari benang pengirim. */
    abstract void tulis(Paket p) throws IOException;
    abstract void tutupJalur();

    static Paket paket(byte jenis, byte[] isi, int len) {
        byte[] b = new byte[DEPAN + 1 + len];
        b[DEPAN] = jenis;
        if (len > 0)
            System.arraycopy(isi, 0, b, DEPAN + 1, len);
        return new Paket(b, 1 + len, false);
    }

    final void kirim(byte jenis, byte[] isi) {
        antre(jenis == BERKAS ? berkas : kendali, paket(jenis, isi, isi.length));
    }

    /** Mendahului gambar dan berkas. */
    final void kirimKendali(Paket p) {
        antre(kendali, p);
    }

    private void antre(ArrayDeque<Paket> tempat, Paket p) {
        synchronized (gembok) {
            tempat.add(p);
            gembok.notifyAll();
        }
    }

    final void kirim(byte jenis, String teks) {
        kirim(jenis, teks.getBytes(StandardCharsets.UTF_8));
    }

    /** Gambar boleh dibuang bila jalurnya tidak sanggup: yang tertahan dilewati sampai
     *  gambar utuh berikutnya. Mengembalikan true bila gambar utuh perlu diminta. */
    final boolean kirimGambar(Paket p, boolean konfig) {
        synchronized (gembok) {
            if (konfig) {
                gambar.clear();
                tungguKunci = false;
            } else if (p.kunci) {
                tungguKunci = false;
            } else if (tungguKunci) {
                return false;
            } else if (gambar.size() >= 6) {
                gambar.clear();
                terbuang++;
                tungguKunci = true;
                return true;
            }
            gambar.add(p);
            gembok.notifyAll();
            return false;
        }
    }

    /** Tertahan paling lama (ms) sejak ditanya terakhir; 1000 lebih bila ada yang dibuang. */
    final long telat() {
        synchronized (gembok) {
            long t = telatMaks / 1_000_000;
            if (terbuang > 0)
                t = Math.max(t, 1000);
            telatMaks = 0;
            terbuang = 0;
            return t;
        }
    }

    final void mulaiPengirim() {
        Thread t = new Thread(this::jalanPengirim, "kirim");
        t.setPriority(Thread.MAX_PRIORITY);
        t.start();
    }

    private void jalanPengirim() {
        try {
            while (true) {
                Paket p;
                synchronized (gembok) {
                    while (true) {
                        if (!hidup)
                            return;
                        p = kendali.poll();
                        if (p == null && (p = gambar.poll()) != null)
                            telatMaks = Math.max(telatMaks, System.nanoTime() - p.waktu);
                        if (p == null)
                            p = berkas.poll();
                        if (p != null)
                            break;
                        gembok.wait();
                    }
                }
                tulis(p);
            }
        } catch (IOException e) {
            putus(PUTUS, e.getMessage());
        } catch (InterruptedException e) {
            putus(PUTUS, null);
        }
    }

    final void putus(int kode, String sebab) {
        synchronized (gembok) {
            hidup = false;
            gembok.notifyAll();
            if (sudahKabar)
                return;
            sudahKabar = true;
        }
        tutupJalur();
        pendengar.kabar(this, kode, sebab);
    }

    /** Ditutup atas kemauan sendiri; pendengar tidak dikabari lagi. */
    final void tutup() {
        synchronized (gembok) {
            sudahKabar = true;
            hidup = false;
            gembok.notifyAll();
        }
        tutupJalur();
    }
}
