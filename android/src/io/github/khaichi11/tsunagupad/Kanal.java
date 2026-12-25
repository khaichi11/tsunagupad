/* Kanal aman antara HP dan laptop, pasangan dari src/crypto.c di laptop dan
 * web/secure.js di halaman web: kode dari QR tidak pernah dikirim, setiap pesan
 * dienkripsi ChaCha20 lalu diautentikasi HMAC-SHA256 atas nomor urut dan isinya.
 * SPDX-License-Identifier: MIT
 */
package io.github.khaichi11.tsunagupad;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

final class Kanal {
    /** Nomor urut (8 byte, big-endian) dan HMAC (32 byte) di depan setiap isi. */
    static final int KEPALA = 40;

    final byte[] sn, cn;
    final byte[] bukti;
    private final int[] kunciKirim, kunciTerima;
    private final Mac macKirim, macTerima;
    private long urutKirim, urutTerima;

    Kanal(String kode, byte[] sn, byte[] cn) throws GeneralSecurityException {
        this.sn = sn;
        this.cn = cn;
        byte[] k = kode.getBytes(StandardCharsets.UTF_8);
        bukti = turunan(k, "tsunagupad auth", sn, cn);
        kunciKirim = kata(turunan(k, "tsunagupad c2s enc", sn, cn));
        macKirim = mac(turunan(k, "tsunagupad c2s mac", sn, cn));
        kunciTerima = kata(turunan(k, "tsunagupad s2c enc", sn, cn));
        macTerima = mac(turunan(k, "tsunagupad s2c mac", sn, cn));
    }

    static byte[] acak(int n) {
        byte[] b = new byte[n];
        new SecureRandom().nextBytes(b);
        return b;
    }

    private static Mac mac(byte[] kunci) throws GeneralSecurityException {
        Mac m = Mac.getInstance("HmacSHA256");
        m.init(new SecretKeySpec(kunci, "HmacSHA256"));
        return m;
    }

    private static byte[] turunan(byte[] kunci, String label, byte[] sn, byte[] cn) throws GeneralSecurityException {
        Mac m = mac(kunci);
        m.update(label.getBytes(StandardCharsets.UTF_8));
        m.update((byte) 0);
        m.update(sn);
        m.update(cn);
        return m.doFinal();
    }

    /** Bukti bahwa HP ini memegang rahasianya, tanpa mengirim rahasia itu. */
    byte[] buktiPerangkat(byte[] rahasia) throws GeneralSecurityException {
        return turunan(rahasia, "tsunagupad device", sn, cn);
    }

    static String sidik(byte[] rahasia) throws GeneralSecurityException {
        StringBuilder s = new StringBuilder(64);
        for (byte b : MessageDigest.getInstance("SHA-256").digest(rahasia))
            s.append(Character.forDigit(b >> 4 & 15, 16)).append(Character.forDigit(b & 15, 16));
        return s.toString();
    }

    /** Isi sudah ada di buf[off + KEPALA ..]; dienkripsi di tempat dan kepalanya diisi. */
    void segel(byte[] buf, int off, int len) throws GeneralSecurityException {
        urutKirim++;
        taruhUrut(buf, off, urutKirim);
        chacha20(kunciKirim, urutKirim, buf, off + KEPALA, len);
        macKirim.update(buf, off, 8);
        macKirim.update(buf, off + KEPALA, len);
        macKirim.doFinal(buf, off + 8);
    }

    /** Membuka bingkai di tempat; panjang isinya, atau -1 bila palsu atau tidak berurutan. */
    int buka(byte[] buf, int off, int len) {
        int n = len - KEPALA;
        if (n < 0)
            return -1;
        long urut = 0;
        for (int i = 0; i < 8; i++)
            urut = urut << 8 | (buf[off + i] & 0xff);
        if (urut != urutTerima + 1)
            return -1;
        macTerima.update(buf, off, 8);
        macTerima.update(buf, off + KEPALA, n);
        byte[] m = macTerima.doFinal();
        int beda = 0;
        for (int i = 0; i < 32; i++)
            beda |= m[i] ^ buf[off + 8 + i];
        if (beda != 0)
            return -1;
        urutTerima = urut;
        chacha20(kunciTerima, urut, buf, off + KEPALA, n);
        return n;
    }

    private static void taruhUrut(byte[] b, int off, long v) {
        for (int i = 7; i >= 0; i--) {
            b[off + i] = (byte) v;
            v >>>= 8;
        }
    }

    private static int kecil(byte[] b, int o) {
        return b[o] & 0xff | (b[o + 1] & 0xff) << 8 | (b[o + 2] & 0xff) << 16 | b[o + 3] << 24;
    }

    private static int[] kata(byte[] b) {
        int[] w = new int[8];
        for (int i = 0; i < 8; i++)
            w[i] = kecil(b, i * 4);
        return w;
    }

