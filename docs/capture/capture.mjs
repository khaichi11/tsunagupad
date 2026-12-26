#!/usr/bin/env node
/* Makes the pictures in the README from the real program, on a hidden GNOME desktop of its
 * own, so nothing from your screen, network, or home folder ends up in them.
 *
 *   make
 *   dbus-run-session -- node docs/capture/capture.mjs draw    # iPad drawing on the computer
 *   dbus-run-session -- node docs/capture/capture.mjs panel   # the Quick Settings panel
 *   dbus-run-session -- node docs/capture/capture.mjs files   # reviewing a received photo
 *   ADB="adb -s emulator-5554" dbus-run-session -- node docs/capture/capture.mjs phone FOLDER_WITH_APK
 *
 * Needs gnome-shell, Chrome, ffmpeg, and gcc. The device frames are drawn by scene.html; the
 * screens inside them are captures. The iPad is Chrome with the size of an iPad's screen.
 * SPDX-License-Identifier: MIT
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

process.env.TSUNAGUPAD_BAHASA = 'en';
const { bersihkan, izinkan, jalankan, kode, lingkungan, port, portJendela, rumah, web } = await import('../../tool/daemon.mjs');
const { buat, bukaGnome } = await import('../../tool/desktop.mjs');
const { hex, hpJaringan, kirimBerkas, rahasia, sidik } = await import('../../tool/hp_tiruan.mjs');
const { bukaPeramban, cariPeramban, halamanTerbuka, tunggu } = await import('../../tool/peramban.mjs');

const here = path.dirname(fileURLToPath(import.meta.url)), media = path.join(here, '..', 'media');
const program = path.join(here, '..', '..', 'build', 'tsunagupad');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tsunagu-capture-'));
const need = (what, ok) => { if (!ok) throw new Error(`${what} did not happen`); console.log(`ok  ${what}`); return ok; };
const shot = async (page, file, params = {}) => fs.writeFileSync(file, Buffer.from((await page.kirim('Page.captureScreenshot', { format: 'png', ...params })).result.data, 'base64'));
const size = (page, width, height, scale = 1) => page.kirim('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
const WALLPAPER = [['org.gnome.desktop.background', 'picture-options', 'none'], ['org.gnome.desktop.background', 'primary-color', '#2f5d62'],
  ['org.gnome.desktop.background', 'picture-uri', "''"]];

/* The screen of the hidden desktop, or a part of it, as gnome-shell draws it. */
async function desktopShot(gnome, file, area) {
  gnome.js(`const { Gio, Shell } = imports.gi; global.shot = 0;
    const out = Gio.File.new_for_path(${JSON.stringify(file)}).replace(null, false, 0, null), s = new Shell.Screenshot();
    const done = (o, r) => { try { ${area ? 'o.screenshot_area_finish(r)' : 'o.screenshot_finish(r)'}; out.close(null); global.shot = 1; } catch (e) { global.shot = String(e); } };
    ${area ? `s.screenshot_area(${area.join()}, out, done)` : 's.screenshot(true, out, done)'}; return 1;`);
  if (!await gnome.sampai('global.shot !== 0')) throw new Error('no screenshot');
  if (gnome.js('return global.shot;') !== 1) throw new Error(gnome.js('return global.shot;'));
}

/* gnome-shell starts in its overview, and ignores hide() until that animation is over. */
async function desktop(gnome) {
  for (let i = 0; i < 50 && gnome.js('Main.overview.hide(); return Main.overview.visible;') !== false; i++) await tunggu(200);
}

/* Twice the pixels, for sharp text. */
const DOUBLE = `const { Gio, GLib } = imports.gi, D = 'org.gnome.Mutter.DisplayConfig', J = '/org/gnome/Mutter/DisplayConfig';
  Gio.DBus.session.call(D, J, D, 'GetCurrentState', null, null, 0, -1, null, (b, r) => {
    const st = b.call_finish(r).recursiveUnpack(), [[name], modes] = st[1][0], now = modes.find((m) => m[6]['is-current']);
    b.call(D, J, D, 'ApplyMonitorsConfig', new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', [st[0], 1, [[0, 0, 2, 0, true, [[name, now[0], {}]]]], {}]), null, 0, -1, null, null); }); return 1;`;

