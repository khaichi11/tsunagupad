#!/usr/bin/env node
/* Uji perintah terminal: on, off, status, dan send (klik kanan di Files memakai send).
 * Hanya Linux. "off" menghentikan berbagi layar mana pun milik akun ini, jadi uji ini menolak
 * jalan selagi ada yang aktif; di laptop yang sedang dipakai, daftar prosesnya dipisah dulu:
 *
 *   bwrap --dev-bind / / --unshare-pid --proc /proc dbus-run-session -- node tool/uji_perintah.mjs PROGRAM
 * SPDX-License-Identifier: MIT
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { bersihkan, izinkan, jalankan, kode, lingkungan, port, rumah, web } from './daemon.mjs';
import { hex, hpJaringan, rahasia, sidik, terimaBerkas } from './hp_tiruan.mjs';
import { harap, lulus, portBebas, tunggu } from './peramban.mjs';

const program = path.resolve(process.argv[2]);
const buat = (...p) => { const d = path.join(rumah, ...p); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
lingkungan.XDG_RUNTIME_DIR = buat('run');
lingkungan.GIO_USE_VFS = 'local';       // bukan layanan desktop di komputer ini
lingkungan.LC_ALL = 'C';                // pesannya tetap UTF-8, bukan "?" untuk huruf selain ASCII
const jalan = (perintah, ...argumen) => {
  const r = spawnSync(perintah, argumen, { env: lingkungan, encoding: 'utf8', cwd: rumah, timeout: 30000 });
  return { kode: r.status, teks: `${r.stdout}${r.stderr}`.trim() };
};
const tsunagu = (...argumen) => jalan(program, ...argumen);
const uji = ['--test-source', '--encoder', 'cpu', '--no-input', '--no-localsend', '--web-dir', web];
const alamat = (teks) => teks.match(/http:\S+/g) ?? [];

let d = null;
try {
  const awal = tsunagu('status');
  if (awal.teks.includes('aktif')) {
    console.error('Ada berbagi layar yang sedang aktif. Pakai bwrap seperti di atas berkas ini.');
    process.exit(2);
  }
  harap('status: mati', awal.kode === 1 && awal.teks.includes('mati'), awal);
  const kosong = tsunagu('off');
  harap('off tanpa yang berjalan', kosong.kode === 0 && kosong.teks.includes('tidak sedang berjalan'), kosong);
  const belum = tsunagu('send', web);
  harap('send selagi mati: dijelaskan', belum.kode === 1 && belum.teks.includes('belum menyala'), belum);

  /* ---------- on, status, off ---------- */
  const lama = await portBebas();
  const on = tsunagu('on', ...uji, '--port', String(lama));
  harap('on mencetak alamatnya', on.kode === 0 && alamat(on.teks).length > 0 && alamat(on.teks).every((x) => x.endsWith(`:${lama}/#k=${kode()}`)), on);
  const aktif = tsunagu('status');
  harap('status: alamat yang sama', aktif.kode === 0 && alamat(aktif.teks).join() === alamat(on.teks).join(), aktif);
  const lagi = tsunagu('on', ...uji, '--port', String(lama));
  harap('on kedua: sudah berjalan', lagi.kode === 0 && lagi.teks.includes('sudah berjalan') && alamat(lagi.teks).length > 0, lagi);
  const off = tsunagu('off');
  harap('off menghentikannya', off.kode === 0 && tsunagu('status').kode === 1, off);

  /* Yang dinyalakan panel atau systemd tidak menulis ke catatan milik "on". */
  d = jalankan(program, ['share', ...uji.slice(0, -2)], lingkungan);
  await d.sampai((k) => k.event === 'ready');
  const panel = tsunagu('status');
  harap('status: alamat proses yang sedang berjalan', alamat(panel.teks).length > 0 && alamat(panel.teks).every((x) => x.endsWith(`:${port}/#k=${kode()}`)), panel);
  await d.berhenti();

  /* ---------- port dipakai program lain ---------- */
  const lain = net.createServer();
  await new Promise((ok) => { lain.listen(port, ok); });
  d = jalankan(program, ['share', ...uji.slice(0, -2)], lingkungan);
  const galat = await d.sampai((k) => k.event === 'error');
  harap('port dipakai program lain: dijelaskan', galat?.message === `Port ${port} sedang dipakai program lain. Tutup program itu, lalu nyalakan lagi.`, galat);
  await tunggu(300);
  harap('lalu berhenti', d.p.exitCode === 1, d.p.exitCode);
  lain.close();

  /* ---------- send ---------- */
  izinkan(sidik, hex(rahasia));
  d = jalankan(program, ['receive', '--no-airplay', '--no-cable', '--no-window', '--no-localsend'], lingkungan);
  await d.sampai((k) => k.event === 'ready');
  const hp = await hpJaringan();
  harap('HP yang sudah dikenal langsung masuk', await hp.sampai((m) => m.isi.type === 'welcome', 6000));
  hp.info(false);
  await d.sampai((k) => k.event === 'hp');
  const sampai = async () => { const f = await Promise.race([terimaBerkas(hp), tunggu(8000)]); return f && [f.nama, f.isi.toString('hex')]; };
  const isi = randomBytes(70000);
  buat('album');
  fs.writeFileSync(path.join(rumah, 'satu ✓.bin'), isi);
  const datang = sampai();
  const campur = tsunagu('send', 'album', 'satu ✓.bin', 'tidak ada.txt');
  harap('folder yang ikut terpilih dijelaskan', campur.kode === 1 && campur.teks === '“album” adalah folder. Pilih berkas di dalamnya.', campur);
  harap('berkas lainnya tetap sampai', JSON.stringify(await datang) === JSON.stringify(['satu ✓.bin', isi.toString('hex')]));
  harap('yang tidak ada dijelaskan', tsunagu('send', 'tidak ada.txt').teks === '“tidak ada.txt” tidak ditemukan di komputer ini.');
  const jauh = tsunagu('send', 'smb://server/foto.jpg');
  harap('yang bukan di komputer ini dijelaskan', jauh.kode === 1 && jauh.teks.startsWith('smb://server/foto.jpg tidak ada di komputer ini.'), jauh);
  /* Nama berkas dari zip lama sering bukan UTF-8. */
  const datang2 = sampai();
  const aneh = jalan('sh', '-c', `f=$(printf 'surat \\351t\\351.txt'); echo halo >"$f"; exec '${program}' send "$f"`);
  harap('nama yang bukan UTF-8 tetap terkirim', aneh.kode === 0 && JSON.stringify(await datang2) === JSON.stringify(['surat �t�.txt', Buffer.from('halo\n').toString('hex')]), aneh);
  hp.tutup();
  harap('berhenti rapi', await d.berhenti() === 0);
  const inggris = jalan('env', 'TSUNAGUPAD_BAHASA=', 'LANGUAGE=en', program, 'share', '--help');
  harap('di luar Indonesia: berbahasa Inggris', inggris.teks.includes("share this computer's screen to an iPad") && !inggris.teks.includes('bagikan'), inggris);
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  await d?.berhenti();
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