    /** ChaCha20 (RFC 8439) dengan pencacah mulai 0 dan nonce 0000 + nomor urut. */
    private static void chacha20(int[] k, long urut, byte[] d, int off, int len) {
        int n1 = Integer.reverseBytes((int) (urut >>> 32)), n2 = Integer.reverseBytes((int) urut);
        byte[] sisa = null;
        for (int c = 0, akhir = off + len; off < akhir; off += 64, c++) {
            int a0 = 0x61707865, a1 = 0x3320646e, a2 = 0x79622d32, a3 = 0x6b206574;
            int b0 = k[0], b1 = k[1], b2 = k[2], b3 = k[3];
            int c0 = k[4], c1 = k[5], c2 = k[6], c3 = k[7];
            int d0 = c, d1 = 0, d2 = n1, d3 = n2;
            for (int i = 0; i < 10; i++) {
                a0 += b0; d0 ^= a0; d0 = d0 << 16 | d0 >>> 16; c0 += d0; b0 ^= c0; b0 = b0 << 12 | b0 >>> 20;
                a0 += b0; d0 ^= a0; d0 = d0 << 8 | d0 >>> 24; c0 += d0; b0 ^= c0; b0 = b0 << 7 | b0 >>> 25;
                a1 += b1; d1 ^= a1; d1 = d1 << 16 | d1 >>> 16; c1 += d1; b1 ^= c1; b1 = b1 << 12 | b1 >>> 20;
                a1 += b1; d1 ^= a1; d1 = d1 << 8 | d1 >>> 24; c1 += d1; b1 ^= c1; b1 = b1 << 7 | b1 >>> 25;
                a2 += b2; d2 ^= a2; d2 = d2 << 16 | d2 >>> 16; c2 += d2; b2 ^= c2; b2 = b2 << 12 | b2 >>> 20;
                a2 += b2; d2 ^= a2; d2 = d2 << 8 | d2 >>> 24; c2 += d2; b2 ^= c2; b2 = b2 << 7 | b2 >>> 25;
                a3 += b3; d3 ^= a3; d3 = d3 << 16 | d3 >>> 16; c3 += d3; b3 ^= c3; b3 = b3 << 12 | b3 >>> 20;
                a3 += b3; d3 ^= a3; d3 = d3 << 8 | d3 >>> 24; c3 += d3; b3 ^= c3; b3 = b3 << 7 | b3 >>> 25;
                a0 += b1; d3 ^= a0; d3 = d3 << 16 | d3 >>> 16; c2 += d3; b1 ^= c2; b1 = b1 << 12 | b1 >>> 20;
                a0 += b1; d3 ^= a0; d3 = d3 << 8 | d3 >>> 24; c2 += d3; b1 ^= c2; b1 = b1 << 7 | b1 >>> 25;
                a1 += b2; d0 ^= a1; d0 = d0 << 16 | d0 >>> 16; c3 += d0; b2 ^= c3; b2 = b2 << 12 | b2 >>> 20;
                a1 += b2; d0 ^= a1; d0 = d0 << 8 | d0 >>> 24; c3 += d0; b2 ^= c3; b2 = b2 << 7 | b2 >>> 25;
                a2 += b3; d1 ^= a2; d1 = d1 << 16 | d1 >>> 16; c0 += d1; b3 ^= c0; b3 = b3 << 12 | b3 >>> 20;
                a2 += b3; d1 ^= a2; d1 = d1 << 8 | d1 >>> 24; c0 += d1; b3 ^= c0; b3 = b3 << 7 | b3 >>> 25;
                a3 += b0; d2 ^= a3; d2 = d2 << 16 | d2 >>> 16; c1 += d2; b0 ^= c1; b0 = b0 << 12 | b0 >>> 20;
                a3 += b0; d2 ^= a3; d2 = d2 << 8 | d2 >>> 24; c1 += d2; b0 ^= c1; b0 = b0 << 7 | b0 >>> 25;
            }
            byte[] t = d;
            int o = off;
            if (akhir - off < 64) {     // blok terakhir yang tidak penuh
                sisa = new byte[64];
                System.arraycopy(d, off, sisa, 0, akhir - off);
                t = sisa;
                o = 0;
            }
            campur(t, o, a0 + 0x61707865); campur(t, o + 4, a1 + 0x3320646e);
            campur(t, o + 8, a2 + 0x79622d32); campur(t, o + 12, a3 + 0x6b206574);
            campur(t, o + 16, b0 + k[0]); campur(t, o + 20, b1 + k[1]);
            campur(t, o + 24, b2 + k[2]); campur(t, o + 28, b3 + k[3]);
            campur(t, o + 32, c0 + k[4]); campur(t, o + 36, c1 + k[5]);
            campur(t, o + 40, c2 + k[6]); campur(t, o + 44, c3 + k[7]);
            campur(t, o + 48, d0 + c); campur(t, o + 52, d1);
            campur(t, o + 56, d2 + n1); campur(t, o + 60, d3 + n2);
            if (t == sisa)
                System.arraycopy(sisa, 0, d, off, akhir - off);
        }
    }

    private static void campur(byte[] b, int o, int v) {
        b[o] ^= (byte) v;
        b[o + 1] ^= (byte) (v >>> 8);
        b[o + 2] ^= (byte) (v >>> 16);
        b[o + 3] ^= (byte) (v >>> 24);
    }
}
