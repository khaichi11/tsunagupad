#!/usr/bin/env node
/* Uji aplikasi Android sungguhan di emulator: tautan sambungan, izin di laptop, layar
 * tampil di jendela laptop, layar diputar, berkas dua arah, dan kendali lewat Wi-Fi.
 *
 *   ADB="adb -s emulator-5554" node tool/uji_android.mjs PROGRAM FOLDER_APK
 *
 * adb hanya dipakai di sini untuk memasang aplikasi dan memeriksa hasilnya di emulator;
 * Tsunagu-Pad sendiri tidak pernah memakai mode debugging USB. Di Linux jalankan di
 * dalam dbus-run-session.
 * SPDX-License-Identifier: MIT
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { bersihkan, jalankan, kode, port, portJendela, rumah } from './daemon.mjs';
import { halamanTerbuka, harap, lulus, tunggu } from './peramban.mjs';

const [, , program, folder] = process.argv;
const [ADB, ...ADB_ARG] = (process.env.ADB || 'adb').split(' ');
const PAKET = 'io.github.khaichi11.tsunagupad';
const adb = (...a) => execFileSync(ADB, [...ADB_ARG, ...a], { encoding: 'utf8', maxBuffer: 64 << 20, timeout: 90000 });
const sh = (perintah) => adb('shell', perintah).trim();
const coba = (perintah) => { try { return sh(perintah); } catch (e) { return `galat: ${e.message.slice(0, 200)}`; } };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const sampai = async (f, ms = 20000) => {
  for (const batas = Date.now() + ms; Date.now() < batas; await tunggu(300)) {
    const v = await f();
    if (v) return v;
  }
  return null;
};

const d = jalankan(program, ['receive', '--no-airplay', '--no-cable', '--no-localsend']);
let j = null;

const LAYAR = 'dumpsys window displays | sed -n "/mDisplayId=0/,/cur=/p" | grep -o "cur=[0-9]*x[0-9]*"';

/* Letak satu unsur di layar HP, dalam 0..1. Ukuran layar tidak diambil dari unsur paling
 * luar: saat HP rebah, bagian di samping kamera depan bisa tidak dipakai aplikasi. */
