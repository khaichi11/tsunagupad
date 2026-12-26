#!/usr/bin/env node
/* Uji HP Android lewat kabel USB (src/aoa.c, src/hp.c) dengan libusb tiruan, tanpa HP
 * dan tanpa hak root. Hanya Linux:
 *
 *   cc -shared -fPIC -o build/libusb_tiruan.so tool/libusb_tiruan.c $(pkg-config --cflags libusb-1.0)
 *   dbus-run-session -- node tool/uji_kabel_hp.mjs PROGRAM build/libusb_tiruan.so
 *
 * Bila ADB diisi (mis. ADB="adb -s emulator-5554"), laporan layar sentuh dan keyboard yang
 * dikirim program juga dimainkan di emulator Android sungguhan untuk memastikan Android
 * membacanya dengan benar.
 * SPDX-License-Identifier: MIT
 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ADB, ARG_ADB, bukaKolom, bukaSetelan, fokus, KOLOM, MENU, putar, sampai, sh, unsur } from './android.mjs';
import { bersihkan, izinkan, jalankan, portJendela, rumah } from './daemon.mjs';
import { hex, hpJaringan, hpKabel, kirimBerkas, kirimGambar, rahasia, sidik, tampil, terimaBerkas } from './hp_tiruan.mjs';
import { halamanTerbuka, harap, lulus, tunggu } from './peramban.mjs';

const [, , program, pustaka] = process.argv;
const sha = (b) => createHash('sha256').update(b).digest('hex');
const soket = path.join(rumah, 'usb');
const tiruan = path.join(rumah, 'libusb_tiruan.so');      /* LD_PRELOAD tidak menerima spasi */
fs.copyFileSync(pustaka, tiruan);
const hp = hpKabel(soket);
const d = jalankan(program, ['receive', '--no-airplay', '--no-localsend'], { LD_PRELOAD: tiruan, HP_TIRUAN: soket });
const minta = (n) => hp.usb.filter((x) => x.jenis === 'S').length >= n;
const tungguSampai = async (f, ms = 8000) => { for (const b = Date.now() + ms; Date.now() < b; await tunggu(25)) if (f()) return true; return false; };
let j = null, daftarAwal = [];

const mouse = async (type, x, y, lain = {}) => {
  const k = JSON.parse(await j.nilai(`(() => { const r = kanvas.getBoundingClientRect(), s = Math.min(r.width / kanvas.width, r.height / kanvas.height);
    const w = kanvas.width * s, h = kanvas.height * s; return JSON.stringify({ x: r.left + (r.width - w) / 2, y: r.top + (r.height - h) / 2, w, h }); })()`));
  await j.kirim('Input.dispatchMouseEvent', { type, x: k.x + x * k.w, y: k.y + y * k.h, button: 'left', clickCount: 1, ...lain });
};
const klik = async (x, y, lain) => { await mouse('mousePressed', x, y, lain); await tunggu(40); await mouse('mouseReleased', x, y, lain); };
/* Laporan layar sentuh terakhir: [menempel, x, y] dalam 0..1. */
const sentuhan = () => hp.hid.filter((h) => h.minta === 57 && h.nilai === 1).map((h) => [h.isi[0], h.isi.readUInt16LE(2) / 32767, h.isi.readUInt16LE(4) / 32767]);
const dekat = (a, b) => Math.abs(a - b) < 0.02;

const tempel = (t) => j.nilai(`(() => { const dt = new DataTransfer(); dt.setData('text', ${JSON.stringify(t)});
  document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true })); })()`);

async function buka(info = {}, sudahTampil = false) {
  hp.info(sudahTampil, info);
  await hp.sampai((m) => m.jenis === 'M');
  hp.info(true, info);
  await kirimGambar(hp);
  j = await halamanTerbuka(portJendela, '/hp.html');
  await j.sampai('ws && ws.readyState === 1 && keadaan.layar');
  await tampil(hp, j);
}

