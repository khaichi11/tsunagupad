/* Mengendalikan dan membaca emulator Android untuk uji_android.mjs dan uji_kabel_hp.mjs.
 * Emulatornya dipilih lewat ADB, misalnya ADB="adb -s emulator-5554".
 * SPDX-License-Identifier: MIT
 */
import { execFileSync } from 'node:child_process';
import { tunggu } from './peramban.mjs';

export const [ADB, ...ARG_ADB] = (process.env.ADB || 'adb').split(' ');
export const adb = (...a) => execFileSync(ADB, [...ARG_ADB, ...a], { encoding: 'utf8', maxBuffer: 64 << 20, timeout: 90000 });
export const sh = (perintah) => adb('shell', perintah).trim();
export const coba = (perintah) => { try { return sh(perintah); } catch (e) { return `galat: ${e.message.slice(0, 200)}`; } };
export const tangkapLayar = () => execFileSync(ADB, [...ARG_ADB, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 }).toString('base64');
export async function sampai(f, ms = 20000) {
  for (const batas = Date.now() + ms; Date.now() < batas; await tunggu(300)) {
    const v = await f();
    if (v) return v;
  }
  return null;
}

/* Layar utama HP; layar virtual milik Tsunagu-Pad bisa tertulis lebih dulu. */
export const LAYAR = 'dumpsys window displays | sed -n "/mDisplayId=0/,/cur=/p" | grep -o "cur=[0-9]*x[0-9]*"';
export const fokus = () => (coba('dumpsys activity activities').match(/topResumedActivity=.*?([\w.]+\/[\w.]+)/) || ['', ''])[1];

/* Letak satu unsur di layar HP, dalam 0..1. Ukuran layar tidak diambil dari unsur paling
 * luar: saat HP rebah, bagian di samping kamera depan bisa tidak dipakai aplikasi. Sesaat
 * sesudah layar diputar isinya bisa belum terbaca, jadi panggil lewat sampai(). */
export function unsur(cocok) {
  const xml = coba(`${LAYAR}; rm -f /sdcard/uji.xml; uiautomator dump /sdcard/uji.xml > /dev/null; cat /sdcard/uji.xml`);
  const [, lebar, tinggi] = xml.match(/cur=(\d+)x(\d+)/) || [];
  for (const m of xml.matchAll(/<node [^>]*>/g)) {
    if (!cocok.test(m[0])) continue;
    const [, a, b, c, e] = m[0].match(/bounds="\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]"/).map(Number);
    return { x: (a + c) / 2 / lebar, y: (b + e) / 2 / tinggi, tengah: `${(a + c) >> 1} ${(b + e) >> 1}`, simpul: m[0] };
  }
  return null;
}

/* Memutar layar HP. Lewat layanan jendela langsung: perubahan setelan saja kadang tidak
 * diikuti Android. Layar utama HP selalu tegak, jadi hasilnya dilihat dari aplikasi. */
export async function putar(n) {
  sh(`cmd window user-rotation lock ${n}`);
  await sampai(() => {
    const [, w, h] = (coba(LAYAR).match(/cur=(\d+)x(\d+)/) || []).map(Number);
    return n % 2 ? w > h : w < h;
  }, 5000);
}

/* Dua layar bawaan Android untuk diuji: Setelan (satu menunya diklik) dan "simpan sebagai"
 * (nama berkasnya diketik). */
export const MENU = /text="(Network|Connected|Apps|Notifications)[^"]*"/;
export const bukaSetelan = () => sh('am force-stop com.android.settings; am start -W -a android.settings.SETTINGS');
export const KOLOM = /class="android\.widget\.EditText"/;
export const bukaKolom = () => sh('am force-stop com.google.android.documentsui; am force-stop com.android.documentsui; am start -W -a android.intent.action.CREATE_DOCUMENT -c android.intent.category.OPENABLE -t text/plain');