function unsur(cocok) {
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
async function putar(n) {
  sh(`cmd window user-rotation lock ${n}`);
  await sampai(() => {
    const [, w, h] = (coba(LAYAR).match(/cur=(\d+)x(\d+)/) || []).map(Number);
    return n % 2 ? w > h : w < h;
  }, 5000);
}
const KOLOM = /class="android\.widget\.EditText"/;
const fokus = () => (coba('dumpsys activity activities').match(/topResumedActivity=.*?([\w.]+\/[\w.]+)/) || ['', ''])[1];

/* Klik di jendela laptop pada titik 0..1 layar HP. */
async function klik(x, y) {
  const k = JSON.parse(await j.nilai(`(() => { const r = kanvas.getBoundingClientRect(), s = Math.min(r.width / kanvas.width, r.height / kanvas.height);
    const w = kanvas.width * s, h = kanvas.height * s; return JSON.stringify({ x: r.left + (r.width - w) / 2, y: r.top + (r.height - h) / 2, w, h }); })()`));
  for (const type of ['mousePressed', 'mouseReleased']) {
    await j.kirim('Input.dispatchMouseEvent', { type, x: k.x + x * k.w, y: k.y + y * k.h, button: 'left', clickCount: 1 });
    await tunggu(60);
  }
}

/* Beda warna rata-rata (0..255) antara jendela di laptop dan layar HP sekarang. */
async function beda() {
  const png = execFileSync(ADB, [...ADB_ARG, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 }).toString('base64');
  return j.nilai(`(async () => {
    const g = new Image(); g.src = 'data:image/png;base64,${png}'; await g.decode();
    const kecil = (s) => { const c = document.createElement('canvas'); c.width = 48; c.height = 48; const x = c.getContext('2d');
      x.imageSmoothingQuality = 'high'; x.drawImage(s, 0, 0, 48, 48); return x.getImageData(0, 0, 48, 48).data; };
    const a = kecil(g), b = kecil(kanvas); let n = 0;
    for (let i = 0; i < a.length; i++) n += Math.abs(a[i] - b[i]);
    return Math.round(n / (a.length * 3 / 4) * 10) / 10; })()`);
}

const pasang = (apk) => adb('install', '-r', '-g', path.join(folder, apk));

/* Menekan persetujuan Android sebelum layarnya dibagikan, seperti yang dilakukan pengguna,
 * sampai layarnya tampil di laptop. */
async function setujui() {
  let ditekan = '';
  const tampil = () => d.kejadian.some((k) => k.event === 'hp' && k.state === 'tampil');
  await sampai(async () => {
    if (tampil()) return true;
    const b = unsur(/resource-id="android:id\/button1"[^>]*package="com\.android\.systemui"/);
    if (b) {
      ditekan += `${b.simpul.match(/text="([^"]*)"/)[1]} `;
      sh(`input tap ${b.tengah}`);
    } else if (/^cur=(\d{4})x/.test(coba(LAYAR))) {
      sh('cmd window user-rotation lock 0');    // rebah: tombolnya di bawah layar
    }
    return tampil();
  }, 60000);
  return tampil() ? ditekan.trim() || 'tanpa jendela' : null;
}
const sambungkan = () => sh(`am start -W -a android.intent.action.VIEW -d 'tsunagupad://sambung?h=10.0.2.99,10.0.2.2&p=${port}&n=Laptop&k=${kode()}'`);

try {
  harap('receive siap', await d.sampai((k) => k.event === 'ready'));
  /* Sesudah boot_completed, penyimpanan dan jaringan HP belum tentu siap. */
  harap('HP selesai menyala', await sampai(() => coba(`getprop sys.boot_completed | grep -q 1 && ping -c 1 -W 1 10.0.2.2 > /dev/null &&
    ! content query --uri content://media/external/downloads --projection _id 2>&1 | grep -qE 'Error|Exception' && echo siap`) === 'siap', 90000));
  sh('input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; settings put global stay_on_while_plugged_in 7; input keyevent KEYCODE_HOME');
  await putar(0);
  coba(`pm uninstall ${PAKET}`);
  coba(`content delete --uri content://media/external/downloads --where "_display_name like 'dari laptop%'"; rm -rf /sdcard/Download/Tsunagu-Pad`);
  await pasang('tsunagupad.apk');
  harap('tanpa layanan aksesibilitas di APK utama', !/AccessibilityService/.test(sh(`dumpsys package ${PAKET}`)));

  /* ---------- menyambung ---------- */
  sambungkan();
  const izin = await d.sampai((k) => k.event === 'izin' && k.state !== 'selesai', 30000);
  harap('perangkat baru ditanyakan di laptop', izin, coba('logcat -d -t 40 *:E'));
  d.panel('Jawab', izin.sidik ?? izin.id, true);
  const setuju = await setujui();
  harap('HP tersambung dan layarnya tampil sesudah disetujui', setuju, setuju ?? coba('uiautomator dump /sdcard/uji.xml > /dev/null; cat /sdcard/uji.xml').match(/text="[^"]+"/g));
  j = await halamanTerbuka(portJendela, '/hp.html');
  harap('jendela terbuka', j);
  harap('gambar datang', await j.sampai('statistik.frame > 0 && pesan.hidden', 20000), await j.nilai('JSON.stringify([statistik, setelan, pesan.textContent])'));
  sh('am start -W -a android.settings.SETTINGS');
  await tunggu(1500);
  harap('isi jendela sama dengan layar HP', await sampai(async () => (await beda()) < 8), await beda());
  harap('ukuran gambar sesuai bentuk layar', await j.nilai('kanvas.height > kanvas.width && Math.abs(kanvas.height / kanvas.width - 1600 / 720) < 0.05'),
    await j.nilai('`${kanvas.width}x${kanvas.height}`'));

  /* ---------- diputar ---------- */
  await putar(1);
  harap('gambar ikut melebar saat HP diputar', await j.sampai('kanvas.width > kanvas.height && hp.w > hp.h', 15000), await j.nilai('`${kanvas.width}x${kanvas.height} ${hp.w}x${hp.h}`'));
  await tunggu(1200);
  harap('isi jendela tetap sama sesudah diputar', await sampai(async () => (await beda()) < 8), await beda());
  await putar(0);
  await j.sampai('kanvas.width < kanvas.height', 15000);

  /* ---------- berkas ---------- */
  const isi = randomBytes(5 * 1024 * 1024 + 17);
  const asal = path.join(rumah, 'dari laptop ✓.bin');
  fs.writeFileSync(asal, isi);
  d.panel('KirimBerkas', asal);
  harap('berkas dari laptop diterima HP', await d.sampai((k) => k.event === 'berkas' && k.state === 'terkirim', 30000), d.kejadian.slice(-3));
  const tersimpan = coba("cd /sdcard/Download/Tsunagu-Pad && sha256sum *");
  harap('tersimpan utuh di Unduhan/Tsunagu-Pad', tersimpan.startsWith(sha(isi)) && tersimpan.includes('dari laptop'), tersimpan);
  const id = (coba("content query --uri content://media/external/downloads --projection _id:_display_name").match(/_id=(\d+), _display_name=dari laptop/) || [])[1];
  d.kejadian.length = 0;
  coba(`am start -W -n ${PAKET}/.Kirim -a android.intent.action.SEND -t application/octet-stream --eu android.intent.extra.STREAM content://media/external/downloads/${id} --grant-read-uri-permission`);
  const balik = await d.sampai((k) => k.event === 'berkas' && k.state === 'diterima', 30000);
  harap('berkas dari menu Bagikan sampai utuh di laptop', balik && sha(fs.readFileSync(balik.path)) === sha(isi), balik ?? coba('logcat -d -t 30 *:W'));

  /* ---------- hemat daya: jendela ditutup, pengodean berhenti ---------- */
  d.kejadian.length = 0;
  sh(`am start -W -n ${PAKET}/.Utama`);
  const henti = await sampai(() => unsur(/text="(Stop|Berhenti|Hentikan)[^"]*"/));
  harap('tombol berhenti ada di aplikasi', henti);

  /* ---------- kendali lewat Wi-Fi (varian terpisah) ---------- */
  await pasang('tsunagupad-kontrol.apk');
  await d.sampai((k) => k.event === 'hp' && k.state === 'putus');
  const nyalakanKontrol = () => sh(`settings delete secure enabled_accessibility_services; settings put secure enabled_accessibility_services ${PAKET}/.Kontrol; settings put secure accessibility_enabled 1`);
  nyalakanKontrol();
  d.kejadian.length = 0;
  sambungkan();
  const tampil = await setujui() && d.kejadian.find((k) => k.event === 'hp' && k.state === 'tampil');
  harap('perangkat yang pernah diizinkan langsung masuk', tampil && !d.kejadian.some((k) => k.event === 'izin'), d.kejadian);
  j = await halamanTerbuka(portJendela, '/hp.html');
  await j.sampai('statistik.frame > 0 && keadaan.kontrol', 8000);
  /* Android kadang belum mengenali layanan dari paket yang baru saja dipasang. */
  for (let i = 0; i < 5 && !await j.nilai('keadaan.kontrol'); i++) {
    nyalakanKontrol();
    await j.sampai('keadaan.kontrol', 5000);
  }
  harap('kendali aktif', await j.nilai('keadaan.kontrol && !keadaan.hid'), await j.nilai('JSON.stringify(keadaan)'));
  for (const [nama, arah] of [['tegak', 0], ['rebah', 1]]) {
    await putar(arah);
    sh(`am force-stop com.android.settings; am start -W -a android.settings.SETTINGS`);
    await j.sampai(`kanvas.width ${arah ? '>' : '<'} kanvas.height`, 15000);
    await tunggu(1500);
    const awal = fokus();
    const menu = await sampai(() => unsur(/text="(Network|Connected|Apps|Notifications)[^"]*"/));
    await klik(menu.x, menu.y);
    const pindah = await sampai(() => { const f = fokus(); return f !== awal && f; }, 8000);
    harap(`klik membuka menu yang ditunjuk, layar ${nama}`, pindah, [menu.simpul.slice(0, 200), awal, fokus()]);
    await j.nilai('$("kembali").click()');
    harap(`tombol Kembali, layar ${nama}`, await sampai(() => fokus() === awal || null, 8000), fokus());
  }
  await putar(0);
  await j.sampai('kanvas.width < kanvas.height', 15000);
  await tunggu(1000);
  /* Kolom nama berkas di layar "simpan sebagai" bawaan Android. */
  sh('am start -W -a android.intent.action.CREATE_DOCUMENT -c android.intent.category.OPENABLE -t text/plain');
  const kolom = await sampai(() => unsur(KOLOM));
  await tunggu(800);
  await klik(kolom.x, kolom.y);
  await sampai(() => /focused="true"/.test(unsur(KOLOM)?.simpul));
  await j.nilai('bidang.focus()');
  for (const h of 'wifi') await j.kirim('Input.dispatchKeyEvent', { type: 'keyDown', key: h, code: `Key${h.toUpperCase()}`, text: h });
  harap('ketikan laptop masuk ke kolom di HP', await sampai(() => unsur(KOLOM)?.simpul.includes('text="wifi"')), [unsur(KOLOM)?.simpul, fokus()]);
  await j.nilai('$("beranda").click()');
  harap('tombol Beranda', await sampai(() => /launcher/i.test(fokus()) || null, 8000), fokus());

  harap('tidak ada galat di jendela', j.catatan.length === 0, j.catatan);
  sh(`am force-stop ${PAKET}`);
  harap('laptop tahu HP terputus', await d.sampai((k) => k.event === 'hp' && k.state === 'putus', 15000));
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  coba('cmd window user-rotation lock 0; settings delete secure enabled_accessibility_services');
  harap('receive berhenti rapi', await d.berhenti() === 0);
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
