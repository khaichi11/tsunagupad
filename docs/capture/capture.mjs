#!/usr/bin/env node
/* Makes the pictures in the README from the real program, on a hidden GNOME desktop of its
 * own, so nothing from your screen, network, or home folder ends up in them.
 *
 *   make
 *   run() { dbus-run-session -- node docs/capture/capture.mjs "$@"; }
 *   run draw; run second; run jetson       # acts of the animation, kept in build/capture
 *   ADB="adb -s emulator-5554" run phone FOLDER_WITH_APK      # another act, and phone.png
 *   run film                               # puts the acts together: tour.gif
 *   run panel; run files                   # the other pictures
 *
 * Needs gnome-shell, GNOME Text Editor, Chrome, ffmpeg, and gcc. The devices are drawn by
 * scene.html; the screens inside them are captures. The iPad is Chrome with the size of an
 * iPad's screen, the phone is an emulator, and the Jetson is a second hidden desktop.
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
const DESK = [['org.gnome.desktop.background', 'picture-options', 'none'], ['org.gnome.desktop.background', 'primary-color', '#2f5d62'],
  ['org.gnome.desktop.background', 'picture-uri', "''"], ['org.gnome.desktop.notifications', 'show-banners', 'false'],
  ['org.gnome.desktop.interface', 'enable-hot-corners', 'false'],       // the mouse starts in that corner
  ['org.gnome.TextEditor', 'restore-session', 'false'], ['org.gnome.TextEditor', 'show-line-numbers', 'true']];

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
  const gnome = await bukaGnome({ ukuran: '2400x1500', pipewire: true, setelan: DESK });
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
async function ipadPage(browser) {
  izinkan(sidik, hex(rahasia));
  const page = await browser.halaman(`http://${address}:${port}/#k=${kode()}`,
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
      await tunggu(170);
      await a.add({ pen: [x / 1180, y / 820, down] }, (f) => desktopShot(gnome, f), (f) => shot(ipad, f));
    };
    const lines = strokes().map((s) => s.map(at));
    await frame(lines[0][0], false);
    for (const [i, s] of lines.entries()) {
      await pen('mousePressed', s[0]);
      for (let k = 1; k < s.length; k++) {
        await pen('mouseMoved', s[k]);
        await tunggu(8);
        if (k % 9 === 0) await frame(s[k], true);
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
    for (let i = 1; i <= 7; i++) { mouse(gnome, from[0] - 120 * (1 - ease(i / 7)), from[1] + 200 * (1 - ease(i / 7))); await frame(); }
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
    for (let i = 1; i <= 34; i++) {
      const t = ease(i / 34);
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
    bukaSetelan();
    await tunggu(3000);
    const title = 'Android phone';        // instead of the name of the emulator
    await page.nilai(`document.title = '${title}'; Object.defineProperty(document, 'title', { set() {} }); true`);
    const [wx, wy, ww, wh] = await place(gnome, title, 440, 44, 340, 690);
    await tunggu(1500);
    await shot(page, path.join(media, 'phone.png'));

    sh('am start -W -a android.settings.DISPLAY_SETTINGS');
    const row = need('Dark theme', await sampai(() => unsur(/content-desc="Dark theme"/), 15000));
    await tunggu(1500);
    /* Where that switch is on the laptop: in the picture, in the page, in the window. */
    const [cx, cy, cw, ch, iw, ih] = JSON.parse(await page.nilai(`(() => { const r = layar.getBoundingClientRect(), k = Math.min(r.width / layar.width, r.height / layar.height), w = layar.width * k, h = layar.height * k;
      return JSON.stringify([r.x + (r.width - w) / 2, r.y + (r.height - h) / 2, w, h, innerWidth, innerHeight]); })()`));
    const at = [wx + (ww - iw) / 2 + cx + cw * row.x, wy + wh - ih + cy + ch * row.y];
    console.log('window', [wx, wy, ww, wh], 'page', [cx, cy, cw, ch, iw, ih], 'click', at);
    const frame = async (more = {}, ms = 200) => { await tunggu(ms); await a.add(more, (f) => desktopShot(gnome, f), (f) => fs.writeFileSync(f, Buffer.from(tangkapLayar(), 'base64'))); };
    const from = [at[0] + 250, at[1] + 90];
    mouse(gnome, ...from);
    await frame({}, 500);
    for (let i = 1; i <= 12; i++) { mouse(gnome, ...[0, 1].map((k) => from[k] + (at[k] - from[k]) * ease(i / 12))); await frame({}, 60); }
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
  const gnome = await bukaGnome({ ukuran: '1280x800', pipewire: true, setelan: DESK.map((x) => (x[1] === 'primary-color' ? [...x.slice(0, 2), '#3d4a5c'] : x)) });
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
    console.log(`JETSON ${port}`);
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
    for (let i = 0; i < 300 && !/JETSON \d+/.test(said); i++) await tunggu(200);
    const other = need('the Jetson is on', said.match(/JETSON (\d+)/)?.[1]);
    receive = jalankan(program, ['receive', '--no-airplay', '--no-localsend'], { ...gnome.env, WAYLAND_DISPLAY: gnome.wayland(),
      TSUNAGUPAD_BROWSER_ARGS: `--ozone-platform=wayland --remote-debugging-port=${portJendela}`, TSUNAGUPAD_UJI_JETSON: `127.0.0.1:${other}`, TSUNAGUPAD_UJI_JETSON_KABEL: cable });
    need('ready', await receive.sampai((k) => k.event === 'ready'));
    const frame = async (more = {}, ms = 120) => { await tunggu(ms); await a.add(more, (f) => desktopShot(gnome, f)); };
    mouse(gnome, 1020, 640);
    for (let i = 0; i <= 8; i++) await frame({ away: Math.round(70 * (1 - ease(i / 8))) });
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

