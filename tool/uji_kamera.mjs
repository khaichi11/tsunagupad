/* PipeWire yang dinyalakan ulang selagi layar dibagikan: halaman yang dibuka sesudahnya harus
 * tetap mendapat gambar, dan kamera tidak pernah menggantikan layar yang hilang.
 *
 *   dbus-run-session -- node tool/uji_kamera.mjs build/tsunagupad [argumen share...]
 *
 * Perlu gnome-shell, WirePlumber, Chrome, dan build/kamera_tiruan:
 *   cc -O1 -o build/kamera_tiruan tool/kamera_tiruan.c $(pkg-config --cflags --libs libpipewire-0.3)
 * SPDX-License-Identifier: MIT
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bersihkan, izinkan, jalankan, kode, port, rumah } from './daemon.mjs';
import { bukaGnome } from './desktop.mjs';
import { hex, rahasia, sidik } from './hp_tiruan.mjs';
import { bukaPeramban, tunggu } from './peramban.mjs';

const [, , program, ...argumen] = process.argv;
const alamat = Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address;
let gagal = 0, pakai = 0;
const cek = (nama, ok, isi = '') => { console.log(`${ok ? 'OK  ' : 'GAGAL'} ${nama}: ${isi}`); if (!ok) gagal++; };
const gnome = await bukaGnome({ ukuran: '1920x1200', pipewire: true }), peramban = await bukaPeramban();
const lahir = [];
const nyalakan = (nama, ...isi) => { const p = spawn(nama, isi, { env: gnome.env, stdio: ['ignore', 'pipe', 'ignore'] }); lahir.push(p); return p; };
const kamera = () => nyalakan(path.resolve('build/kamera_tiruan')).stdout.on('data', (x) => { pakai += String(x).split('\n').filter((b) => b === 'dipakai').length; });

/* Lama sampai kotak yang berganti warna di layar juga berganti di halaman; -1 bila tidak. */
async function berubah(h, ms) {
  const warna = () => h.nilai(`(() => { const k = document.createElement('canvas'); k.width = k.height = 1; const c = k.getContext('2d');
    if (video.videoWidth) c.drawImage(video, video.videoWidth * .4, video.videoHeight * .4, 40, 40, 0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; })()`);
  for (const awal = Date.now(); Date.now() - awal < ms;) {
    const hijau = gnome.js(`const a = global.kotak; a.hijau = !a.hijau; a.set_style('background-color: ' + (a.hijau ? '#00ff00' : '#0000ff')); return a.hijau;`);
    await tunggu(500);
    const [, g, b] = await warna();
    if (hijau ? g > 150 && b < 120 : b > 150 && g < 120) return Date.now() - awal;
  }
  return -1;
}

try {
  await gnome.sampai('!!Main.layoutManager.primaryMonitor && !Main.layoutManager._startingUp', 40000);
  gnome.js(`const { St } = imports.gi; Main.overview.hide(); Main.layoutManager.uiGroup.add_child(global.kotak = new St.Widget({ width: 1920, height: 1200 })); return 1;`);
  kamera();
  izinkan(sidik, hex(rahasia));
  const d = jalankan(program, ['share', '--encoder', 'cpu', '--pen', 'mouse', '--no-localsend', ...argumen], { ...gnome.env, WAYLAND_DISPLAY: '' });
  cek('program siap', !!await d.sampai((k) => k.event === 'ready', 20000));
  const buka = () => peramban.halaman(`http://${alamat}:${port}/#k=${kode()}`, `localStorage.setItem('tsunagupad.perangkat', '${Buffer.from(rahasia).toString('base64')}')`);
  let h = await buka(), ms;
  await h.sampai('typeof ready !== "undefined" && ready', 20000);
  cek('layar tampil', (ms = await berubah(h, 20000)) >= 0, `${ms} ms`);
  for (const p of spawnSync('ps', ['-o', 'pid=,comm=', '--ppid', String(process.pid)], { encoding: 'utf8' }).stdout.trim().split('\n')) {
    const [pid, nama] = p.trim().split(/\s+/);
    if (nama === 'pipewire' || nama === 'wireplumber') process.kill(Number(pid));
  }
  await tunggu(1500);
  /* Portal desktop (1.21) membeku sesudah PipeWire berhenti, dan pustaka PipeWire menunggunya
   * sampai 25 detik di setiap sambungan. Itu bukan yang diuji di sini. */
  if (!process.env.PORTAL_BEKU) {
    for (const pid of fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x))) try {
      if (fs.readFileSync(`/proc/${pid}/comm`, 'utf8').startsWith('xdg-desktop-por') && fs.readFileSync(`/proc/${pid}/environ`, 'utf8').includes(rumah)) process.kill(Number(pid), 'SIGKILL');
    } catch { /* sudah berhenti */ }
  }
  nyalakan('pipewire');
  await tunggu(500);
  nyalakan('wireplumber');
  await tunggu(500);
  kamera();
  await h.tutup();
  h = await buka();
  await h.sampai('typeof ready !== "undefined" && ready', 20000);
  cek('gambar kembali sesudah PipeWire dinyalakan ulang', (ms = await berubah(h, process.env.PORTAL_BEKU ? 90000 : 30000)) >= 0, `${ms} ms`);
  cek('kamera tidak dipakai', pakai === 0, `${pakai} kali`);
  cek('program tetap jalan', d.p.exitCode === null);
  await d.berhenti();
} finally {
  for (const p of lahir) p.kill('SIGKILL');
  await peramban.tutup();
  await gnome.tutup();
  await bersihkan();
}
console.log(`${gagal} gagal`);
process.exit(gagal ? 1 : 0);
