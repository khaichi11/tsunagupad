#!/usr/bin/env node
/* Uji gambar iPad dari UxPlay ke jendela Tsunagu-Pad (src/ipad.c, src/rtp.c, src/airplay.c,
 * web/gambar.js). Gambarnya dikirim uji ini sendiri ke pintu yang diberikan program kepada
 * UxPlay, dalam ketiga bentuk paket RTP untuk H.264. Di Windows UxPlay-nya yang terpasang;
 * di Linux tiruan (jalankan di bus terpisah):
 *
 *   dbus-run-session -- node tool/uji_layar_ipad.mjs PROGRAM
 * SPDX-License-Identifier: MIT
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { bersihkan, jalankan, portJendela, rumah } from './daemon.mjs';
import { halamanTerbuka, harap, lulus, tunggu } from './peramban.mjs';

const program = process.argv[2], windows = process.platform === 'win32';
const tool = path.dirname(fileURLToPath(import.meta.url));
const sampai = async (f, ms = 15000) => {
  for (const batas = Date.now() + ms; Date.now() < batas; await tunggu(50)) { const v = await f(); if (v) return v; }
  return null;
};

/* Gambar yang sama dengan iPad tiruan di uxplay_tiruan.py: empat kotak warna. */
const klip = {};
{
  const teks = fs.readFileSync(path.join(tool, 'uxplay_tiruan.py'), 'utf8').match(/b64decode\(([^)]+)\)/)[1];
  const isi = zlib.inflateSync(Buffer.from([...teks.matchAll(/'([^']+)'/g)].map((m) => m[1]).join(''), 'base64'));
  let n = 0;
  for (const nama of ['mendatar', 'tegak']) {
    const m = isi.readUInt32LE(n), b = isi.subarray(n + 4, n + 4 + m), nal = [];
    n += 4 + m;
    for (let i = 0, awal = -1; i <= b.length; i++) {
      if (i < b.length && !(b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1)) continue;
      if (awal >= 0) nal.push(b.subarray(awal, i < b.length && b[i - 1] === 0 ? i - 1 : i));
      awal = i + 3;
    }
    klip[nama] = nal.reduce((g, x) => { if ((x[0] & 31) === 9) g.push([]); else g.at(-1).push(x); return g; }, []);
  }
}

let nomor = 0;
function paket(isi, akhir, waktu) {
  const b = Buffer.alloc(14);
  b.writeUInt16BE(12 + isi.length, 0);
  b[2] = 0x80;
  b[3] = (akhir ? 0x80 : 0) | 96;
  b.writeUInt16BE(nomor++ & 0xffff, 4);
  b.writeUInt32BE(waktu, 6);
  return Buffer.concat([b, isi]);
}
/* SPS dan PPS digabung dalam satu paket (STAP-A), yang besar dipecah (FU-A), sisanya utuh. */
function paketkan(gambar, waktu) {
  const jadi = [], kecil = gambar.filter((x) => [7, 8].includes(x[0] & 31)), lain = gambar.filter((x) => !kecil.includes(x));
  if (kecil.length) jadi.push([Buffer.concat([Buffer.from([0x78]), ...kecil.flatMap((x) => [Buffer.from([x.length >> 8, x.length & 255]), x])]), false]);
  lain.forEach((x, i) => {
    const habis = i === lain.length - 1;
    if (x.length <= 100) { jadi.push([x, habis]); return; }
    for (let j = 1; j < x.length; j += 100) {
      const ujung = j + 100 >= x.length;
      jadi.push([Buffer.concat([Buffer.from([(x[0] & 0xe0) | 28, (j === 1 ? 0x80 : 0) | (ujung ? 0x40 : 0) | (x[0] & 31)]), x.subarray(j, j + 100)]), habis && ujung]);
    }
  });
  return jadi.map(([isi, akhir]) => paket(isi, akhir, waktu));
}

const tambahan = {};
if (!windows) {
  for (const f of ['airplay', '.local/bin']) fs.mkdirSync(path.join(rumah, f), { recursive: true });
  fs.writeFileSync(path.join(rumah, '.local/bin/uxplay'), `#!/bin/sh\nexec python3 '${tool}/uxplay_tiruan.py' "$@"\n`, { mode: 0o755 });
  Object.assign(tambahan, { HOME: rumah, UXPLAY_TIRUAN: path.join(rumah, 'airplay') });
}
/* UxPlay yang sedang jalan: [pid, port gambarnya] */
function uxplay() {
  let teks = '';
  try {
    teks = windows ? execFileSync('powershell', ['-NoProfile', '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name='uxplay.exe'\" | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"], { encoding: 'utf8' })
      : fs.readFileSync(path.join(rumah, 'airplay/catatan'), 'utf8').trim().split('\n').map((x) => JSON.parse(x))
        .filter((k) => k.event === 'jalan').map((k) => `${k.pid} ${k.argumen.join(' ')}`).at(-1) ?? '';
  } catch { /* belum ada */ }
  const m = teks.match(/^\s*(\d+) .*tcpclientsink host=127\.0\.0\.1 port=(\d+)/m);
  return m && [Number(m[1]), Number(m[2])];
}

/* Pipa gambarnya sudah menyambung; sebelum itu sambungannya akan menggantikan milik uji ini. */
const terhubung = ([pid, port]) => sampai(() => {
  try {
    return windows ? execFileSync('powershell', ['-NoProfile', '-Command',
      `Get-NetTCPConnection -OwningProcess ${pid} -RemotePort ${port} -State Established -ErrorAction SilentlyContinue | ForEach-Object { 'ya' }`], { encoding: 'utf8' }).includes('ya')
      : fs.readFileSync(path.join(rumah, 'airplay/catatan'), 'utf8').trim().split('\n').map((x) => JSON.parse(x)).some((k) => k.event === 'siap' && k.pid === pid);
  } catch { return false; }
}, 30000);

let soket = null;
async function cerminkan(port, bentuk) {
  soket = net.connect(port, '127.0.0.1').on('error', () => {});
  await new Promise((ok) => { soket.on('connect', ok); });
  const semua = klip[bentuk].flatMap((g, i) => paketkan(g, i * 3000));
  /* Potongannya sengaja tidak pas dengan batas paket. */
  const b = Buffer.concat(semua);
  for (let i = 0; i < b.length; i += 333) { soket.write(b.subarray(i, i + 333)); await tunggu(5); }
}

let j = null;
const warna = async (u, v) => JSON.parse(await j.nilai(`JSON.stringify([...gambar.ctx.getImageData(kanvas.width * ${u}, kanvas.height * ${v}, 1, 1).data].slice(0, 3))`));
const mirip = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 24);
const tampil = async (w, h) => await sampai(() => j.nilai(`typeof kanvas !== 'undefined' && !kanvas.hidden && kanvas.width === ${w} && kanvas.height === ${h}`)) &&
  await sampai(async () => mirip(await warna(0.25, 0.25), [240, 210, 40]) && mirip(await warna(0.75, 0.25), [30, 180, 60]) &&
    mirip(await warna(0.25, 0.75), [40, 60, 220]) && mirip(await warna(0.75, 0.75), [235, 235, 235]), 5000);
const jendelaHilang = () => sampai(async () => { try { await fetch(`http://127.0.0.1:${portJendela}/json`); return false; } catch { return true; } });

const d = jalankan(program, ['receive', '--name', 'Laptop Uji', '--no-cable', '--no-localsend'], tambahan);
try {
  harap('receive siap', await d.sampai((k) => k.event === 'ready'));
  const awal = await sampai(uxplay, 30000);
  harap('UxPlay menyerahkan gambarnya ke program ini', awal && await terhubung(awal), awal);
  await cerminkan(awal[1], 'mendatar');
  j = await halamanTerbuka(portJendela, '/ipad.html', 40000);
  harap('jendelanya terbuka dan gambarnya utuh sampai yang terakhir', j && await tampil(480, 360), await j?.nilai('JSON.stringify([keadaan, layar, gambar.statistik])'));
  harap('panel diberi tahu', d.kejadian.some((k) => k.event === 'ipad' && k.state === 'layar' && k.ukuran === '480x360'), d.kejadian);
  await j.kirim('Page.reload');
  await tunggu(500);
  harap('halaman dimuat ulang: gambarnya kembali', await tampil(480, 360));
  harap('tidak ada galat di halaman', j.catatan.length === 0, j.catatan);
  soket.destroy();
  harap('iPad selesai: jendelanya menutup diri', await jendelaHilang() && d.kejadian.some((k) => k.event === 'ipad' && k.state === 'layar_habis'), d.kejadian);

  await cerminkan(awal[1], 'tegak');
  j = await halamanTerbuka(portJendela, '/ipad.html', 40000);
  harap('mencerminkan lagi, kali ini tegak', j && await tampil(360, 480), await j?.nilai('JSON.stringify([keadaan, layar, gambar.statistik])'));
  const pid = uxplay()?.[0];
  j.kirim('Page.close');
  await jendelaHilang();
  const baru = await sampai(() => { const x = uxplay(); return x && x[0] !== pid && x; });
  harap('jendela ditutup: pencerminannya diakhiri', baru, [pid, uxplay()]);
  harap('pintunya tetap sama', baru?.[1] === awal[1], [awal, baru]);
  await terhubung(baru);
  await tunggu(1500);
  await cerminkan(awal[1], 'mendatar');
  j = await halamanTerbuka(portJendela, '/ipad.html', 40000);
  harap('sesudah itu bisa mulai lagi', j && await tampil(480, 360));
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  soket?.destroy();
  harap('receive berhenti rapi', await d.berhenti() === 0);
  /* Dimatikan paksa, namanya masih lama tercantum di daftar Screen Mirroring iPad.
   * Hanya di Windows, sebab di Linux keluarannya tidak dibaca lagi saat berhenti. */
  if (windows) harap('UxPlay sempat pamit', await sampai(() => d.teks.some((b) => b.includes('Stopping RAOP Server')), 3000), d.teks.slice(-8));
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
