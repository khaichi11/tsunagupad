/* Menjalankan program tsunagupad untuk pengujian: setelan, unduhan, dan browsernya
 * di folder sementara, jadi tidak menyentuh milik pengguna. Di Linux jalankan di dalam
 * dbus-run-session supaya panel yang sedang dipakai juga tidak tersentuh.
 * SPDX-License-Identifier: MIT
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { cariPeramban, portBebas, tunggu } from './peramban.mjs';

export const web = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const windows = process.platform === 'win32';

/* Di bus sesi pengguna, panel dan layanan yang sedang dipakai bisa ikut tersentuh. */
if (!windows && spawnSync('gdbus', ['call', '--session', '--dest', 'org.freedesktop.DBus', '--object-path', '/org/freedesktop/DBus',
  '--method', 'org.freedesktop.DBus.NameHasOwner', 'org.gnome.Shell'], { encoding: 'utf8' }).stdout?.includes('true')) {
  console.error('Jalankan di bus terpisah: dbus-run-session -- node …');
  process.exit(2);
}

export const rumah = fs.mkdtempSync(path.join(os.tmpdir(), 'tsunagu-uji-hp-'));
export const port = Number(process.env.TSUNAGUPAD_UJI_PORT) || await portBebas();
export const portJendela = await portBebas();
const setelan = path.join(rumah, 'tsunagupad');
fs.mkdirSync(setelan, { recursive: true });
fs.mkdirSync(path.join(rumah, 'unduhan'));
fs.writeFileSync(path.join(rumah, 'user-dirs.dirs'), `XDG_DOWNLOAD_DIR="${rumah}/unduhan"\n`);

export const lingkungan = {
  ...process.env, XDG_CONFIG_HOME: rumah, XDG_CACHE_HOME: path.join(rumah, 'cache'), LOCALAPPDATA: rumah,
  TSUNAGUPAD_BROWSER: cariPeramban(false) ?? 'tanpa-peramban',   // tidak semua uji membuka jendela
  TSUNAGUPAD_BROWSER_ARGS: `--headless=new --remote-debugging-port=${portJendela}${process.env.CI && !windows ? ' --no-sandbox' : ''}`,
};
delete lingkungan.DISPLAY;
delete lingkungan.WAYLAND_DISPLAY;

/* Program dengan kejadian JSON-nya. */
export function jalankan(program, argumen, tambahan = {}) {
  const p = spawn(program, [...argumen, '--port', String(port), '--web-dir', web, ...(windows ? ['--izin-stdin'] : [])],
    { env: { ...lingkungan, ...tambahan }, stdio: ['pipe', 'pipe', 'inherit'] });
  const kejadian = [];
  let sisa = '';
  p.stdout.on('data', (d) => {
    const baris = (sisa + d).split('\n');
    sisa = baris.pop();
    for (const b of baris) {
      if (process.env.CEREWET) console.error('   ', b.slice(0, 300));
      try { kejadian.push(JSON.parse(b)); } catch { /* bukan JSON */ }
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
      const kata = { KirimBerkas: 'kirim', Jendela: 'jendela', Jawab: 'izin' }[perintah];
      p.stdin.write(`${[kata, ...isi.map((x) => (x === true ? 1 : x === false ? 0 : x))].join(' ')}\n`);
      return;
    }
    const arg = perintah === 'KirimBerkas' ? [JSON.stringify(isi)] : isi.map(String);
    const r = spawnSync('gdbus', ['call', '--session', '--dest', 'io.github.khaichi11.Tsunagupad', '--object-path',
      '/io/github/khaichi11/Tsunagupad', '--method', `io.github.khaichi11.Tsunagupad.Perangkat.${perintah}`, ...arg],
    { env: lingkungan, encoding: 'utf8' });
    if (r.status !== 0) console.error(`panel ${perintah}: ${r.stderr}`);
  };
  /* 0 = berhenti rapi */
  const berhenti = async () => {
    if (p.exitCode === null && p.signalCode === null) {
      const habis = new Promise((ok) => { p.once('exit', ok); });
      p.kill();
      await Promise.race([habis, tunggu(8000)]);
    }
    if (p.exitCode === null && p.signalCode === null) { p.kill('SIGKILL'); return 'macet'; }
    return windows ? 0 : p.exitCode ?? p.signalCode;
  };
  return { p, kejadian, sampai, panel, berhenti };
}

export const kode = () => fs.readFileSync(path.join(setelan, 'token'), 'utf8').trim();
export const izinkan = (sidik, rahasia) => fs.writeFileSync(path.join(setelan, 'perangkat.json'),
  JSON.stringify({ [sidik]: rahasia }), { mode: 0o600 });
export const bersihkan = async () => {
  await tunggu(300);
  try { fs.rmSync(rumah, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* biarkan */ }
};

/* web/secure.js yang sama persis dengan halamannya. */
const sandbox = { TextEncoder, TextDecoder, btoa, atob, crypto: webcrypto, Uint8Array, Uint32Array, DataView, Math, JSON, Error };
vm.createContext(sandbox);
vm.runInContext(`${fs.readFileSync(path.join(web, 'secure.js'), 'utf8')}\nthis.T = TsunaguSecure;`, sandbox);
export const T = sandbox.T;