try {
  await d.sampai((k) => k.event === 'ready');
  izinkan(sidik, hex(rahasia));
  harap('program membuka USB', await hp.tersambung());

  /* ---------- masuk mode aksesori tanpa mode debugging ---------- */
  hp.colok();
  harap('HP diminta masuk mode aksesori', await tungguSampai(() => minta(1)));
  harap('nama aksesori sama dengan yang dicari aplikasinya', hp.teks[0] === 'Tsunagu-Pad' && hp.teks[1] === 'Laptop' && hp.teks[4]?.startsWith('https://'), hp.teks);
  const tancap = await d.sampai((k) => k.event === 'hp' && k.state === 'tertancap');
  harap('HP dikenali di kabel dan bisa dikendalikan', tancap?.lewat === 'usb' && tancap.kontrol === 'yes', tancap);

  /* ---------- HP lain lewat Wi-Fi selama yang di kabel hanya mengisi daya ---------- */
  const lain = await hpJaringan();
  lain.info(true);
  harap('HP lewat Wi-Fi diterima walau ada HP mengisi daya', await lain.sampai((m) => m.jenis === 'M'), lain.kodeTutup);
  const lewatWifi = await halamanTerbuka(portJendela, '/hp.html');
  await lewatWifi.sampai('ws && ws.readyState === 1 && keadaan.layar && !keadaan.usb');
  hp.info(true);              /* layarnya tetap dibagikan saat sambungannya berpindah */
  await tungguSampai(() => !lewatWifi.ada());
  await buka({}, true);
  harap('aplikasi dibuka lewat kabel: kabel menggantikan Wi-Fi', await tungguSampai(() => lain.kodeTutup === 4000), lain.kodeTutup);
  harap('gambar tampil lewat kabel', await j.nilai('statistik.frame > 5 && pesan.hidden && keadaan.usb && keadaan.hid'));
  harap('penandanya kabel USB-C', await j.nilai(`/USB-C/.test($('ket').textContent) && $('ket').classList.contains('kabel')`), await j.nilai(`$('ket').textContent`));

  /* ---------- kendali sebagai layar sentuh dan keyboard USB ---------- */
  harap('layar sentuh dan tombol media didaftarkan', [1, 3].every((id) => hp.hid.some((h) => h.minta === 54 && h.nilai === id) &&
    hp.hid.some((h) => h.minta === 56 && h.nilai === id)));
  daftarAwal = hp.hid.slice();
  hp.hid.length = 0;
  await klik(0.25, 0.75);
  await tungguSampai(() => sentuhan().at(-1)?.[0] === 0);
  const s = sentuhan();
  harap('klik menjadi sentuhan di titik yang sama', s.length >= 2 && s[0][0] === 1 && dekat(s[0][1], 0.25) && dekat(s[0][2], 0.75) && s.at(-1)[0] === 0, s);
  for (const [rot, x, y] of [[1, 1 - 0.75, 0.25], [2, 0.75, 0.25], [3, 0.75, 0.75]]) {
    hp.info(true, rot & 1 ? { rot, w: 608, h: 272 } : { rot });
    await tunggu(500);
    hp.hid.length = 0;
    await klik(0.25, 0.75);
    await tungguSampai(() => sentuhan().at(-1)?.[0] === 0);
    harap(`titik sentuh benar saat HP diputar ${rot * 90}°`, dekat(sentuhan()[0]?.[1], x) && dekat(sentuhan()[0]?.[2], y), [sentuhan()[0], x, y]);
  }
  hp.info(true);
  await tunggu(500);                /* jendelanya mengikuti bentuk layar HP */
  hp.hid.length = 0;
  await klik(0.5, 0.5, { button: 'right' });
  harap('klik kanan = tombol Kembali', await tungguSampai(() => hp.hid.some((h) => h.minta === 57 && h.nilai === 3 && h.isi.readUInt16LE(0) === 0x224)));
  const tekan = async (key, code, text) => {
    await j.kirim('Input.dispatchKeyEvent', { type: 'keyDown', key, code, ...(text ? { text } : {}) });
    await j.kirim('Input.dispatchKeyEvent', { type: 'keyUp', key, code });
  };
  await tekan('a', 'KeyA', 'a');
  harap('keyboard didaftarkan saat pertama mengetik', await tungguSampai(() => hp.hid.some((h) => h.minta === 54 && h.nilai === 2)));
  harap('tombol ditekan lalu dilepas', await tungguSampai(() => {
    const p = hp.hid.filter((h) => h.minta === 57 && h.nilai === 2).map((h) => h.isi[2]);
    return p.includes(4) && p.at(-1) === 0;
  }));
  daftarAwal.push(...hp.hid.filter((h) => h.minta === 56));
  hp.hid.length = 0;
  await tempel('Ab1!');
  await tungguSampai(() => hp.hid.filter((h) => h.minta === 57 && h.nilai === 2).length >= 14);
  const huruf = hp.hid.filter((h) => h.minta === 57 && h.nilai === 2 && h.isi[2]).map((h) => [h.isi[0], h.isi[2]]);
  harap('teks biasa diketik huruf demi huruf', JSON.stringify(huruf) === '[[2,4],[0,5],[0,30],[2,30]]', huruf);
  await tempel('日本 é');
  harap('huruf lain lewat papan klip HP', (await hp.sampai((m) => m.jenis === 'C'))?.isi.toString() === '日本 é');

  /* ---------- tombol yang berbeda di tiap versi Android ---------- */
  await tunggu(600);        // Ctrl+V dari baris di atas
  const terkini = async (sdk, kontrol = false) => {
    hp.info(true, { sdk, kontrol });
    await tunggu(150);
    hp.hid.length = hp.pesan.length = 0;
    await j.nilai('$("terkini").click()');
    await tunggu(300);
    return laporan();
  };
  /* m = tombol media, p = papan ketik: pengubah.tombol */
  const laporan = () => hp.hid.filter((h) => h.minta === 57 && h.nilai !== 1)
    .map((h) => (h.nilai === 3 ? `m${h.isi.readUInt16LE(0).toString(16)}` : `p${h.isi[0]}.${h.isi[2]}`)).join(' ');
  for (const [sdk, benar] of [[28, 'm1a2 m0'], [32, 'm1a2 m0'], [34, 'm29f m0'], [36, 'm29f m0'], [33, 'p4.0 p4.43 p4.0']]) {
    const l = await terkini(sdk);
    harap(`Aplikasi terkini di Android dengan SDK ${sdk}`, l === benar, l);
  }
  await klik(0.5, 0.5);
  harap('Alt dilepas sesudah aplikasinya diketuk', await tungguSampai(() => laporan().endsWith('p0.0')), laporan());
  await terkini(33);
  await klik(0.5, 0.5, { button: 'right' });
  harap('Kembali menutup daftarnya sebelum Alt dilepas', await tungguSampai(() => laporan() === 'p4.0 p4.43 p4.0 m224 m0 p0.0'), laporan());
  await terkini(33);
  await j.nilai('location.reload()').catch(() => {});
  harap('Alt juga dilepas bila halamannya ditutup', await tungguSampai(() => laporan().endsWith('p0.0')), laporan());
  await j.sampai('document.readyState === "complete" && !$("terkini").disabled');
  await tunggu(500);
  const lagi = await terkini(33);
  harap('sesudah itu tombolnya langsung bekerja lagi', lagi === 'p4.0 p4.43 p4.0', lagi);
  await klik(0.5, 0.5);
  await tungguSampai(() => laporan().endsWith('p0.0'));
  const lewatLayanan = await terkini(33, true);
  harap('lewat layanan kontrol HP bila ada', lewatLayanan === '' && await hp.sampai((m) => m.jenis === 'G' && m.isi[0] === 3, 2000), lewatLayanan);
  hp.info(true);

  /* ---------- berkas ---------- */
  const isi = randomBytes(20 * 1024 * 1024 + 511);
  let t = Date.now();
  await kirimBerkas(hp, 3, 'video.mp4', isi);
  const masuk = await d.sampai((k) => k.event === 'berkas' && k.state === 'diterima');
  harap('20 MB dari HP lewat kabel utuh', masuk && sha(fs.readFileSync(masuk.path)) === sha(isi), `${(isi.length / 1e3 / (Date.now() - t)).toFixed(0)} MB/s`);
  t = Date.now();
  const terima = terimaBerkas(hp);
  d.panel('KirimBerkas', masuk.path);
  const keluar = await Promise.race([terima, tunggu(15000)]);
  harap('20 MB ke HP lewat kabel utuh', keluar && sha(keluar.isi) === sha(isi), `${(isi.length / 1e3 / (Date.now() - t)).toFixed(0)} MB/s`);

  /* ---------- Android sungguhan membaca laporan HID-nya ---------- */
  if (process.env.ADB) await diAndroid();

  /* ---------- cabut, colok lagi, menolak, tethering ---------- */
  d.kejadian.length = 0;
  hp.pesan.length = 0;
  hp.cabut();
  harap('kabel dicabut diketahui', await d.sampai((k) => k.event === 'hp' && k.state === 'dicabut'));
  await tunggu(400);
  hp.usb.length = 0;
  hp.colok();
  harap('dicolok lagi dalam sekejap: dikenali lagi', await d.sampai((k) => k.event === 'hp' && k.state === 'tertancap', 6000), [hp.usb, d.kejadian]);
  await buka();
  harap('gambar kembali', await j.nilai('statistik.frame > 5 && pesan.hidden'));
  harap('tidak ada galat di halaman', j.catatan.length === 0, j.catatan);

  /* Aplikasi ditutup: HP tetap tertancap dan bisa dibuka lagi tanpa mencabut kabel. */
  hp.kirim('Q');
  harap('aplikasi berhenti, jendela ditutup', await d.sampai((k) => k.event === 'hp' && k.state === 'berhenti'));
  await tunggu(600);
  hp.pesan.length = 0;
  await buka();
  harap('aplikasi dibuka lagi tanpa mencabut kabel', await j.nilai('statistik.frame > 5'));

  /* Data yang tidak masuk akal: HP direset, lalu dipakai lagi tanpa mencabut kabel. */
  hp.usb.length = hp.pesan.length = d.kejadian.length = 0;
  hp.mentah(Buffer.alloc(64, 0xff));
  harap('aliran rusak: HP direset lalu diminta lagi', await tungguSampai(() => hp.usb.some((x) => x.jenis === 'R') && minta(1)), hp.usb);
  harap('dan dikenali lagi', await d.sampai((k) => k.event === 'hp' && k.state === 'tertancap', 6000), d.kejadian);
  await buka();
  harap('gambarnya kembali', await j.nilai('statistik.frame > 5 && pesan.hidden'));

  hp.cabut();
  await tunggu(300);
  hp.menolak = true;
  hp.usb.length = 0;
  d.kejadian.length = 0;
  hp.colok();
  harap('HP yang selalu menolak tidak diminta terus', await d.sampai((k) => k.event === 'error' && k.message.includes('mode aksesori'), 12000), d.kejadian);
  const kali = hp.usb.filter((x) => x.jenis === 'S').length;
  await tunggu(2500);
  harap('berhenti meminta', kali <= 3 && hp.usb.filter((x) => x.jenis === 'S').length === kali, kali);
  hp.usb.length = 0;
  d.kejadian.length = 0;
  hp.colok('t');
  await tunggu(2200);
  harap('HP yang sedang tethering tidak diganggu', !minta(1), hp.usb);
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  harap('receive berhenti rapi', await d.berhenti() === 0);
  harap('tidak ada kiriman USB yang tertinggal', await tungguSampai(() => hp.sisa !== undefined, 1000) && hp.sisa === 0, hp.sisa);
  hp.tutup();
}
await bersihkan();
process.exit(lulus() ? 0 : 1);

