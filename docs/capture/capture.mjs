#!/usr/bin/env node
/* Makes the pictures in the README from the real program, on a hidden GNOME desktop of its
 * own, so nothing from your screen, network, or home folder ends up in them.
 *
 *   make
 *   run() { dbus-run-session -- node docs/capture/capture.mjs "$@"; }
 *   run wallpapers
 *   run draw; run second; run jetson       # acts of the animation, kept in build/capture
 *   ADB="adb -s emulator-5554" run phone FOLDER_WITH_APK      # another act, and phone.png
 *   run plan                               # which capture is on which screen, frame by frame
 *   blender -b -P docs/capture/desk.py     # the desk around them, with Blender 5
 *   run film                               # adds the titles: tour.avif and tour.jpg
 *   run panel; run buttons; run ipad-menu; run files          # the other pictures
 *
 * Needs gnome-shell, GNOME Text Editor, Chrome, Blender, ffmpeg, and gcc. The iPad is Chrome
 * with the size of an iPad's screen, the phone is an emulator, and the Jetson is a second
 * hidden desktop.
 * SPDX-License-Identifier: MIT
 */
import { execFileSync, spawn } from 'node:child_process';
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
const acts = path.join(here, '..', '..', 'build', 'capture');
const address = Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address;
const need = (what, ok) => { if (!ok) throw new Error(`${what} did not happen`); console.log(`ok  ${what}`); return ok; };
const shot = async (page, file, params = {}) => fs.writeFileSync(file, Buffer.from((await page.kirim('Page.captureScreenshot', { format: 'png', ...params })).result.data, 'base64'));
const size = (page, width, height, scale = 1) => page.kirim('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
const wall = (name) => path.join(acts, `${name}.png`);
const DESK = (name = 'dawn') => [['org.gnome.desktop.background', 'picture-uri', `'${pathToFileURL(wall(name)).href}'`], ['org.gnome.desktop.background', 'picture-options', 'zoom'],
  ['org.gnome.desktop.notifications', 'show-banners', 'false'],
  ['org.gnome.desktop.interface', 'enable-hot-corners', 'false'],       // the mouse starts in that corner
  ['org.gnome.mutter', 'edge-tiling', 'false'],                             // no orange preview when a window is dragged past an edge
  ['org.gnome.TextEditor', 'restore-session', 'false'], ['org.gnome.TextEditor', 'show-line-numbers', 'true']];

/* One window on the wallpaper, with round corners and a shadow, for the README. */
async function card(file, picture, width, height, look) {
  const browser = await bukaPeramban(), data = (f) => `data:image/png;base64,${fs.readFileSync(f).toString('base64')}`;
  try {
    const page = await browser.halaman('about:blank');
    await size(page, width, height, 2);
    await page.kirim('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    await page.nilai(`document.documentElement.innerHTML = ${JSON.stringify(`<style>body{margin:0}main{height:${height}px;border-radius:18px;overflow:hidden;background:url(${data(wall('dawn'))}) 50% 100%/cover;display:grid;place-items:center}
      div{line-height:0;filter:drop-shadow(0 1px 2px rgba(4,30,34,.35)) drop-shadow(0 18px 30px rgba(4,30,34,.4))}img{${look}}</style><main><div><img src="${data(picture)}"></div></main>`)}; true`);
    await page.sampai('document.images[0]?.complete');
    await tunggu(500);
    await shot(page, path.join(media, file));
  } finally {
    await browser.tutup();
  }
}

/* The wallpapers: hills in layers, one at dawn for the laptop and one at dusk for the Jetson. */
async function wallpapers() {
  const browser = await bukaPeramban();
  const looks = { dawn: ['#bcd9d8', '#f8ead2', '#fff6e2', ['#b3cfca', '#86b3af', '#548e8c', '#2d676a', '#153f45']],
    dusk: ['#2c2f55', '#e39a7f', '#ffd9b0', ['#a86a80', '#74496f', '#4a345c', '#2b2447', '#17152f']] };
  fs.mkdirSync(acts, { recursive: true });
  for (const [name, [high, low, sun, hills]] of Object.entries(looks)) {
    const hill = (i) => { const y0 = 760 + i * 150, a = 70 + i * 22, points = Array.from({ length: 121 }, (_, k) => { const x = k * 20, p = x / 2400 * 6.28;
      return `${x},${(y0 - a * (.62 * Math.sin(p * (1.1 + i * .23) + i * 1.9) + .3 * Math.sin(p * (2.7 + i * .31) + i * 4.1) + .12 * Math.sin(p * 6.3 + i * 2.2))).toFixed(1)}`; });
      return `<path d="M0,1500 L${points.join(' L')} L2400,1500Z" fill="url(#h${i})"/>`; };
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1500"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${high}"/><stop offset=".62" stop-color="${low}"/></linearGradient>
      <radialGradient id="g"><stop stop-color="${sun}" stop-opacity=".9"/><stop offset="1" stop-color="${sun}" stop-opacity="0"/></radialGradient>
      ${hills.map((c, i) => `<linearGradient id="h${i}" x2="0" y2="1"><stop stop-color="${c}"/><stop offset="1" stop-color="${hills[i + 1] ?? c}" stop-opacity="1"/></linearGradient>`).join('')}</defs>
      <rect width="2400" height="1500" fill="url(#s)"/><circle cx="1640" cy="560" r="520" fill="url(#g)"/><circle cx="1640" cy="560" r="118" fill="${sun}"/>${hills.map((_, i) => hill(i)).join('')}</svg>`;
    const page = await browser.halaman(`data:text/html,${encodeURIComponent(`<body style="margin:0">${svg}`)}`);
    await size(page, 2400, 1500);
    await page.sampai('document.readyState === "complete"');
    await shot(page, wall(name));
    await page.tutup();
  }
  await browser.tutup();
}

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

/* "hello" and a line under it as pen strokes, in parts of the board. */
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
  return letters.map(([x0, p]) => smooth(p).map(([x, y]) => [.14 + (x0 + x - .1 * y) * .148, .64 + y * .205]));
}

/* ---------- the acts of the animation ---------- */

/* Numbered captures of the computer and the device, and what to draw over them. */
function act(name, head) {
  const dir = path.join(acts, name), frames = [];
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return {
    async add(more, computer, device) {
      const id = String(frames.length).padStart(3, '0');
      await computer(path.join(dir, `pc-${id}.png`));
      await device?.(path.join(dir, `device-${id}.png`));
      frames.push({ pc: `pc-${id}.png`, screen: device && `device-${id}.png`, ...more });
    },
    save() { fs.writeFileSync(path.join(dir, 'act.json'), JSON.stringify({ ...head, frames })); console.log(`ok  ${name}: ${frames.length} frames`); },
  };
}

/* The laptop: 2400 x 1500 pixels at double scale, so that text stays readable in a small picture. */
async function laptop() {
  const gnome = await bukaGnome({ ukuran: '2400x1500', pipewire: true, setelan: DESK() });
  need('hidden desktop', await gnome.sampai('!!Main.layoutManager.primaryMonitor && !Main.layoutManager._startingUp', 40000));
  await desktop(gnome);
  gnome.js(DOUBLE);
  need('double scale', await gnome.sampai('Main.layoutManager.primaryMonitor.width === 1200', 8000));
  return gnome;
}

const WINDOW = (title) => `global.get_window_actors().map((a) => a.meta_window).find((w) => w.title?.includes(${JSON.stringify(title)}))`;
async function place(gnome, title, x, y, w, h) {
  need(title, await gnome.sampai(`!!${WINDOW(title)}`, 30000));
  const put = `const w = ${WINDOW(title)}; w.unmaximize?.(); w.move_resize_frame(true, ${x}, ${y}, ${w}, ${h}); w.activate(global.get_current_time()); return 1;`;
  gnome.js(put);
  await tunggu(700);
  gnome.js(put);
  await tunggu(500);
  return gnome.js(`const r = ${WINDOW(title)}.get_frame_rect(); return [r.x, r.y, r.width, r.height];`);
}
const chrome = (gnome, name, url) => gnome.jalankan(cariPeramban(false), ['--ozone-platform=wayland', `--user-data-dir=${work}/${name}`, '--password-store=basic', '--no-first-run',
  '--no-default-browser-check', `--app=${url}`]);
const board = (drawn) => pathToFileURL(path.join(here, 'board.html')).href + (drawn ? `#${encodeURIComponent(JSON.stringify(strokes().map((s) => s.map((p) => p.map((v) => Math.round(v * 1e4) / 1e4)))))}` : '');

/* The mouse of the laptop. */
const MOUSE = `const { Clutter, GLib } = imports.gi; const m = global.mouse ??= (global.stage.context?.get_backend?.() ?? Clutter.get_default_backend())
  .get_default_seat().create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);`;
const mouse = (gnome, x, y) => gnome.js(`${MOUSE} m.notify_absolute_motion(GLib.get_monotonic_time(), ${x}, ${y}); return 1;`);
const button = (gnome, down) => gnome.js(`${MOUSE} m.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.${down ? 'PRESSED' : 'RELEASED'}); return 1;`);
const ease = (t) => t * t * (3 - 2 * t);

/* The page an iPad opens, in a browser of its size. */
async function ipadPage(browser, where = port, key = kode()) {
  izinkan(sidik, hex(rahasia));
  const page = await browser.halaman(`http://${address}:${where}/#k=${key}`,
    `localStorage.setItem('tsunagupad.perangkat', '${Buffer.from(rahasia).toString('base64')}'); localStorage.setItem('tsunagupad.lang', 'en')`);
  await size(page, 1180, 820);
  need('picture on the iPad', await page.sampai('ready && overlay.hidden && video.videoWidth > 0 && video.currentTime > 0', 25000));
  await tunggu(5000);      // the first messages on the page are gone
  return page;
}

async function draw() {
  const gnome = await laptop(), browser = await bukaPeramban();
  const a = act('draw', { title: 'Draw on the iPad. It lands on the computer.', device: 'ipad', name: 'iPad <span>over Wi-Fi, in Safari</span>' });
  let share = null;
  try {
    chrome(gnome, 'board', board(false));
    const [wx, wy, ww, wh] = await place(gnome, 'Whiteboard', 110, 84, 980, 620);
    share = jalankan(program, ['share', '--pen', 'mouse', '--no-localsend'], { ...gnome.env, WAYLAND_DISPLAY: '' });
    need('sharing', await share.sampai((k) => k.event === 'ready'));
    const ipad = await ipadPage(browser);
    const box = JSON.parse(await ipad.nilai(`(() => { const r = video.getBoundingClientRect(), s = Math.min(r.width / video.videoWidth, r.height / video.videoHeight);
      return JSON.stringify([r.left + (r.width - video.videoWidth * s) / 2, r.top + (r.height - video.videoHeight * s) / 2, video.videoWidth * s, video.videoHeight * s]); })()`));
    /* The board starts under the title bar of its window. */
    const at = ([x, y]) => [box[0] + box[2] * (wx + x * ww) / 1200, box[1] + box[3] * (wy + 40 + y * (wh - 40)) / 750];
    const pen = (type, [x, y]) => ipad.kirim('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    const frame = async ([x, y], down) => {
      await tunggu(150);
      await a.add({ pen: [x / 1180, y / 820, down] }, (f) => desktopShot(gnome, f), (f) => shot(ipad, f));
    };
    const lines = strokes().map((s) => s.map(at));
    await frame(lines[0][0], false);
    for (const [i, s] of lines.entries()) {
      await pen('mousePressed', s[0]);
      for (let k = 1; k < s.length; k++) {
        await pen('mouseMoved', s[k]);
        await tunggu(8);
        if (k % 4 === 0) await frame(s[k], true);
      }
      await pen('mouseReleased', s.at(-1));
      await frame(lines[i + 1]?.[0] ?? s.at(-1), false);
    }
    a.save();
  } finally {
    await share?.berhenti();
    await browser.tutup();
    await gnome.tutup();
  }
}

/* A window dragged from the laptop to the extra monitor. */
async function second() {
  const gnome = await laptop(), browser = await bukaPeramban();
  const a = act('second', { title: 'Drag a window across. It is a real second monitor.', device: 'ipad', name: 'iPad <span>over Wi-Fi, in Safari</span>' });
  let share = null;
  try {
    const note = path.join(rumah, 'Talk.md');
    fs.writeFileSync(note, '# Talk on Friday\n\n1. Say hello\n2. Draw the idea\n3. Show the robot\n4. Questions\n\nBring the USB-C cable.\n');
    gnome.jalankan('gnome-text-editor', ['--standalone', note]);
    await place(gnome, 'Talk', 60, 76, 600, 520);
    chrome(gnome, 'board', board(true));
    share = jalankan(program, ['share', '--second', '2360x1640', '--scale', '2', '--pen', 'mouse', '--no-localsend'], { ...gnome.env, WAYLAND_DISPLAY: '' });
    need('sharing', await share.sampai((k) => k.event === 'ready'));
    const ipad = await ipadPage(browser);
    need('two monitors', await gnome.sampai('Main.layoutManager.monitors.length === 2', 8000));
    const [px, py, , , sx, sy, sw, sh] = gnome.js(`const p = Main.layoutManager.primaryMonitor, s = Main.layoutManager.monitors.find((m) => m !== p); return [p, s].flatMap((m) => [m.x, m.y, m.width, m.height]);`);
    const w = await place(gnome, 'Whiteboard', px + 400, py + 150, 740, 520);
    const from = [w[0] + 260, w[1] + 20], to = [sx + (sw - w[2]) / 2 + 260, sy + (sh - w[3]) / 2 + 20];
    const total = gnome.js('return [global.stage.width, global.stage.height];');
    const frame = async (ms = 130) => {
      await tunggu(ms);
      await a.add({ stage: [px, py, 1200, 750, total[0]] }, (f) => desktopShot(gnome, f), (f) => shot(ipad, f));
    };
    mouse(gnome, from[0] - 120, from[1] + 200);
    await frame(400);
    for (let i = 1; i <= 12; i++) { mouse(gnome, from[0] - 120 * (1 - ease(i / 12)), from[1] + 200 * (1 - ease(i / 12))); await frame(90); }
    /* Chrome starts moving its window a moment after the title bar is pulled. */
    for (let i = 0; !gnome.js('return global.display.is_grabbed();'); i++) {
      if (i === 5) throw new Error('the window did not follow the mouse');
      button(gnome, false);
      mouse(gnome, ...from);
      await tunggu(200);
      button(gnome, true);
      await tunggu(100);
      for (const d of [6, 12]) { mouse(gnome, from[0] + d, from[1]); await tunggu(150); }
    }
    for (let i = 1; i <= 46; i++) {
      const t = ease(i / 46);
      mouse(gnome, from[0] + 12 + (to[0] - from[0] - 12) * t, from[1] + (to[1] - from[1]) * t);
      await frame();
    }
    button(gnome, false);
    await frame(400);
    const [x] = gnome.js(`const r = ${WINDOW('Whiteboard')}.get_frame_rect(); return [r.x, r.y];`);
    need('window on the other monitor', x > sx && x + w[2] < sx + sw);
    a.save();
  } finally {
    await share?.berhenti();
    await browser.tutup();
    await gnome.tutup();
  }
}

/* The app on an Android emulator, over the network; its window is on the laptop. */
async function phone() {
  const { adb, bukaSetelan, sampai, sh, tangkapLayar, unsur } = await import('../../tool/android.mjs');
  const app = 'io.github.khaichi11.tsunagupad', gnome = await laptop();
  const a = act('phone', { title: 'Use your Android phone with mouse and keyboard.', device: 'phone', name: 'Android phone <span>USB cable or Wi-Fi</span>' });
  const receive = jalankan(program, ['receive', '--no-airplay', '--no-cable', '--no-localsend'], { ...gnome.env, WAYLAND_DISPLAY: gnome.wayland(),
    TSUNAGUPAD_BROWSER_ARGS: `--ozone-platform=wayland --remote-debugging-port=${portJendela}` });
  try {
    need('ready', await receive.sampai((k) => k.event === 'ready'));
    sh('cmd uimode night no; input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; input keyevent KEYCODE_HOME');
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
    need('control', await page.sampai(`!$('kembali').hidden`, 40000));
    bukaSetelan();
    await tunggu(3000);
    const title = 'Android phone';        // instead of the name of the emulator
    await page.nilai(`document.title = '${title}'; Object.defineProperty(document, 'title', { set() {} }); true`);
    await page.nilai(`$('ket').style.visibility = 'hidden'; true`);        // how an emulator is connected
    const [wx, wy, ww, wh] = await place(gnome, title, 470, 44, 280, 690);
    await tunggu(1500);
    await shot(page, path.join(work, 'phone.png'), { clip: { x: 0, y: 0, width: ww, height: await page.nilai('innerHeight'), scale: 2 } });
    await card('phone.png', path.join(work, 'phone.png'), 436, 660, 'height:588px;border-radius:13px');

    sh('am start -W -a android.settings.DISPLAY_SETTINGS');
    const row = need('Dark theme', await sampai(() => unsur(/content-desc="Dark theme"/), 15000));
    /* Reading the phone's screen stopped the service that taps. */
    sh(`settings delete secure enabled_accessibility_services; settings put secure enabled_accessibility_services ${app}/.Kontrol`);
    need('control again', await sampai(() => /Bound services:\{Service/.test(sh('dumpsys accessibility')), 15000) && await page.sampai('keadaan.kontrol', 10000));
    await tunggu(2500);
    /* Where that switch is on the laptop: in the picture, in the page, in the window. */
    const [cx, cy, cw, ch, iw, ih] = JSON.parse(await page.nilai(`(() => { const r = layar.getBoundingClientRect(), k = Math.min(r.width / layar.width, r.height / layar.height), w = layar.width * k, h = layar.height * k;
      return JSON.stringify([r.x + (r.width - w) / 2, r.y + (r.height - h) / 2, w, h, innerWidth, innerHeight]); })()`));
    const at = [wx + (ww - iw) / 2 + cx + cw * row.x, wy + wh - ih + cy + ch * row.y];
    console.log('window', [wx, wy, ww, wh], 'page', [cx, cy, cw, ch, iw, ih], 'click', at);
    const frame = async (more = {}, ms = 200) => { await tunggu(ms); await a.add(more, (f) => desktopShot(gnome, f), (f) => fs.writeFileSync(f, Buffer.from(tangkapLayar(), 'base64'))); };
    const from = [at[0] + 250, at[1] + 90];
    mouse(gnome, ...from);
    await frame({}, 500);
    for (let i = 1; i <= 20; i++) { mouse(gnome, ...[0, 1].map((k) => from[k] + (at[k] - from[k]) * ease(i / 20))); await frame({}, 60); }
    const ring = [at[0] / 1200, at[1] / 750];
    await frame({ ring });
    button(gnome, true);
    await tunggu(70);
    button(gnome, false);
    await frame({ ring }, 30);
    for (let i = 0; i < 7; i++) await frame({}, 90);
    need('dark', sh('cmd uimode night').includes('yes'));
    await frame({}, 1200);
    a.save();
  } finally {
    sh('cmd uimode night no; am force-stop com.android.settings; input keyevent KEYCODE_HOME');
    await receive.berhenti();
    await gnome.tutup();
  }
}

/* The Jetson's own desktop, in another process because it needs its own session. */
async function jetsonDesktop() {
  const gnome = await bukaGnome({ ukuran: '1280x800', pipewire: true, setelan: DESK('dusk') });
  let share = null;
  try {
    need('hidden desktop', await gnome.sampai('!!Main.layoutManager.primaryMonitor && !Main.layoutManager._startingUp', 40000));
    await desktop(gnome);
    const code = path.join(rumah, 'find_code.py');
    fs.writeFileSync(code, `import cv2

camera = cv2.VideoCapture(0)
detector = cv2.QRCodeDetector()

while True:
    ok, picture = camera.read()
    if not ok:
        break
    text, corners, _ = detector.detectAndDecode(picture)
    if text:
        print("Found:", text)
`);
    gnome.jalankan('gnome-text-editor', ['--standalone', code]);
    await place(gnome, 'find_code', 150, 90, 860, 600);
    share = jalankan(program, ['share', '--pen', 'mouse', '--no-localsend'], { ...gnome.env, WAYLAND_DISPLAY: '', TSUNAGUPAD_UJI_KABEL: '127.0.0.1' });
    need('sharing', await share.sampai((k) => k.event === 'ready'));
    console.log(`JETSON ${port} ${kode()}`);
    const answered = new Set();
    let open = true;
    process.stdin.once('end', () => { open = false; }).resume();
    for (; open; await tunggu(200)) {
      const ask = share.kejadian.find((k) => k.event === 'izin' && k.state !== 'selesai' && !answered.has(k.id));
      if (ask) { answered.add(ask.id); share.panel('Jawab', ask.sidik ?? ask.id, true); }
    }
  } finally {
    await share?.berhenti();
    await gnome.tutup();
  }
}

async function jetson() {
  const child = spawn('dbus-run-session', ['--', process.execPath, fileURLToPath(import.meta.url), 'jetson-desktop'], { stdio: ['pipe', 'pipe', 'inherit'] });
  let said = '';
  child.stdout.on('data', (d) => { said += d; });
  const gnome = await laptop(), cable = path.join(rumah, 'cable');
  const a = act('jetson', { title: 'Plug in a Jetson. It needs no monitor of its own.', device: 'jetson', name: 'Jetson <span>one USB-C cable</span>' });
  let receive = null;
  try {
    for (let i = 0; i < 300 && !/JETSON \d+ \S+\n/.test(said); i++) await tunggu(200);
    const [, other, key] = need('the Jetson is on', said.match(/JETSON (\d+) (\S+)\n/));
    /* First on the iPad, over Wi-Fi; then on the laptop, over the cable. */
    const browser = await bukaPeramban(), ipad = await ipadPage(browser, other, key);
    await a.add({}, (f) => desktopShot(gnome, f), (f) => shot(ipad, f));
    await browser.tutup();
    receive = jalankan(program, ['receive', '--no-airplay', '--no-localsend'], { ...gnome.env, WAYLAND_DISPLAY: gnome.wayland(),
      TSUNAGUPAD_BROWSER_ARGS: `--ozone-platform=wayland --remote-debugging-port=${portJendela}`, TSUNAGUPAD_UJI_JETSON: `127.0.0.1:${other}`, TSUNAGUPAD_UJI_JETSON_KABEL: cable });
    need('ready', await receive.sampai((k) => k.event === 'ready'));
    const frame = async (more = {}, ms = 120) => { await tunggu(ms); await a.add(more, (f) => desktopShot(gnome, f)); };
    mouse(gnome, 1020, 640);
    fs.writeFileSync(cable, '');
    const shown = need('its desktop opens', await receive.sampai((k) => k.event === 'jetson' && k.state === 'tampil', 20000));
    const page = need('window', await halamanTerbuka(portJendela, new URL(shown.url).origin));
    need('picture', await page.sampai('ready && overlay.hidden && kabel && kabel.frame > 0', 30000));
    const w = await place(gnome, await page.nilai('document.title'), 160, 62, 880, 640);
    await page.nilai(`$('jalur').hidden = true; true`);
    await tunggu(5000);
    const from = [1020, 640], to = [w[0] + w[2] * .5, w[1] + w[3] * .55];
    for (let i = 0; i <= 12; i++) { mouse(gnome, ...[0, 1].map((k) => from[k] + (to[k] - from[k]) * ease(i / 12))); await frame({}, 60); }
    a.save();
  } finally {
    await receive?.berhenti();
    child.stdin.end();
    await new Promise((r) => { child.once('exit', r); setTimeout(r, 15000); });
    await gnome.tutup();
  }
}

/* The film, frame by frame: which capture is on which screen, and what moves on the desk.
 * desk.py renders it, and film() adds the lines and makes the file. */
const FPS = 30, SIZE = [1200, 675], reel = path.join(acts, 'film');
async function plan() {
  const cache = path.join(reel, 'cache'), run = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a], { stdio: 'inherit' });
  for (const d of ['cache', 'pc', 'ipad', 'phone']) {        // not render: that takes Blender half an hour
    fs.rmSync(path.join(reel, d), { recursive: true, force: true });
    fs.mkdirSync(path.join(reel, d), { recursive: true });
  }
  const seen = {};
  for (const name of ['draw', 'second', 'phone', 'jetson']) {
    seen[name] = JSON.parse(fs.readFileSync(path.join(acts, name, 'act.json'))).frames;
    const from = (side) => ['-start_number', '0', '-i', path.join(acts, name, `${side}-%03d.png`)], to = (side) => ['-q:v', '2', '-start_number', '0', path.join(cache, `${name}-${side}-%03d.jpg`)];
    run(...from('pc'), '-vf', 'crop=2400:1500:0:0,scale=1600:1000:flags=lanczos', ...to('pc'));
    run(...from('device'), '-vf', name === 'phone' ? 'scale=540:1200:flags=lanczos' : 'scale=1180:820', ...to('device'));
  }
  const pic = (name, side, i) => path.join(cache, `${name}-${side}-${String(i).padStart(3, '0')}.jpg`), last = (name) => seen[name].length - 1;
  const each = [], titles = [], shots = [];
  const now = { pc: pic('draw', 'pc', 0), ipad: pic('draw', 'device', 0), phone: pic('phone', 'device', 0), pen: [seen.draw[0].pen[0], seen.draw[0].pen[1], .03, 0], glow: [0, 0] };
  let view = 'desk', drift = 0;
  /* n frames; change(t, i) with t from 0 to 1 says what is different in each. */
  const go = (n, to, change = () => ({}), real = false) => {
    if (!real) n = Math.round(n * FPS / 24);        // the lengths below were chosen at 24 frames a second
    for (let i = 1; i <= n; i++) {
      Object.assign(now, change(i / n, i));
      drift = to === view ? Math.min(1, drift + 1 / 110) : drift * (1 - ease(i / n));
      each.push({ from: view, to, way: to === view ? 1 : i / n, drift, pen: now.pen, glow: now.glow, mouse: now.mouse ?? 0 });
      shots.push({ pc: now.pc, ipad: now.ipad, phone: now.phone });
    }
    view = to;
  };
  /* From one picture to another in the middle of a move. */
  const mix = (a, b, t, from = .35, to = .6) => (t <= from ? a : t >= to ? b : [a, b, (t - from) / (to - from)]);
  const title = (big, small, start, end) => titles.push({ big, small, start, end });

  go(26, 'desk');
  title('One desk for all your screens', '', 1, each.length + 6);
  go(26, 'draw', (t) => ({ pen: [now.pen[0], now.pen[1], .03 - .026 * ease(t), 0] }));
  let start = each.length;
  const D = seen.draw;
  for (let i = 0; i < D.length;) {
    const [x, y, down] = D[i].pen, before = now.pen;
    const show = { pc: pic('draw', 'pc', i), ipad: pic('draw', 'device', i) };
    if (down) go(1, 'draw', () => ({ ...show, pen: [x, y, 0, 0] }), true);
    else if (i) go(4, 'draw', (t) => ({ ...show, pen: [before[0] + (x - before[0]) * ease(t), before[1] + (y - before[1]) * ease(t), .007 * Math.sin(Math.PI * Math.min(t, .8)), 0] }));
    i++;
  }
  go(22, 'draw', (t) => ({ pen: [now.pen[0] + .012 * t, now.pen[1] - .004 * t, .10 * ease(t), ease(t)] }));
  title('Draw on the iPad', 'It lands on your computer', start - 8, each.length - 2);
  start = each.length;
  const drawn = { pc: now.pc, ipad: now.ipad }, away = now.pen;
  go(26, 'second', (t) => ({ pc: mix(drawn.pc, pic('second', 'pc', 0), t), ipad: mix(drawn.ipad, pic('second', 'device', 0), t), pen: [away[0] + .5 * t, away[1], away[2] + .25 * t, 1] }));
  for (let i = 1; i <= last('second'); i++) go(1, 'second', () => ({ pc: pic('second', 'pc', i), ipad: pic('second', 'device', i), mouse: Math.max(0, ease(Math.min(1, (i - 12) / 46))) }), true);
  go(16, 'second', () => ({ pc: pic('second', 'pc', last('second')), ipad: pic('second', 'device', last('second')) }));
  title('Need more room?', 'Drag a window over to the iPad', start + 12, each.length - 2);
  start = each.length;
  go(40, 'phone', (t) => ({ mouse: 1 - ease(t), glow: [Math.max(0, Math.min(1, (t - .3) / .5)), 0], pc: t < .6 ? mix(pic('second', 'pc', last('second')), pic('jetson', 'pc', 0), t, .15, .4) : mix(pic('jetson', 'pc', 0), pic('phone', 'pc', 0), t, .78, .93) }));
  for (let i = 1; i <= last('phone'); i++) go(i > last('phone') - 8 ? 3 : 1, 'phone', () => ({ pc: pic('phone', 'pc', i), phone: pic('phone', 'device', i) }), true);
  go(12, 'phone');
  title('Your Android phone, in a window', 'Click it with your own mouse', start + 16, each.length - 2);
  start = each.length;
  go(38, 'jetson', (t) => ({ pc: mix(pic('phone', 'pc', last('phone')), pic('jetson', 'pc', 0), t), ipad: t < .7 ? now.ipad : mix(pic('second', 'device', last('second')), pic('jetson', 'device', 0), t, .7, .95) }));
  go(30, 'jetson');
  title('A Jetson without a monitor', 'Its desktop opens on the iPad', start + 20, each.length - 2);
  start = each.length;
  go(22, 'cable', (t) => ({ ipad: mix(pic('jetson', 'device', 0), pic('second', 'device', 0), t, .3, .7) }));
  go(18, 'cable', (t) => ({ glow: [0, t] }));
  go(6, 'cable', (t) => ({ pc: mix(pic('jetson', 'pc', 0), pic('jetson', 'pc', 1), t, 0, 1) }));
  for (let i = 2; i <= last('jetson'); i++) go(1, 'cable', () => ({ pc: pic('jetson', 'pc', i) }), true);
  go(20, 'cable');
  title('Or on the laptop', 'One USB-C cable, like a monitor', start + 12, each.length - 2);
  start = each.length;
  go(32, 'desk', () => ({ glow: [0, 0] }));
  go(28, 'desk', (t) => ({ glow: [t, t] }));
  title('Tsunagu-Pad', 'Ubuntu and Windows. No account, no cloud.', start + 18, each.length);

  const made = new Map();
  shots.forEach((s, k) => { for (const side of ['pc', 'ipad', 'phone']) {
    const file = path.join(reel, side, `${String(k + 1).padStart(4, '0')}.jpg`), what = s[side];
    if (typeof what === 'string') { fs.linkSync(what, file); continue; }
    const key = JSON.stringify(what);
    if (!made.has(key)) { run('-i', what[0], '-i', what[1], '-filter_complex', `blend=all_expr='A*${1 - what[2]}+B*${what[2]}'`, '-q:v', '2', file); made.set(key, file); } else fs.linkSync(made.get(key), file);
  } });
  fs.writeFileSync(path.join(reel, 'plan.json'), JSON.stringify({ size: SIZE, fps: FPS, frames: each.length, each, titles }));
  console.log(`${each.length} frames, ${(each.length / FPS).toFixed(1)} s`, titles.map((x) => `${x.start}-${x.end} ${x.big}`));
}

/* The rendered frames with their lines, as one animated picture. */
async function film() {
  const { frames, titles } = JSON.parse(fs.readFileSync(path.join(reel, 'plan.json')));
  const out = path.join(reel, 'done'), name = (n) => `${String(n).padStart(4, '0')}.png`, url = (n) => pathToFileURL(path.join(reel, 'render', name(n))).href, END = 12;
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out);
  /* Four browsers share the pictures. */
  const browsers = await Promise.all([1, 2, 3, 4].map(() => bukaPeramban()));
  let next = 1;
  try {
    await Promise.all(browsers.map(async (browser) => {
      const page = await browser.halaman(pathToFileURL(path.join(here, 'titles.html')).href);
      await size(page, ...SIZE);
      await page.sampai('document.readyState === "complete"');
      await page.nilai('document.fonts.ready.then(() => true)');
      for (let n; (n = next++) <= frames;) {
        const over = n > frames - END ? [url(1), (n - frames + END) / (END + 1)] : null;       // back to the first picture
        await page.nilai(`frame(${JSON.stringify({ n, picture: url(n), over, titles })})`);
        await shot(page, path.join(out, name(n)));
      }
    }));
  } finally {
    await Promise.all(browsers.map((browser) => browser.tutup()));
  }
  /* AV1 needs a tenth of the size of WebP or GIF here. A browser without it gets one picture. */
  const film = path.join(media, 'tour.avif'), still = path.join(out, name(titles.at(-1).start + 30));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(out, '%04d.png'), '-vf', 'crop=iw:trunc(ih/2)*2,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p10le',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', '-color_range', 'tv', '-c:v', 'libsvtav1', '-preset', '4', '-crf', process.env.CRF ?? '24', '-g', '300', film], { stdio: 'ignore' });
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', still, '-q:v', '3', '-pix_fmt', 'yuvj420p', path.join(media, 'tour.jpg')]);
  console.log(`${frames} frames, ${Math.round(fs.statSync(film).size / 1024)} kB`);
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

/* The panel in Quick Settings, open and at work, on a hidden desktop. */
async function withPanel(mode, act) {
  const UUID = 'tsunagu-pad@local';
  fs.cpSync(path.join(here, '..', '..', 'extension', UUID), buat('data', 'gnome-shell', 'extensions', UUID), { recursive: true });
  fs.writeFileSync(path.join(buat('tsunagupad'), 'panel.json'), JSON.stringify({ mode, autoStart: true, tinjau: true }));
  fs.writeFileSync(path.join(buat('bin'), 'tsunagupad'), `#!/bin/sh
case "$1" in
share) shift; LD_PRELOAD='${madeUpAddress()}' exec '${program}' share --test-source --encoder cpu --no-input --no-localsend --no-cable --port ${port} --web-dir '${web}' ;;
receive) shift; LD_PRELOAD='${madeUpAddress()}' exec '${program}' receive --no-airplay --no-localsend --no-cable --no-window --port ${port} --web-dir '${web}' ;;
esac
exec '${program}' "$@"
`, { mode: 0o755 });
  const gnome = await bukaGnome({ ukuran: '2400x2200', setelan: [['org.gnome.shell', 'enabled-extensions', `['${UUID}']`], ...DESK()] });
  const js = (code) => gnome.js(`const t = Main.extensionManager.lookup('${UUID}')?.stateObj?._indicator?.toggle; ${code}`);
  const until = async (code, ms = 40000) => { for (const end = Date.now() + ms; Date.now() < end; await tunggu(200)) if (js(`return ${code};`) === true) return true; return false; };
  try {
    need('panel is on', await until(`!!t && t._daemonKind === '${mode}' && t._qrRows.length > 100`));
    await desktop(gnome);
    gnome.js(DOUBLE);
    need('double scale', await until('Main.layoutManager.primaryMonitor.width === 1200', 8000));
    js(`Main.panel.statusArea.quickSettings.menu.open(false); t.menu.open(false); return 1;`);
    need('menu open', await until('t.menu.isOpen && t._qr.width > 60'));
    await tunggu(1500);
    /* The hidden desktop has no name for its monitor and no Bluetooth. The code opens the project
     * page, and there is no access key to read. */
    const { rows } = JSON.parse(execFileSync(program, ['qr', 'https://github.com/khaichi11/tsunagupad'], { encoding: 'utf8' }));
    js(`t._ipadSupported = true; t._sync(); t._monitorMenu.nilai.text = 'Built-in display'; t._qrRows = '${rows}'; t._qr.setRows(t._qrRows);
      const each = (a) => { if (a.text?.includes('#k=')) a.text = a.text.replace(/:\\d+\\/#k=\\S+/, ':8765/#k=••••••••'); a.get_children().forEach(each); }; each(t.menu.actor); return 1;`);
    await tunggu(300);
    /* Takes the picture, of all of Quick Settings or of one part; where() gives the place of
     * anything in it. */
    const take = async (file, part = '') => {
      const [x, y, w, h] = js(`const b = ${part || 'Main.panel.statusArea.quickSettings.menu.box'}, [x, y] = b.get_transformed_position(); return [x, y, b.width, b.height].map(Math.round);`);
      const box = part ? [x, y, w, h] : [x - 14, y - 8, w + 28, h + 22];
      await desktopShot(gnome, file, box);
      return { width: box[2], height: box[3], where: (part) => js(`const a = ${part}, [x, y] = a.get_transformed_position(); return [x - ${box[0]}, y - ${box[1]}, a.width, a.height].map(Math.round);`) };
    };
    await act({ js, take });
  } finally {
    js('t._stopDaemon(); return 1;');
    await tunggu(500);
    await gnome.tutup();
  }
}

const panel = () => withPanel('share', async ({ js, take }) => {
  console.log(js(`const all = (a) => [a.visible && a.text ? a.text : '', ...a.get_children().filter((c) => c.visible).flatMap(all)]; return all(t.menu.actor).filter(Boolean);`));
  const { width, height } = await take(path.join(work, 'panel.png'));
  console.log(JSON.stringify({ width, height }));
  await card('panel.png', path.join(work, 'panel.png'), 436, 660, 'height:614px;clip-path:inset(8px 13px 13px 13px round 33px)');
});

/* The same panel with a number beside every button, for SETUP.md: on the left while it waits;
 * on the right with an iPad connected, and the page behind More below that. */
async function buttons() {
  const row = (item) => `t.${item}.get_parent() ? t.${item} : t.${item}.actor`, MENU = 't.menu.box', all = {};
  const mark = (name, marks, { width, height, where }) => { all[name] = { width, height, marks: marks.map(([n, edge, part]) => { const [x, y, w, h] = where(part); return [n, edge, y + h / 2, x + w]; }) }; };
  const file = (name) => path.join(work, `${name}.png`);
  await withPanel('share', async ({ take }) => {
    mark('share', [[1, 'left', 't'], [2, 'beside', 't'], [3, 'left', 't._modeControl'], [4, 'right', 't._modeControl'], [5, 'left', 't._qrButton'], [6, 'right', 't._sendButton'],
      [7, 'left', row('_monitorMenu')], [8, 'left', row('_kualitasMenu')], [9, 'left', row('_hotspotSwitch')], [10, 'left', row('_lainMenu')]], await take(file('share')));
  });
  await withPanel('receive', async ({ js, take }) => {
    js("t._sumber.airplay = {nama: 'iPad', lewat: 'wifi', tampil: true}; t._sync(); return 1;");
    await tunggu(800);
    mark('ipad', [[11, 'left', 't._ipadItem'], [12, 'left', row('_kodeMenu')]], await take(file('ipad'), MENU));
    js('t._buka(t._lainMenu); return 1;');
    await tunggu(800);
    const more = (n) => `t._lainMenu.menu._getMenuItems().filter((i) => i.visible).at(${n})`;
    mark('more', [[13, 'left', more(0)], [14, 'left', more(1)], [15, 'left', more(2)], [16, 'left', more(-3)], [17, 'left', more(-2)], [18, 'left', more(-1)]], await take(file('more'), MENU));
  });
  const browser = await bukaPeramban();
  try {
    const page = await browser.halaman('about:blank'), GAP = 44, { share, ipad, more } = all;
    const right = GAP + share.width + 2 * GAP, high = Math.max(share.height, 9 + ipad.height + 16 + more.height + 15);
    const html = [['share', GAP, 0, 14], ['ipad', right, 9, 0], ['more', right, high - 15 - more.height, 0]].map(([name, x, y, edge]) => {
      const p = all[name], place = { left: edge - GAP, right: p.width - edge + 6 };
      return `<img class="${name}" src="data:image/png;base64,${fs.readFileSync(file(name)).toString('base64')}" style="left:${x}px;top:${y}px;width:${p.width}px">` +
        p.marks.map(([n, at, middle, end]) => `<b style="left:${x + (place[at] ?? end + 10)}px;top:${y + middle - 15}px">${n}</b>`).join('');
    }).join('');
    await size(page, right + ipad.width + 8, high, 2);
    await page.kirim('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    await page.nilai(`document.documentElement.innerHTML = ${JSON.stringify(`<style>body{margin:0}img{position:absolute;clip-path:inset(0 round 26px)}.share{clip-path:inset(9px 15px 15px 15px round 38px)}b{position:absolute;width:30px;height:30px;border-radius:15px;background:#12907e;color:#fff;font:600 16px/30px Inter,sans-serif;text-align:center}</style>${html}`)}; true`);
    await tunggu(500);
    await shot(page, path.join(media, 'buttons.png'));
    console.log(JSON.stringify(Object.fromEntries(Object.entries(all).map(([n, p]) => [n, [p.width, p.height]]))), high);
  } finally {
    await browser.tutup();
  }
}

/* The menu on the iPad, opened with the small bar at the top of its screen. */
async function ipadMenu() {
  const gnome = await laptop(), browser = await bukaPeramban();
  let share = null;
  try {
    chrome(gnome, 'board', board(true));
    await place(gnome, 'Whiteboard', 110, 84, 980, 620);
    share = jalankan(program, ['share', '--pen', 'mouse', '--no-localsend'], { ...gnome.env, WAYLAND_DISPLAY: '' });
    need('sharing', await share.sampai((k) => k.event === 'ready'));
    const ipad = await ipadPage(browser);
    await size(ipad, 1180, 820, 2);
    await ipad.nilai(`document.getElementById('handle').click(); true`);
    await tunggu(900);
    await shot(ipad, path.join(media, 'ipad-menu.png'), { clip: { x: 0, y: 0, width: 1180, height: 330, scale: 1 } });
    console.log(await ipad.nilai(`document.getElementById('toolbar').innerText`));
  } finally {
    await share?.berhenti();
    await browser.tutup();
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
    const sent = { 'whiteboard.png': fs.readFileSync(path.join(acts, 'draw', fs.readdirSync(path.join(acts, 'draw')).filter((f) => f.startsWith('device')).sort().at(-1))), 'shopping list.txt': Buffer.from('Milk\nRice\nUSB-C cable, 2 m\n'),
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
    await shot(page, path.join(work, 'files.png'));
    await card('files.png', path.join(work, 'files.png'), 890, 560, 'width:806px;border-radius:13px');
  } finally {
    await receive.berhenti();
  }
}

const job = { wallpapers, draw, second, phone, jetson, 'jetson-desktop': jetsonDesktop, plan, film, panel, buttons, 'ipad-menu': ipadMenu, files }[process.argv[2]];
if (!job) { console.error('What? wallpapers, draw, second, phone, jetson, plan, film, panel, buttons, ipad-menu, or files'); process.exit(2); }
try { await job(); } finally {
  fs.rmSync(work, { recursive: true, force: true });
  await bersihkan();
}
process.exit(0);
