/* Menjalankan program tsunagupad untuk pengujian: setelan, unduhan, dan browsernya
 * di folder sementara, jadi tidak menyentuh milik pengguna. Di Linux jalankan di dalam
 * dbus-run-session supaya panel yang sedang dipakai juga tidak tersentuh.
 * SPDX-License-Identifier: MIT
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { cariPeramban, hapus, portBebas, tunggu } from './peramban.mjs';

export const web = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const windows = process.platform === 'win32';

/* Di bus sesi pengguna, panel dan layanan yang sedang dipakai bisa ikut tersentuh. */
if (!windows && spawnSync('gdbus', ['call', '--session', '--dest', 'org.freedesktop.DBus', '--object-path', '/org/freedesktop/DBus',
  '--method', 'org.freedesktop.DBus.NameHasOwner', 'org.gnome.Shell'], { encoding: 'utf8' }).stdout?.includes('true')) {
  console.error('Jalankan di bus terpisah: dbus-run-session -- node …');
  process.exit(2);
}

process.env.TSUNAGUPAD_BAHASA ??= 'id';     // tulisan yang dicocokkan uji ini
export const rumah = fs.mkdtempSync(path.join(os.tmpdir(), 'tsunagu-uji-hp-'));
export const port = Number(process.env.TSUNAGUPAD_UJI_PORT) || await portBebas();
export const portJendela = await portBebas();
const setelan = path.join(rumah, 'tsunagupad');
fs.mkdirSync(setelan, { recursive: true });
/* Layanan yang dinyalakan oleh bus uji ini (portal, gvfs, kalender) mewarisi lingkungan bus,
 * yaitu milik pengguna, dan portal dokumennya akan melepas folder /run/user/UID/doc yang sedang
 * dipakai aplikasi snap dan Flatpak. Arahkan ke rumah uji, tanpa folder FUSE: berkas "doc"
 * menghalangi portal dokumen memasangnya. */
if (!windows) {
  fs.mkdirSync(path.join(rumah, 'jalan'), { mode: 0o700 });
  fs.writeFileSync(path.join(rumah, 'jalan', 'doc'), '');
  spawnSync('dbus-update-activation-environment', ['DISPLAY=', 'WAYLAND_DISPLAY=', 'GVFS_DISABLE_FUSE=1', `HOME=${rumah}`, `XDG_CONFIG_HOME=${rumah}`,
    `XDG_DATA_HOME=${rumah}/data`, `XDG_CACHE_HOME=${rumah}/cache`, `XDG_STATE_HOME=${rumah}/state`, `XDG_RUNTIME_DIR=${rumah}/jalan`], { stdio: 'inherit' });
}
fs.mkdirSync(path.join(rumah, 'unduhan'));
fs.writeFileSync(path.join(rumah, 'user-dirs.dirs'), `XDG_DOWNLOAD_DIR="${rumah}/unduhan"\n`);

export const lingkungan = {
  ...process.env, TMPDIR: rumah, XDG_CONFIG_HOME: rumah, XDG_CACHE_HOME: path.join(rumah, 'cache'), XDG_DATA_HOME: path.join(rumah, 'data'), LOCALAPPDATA: rumah,
  TSUNAGUPAD_BROWSER: cariPeramban(false) ?? 'tanpa-peramban',   // tidak semua uji membuka jendela
  TSUNAGUPAD_BROWSER_ARGS: `--headless=new --remote-debugging-port=${portJendela}${process.env.CI && !windows ? ' --no-sandbox' : ''}`,
  ...(windows ? {} : { G_DEBUG: process.env.G_DEBUG ?? 'fatal-criticals' }),   // salah pakai GLib langsung menghentikan programnya
};
delete lingkungan.DISPLAY;
delete lingkungan.WAYLAND_DISPLAY;