/* "hello" as pen strokes, in letter heights, and a line under it. */
function strokes() {
  const smooth = (p, n = 9) => p.slice(0, -1).flatMap((b, i) => {
    const a = p[i - 1] ?? b, c = p[i + 1], d = p[i + 2] ?? c;
    return Array.from({ length: n }, (_, k) => { const t = k / n;
      return [0, 1].map((j) => .5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t ** 3)); });
  }).concat([p.at(-1)]);
  const e = [[0, -.48], [.36, -.5], [.72, -.56], [.66, -.86], [.4, -1], [.1, -.82], [0, -.46], [.12, -.1], [.42, .02], [.78, -.16]];
  const l = [[.1, -2.05], [.05, -1.2], [.04, -.4], [.12, -.04], [.32, -.04]];
  const letters = [
    [0, [[.06, -2.05], [.03, -1.1], [0, 0]]], [0, [[.01, -.45], [.2, -.86], [.48, -1], [.7, -.8], [.72, -.4], [.74, 0]]],
    [1.15, e], [2.3, l], [3.0, l], [3.75, [[.42, -1], [.1, -.82], [0, -.46], [.14, -.1], [.44, .02], [.76, -.16], [.86, -.54], [.72, -.88], [.42, -1], [.3, -.98]]],
    [0, [[-.1, .75], [1.2, .62], [2.6, .6], [3.6, .64], [4.8, .56]]]];
  return letters.map(([x0, p]) => smooth(p).map(([x, y]) => [x0 + x - .1 * y, y]));
}

async function draw() {
  const gnome = await bukaGnome({ ukuran: '1600x1000', pipewire: true, setelan: WALLPAPER });
  const browser = await bukaPeramban();
  const address = Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal).address;
  let share = null;
  try {
    need('hidden desktop', await gnome.sampai('!!Main.layoutManager.primaryMonitor && !Main.layoutManager._startingUp', 40000));
    gnome.jalankan(cariPeramban(false), ['--ozone-platform=wayland', `--user-data-dir=${work}/board`, '--no-first-run', '--no-default-browser-check',
      `--app=${pathToFileURL(path.join(here, 'board.html'))}`]);
    need('whiteboard', await gnome.sampai(`global.get_window_actors().some((a) => a.meta_window.title?.includes('Whiteboard'))`, 30000));
    await desktop(gnome);
    gnome.js(`const w = global.get_window_actors().find((a) => a.meta_window.title?.includes('Whiteboard')).meta_window;
      w.unmaximize?.(); w.move_resize_frame(true, 130, 110, 1340, 800); w.activate(0); return 1;`);
    share = jalankan(program, ['share', '--pen', 'mouse', '--no-localsend'], { ...gnome.env, WAYLAND_DISPLAY: '' });
    need('sharing', await share.sampai((k) => k.event === 'ready'));
    izinkan(sidik, hex(rahasia));
    const ipad = await browser.halaman(`http://${address}:${port}/#k=${kode()}`,
      `localStorage.setItem('tsunagupad.perangkat', '${Buffer.from(rahasia).toString('base64')}'); localStorage.setItem('tsunagupad.lang', 'en')`);
    await size(ipad, 1180, 820);
    need('picture on the iPad', await ipad.sampai('ready && overlay.hidden && video.videoWidth > 0 && video.currentTime > 0', 25000));
    await tunggu(5000);      // the first messages on the page are gone
    const box = JSON.parse(await ipad.nilai(`(() => { const r = video.getBoundingClientRect(), s = Math.min(r.width / video.videoWidth, r.height / video.videoHeight);
      return JSON.stringify([r.left + (r.width - video.videoWidth * s) / 2, r.top + (r.height - video.videoHeight * s) / 2, video.videoWidth * s, video.videoHeight * s]); })()`));
    let n = 0;
    const frame = async () => {
      const id = String(n++).padStart(3, '0');
      await tunggu(140);
      await desktopShot(gnome, path.join(work, `pc-${id}.png`));
      await shot(ipad, path.join(work, `ipad-${id}.png`));
    };
    const pen = (type, [x, y]) => ipad.kirim('Input.dispatchMouseEvent', { type, x: box[0] + box[2] * (.17 + x * .105), y: box[1] + box[3] * (.62 + y * .17),
      button: type === 'mouseMoved' ? 'left' : 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    await frame();
    for (const s of strokes()) {
      await pen('mousePressed', s[0]);
      for (let i = 1; i < s.length; i++) {
        await pen('mouseMoved', s[i]);
        await tunggu(8);
        if (i % 9 === 0) await frame();
      }
      await pen('mouseReleased', s.at(-1));
      await frame();
    }
    console.log(`${n} frames`);

    const scene = await browser.halaman(pathToFileURL(path.join(here, 'scene.html')).href);
    await size(scene, 1200, 640);
    await scene.sampai('document.readyState === "complete"');
    for (let i = 0; i < n; i++) {
      const id = String(i).padStart(3, '0');
      await scene.nilai(`show('${pathToFileURL(work)}/pc-${id}.png', '${pathToFileURL(work)}/ipad-${id}.png')`);
      await shot(scene, path.join(work, `scene-${id}.png`));
    }
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '14', '-i', path.join(work, 'scene-%03d.png'),
      '-vf', 'tpad=stop_mode=clone:stop_duration=2.5,split[a][b];[a]palettegen=max_colors=96:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
      '-loop', '0', path.join(media, 'draw.gif')], { stdio: 'inherit' });
    fs.copyFileSync(path.join(work, `scene-${String(n - 1).padStart(3, '0')}.png`), path.join(work, 'last.png'));
  } finally {
    await share?.berhenti();
    await browser.tutup();
    await gnome.tutup();
  }
}