/* The acts one after the other; the next device slides in. */
async function film() {
  const browser = await bukaPeramban(), out = path.join(work, 'film');
  fs.mkdirSync(out);
  try {
    const scene = await browser.halaman(pathToFileURL(path.join(here, 'scene.html')).href);
    await size(scene, 1200, 600);
    await scene.sampai('document.readyState === "complete"');
    await scene.nilai('document.fonts.ready.then(() => true)');
    let n = 0, before = null;
    const put = async (f, times = 1) => {
      await scene.nilai(`frame(${JSON.stringify(f)})`);
      const file = path.join(out, `${String(n++).padStart(4, '0')}.png`);
      await shot(scene, file);
      for (let i = 1; i < times; i++) fs.copyFileSync(file, path.join(out, `${String(n++).padStart(4, '0')}.png`));
    };
    for (const name of ['draw', 'second', 'phone', 'jetson']) {
      const dir = path.join(acts, name), { frames, ...head } = JSON.parse(fs.readFileSync(path.join(dir, 'act.json')));
      const full = (f) => ({ pcName: 'Your computer <span>Ubuntu or Windows</span>', ...head, ...f, pc: pathToFileURL(path.join(dir, f.pc)).href, pcPart: f.stage,
        screen: f.screen && pathToFileURL(path.join(dir, f.screen)).href });
      const start = n;
      if (before !== head.device) for (let i = 1; i <= 7; i++) await put({ ...full(frames[0]), pen: null, ring: null, dx: Math.round(440 * (1 - i / 7) ** 3) });
      await put(full(frames[0]), 9);          // time to read the line at the top
      for (const f of frames.slice(1, -1)) await put(full(f));
      await put({ ...full(frames.at(-1)), pen: name === 'draw' ? null : undefined }, 20);
      before = head.device;
      console.log(`${name}: frames ${start} to ${n - 1}`);
    }
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '15', '-i', path.join(out, '%04d.png'),
      '-vf', 'split[a][b];[a]palettegen=max_colors=160:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', '-loop', '0', path.join(media, 'tour.gif')], { stdio: 'inherit' });
    console.log(`${n} frames, ${(n / 15).toFixed(1)} s, ${Math.round(fs.statSync(path.join(media, 'tour.gif')).size / 1024)} kB`);
    if (process.env.KEEP) { fs.rmSync(path.join(acts, 'film'), { recursive: true, force: true }); fs.cpSync(out, path.join(acts, 'film'), { recursive: true }); }
  } finally {
    await browser.tutup();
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
  const gnome = await bukaGnome({ ukuran: '2400x2000', setelan: [['org.gnome.shell', 'enabled-extensions', `['${UUID}']`], ...DESK] });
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
    /* A code that opens the project page, and no access key to read. */
    const { rows } = JSON.parse(execFileSync(program, ['qr', 'https://github.com/khaichi11/tsunagupad'], { encoding: 'utf8' }));
    js(`t._qrRows = '${rows}'; t._qr.setRows(t._qrRows);
      const each = (a) => { if (a.text?.includes('#k=')) a.text = a.text.replace(/#k=\\S+/, '#k=••••••••'); a.get_children().forEach(each); }; each(t.menu.actor); return 1;`);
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
    const sent = { 'whiteboard.png': fs.readFileSync(path.join(acts, 'draw', 'device-044.png')), 'shopping list.txt': Buffer.from('Milk\nRice\nUSB-C cable, 2 m\n'),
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

const job = { draw, second, phone, jetson, 'jetson-desktop': jetsonDesktop, film, panel, files }[process.argv[2]];
if (!job) { console.error('What? draw, second, phone, jetson, film, panel, or files'); process.exit(2); }
try { await job(); } finally {
  fs.rmSync(work, { recursive: true, force: true });
  await bersihkan();
}
process.exit(0);
