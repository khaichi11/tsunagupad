#!/usr/bin/env node
/* Uji jalur kabel USB-C ujung ke ujung: daemon sungguhan dan halaman sungguhan
 * di peramban tanpa jendela. Alamat 127.0.0.1 diperlakukan sebagai kabel lewat
 * TSUNAGUPAD_UJI_KABEL.
 *
 *   node tool/uji_kabel.mjs PROGRAM [layar] [--warna=#rrggbb]
 *
 * Tanpa "layar" dipakai pola uji; dengan "layar" dipakai layar X11 (DISPLAY)
 * yang diwarnai polos lewat xsetroot dengan --warna.
 * SPDX-License-Identifier: MIT
 */
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bukaPeramban, harap, lulus, portBebas, tunggu } from './peramban.mjs';

const sini = path.dirname(fileURLToPath(import.meta.url));
const [, , program, ...sisa] = process.argv;
const layar = sisa.includes('layar');
const warna = (sisa.find((a) => a.startsWith('--warna=')) || '').slice(8);
const rumah = fs.mkdtempSync(path.join(os.tmpdir(), 'tsunagu-kabel-'));
const jeda = Number(process.env.JEDA || 2500);

function jalankan(port, tambahan = []) {
  const p = spawn(program, ['share', '--port', String(port), '--no-input', '--no-localsend', '--web-dir', path.join(sini, '..', 'web'),
    '--encoder', 'cpu', ...(layar ? ['--backend', 'x11'] : ['--test-source']), ...tambahan], {
    env: { ...process.env, TSUNAGUPAD_UJI_KABEL: '127.0.0.1', XDG_CONFIG_HOME: rumah, LOCALAPPDATA: rumah },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let keluar = '';
  p.stdout.on('data', (d) => { keluar += d; });
  return { p, siap: async () => { for (let i = 0; i < 150 && !keluar.includes('"ready"'); i++) await tunggu(100); return keluar.includes('"ready"'); }, teks: () => keluar };
}

/* Waktu CPU program (detik), hanya di Linux. */
const cpu = (pid) => {
  try {
    const f = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
    return (Number(f[11]) + Number(f[12])) / 100;
  } catch { return NaN; }
};

/* fetch() tidak mengizinkan Host diganti, jadi memakai http biasa. */
const minta = (port, headers) => new Promise((ok) => {
  http.get({ host: '127.0.0.1', port, path: '/kabel.json', headers }, (r) => {
    let isi = '';
    r.on('data', (d) => { isi += d; });
    r.on('end', () => ok({ kode: r.statusCode, isi }));
  }).on('error', () => ok({ kode: 0, isi: '' }));
});

const port = await portBebas();
const d = jalankan(port);
const peramban = await bukaPeramban();
try {
  harap('program siap', await d.siap());
  harap('kode dijawab lewat kabel', (await minta(port, {})).isi.includes('"k"'));
  harap('nama situs lain ditolak (DNS rebinding)', (await minta(port, { Host: `jahat.example:${port}` })).kode === 404);
  harap('permintaan lintas situs ditolak', (await minta(port, { 'Sec-Fetch-Site': 'cross-site' })).kode === 404);
  harap('Origin lain ditolak', (await minta(port, { Origin: 'http://jahat.example' })).kode === 404);

  /* Tanpa kode akses di alamat dan tanpa izin: tinggal colok. */
  const h = await peramban.halaman(`http://127.0.0.1:${port}/`);
  harap('gambar tampil tanpa QR dan tanpa izin', await h.sampai('overlay.hidden && kabel && kabel.frame > 0'), await h.nilai('$("status").textContent'));
  /* Chromium tanpa codec H.264 tidak bisa memutar videonya. */
  harap('layar penerimanya dijaga tetap menyala', await h.sampai(`isSecureContext ||
    [...document.querySelectorAll('video[title]')].some((v) => !v.paused || v.error?.code === 4)`));
  if (warna) {
    spawnSync('xsetroot', ['-solid', warna, '-cursor_name', 'left_ptr']);
    await tunggu(700);
  }
  const c0 = cpu(d.p.pid);
  const a = JSON.parse(await h.nilai('JSON.stringify({ f: kabel.frame, b: kabel.byte, t: performance.now(), w: kabel.lebar, h: kabel.tinggi })'));
  await tunggu(jeda);
  const b = JSON.parse(await h.nilai('JSON.stringify({ f: kabel.frame, b: kabel.byte, t: performance.now(), j: kabel.jeda, hud: hud.textContent })'));
  const dt = (b.t - a.t) / 1000;
  const beban = (cpu(d.p.pid) - c0) / dt * 100;
  const fps = (b.f - a.f) / dt;
  console.log(`     ${a.w}x${a.h}, ${fps.toFixed(1)} fps, ${((b.b - a.b) * 8 / 1e6 / dt).toFixed(2)} Mbps, tangkap sampai gambar ${b.j.toFixed(1)} ms, beban ${beban.toFixed(1)}% satu inti`);
  if (layar) harap('layar diam tidak mengirim gambar', b.f - a.f <= 1, b.f - a.f);
  else harap('gambar bergerak lancar', fps > (process.env.CI ? 10 : 40), fps.toFixed(1));
  if (warna) {
    const px = JSON.parse(await h.nilai('JSON.stringify([...kabel.ctx.getImageData(kabel.lebar - 40, kabel.tinggi - 40, 1, 1).data])'));
    const mau = [1, 3, 5].map((i) => parseInt(warna.slice(i, i + 2), 16));
    harap('warna sesuai layar aslinya', mau.every((v, i) => Math.abs(v - px[i]) <= 3), { mau, px });
    harap('bentuk kursor diterima', await h.nilai('kabel.adaKursor && surface.style.cursor.startsWith("url(")'));
  } else {
    harap('isi gambar bukan kosong', await h.nilai('(() => { const p = kabel.ctx.getImageData(0, 0, kabel.lebar, kabel.tinggi).data; let n = 0; for (let i = 0; i < p.length; i += 4) n += p[i] > 200; return n > 500 && n < p.length / 8; })()'));
  }
  /* Sambungan gambar diputus: halaman menyambung lagi sendiri. */
  await h.nilai('kabel.ws.close(); kabel.tutup; true');
  await tunggu(300);
  harap('pulih sendiri setelah sambungan putus', await h.sampai('kabel && kabel.hidup && kabel.frame > 0 && overlay.hidden'));
  harap('tidak ada galat di halaman', h.catatan.length === 0, h.catatan);
  await h.tutup();
  for (let i = 0; i < 50 && !d.teks().includes('"disconnected"'); i++) await tunggu(100);
  harap('halaman ditutup, aliran berhenti', d.teks().trim().split('\n').some((l) => l.includes('"stopped"')));

  /* --no-cable: kabel tidak lagi istimewa. */
  const d2 = jalankan(port + 50, ['--no-cable']);
  await d2.siap();
  harap('--no-cable menutup jalan tanpa QR', (await minta(port + 50, {})).kode === 404);
  d2.p.kill();
} finally {
  await peramban.tutup();
  d.p.kill();
}
await tunggu(500);
try { fs.rmSync(rumah, { recursive: true, force: true }); } catch { /* biarkan */ }
process.exit(lulus() ? 0 : 1);