/* The address in the panel and its QR code: a made-up one, through getifaddrs(). */
function madeUpAddress() {
  const c = path.join(work, 'net.c'), so = path.join(work, 'net.so');
  fs.writeFileSync(c, `#include <arpa/inet.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <netinet/in.h>
static struct sockaddr_in a = {.sin_family = AF_INET}, m = {.sin_family = AF_INET};
static struct ifaddrs i = {.ifa_name = "wlan0", .ifa_flags = IFF_UP | IFF_RUNNING, .ifa_addr = (void *)&a, .ifa_netmask = (void *)&m};
int getifaddrs(struct ifaddrs **o) { inet_pton(AF_INET, "192.168.1.20", &a.sin_addr); inet_pton(AF_INET, "255.255.255.0", &m.sin_addr); *o = &i; return 0; }
void freeifaddrs(struct ifaddrs *o) { (void)o; }
`);
  execFileSync('cc', ['-shared', '-fPIC', '-o', so, c]);
  return so;
}

async function panel() {
  const UUID = 'tsunagu-pad@local';
  fs.cpSync(path.join(here, '..', '..', 'extension', UUID), buat('data', 'gnome-shell', 'extensions', UUID), { recursive: true });
  fs.writeFileSync(path.join(buat('tsunagupad'), 'panel.json'), JSON.stringify({ mode: 'share', autoStart: true }));
  fs.writeFileSync(path.join(buat('bin'), 'tsunagupad'), `#!/bin/sh
[ "$1" = share ] && { shift; LD_PRELOAD='${madeUpAddress()}' exec '${program}' share --test-source --encoder cpu --no-input --no-localsend --no-cable --port 8765 --web-dir '${web}'; }
exec '${program}' "$@"
`, { mode: 0o755 });
  const gnome = await bukaGnome({ ukuran: '2400x2000', setelan: [['org.gnome.shell', 'enabled-extensions', `['${UUID}']`], ...WALLPAPER] });
  const js = (code) => gnome.js(`const t = Main.extensionManager.lookup('${UUID}')?.stateObj?._indicator?.toggle; ${code}`);
  const until = async (code, ms = 40000) => { for (const end = Date.now() + ms; Date.now() < end; await tunggu(200)) if (js(`return ${code};`) === true) return true; return false; };
  try {
    need('panel is sharing', await until(`!!t && t._daemonKind === 'share' && t._qrRows.length > 100`));
    await desktop(gnome);
    gnome.js(DOUBLE);
    need('double scale', await until('Main.layoutManager.primaryMonitor.width === 1200', 8000));
    js(`Main.panel.statusArea.quickSettings.menu.open(false); t.menu.open(false); return 1;`);
    need('menu open', await until('t.menu.isOpen && t._qr.width > 60'));
    /* The hidden monitor has no name of its own. */
    await tunggu(1500);
    js(`t._monitorMenu.nilai.text = 'Built-in display'; return 1;`);
    await tunggu(200);
    const text = js(`const all = (a) => [a.visible && a.text ? a.text : '', ...a.get_children().filter((c) => c.visible).flatMap(all)]; return all(t.menu.actor).filter(Boolean);`);
    console.log(text);
    const [x, y, w, h] = js(`const b = Main.panel.statusArea.quickSettings.menu.box, [x, y] = b.get_transformed_position(); return [x, y, b.width, b.height].map(Math.round);`);
    await desktopShot(gnome, path.join(media, 'panel.png'), [x - 14, y - 8, w + 28, h + 22]);
    console.log('panel', [x, y, w, h]);
  } finally {
    js('t._stopDaemon(); return 1;');
    await tunggu(500);
    await gnome.tutup();
  }
}

