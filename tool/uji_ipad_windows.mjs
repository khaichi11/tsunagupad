#!/usr/bin/env node
/* Uji kendali iPad di Windows dari ujung ke ujung: jendelanya (web/ipad.js), programnya
 * (src/ipad.c, src/win/bthid.c), dan program Bluetooth-nya (windows/bluetooth/) dengan radio
 * dan iPad tiruan. Pasangannya di Linux tool/uji_ipad.mjs.
 *
 *   windows/bluetooth/bangun.sh TIRUAN.exe --tiruan
 *   node tool/uji_ipad_windows.mjs PROGRAM TIRUAN.exe
 * SPDX-License-Identifier: MIT
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { bersihkan, jalankan, lingkungan, portJendela, rumah } from './daemon.mjs';
import { halamanTerbuka, harap, lulus, tunggu } from './peramban.mjs';
import { windowsTiruan } from './windows_tiruan.mjs';

const [, , program, tiruan] = process.argv;
const w = await windowsTiruan();
const ENV = { ...w.env, TSUNAGUPAD_BLUETOOTH: path.resolve(tiruan) };
const sampai = async (f, ms = 10000) => {
  for (const batas = Date.now() + ms; Date.now() < batas; await tunggu(20)) { const v = await f(); if (v) return v; }
  return null;
};
const kemampuan = async () => JSON.parse((await promisify(execFile)(program, ['capabilities'], { env: { ...lingkungan, ...ENV } })).stdout).ipad;
const jalan = () => w.kabar.filter((b) => b.startsWith('jalan ') && !b.includes('--cek'));
const jendelaHilang = () => sampai(async () => { try { await fetch(`http://127.0.0.1:${portJendela}/json`); return false; } catch { return true; } }, 12000);

let j = null;
const status = (s, ms = 10000) => sampai(() => j.nilai(`keadaan === ${JSON.stringify(s)}`), ms);
const tulisan = () => j.nilai("[$('judul'), $('isi'), $('catatan'), $('ya'), $('tidak')].map((e) => (e.hidden || e.parentNode.hidden ? '' : e.textContent)).join(' | ')");
const tetikus = (type, x, y, lain = {}) => j.kirim('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1, ...lain });
const tombol = (type, code, key = code) => j.kirim('Input.dispatchKeyEvent', { type, code, key });
const klik = async (x, y, lain) => { await tetikus('mousePressed', x, y, lain); await tetikus('mouseReleased', x, y, lain); };
const buka = async () => { d.panel('KendaliIpad'); j = await halamanTerbuka(portJendela, '/ipad.html', 40000); return j; };
const papan = (...t) => Buffer.from([0, 0, ...t, 0, 0, 0, 0, 0, 0].slice(0, 8));

w.awal('adaptor tidak');
harap('tanpa Bluetooth: kendali iPad tidak ditawarkan', await kemampuan() === 'no');
w.awal('adaptor ya', 'radio nyala');
harap('dengan Bluetooth: ditawarkan', await kemampuan() === 'yes');
w.kabar.length = 0;
const d = jalankan(program, ['receive', '--no-airplay', '--no-cable', '--no-localsend'], ENV);
try {
  harap('receive siap', await d.sampai((k) => k.event === 'ready', 30000));
  await tunggu(1500);
  harap('Bluetooth tidak dipakai sebelum diminta', !jalan().length, w.kabar);

  /* ---------- memasangkan ---------- */
  harap('jendela terbuka', await buka());
  const peta = await w.sampai((b) => b.startsWith('peta '));
  harap('diiklankan dengan peta laporan yang utuh', await w.sampai('iklan') && peta.length === 5 + 2 * 331 && peta.startsWith('peta 05010906a1018501'), peta);
  const teks = await status('menunggu') && await tulisan();
  harap('halaman menyebut nama komputer ini dan pemberitahuan Windows', teks && teks.toLowerCase().includes(`“${os.hostname().toLowerCase()}”`) && /Windows/.test(teks), teks);
  w.perangkat('A', 1, 1, 'iPad Uji ✓');
  w.perintah('langganan A 1');
  harap('tersambung, dengan nama iPad-nya', await status('tersambung') && (await tulisan()).startsWith('iPad Uji ✓'), await tulisan());
  harap('panel diberi tahu', d.kejadian.find((k) => k.event === 'ipad' && k.state === 'tersambung')?.nama === 'iPad Uji ✓', d.kejadian);

  /* ---------- mengendalikan ---------- */
  await tetikus('mouseMoved', 200, 80);     // tanpa ini gerakan pertama tidak punya titik awal dan dihitung nol
  await klik(200, 80);
  harap('satu klik: mouse dipegang iPad', await sampai(() => j.nilai('dipegang()')), await tulisan());
  await tunggu(200);
  w.kabar.length = 0;
  for (let i = 1; i <= 10; i++) await tetikus('mouseMoved', 200 + i * 3, 80 + i * 2);
  const gerak = () => w.laporan('A').filter(([n]) => n === 3).map(([, b]) => [b.readInt16LE(1), b.readInt16LE(3)]);
  const total = (i) => gerak().reduce((a, g) => a + g[i], 0);
  await sampai(() => total(0) >= 30 && total(1) >= 20, 3000);
  await tunggu(200);
  harap('gerakan mouse sampai utuh', total(0) === 30 && total(1) === 20, gerak());
  w.kabar.length = 0;
  await klik(320, 160);
  await sampai(() => w.laporan('A').length >= 2);
  harap('klik', JSON.stringify(w.laporan('A').map(([n, b]) => [n, b[0]])) === '[[3,1],[3,0]]', w.kabar);
  w.kabar.length = 0;
  await klik(320, 160, { button: 'middle' });
  await sampai(() => w.laporan('A').length >= 2);
  harap('klik tengah = Beranda', JSON.stringify(w.laporan('A').map(([n, b]) => [n, b.readUInt16LE(0)])) === '[[2,1],[2,0]]', w.kabar);
  w.kabar.length = 0;
  await tombol('keyDown', 'KeyA', 'a');
  await tombol('keyDown', 'KeyB', 'b');
  await tombol('keyUp', 'KeyA', 'a');
  await tombol('keyUp', 'KeyB', 'b');
  await sampai(() => w.laporan('A').length >= 4);
  harap('ketikan', JSON.stringify(w.laporan('A').map(([n, b]) => [n, [...b.subarray(2)].filter(Boolean).join()])) === '[[1,"4"],[1,"4,5"],[1,"5"],[1,""]]', w.kabar);

  /* ---------- putus dan kembali ---------- */
  w.perangkat('A', 1, 0, 'iPad Uji ✓');
  harap('iPad menjauh: menunggu', await status('menunggu'), await tulisan());
  w.perangkat('A', 1, 1, 'iPad Uji ✓');
  harap('iPad kembali: tersambung lagi', await status('tersambung'), await tulisan());

  /* ---------- jendela ditutup ---------- */
  await klik(200, 80);
  await sampai(() => j.nilai('dipegang()'));
  await tombol('keyDown', 'KeyC', 'c');
  await sampai(() => w.laporan('A').at(-1)?.[1].equals(papan(6)));
  j.kirim('Page.close');
  harap('jendela ditutup dengan tombol tertahan: dilepas', await jendelaHilang() && w.laporan('A').findLast(([n]) => n === 1)?.[1].equals(papan()), w.laporan('A'));
  const sebelum = jalan().length;
  harap('dibuka lagi segera: langsung tersambung', await buka() && await status('tersambung') && jalan().length === sebelum, jalan());
  j.kirim('Page.close');
  await jendelaHilang();
  harap('tidak dibuka lagi: iPad dilepas', await sampai(() => !w.terhubung(), 25000), w.kabar.slice(-5));

  /* ---------- iPad yang tidak mau berlangganan lagi ---------- */
  w.kabar.length = 0;
  await buka();
  harap('iPad menyambung tanpa memakai mouse: hampir', await status('hampir'), await tulisan());
  harap('layanannya dibuat ulang selagi iPad tersambung', await sampai(() => jalan().length === 2 && w.kabar.filter((b) => b === 'iklan').length === 2, 15000) &&
    jalan().at(-1).includes('--ulang 1'), jalan());
  w.perintah('langganan A 1');
  harap('lalu tersambung', await status('tersambung'), await tulisan());

  /* ---------- Bluetooth dimatikan ---------- */
  w.awal('adaptor ya', 'radio mati');
  w.perintah('radio mati');
  harap('Bluetooth dimatikan: diberi tahu', await status('gagal') && /Turn on Bluetooth|Nyalakan Bluetooth/.test(await tulisan()), await tulisan());
  const kali = jalan().length;
  await j.nilai("$('ya').click()");
  harap('coba lagi selagi masih mati: tetap diberi tahu', await sampai(() => jalan().length === kali + 1) && await tunggu(1000) === undefined && await status('gagal'), await tulisan());
  w.awal('adaptor ya', 'radio nyala');
  w.perangkat('A', 1, 0, 'iPad Uji ✓');
  await j.nilai("$('ya').click()");
  harap('coba lagi sesudah dinyalakan: menunggu iPad', await status('menunggu'), await tulisan());
  harap('tidak ada galat di halaman', j.catatan.length === 0, j.catatan);
  harap('iPad-nya diingat untuk berikutnya', fs.readFileSync(path.join(rumah, 'tsunagupad', 'ipad-bluetooth'), 'utf8').trim() === 'A');
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  harap('receive berhenti rapi', await d.berhenti() === 0);
  harap('program Bluetooth-nya ikut berhenti', await sampai(() => !w.terhubung(), 5000));
  w.tutup();
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
