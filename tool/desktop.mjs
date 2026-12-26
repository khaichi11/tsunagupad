/* gnome-shell sungguhan tanpa layar (headless) di rumah dan bus sendiri, terpisah dari
 * sesi pengguna. Dipakai bersama daemon.mjs, jadi jalankan di dalam dbus-run-session.
 * SPDX-License-Identifier: MIT
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { rumah } from './daemon.mjs';
import { tunggu } from './peramban.mjs';

export const buat = (...p) => { const d = path.join(rumah, ...p); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };

/* pipewire: ikut dijalankan; perlu untuk berbagi layar sungguhan. */
export async function bukaGnome({ ukuran = '1280x800', setelan = [], pipewire = false } = {}) {
  const env = {
    ...process.env, HOME: rumah, TMPDIR: rumah, XDG_CONFIG_HOME: rumah, XDG_DATA_HOME: buat('data'), XDG_CACHE_HOME: buat('cache'),
    XDG_STATE_HOME: buat('state'), XDG_RUNTIME_DIR: buat('jalan'), GSETTINGS_BACKEND: 'keyfile', XDG_SESSION_TYPE: 'wayland',
    XDG_CURRENT_DESKTOP: 'GNOME', PATH: `${rumah}/bin:${process.env.PATH}`, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8',
  };
  /* Bus sistem kosong, supaya sesi login pengguna (GDM, logind) tidak ikut tersentuh. */
  const bus = spawnSync('dbus-daemon', ['--session', '--fork', '--print-address=1', '--print-pid=1', '--nosyslog'], { encoding: 'utf8' });
  const [alamatBus, pidBus] = bus.stdout.trim().split('\n');
  env.DBUS_SYSTEM_BUS_ADDRESS = alamatBus;
  for (const k of ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'GNOME_SETUP_DISPLAY', 'PIPEWIRE_REMOTE', 'PIPEWIRE_RUNTIME_DIR']) delete env[k];
  for (const [skema, kunci, nilai] of [['org.gnome.shell', 'welcome-dialog-last-shown-version', "'99'"],
    ['org.gnome.desktop.session', 'idle-delay', '0'],
    ['org.gnome.mutter', 'experimental-features', "['scale-monitor-framebuffer']"], ...setelan])     // skala 133% sebelum GNOME 50
    spawnSync('gsettings', ['set', skema, kunci, nilai], { env, stdio: 'inherit' });

  const anak = [];
  const mulai = (program, argumen, nama) => {
    const f = fs.openSync(path.join(rumah, `${nama}.log`), 'a');
    const p = spawn(program, argumen, { env, stdio: ['ignore', f, f] });
    p.on('error', (e) => { console.error(e.message); });
    anak.unshift(p);
    return p;
  };
  if (pipewire) {
    /* Hanya untuk rekaman layar: kamera, suara, dan Bluetooth komputer ini jangan tersentuh.
     * Berkas .conf untuk WirePlumber 0.5, .lua untuk 0.4. */
    const wp = (nama, isi) => fs.writeFileSync(path.join(buat('wireplumber', path.dirname(nama)), path.basename(nama)), isi);
    wp('wireplumber.conf.d/uji.conf', `wireplumber.profiles = { main = { ${['audio', 'bluetooth', 'video-capture'].map((x) => `hardware.${x} = disabled`).join(' ')} } }\n`);
    wp('main.lua.d/60-uji.lua', ['alsa', 'v4l2', 'libcamera'].map((x) => `${x}_monitor.enabled = false\n`).join(''));
    wp('bluetooth.lua.d/60-uji.lua', 'bluez_monitor.enabled = false\n');
    mulai('pipewire', [], 'pipewire');
    await tunggu(500);
    mulai('wireplumber', [], 'wireplumber');
    await tunggu(500);
  }
  /* Layanan yang dinyalakan oleh bus ikut memakai desktop ini; lihat juga daemon.mjs. */
  spawnSync('dbus-update-activation-environment', ['WAYLAND_DISPLAY=wayland-0', ...['GSETTINGS_BACKEND', 'XDG_SESSION_TYPE', 'XDG_CURRENT_DESKTOP', 'LANG', 'LC_ALL',
    'DBUS_SYSTEM_BUS_ADDRESS'].map((k) => `${k}=${env[k]}`)], { stdio: 'inherit' });
  mulai('gnome-shell', ['--headless', '--virtual-monitor', ukuran, '--no-x11', '--unsafe-mode'], 'shell');

  /* Menjalankan JavaScript di dalam gnome-shell. */
  function js(kode) {
    const r = spawnSync('gdbus', ['call', '--session', '--dest', 'org.gnome.Shell', '--object-path', '/org/gnome/Shell',
      '--method', 'org.gnome.Shell.Eval', JSON.stringify(`(() => { ${kode} })()`)], { env, encoding: 'utf8' });
    const m = r.stdout.match(/^\((true|false), (['"])([\s\S]*)\2\)\n$/);
    if (!m) return undefined;       // gnome-shell belum siap
    const teks = m[3].replace(/\\(.)/g, '$1');
    if (m[1] === 'false') return `galat: ${teks}`;
    return teks === '' ? undefined : JSON.parse(teks);
  }
  async function sampai(kode, ms = 12000) {
    for (const batas = Date.now() + ms; Date.now() < batas; await tunggu(150)) if (js(`return ${kode};`) === true) return true;
    return false;
  }
  return {
    env, js, sampai,
    log: () => fs.readFileSync(path.join(rumah, 'shell.log'), 'utf8'),
    /* Program lain di desktop ini, mis. jendela untuk diketiki. */
    jalankan: (program, argumen) => mulai(program, argumen, path.basename(program)),
    wayland: () => fs.readdirSync(env.XDG_RUNTIME_DIR).find((n) => /^wayland-\d+$/.test(n)),
    async tutup() {
      /* Mutter 50 runtuh saat disuruh berhenti sesudah berbagi layar; desktop uji ini langsung dimatikan. */
      for (const p of anak) p.kill('SIGKILL');
      await tunggu(800);
      process.kill(Number(pidBus));
    },
  };
}