async function diAndroid() {
  const [lebar, tinggi] = sh('wm size').match(/(\d+)x(\d+)/).slice(1).map(Number);
  const info = { sdk: Number(sh('getprop ro.build.version.sdk')), kontrol: false };
  const hid = spawn(ADB, [...ARG_ADB, 'shell', 'hid', '-'], { stdio: ['pipe', 'inherit', 'inherit'] });
  const perintah = (o) => hid.stdin.write(`${JSON.stringify(o)}\n`);
  const deskriptor = new Map();
  hp.pantau = (jenis, b) => {
    if (jenis !== 'H') return;
    const r = b[0], id = b.readUInt16LE(1), data = [...b.subarray(5)];
    if (r === 56) deskriptor.set(id, data);
    if (r === 56) perintah({ id, command: 'register', name: `Tsunagu-Pad ${id}`, vid: 0x18d1, pid: 0x2d00 + id, bus: 'usb', descriptor: data });
    if (r === 57) perintah({ id, command: 'report', report: data });
  };
  /* Layar sentuh, tombol media, dan keyboard sudah didaftarkan sebelum emulator ikut mendengar. */
  for (const h of hp.hid.concat(daftarAwal)) if (h.minta === 56) deskriptor.set(h.nilai, [...h.isi]);
  for (const [id, data] of deskriptor) perintah({ id, command: 'register', name: `Tsunagu-Pad ${id}`, vid: 0x18d1, pid: 0x2d00 + id, bus: 'usb', descriptor: data });
  await tunggu(1500);
  sh('input keyevent KEYCODE_WAKEUP');
  for (const [nama, rot] of [['tegak', 0], ['rebah', 1], ['rebah terbalik', 3]]) {
    await putar(rot);
    bukaSetelan();
    hp.info(true, rot & 1 ? { ...info, rot, w: tinggi, h: lebar } : { ...info, rot, w: lebar, h: tinggi });
    await tunggu(1500);
    const awal = fokus();
    const menu = await sampai(() => unsur(MENU));
    await klik(menu.x, menu.y);
    const pindah = await sampai(() => { const f = fokus(); return f !== awal && f; }, 8000);
    harap(`Android: klik membuka menu yang ditunjuk, layar ${nama}`, pindah, [awal, fokus(), menu.simpul.slice(0, 160)]);
    await j.nilai('$("kembali").click()');
    harap(`Android: tombol Kembali, layar ${nama}`, await sampai(() => fokus() === awal, 8000), fokus());
  }
  await putar(0);
  bukaKolom();
  hp.info(true, { ...info, w: lebar, h: tinggi });
  await tunggu(1500);
  const kolom = await sampai(() => unsur(KOLOM));
  await klik(kolom.x, kolom.y);
  await sampai(() => /focused="true"/.test(unsur(KOLOM)?.simpul));
  await tempel('Wi-Fi 5');
  harap('Android: ketikan keyboard USB masuk', await sampai(() => unsur(KOLOM)?.simpul.includes('text="Wi-Fi 5"')), unsur(KOLOM)?.simpul);
  const depan = () => `${fokus()} ${sh('dumpsys window').match(/mCurrentFocus=Window.*/g)}`;
  await j.nilai('$("terkini").click()');
  harap('Android: tombol Aplikasi terkini', await sampai(() => /launcher|recents|taskbar/i.test(depan()), 15000), depan());
  await j.nilai('$("beranda").click()');
  harap('Android: tombol Beranda', await sampai(() => /launcher/i.test(fokus()), 10000), fokus());
  hp.pantau = null;
  hid.stdin.end();
  hp.info(true);
}