/* What a phone sent, held apart until someone looks: a drawing, a note, and a program that
 * pretends to be an invoice. */
async function files() {
  izinkan(sidik, hex(rahasia));
  const receive = jalankan(program, ['receive', '--no-airplay', '--no-cable', '--no-localsend', '--review']);
  try {
    need('ready', await receive.sampai((k) => k.event === 'ready'));
    const phone = await hpJaringan();
    phone.info(false);
    const sent = { 'whiteboard.gif': fs.readFileSync(path.join(media, 'draw.gif')), 'shopping list.txt': Buffer.from('Milk\nRice\nUSB-C cable, 2 m\n'),
      'invoice.pdf.exe': Buffer.concat([Buffer.from('MZ'), Buffer.alloc(48000, 'invoice')]) };
    let id = 10;
    for (const [name, body] of Object.entries(sent)) {
      await kirimBerkas(phone, id++, name, body);
      need(name, await receive.sampai((k) => k.event === 'berkas' && k.nama === name));
    }
    receive.panel('Tinjau');
    const page = need('review window', await halamanTerbuka(portJendela, '/tinjau.html'));
    await size(page, 960, 560, 2);
    need('checked', await page.sampai('berkas.length === 3 && berkas.every((b) => b.hasil)', 30000));
    await page.nilai(`pilih(berkas.find((b) => b.nama === 'invoice.pdf.exe')); true`);
    await page.nilai(`for (const e of [...document.querySelectorAll('#daftar *, #ket')]) if (!e.children.length) e.textContent = e.textContent.replace('HP Uji', 'My phone'); true`);
    await tunggu(800);
    console.log(await page.nilai('document.body.innerText'));
    await shot(page, path.join(media, 'files.png'));
  } finally {
    await receive.berhenti();
  }
}

/* The app on an Android emulator, over the network. */
async function phone() {
  const { adb, bukaSetelan, sampai, sh, unsur } = await import('../../tool/android.mjs');
  const app = 'io.github.khaichi11.tsunagupad';
  lingkungan.TSUNAGUPAD_BROWSER_ARGS += ' --screen-info={2560x1600}';       // the phone sends no more pixels than the screen has
  const receive = jalankan(program, ['receive', '--no-airplay', '--no-cable', '--no-localsend']);
  try {
    need('ready', await receive.sampai((k) => k.event === 'ready'));
    sh('input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; input keyevent KEYCODE_HOME');
    adb('install', '-r', '-g', path.join(process.argv[3], 'tsunagupad-kontrol.apk'));
    sh(`settings put secure enabled_accessibility_services ${app}/.Kontrol; settings put secure accessibility_enabled 1`);
    sh(`am start -W -a android.intent.action.VIEW -d 'tsunagupad://sambung?h=10.0.2.2&p=${port}&n=Laptop&k=${kode()}'`);
    const allow = async () => {
      if (receive.kejadian.some((k) => k.event === 'hp' && k.state === 'tampil')) return true;
      const ask = receive.kejadian.find((k) => k.event === 'izin' && k.state !== 'selesai');
      if (ask && !ask.done) { ask.done = true; receive.panel('Jawab', ask.sidik ?? ask.id, true); }
      const b = unsur(/resource-id="android:id\/button1"/);
      if (b) sh(`input tap ${b.tengah}`);
      return false;
    };
    need('phone connected', await sampai(allow, 60000));
    const page = need('phone window', await halamanTerbuka(portJendela, '/hp.html'));
    need('picture', await page.sampai('statistik.frame > 0 && pesan.hidden', 20000));
    await size(page, 420, 900, 2);
    bukaSetelan();
    await tunggu(4000);
    console.log(await page.nilai('JSON.stringify([kanvas.width, kanvas.height, document.body.innerText, keadaan.kontrol])'));
    await shot(page, path.join(media, 'phone.png'));
  } finally {
    await receive.berhenti();
  }
}

const job = { draw, panel, files, phone }[process.argv[2]];
if (!job) { console.error('What? draw, panel, files, or phone'); process.exit(2); }
try { await job(); } finally {
  if (process.env.KEEP) console.log(work); else fs.rmSync(work, { recursive: true, force: true });
  await bersihkan();
}
process.exit(0);
