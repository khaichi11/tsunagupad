#!/usr/bin/env node
/* Uji program Bluetooth untuk Windows (windows/bluetooth/) dengan radio dan iPad tiruan:
 * pemasangan, urutan dan penggabungan laporan, putus-sambung, iPad yang tidak mau
 * berlangganan lagi, dan Bluetooth yang dimatikan. PERINTAH-nya hasil kompilasi bersama
 * tool/windows_tiruan.cs; di luar Windows bisa dijalankan dengan .NET:
 *
 *   node tool/uji_bluetooth.mjs PERINTAH [ARGUMEN...]
 * SPDX-License-Identifier: MIT
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hapus, harap, lulus, tunggu } from './peramban.mjs';
import { windowsTiruan } from './windows_tiruan.mjs';

const [, , exe, ...dasar] = process.argv;
const rumah = fs.mkdtempSync(path.join(os.tmpdir(), 'tsunagu-uji-bt-'));
const ingatan = path.join(rumah, 'ipad bluetooth');
const PETA = Buffer.from(Array.from({ length: 331 }, (_, i) => i * 7 & 255)).toString('hex');
const w = await windowsTiruan();

function jalankan(...arg) {
  const p = spawn(exe, [...dasar, ...arg], { env: { ...process.env, ...w.env }, stdio: ['pipe', 'pipe', 'inherit'] });
  const baris = [];
  let sisa = '';
  p.stdout.setEncoding('utf8').on('data', (d) => { const b = (sisa + d).split('\n'); sisa = b.pop(); baris.push(...b); });
  p.stdin.on('error', () => {});
  const habis = new Promise((ok) => { p.on('exit', (kode) => ok(kode)); });
  const sampai = async (kata, ms = 10000) => {
    for (const batas = Date.now() + ms; Date.now() < batas; await tunggu(10)) if (baris.at(-1) === kata) return true;
    return false;
  };
  return {
    baris, sampai, kirim: (nomor, isi) => p.stdin.write(`${nomor} ${Buffer.from(isi).toString('hex')}\n`),
    tulis: (b) => p.stdin.write(`${b}\n`), tutup: () => p.stdin.end(),
    habis: (ms = 15000) => Promise.race([habis, tunggu(ms).then(() => { p.kill(); return 'macet'; })]),
  };
}
const mulai = (...arg) => { w.kabar.length = 0; const h = jalankan('--ingat', ingatan, ...arg); h.tulis(`peta ${PETA}`); return h; };
const mouse = (tombol, x, y, roda = 0) => { const b = Buffer.alloc(7); b[0] = tombol; b.writeInt16LE(x, 1); b.writeInt16LE(y, 3); b.writeInt8(roda, 5); return b; };
const sentuh = (turun, x, y) => { const b = Buffer.alloc(13); b[0] = turun; b.writeUInt16LE(x, 2); b.writeUInt16LE(y, 4); b[12] = 1; return b; };
const papan = (tombol) => Buffer.from([0, 0, tombol, 0, 0, 0, 0, 0]);
const sama = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const tiba = async (id, n, ms = 8000) => { for (const batas = Date.now() + ms; Date.now() < batas && w.laporan(id).length < n; await tunggu(10)); return w.laporan(id); };

try {
  /* ---------- kemampuan ---------- */
  for (const [awal, kata, kode] of [[['adaptor ya'], 'ada ya', 0], [['adaptor tidak'], 'ada tidak', 1]]) {
    w.awal(...awal);
    const h = jalankan('--cek');
    harap(`--cek: ${kata}`, await h.habis() === kode && sama(h.baris, [kata]), h.baris);
  }
  for (const [awal, sebab] of [[['adaptor tidak'], 'tidak-ada'], [['adaptor ya', 'radio mati'], 'mati']]) {
    w.awal(...awal);
    const h = mulai();
    harap(`gagal ${sebab}`, await h.habis() === 1 && sama(h.baris, [`gagal ${sebab}`]), h.baris);
  }
  w.awal('adaptor ya', 'radio nyala');

  /* ---------- pemasangan pertama ---------- */
  let h = mulai();
  harap('mulai: menunggu iPad', await h.sampai('menunggu'), h.baris);
  harap('petanya terbit apa adanya', w.kabar.includes(`peta ${PETA}`));
  harap('keempat laporan dan lampunya bersandi dan punya rujukan', sama(w.kabar.filter((b) => b.startsWith('rujukan')), ['rujukan 0101', 'rujukan 0201', 'rujukan 0301', 'rujukan 0401', 'rujukan 0102']), w.kabar);
  w.perangkat('A', 0, 1, '');
  w.perintah('langganan A 1');
  await tunggu(1500);
  h.kirim(1, papan(4));
  await tunggu(300);
  harap('perangkat yang belum dipasangkan tidak dikirimi apa pun', h.baris.at(-1) === 'menunggu' && !w.laporan('A').length, [h.baris, w.kabar]);
  w.perangkat('A', 1, 1, 'iPad Uji ✓');
  harap('sesudah dipasangkan: tersambung, dengan namanya', await h.sampai('tersambung iPad Uji ✓'), h.baris);
  harap('jarak antarpaketnya dirapatkan', await w.sampai('tala A'));
  harap('yang diketik sebelum tersambung tidak menyusul', !w.laporan('A').length, w.kabar);

  /* ---------- laporan ---------- */
  h.kirim(1, papan(4)); h.kirim(1, papan(0)); h.kirim(2, [1, 0]); h.kirim(2, [0, 0]); h.kirim(3, mouse(0, -5, 300, -1)); h.kirim(4, sentuh(1, 9000, 10000)); h.kirim(4, sentuh(0, 9000, 10000));
  harap('semua jenis laporan sampai berurutan dan utuh', sama(await tiba('A', 7), [[1, papan(4)], [1, papan(0)], [2, Buffer.from([1, 0])], [2, Buffer.from([0, 0])],
    [3, mouse(0, -5, 300, -1)], [4, sentuh(1, 9000, 10000)], [4, sentuh(0, 9000, 10000)]]), w.laporan('A').map(([n, b]) => `${n}:${b.toString('hex')}`));
  h.kirim(3, [0, 1]); h.kirim(9, [1]); h.tulis('sampah'); h.tulis('');
  h.kirim(2, [2, 0]); h.kirim(2, [0, 0]);
  harap('baris yang salah dilewati', (await tiba('A', 9)).length === 9 && w.laporan('A').length === 9);

  w.kabar.length = 0;
  w.perintah('lambat 15');
  await tunggu(100);
  for (let i = 0; i < 300; i++) h.kirim(3, mouse(0, 3, -2, i % 100 ? 0 : 1));
  h.kirim(3, mouse(1, 0, 0));
  for (let i = 0; i < 300; i++) h.kirim(3, mouse(1, -1, 4));
  h.kirim(3, mouse(0, 0, 0));
  h.kirim(1, papan(5));
  await w.sampai((b) => b === `laporan A 1 ${papan(5).toString('hex')}`);
  let l = w.laporan('A').filter(([n]) => n === 3).map(([, b]) => [b[0], b.readInt16LE(1), b.readInt16LE(3), b.readInt8(5)]);
  const jumlah = (t, i) => l.filter((x) => x[0] === t).reduce((a, x) => a + x[i], 0);
  harap(`radio yang lambat: gerakan digabung (602 menjadi ${l.length}), tidak ada yang hilang`, l.length < 40 && jumlah(0, 1) === 900 && jumlah(0, 2) === -600 && jumlah(0, 3) === 3 && jumlah(1, 1) === -300 && jumlah(1, 2) === 1200, l);
  const tekan = l.findIndex((x) => x[0] === 1);
  harap('klik ditekan dan dilepas tepat di tempatnya', sama(l[tekan], [1, 0, 0, 0]) && sama(l.at(-1), [0, 0, 0, 0]) && l.slice(0, tekan).reduce((a, x) => a + x[1], 0) === 900, l);
  w.kabar.length = 0;
  for (let i = 0; i < 4; i++) h.kirim(3, mouse(0, 30000, 0));
  await tunggu(400);
  harap('gerakan yang jumlahnya tidak muat tidak digabung', w.laporan('A').reduce((a, [, b]) => a + b.readInt16LE(1), 0) === 120000, w.kabar);
  w.kabar.length = 0;
  h.kirim(4, sentuh(1, 5000, 10000));
  for (let i = 1; i <= 100; i++) h.kirim(4, sentuh(1, 5000, 10000 - i * 50));
  h.kirim(4, sentuh(0, 5000, 5000));
  await w.sampai((b) => b === `laporan A 4 ${sentuh(0, 5000, 5000).toString('hex')}`);
  l = w.laporan('A').map(([, b]) => [b[0], b.readUInt16LE(4)]);
  harap(`usapan dari tepi: jarinya turun tepat di tepi, naik di ujungnya (102 menjadi ${l.length})`, l.length < 12 && sama(l[0], [1, 10000]) && sama(l.at(-2), [1, 5000]) && sama(l.at(-1), [0, 5000]), l);
  w.kabar.length = 0;
  for (let i = 0; i < 20; i++) { h.kirim(1, papan(4 + i)); h.kirim(1, papan(0)); }
  harap('ketikan cepat tidak ada yang hilang atau tertukar', sama((await tiba('A', 40)).map(([, b]) => b[2]), Array.from({ length: 40 }, (_, i) => (i % 2 ? 0 : 4 + i / 2))), w.kabar);
  w.perintah('lambat 0');
  w.kabar.length = 0;
  w.perintah('gagal 1');
  await tunggu(100);
  h.kirim(1, papan(0));
  harap('laporan yang gagal dikirim lagi', (await tiba('A', 1)).length === 1);

  /* ---------- perangkat lain, putus, kembali ---------- */
  w.perangkat('B', 1, 1, 'iPhone');
  w.perintah('langganan B 1');
  await tunggu(1300);
  h.kirim(1, papan(6));
  await tiba('A', 2);
  harap('iPad kedua tidak merebut dan tidak menerima ketikan', h.baris.at(-1) === 'tersambung iPad Uji ✓' && !w.laporan('B').length, w.kabar);
  w.perangkat('B', 1, 0, 'iPhone');
  w.perangkat('A', 1, 0, 'iPad Uji ✓');
  harap('putus: menunggu lagi', await h.sampai('menunggu', 3000), h.baris);
  harap('permintaan jaraknya dilepas', w.kabar.includes('lepas'));
  w.kabar.length = 0;
  h.kirim(1, papan(7));
  await tunggu(200);
  w.perangkat('A', 1, 1, 'iPad Uji ✓');
  harap('kembali: langsung tersambung tanpa berlangganan lagi', await h.sampai('tersambung iPad Uji ✓', 3000), h.baris);
  await tunggu(200);
  harap('yang diketik selagi putus tidak menyusul', !w.laporan('A').length, w.kabar);

  /* ---------- selesai ---------- */
  w.perintah('lambat 20');
  await tunggu(50);
  for (let i = 0; i < 10; i++) h.kirim(1, papan(i % 2 ? 0 : 8));
  h.tutup();
  harap('selesai: yang tersisa dikirim dulu, lalu berhenti rapi', await h.habis(4000) === 0 && w.laporan('A').length === 10 && w.kabar.at(-1) === 'berhenti', w.kabar);
  harap('iPad-nya diingat', sama(fs.readFileSync(ingatan, 'utf8').trim().split(/\r?\n/), ['A']));

  /* ---------- sesudah program ini mulai lagi ---------- */
  const saat = Date.now();
  h = mulai();
  harap('iPad menyambung tanpa berlangganan: hampir', await h.sampai('hampir iPad Uji ✓'), h.baris);
  harap('minta layanannya dibuat ulang selagi iPad tersambung', await h.habis() === 3 && Date.now() - saat > 4500, [h.baris, Date.now() - saat]);
  h = mulai('--ulang', '1');
  await h.sampai('hampir iPad Uji ✓');
  w.perintah('baca A');
  harap('keterangan HID-nya benar', await w.sampai('dibaca 11010003'), w.kabar);
  await tunggu(3500);
  harap('iPad yang sedang membaca ditunggu', h.baris.at(-1) === 'hampir iPad Uji ✓', h.baris);
  w.perintah('langganan A 1');
  harap('berlangganan lagi: tersambung', await h.sampai('tersambung iPad Uji ✓', 3000), h.baris);
  h.tutup();
  await h.habis();
  h = mulai('--ulang', '2');
  harap('tetap tidak mau: minta dipasangkan ulang', await h.sampai('lupa iPad Uji ✓', 12000), h.baris);
  w.perangkat('A', 0, 0, 'iPad Uji ✓');
  harap('dilupakan di iPad: menunggu', await h.sampai('menunggu', 3000), h.baris);
  w.perangkat('C', 1, 1, 'iPad Baru');
  w.perintah('baca C');
  harap('iPad baru membaca layanan ini: hampir', await h.sampai('hampir iPad Baru', 3000), h.baris);
  w.perintah('langganan C 1');
  harap('iPad baru tersambung', await h.sampai('tersambung iPad Baru', 3000), h.baris);
  harap('yang terakhir dipakai diingat paling depan', sama(fs.readFileSync(ingatan, 'utf8').trim().split(/\r?\n/), ['C', 'A']));

  /* ---------- Bluetooth yang mati ---------- */
  w.perintah('radio mati');
  harap('Bluetooth dimatikan: kabar dan berhenti', await h.habis(5000) === 1 && h.baris.at(-1) === 'gagal mati', h.baris);
  w.lupakan();
  h = mulai();
  await h.sampai('menunggu');
  w.perintah('iklan berhenti');
  await tunggu(3000);
  w.perintah('iklan jalan');
  await tunggu(9000);
  harap('siaran yang berhenti sebentar dimaklumi', h.baris.at(-1) === 'menunggu', h.baris);
  w.perintah('iklan berhenti');
  harap('siaran yang berhenti terus: gagal', await h.habis() === 1 && h.baris.at(-1) === 'gagal berhenti', h.baris);
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  w.tutup();
  await hapus(rumah);
}
process.exit(lulus() ? 0 : 1);
