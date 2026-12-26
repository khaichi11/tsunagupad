/* Kabel USB: laptop menjadikan HP ini "aksesori" (Android Open Accessory), jadi
 * tidak perlu mode debugging USB. Pesannya diawali panjang 4 byte (little-endian);
 * panjang 0 hanya pengganjal supaya kiriman tidak pas kelipatan 512 byte.
 * SPDX-License-Identifier: MIT
 */
package io.github.khaichi11.tsunagupad;

import android.hardware.usb.UsbAccessory;
import android.hardware.usb.UsbManager;
import android.os.ParcelFileDescriptor;

import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;

final class TautanUsb extends Tautan {
    static final String PEMBUAT = "Tsunagu-Pad";
    private static final int MAKS = 8 << 20;

    private final ParcelFileDescriptor pfd;
    private final FileInputStream masuk;
    private final FileOutputStream keluar;

    TautanUsb(UsbManager usb, UsbAccessory aksesori, Pendengar p) throws IOException {
        super(p);
        lewat = "usb";
        try {
            pfd = usb.openAccessory(aksesori);
        } catch (RuntimeException e) {
            throw new IOException(e);
        }
        if (pfd == null)
            throw new IOException("openAccessory");
        masuk = new FileInputStream(pfd.getFileDescriptor());
        keluar = new FileOutputStream(pfd.getFileDescriptor());
    }

    @Override
    boolean usb() {
        return true;
    }

    @Override
    void mulai() {
        mulaiPengirim();
        new Thread(this::baca, "baca-usb").start();
        pendengar.siap(this);
    }

    private void baca() {
        byte[] potong = new byte[16384];    // satu kiriman USB paling besar 16 KB
        byte[] pesan = new byte[65536];
        byte[] kepala = new byte[4];
        int isiKepala = 0, butuh = -1, ada = 0;
        try {
            while (hidup) {
                int n = masuk.read(potong);
                if (n < 0)
                    throw new IOException("putus");
                int o = 0;
                while (o < n) {
                    if (butuh < 0) {
                        kepala[isiKepala++] = potong[o++];
                        if (isiKepala < 4)
                            continue;
                        isiKepala = 0;
                        butuh = kepala[0] & 0xff | (kepala[1] & 0xff) << 8 | (kepala[2] & 0xff) << 16 | kepala[3] << 24;
                        ada = 0;
                        if (butuh < 0 || butuh > MAKS)
                            throw new IOException("panjang");
                        if (butuh == 0)
                            butuh = -1;
                        else if (pesan.length < butuh)
                            pesan = new byte[butuh];
                        continue;
                    }
                    int k = Math.min(butuh - ada, n - o);
                    System.arraycopy(potong, o, pesan, ada, k);
                    o += k;
                    ada += k;
                    if (ada == butuh) {
                        int len = butuh;
                        butuh = -1;
                        if (hidup)
                            pendengar.pesan(this, pesan[0], pesan, 1, len - 1);
                    }
                }
            }
        } catch (IOException | RuntimeException | StackOverflowError e) {
            putus(PUTUS, e.getMessage());
        }
    }

    @Override
    void tulis(Paket p) throws IOException {
        int o = DEPAN - 4;
        p.b[o] = (byte) p.len;
        p.b[o + 1] = (byte) (p.len >> 8);
        p.b[o + 2] = (byte) (p.len >> 16);
        p.b[o + 3] = (byte) (p.len >> 24);
        keluar.write(p.b, o, p.len + 4);
    }

    @Override
    void tutupJalur() {
        try {
            pfd.close();
        } catch (IOException e) {
            /* sudah tertutup */
        }
    }
}
