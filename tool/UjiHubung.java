/* Menjalankan android/…/Hubung.java di komputer: lihat tool/uji_cari.mjs.
 * SPDX-License-Identifier: MIT
 */
package io.github.khaichi11.tsunagupad;

import java.io.IOException;
import java.net.Socket;
import java.util.Arrays;
import java.util.Collections;

public final class UjiHubung {
    /** kode port alamat,alamat [batalkan sesudah milidetik] */
    public static void main(String[] a) throws Exception {
        Hubung h = new Hubung(a[0], Integer.parseInt(a[1]), Collections.singletonList(null));
        if (a.length > 3)
            new Thread(() -> {
                try {
                    Thread.sleep(Long.parseLong(a[3]));
                } catch (InterruptedException e) {
                    return;
                }
                h.batal();
            }).start();
        long t = System.nanoTime();
        String hasil;
        try (Socket s = h.ke(Arrays.asList(a[2].split(",")))) {
            hasil = s.getInetAddress().getHostAddress();
        } catch (IOException e) {
            hasil = e.getMessage();
        }
        System.out.println(hasil + "|" + (System.nanoTime() - t) / 1000000);
        System.exit(0);
    }
}