/* Program dengan kejadian JSON-nya; teks: keluaran lainnya, termasuk dari UxPlay. */
export function jalankan(program, argumen, tambahan = {}) {
  /* Di Windows diberi konsol tersembunyi sendiri seperti oleh panelnya; itu hanya terjadi
   * bila tidak ada keluaran yang diwariskan. */
  const p = spawn(program, [...argumen, '--port', String(port), '--web-dir', web, ...(windows ? ['--izin-stdin'] : [])],
    { env: { ...lingkungan, ...tambahan }, stdio: ['pipe', 'pipe', windows ? 'pipe' : 'inherit'], windowsHide: true });
  p.stderr?.on('data', (d) => process.stderr.write(d));
  const kejadian = [], teks = [];
  let sisa = '';
  p.stdout.on('data', (d) => {
    const baris = (sisa + d).split('\n');
    sisa = baris.pop();
    for (const b of baris) {
      if (process.env.CEREWET) console.error('   ', b.slice(0, 300));
      try { kejadian.push(JSON.parse(b)); } catch { teks.push(b); }
    }
  });
  const sampai = async (cocok, ms = 15000) => {
    for (const batas = Date.now() + ms; Date.now() < batas; await tunggu(50)) {
      const k = kejadian.find(cocok);
      if (k) return k;
    }
    return null;
  };
  /* Perintah panel: lewat D-Bus di Linux, lewat stdin di Windows. */
  const panel = (perintah, ...isi) => {
    if (windows) {
      const kata = { KirimBerkas: 'kirim', Jendela: 'jendela', Jawab: 'izin', JawabKiriman: 'kiriman', Tinjau: 'tinjau', KendaliIpad: 'ipad', LupakanSemua: 'lupakan' }[perintah];
      p.stdin.write(`${[kata, ...isi.map((x) => (x === true ? 1 : x === false ? 0 : x))].join(' ')}\n`);
      return;
    }
    const arg = perintah === 'KirimBerkas' ? [JSON.stringify(isi)] : isi.map(String);
    const r = spawnSync('gdbus', ['call', '--session', '--dest', 'io.github.khaichi11.Tsunagupad', '--object-path',
      '/io/github/khaichi11/Tsunagupad', '--method', `io.github.khaichi11.Tsunagupad.Perangkat.${perintah}`, ...arg],
    { env: lingkungan, encoding: 'utf8' });
    if (r.status !== 0) console.error(`panel ${perintah}: ${r.stderr}`);
  };
  /* 0 = berhenti rapi. Yang lama berhenti dirasakan pengguna tiap kali berpindah arah. */
  const berhenti = async () => {
    if (p.exitCode === null && p.signalCode === null) {
      const habis = new Promise((ok) => { p.once('exit', ok); });
      /* kill() di Windows mematikan paksa, jadi memakai tanda yang sama dengan panelnya. */
      if (!windows || spawnSync('powershell', ['-NoProfile', '-Command',
        `if (-not [Threading.EventWaitHandle]::OpenExisting('Local\\tsunagupad-quit-${p.pid}').Set()) { exit 1 }`], { stdio: 'inherit' }).status !== 0) p.kill();
      const mulai = Date.now();
      await Promise.race([habis, tunggu(8000)]);
      const lama = Date.now() - mulai;
      if (process.env.CEREWET || lama > 1000) console.error(`    berhenti dalam ${lama} ms`);
      if (lama > 2500 && lama < 8000) return `lambat: ${lama} ms`;
    }
    if (p.exitCode === null && p.signalCode === null) { p.kill('SIGKILL'); return 'macet'; }
    return p.exitCode ?? p.signalCode;
  };
  return { p, kejadian, teks, sampai, panel, berhenti };
}

/* Perantara di depan daemon, supaya uji bisa memutus sambungan atau membekukannya tanpa
 * kabar seperti Wi-Fi yang hilang. sesudah(n, f): f dipanggil saat n byte lewat ke daemon. */
export async function perantara() {
  const jalan = new Set(), semua = new Set();
  let sisa = Infinity, lalu = null, mati = false;
  const s = net.createServer((a) => {
    if (mati) {     // tersambung, tetapi tidak pernah dijawab
      semua.add([a, a]);
      a.on('error', () => {}).pause();
      return;
    }
    const b = net.connect(port, '127.0.0.1');
    const p = [a, b];
    jalan.add(p);
    semua.add(p);
    const tutup = () => { jalan.delete(p); semua.delete(p); a.destroy(); b.destroy(); };
    for (const x of p) x.setNoDelay(true).on('error', tutup).on('close', tutup);
    a.pipe(b);
    b.pipe(a);
    a.on('data', (d) => {
      sisa -= d.length;
      if (sisa <= 0) { sisa = Infinity; lalu(); }
    });
  });
  await new Promise((ok) => { s.listen(0, '127.0.0.1', ok); });
  return {
    port: s.address().port,
    sesudah(n, f) { sisa = n; lalu = f; },
    putuskan() { for (const [a, b] of [...jalan]) { a.destroy(); b.destroy(); } },
    /* selamanya untuk sambungan yang sudah ada; yang baru dijawab lagi sesudah pulih() */
    bekukan(baruJuga = false) {
      mati = baruJuga;
      for (const p of jalan) for (const x of p) { x.unpipe(); x.pause(); }
      jalan.clear();
    },
    pulih() { mati = false; },
    tutup() { for (const [a, b] of [...semua]) { a.destroy(); b.destroy(); } s.close(); },
  };
}

export const kode = () => fs.readFileSync(path.join(setelan, 'token'), 'utf8').trim();
export const izinkan = (sidik, rahasia) => fs.writeFileSync(path.join(setelan, 'perangkat.json'),
  JSON.stringify({ [sidik]: rahasia }), { mode: 0o600 });
export const bersihkan = async () => {
  await tunggu(300);
  await hapus(rumah);
};

/* web/secure.js yang sama persis dengan halamannya. */
const sandbox = { TextEncoder, TextDecoder, btoa, atob, crypto: webcrypto, Uint8Array, Uint32Array, DataView, Math, JSON, Error };
vm.createContext(sandbox);
vm.runInContext(`${fs.readFileSync(path.join(web, 'secure.js'), 'utf8')}\nthis.T = TsunaguSecure;`, sandbox);
export const T = sandbox.T;
