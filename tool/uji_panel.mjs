#!/usr/bin/env node
/* Uji panel GNOME di gnome-shell sungguhan tanpa layar (headless), terpisah dari sesi
 * pengguna: menyala, menampilkan QR, menanyakan izin HP baru, memberi tahu berkas yang
 * datang, berpindah mode, dan pulih sesudah layar terkunci.
 *
 *   dbus-run-session -- node tool/uji_panel.mjs PROGRAM
 * SPDX-License-Identifier: MIT
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bersihkan, port, rumah, web } from './daemon.mjs';
import { hpJaringan, kirimBerkas } from './hp_tiruan.mjs';
import { harap, lulus, tunggu } from './peramban.mjs';

const program = path.resolve(process.argv[2]);
const UUID = 'tsunagu-pad@local';
const sini = path.dirname(fileURLToPath(import.meta.url));
const buat = (...p) => { const d = path.join(rumah, ...p); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
fs.cpSync(path.join(sini, '..', 'extension', UUID), buat('data', 'gnome-shell', 'extensions', UUID), { recursive: true });

/* Seperti Jetson yang baru dinyalakan: panelnya sudah diatur untuk berbagi layar. */
const panel = path.join(buat('tsunagupad'), 'panel.json');
fs.writeFileSync(panel, JSON.stringify({ mode: 'share', autoStart: true }));

/* Panel menjalankan "tsunagupad" dari PATH; di sini diarahkan ke hasil build, dengan port
 * sendiri dan tanpa menyentuh AirPlay, USB, atau layar. */
fs.writeFileSync(path.join(buat('bin'), 'tsunagupad'), `#!/bin/sh
echo "$@" >>'${rumah}/argumen'
case "$1" in
receive) exec '${program}' "$@" --port ${port} --web-dir '${web}' --no-airplay --no-cable --no-window --no-localsend ;;
share) exec '${program}' share --test-source --encoder cpu --no-input --no-localsend --port ${port} --web-dir '${web}' ;;
esac
exec '${program}' "$@"
`, { mode: 0o755 });
const env = {
  ...process.env, HOME: rumah, XDG_CONFIG_HOME: rumah, XDG_DATA_HOME: buat('data'), XDG_CACHE_HOME: buat('cache'),
  XDG_STATE_HOME: buat('state'), XDG_RUNTIME_DIR: buat('jalan'), GSETTINGS_BACKEND: 'keyfile', XDG_SESSION_TYPE: 'wayland',
  XDG_CURRENT_DESKTOP: 'GNOME', PATH: `${rumah}/bin:${process.env.PATH}`, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8',
};
/* Bus sistem kosong, supaya sesi login pengguna (GDM, logind) tidak ikut tersentuh. */
const bus = spawnSync('dbus-daemon', ['--session', '--fork', '--print-address=1', '--print-pid=1', '--nosyslog'], { encoding: 'utf8' });
const [alamatBus, pidBus] = bus.stdout.trim().split('\n');
env.DBUS_SYSTEM_BUS_ADDRESS = alamatBus;
for (const k of ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'GNOME_SETUP_DISPLAY']) delete env[k];
for (const [skema, kunci, nilai] of [['org.gnome.shell', 'enabled-extensions', `['${UUID}']`],
  ['org.gnome.shell', 'welcome-dialog-last-shown-version', "'99'"], ['org.gnome.desktop.session', 'idle-delay', '0']])
  spawnSync('gsettings', ['set', skema, kunci, nilai], { env, stdio: 'inherit' });

const log = path.join(rumah, 'shell.log');
const shell = spawn('gnome-shell', ['--headless', '--virtual-monitor', '1280x800', '--no-x11', '--unsafe-mode'],
  { env, stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')] });
shell.on('error', (e) => { console.error(e.message); });

/* Menjalankan JavaScript di dalam gnome-shell. */
function js(kode) {
  const r = spawnSync('gdbus', ['call', '--session', '--dest', 'org.gnome.Shell', '--object-path', '/org/gnome/Shell',
    '--method', 'org.gnome.Shell.Eval', `(() => { const t = Main.extensionManager.lookup('${UUID}')?.stateObj?._indicator?.toggle; ${kode} })()`],
  { env, encoding: 'utf8' });
  const m = r.stdout.match(/^\((true|false), (['"])([\s\S]*)\2\)\n$/);
  if (!m) return undefined;
  const teks = m[3].replace(/\\(.)/g, '$1');
  if (m[1] === 'false') return `galat: ${teks}`;
  return teks === '' ? undefined : JSON.parse(teks);
}
async function sampai(kode, ms = 12000) {
  for (const batas = Date.now() + ms; Date.now() < batas; await tunggu(150)) if (js(`return ${kode};`) === true) return true;
  return false;
}
const klikDialog = (label) => js(`const cari = (a) => a.label === ${JSON.stringify(label)} ? a : a.get_children().map(cari).find(Boolean);
  const b = cari(t._dialog.dialogLayout ?? t._dialog); b.emit('clicked', 1); return b.label;`);
/* Judul pemberitahuan yang sedang tampil atau tersimpan. */
const kabar = `Main.messageTray.getSources().flatMap((s) => s.notifications).map((n) => n.title + '|' + (n.body ?? n.bannerBodyText ?? ''))`;

let hp = null;
try {
  harap('extension menyala tanpa galat', await sampai(`Main.extensionManager.lookup('${UUID}')?.state === 1 && !!t`, 40000),
    js(`return Main.extensionManager.lookup('${UUID}')?.error ?? '';`) || fs.readFileSync(log, 'utf8').slice(-600));

  /* ---------- siap sejak login ---------- */
  harap('berbagi layar menyala sendiri sesudah login', await sampai(`t._daemonKind === 'share' && t.subtitle === 'Menunggu iPad…'`), js('return [t._daemonKind, t.subtitle];'));
  harap('sakelarnya ada di kedua mode', js('return t._autoSwitch.visible && t._autoSwitch.state;') === true);
  js('t._stopDaemon();');
  await sampai('!t.checked');

  /* ---------- HP/iPad ke Ubuntu ---------- */
  js(`t._setMode('receive'); t.emit('clicked', 1);`);
  harap('siap menerima, QR tampil', await sampai(`t._daemonKind === 'receive' && t._qrRows.length > 100 && t._infoItem.visible`), js('return [t.subtitle, t._urls];'));
  harap('keterangan di tombol', js('return t.subtitle;') === 'Menunggu HP atau iPad…', js('return t.subtitle;'));
  js('t.menu.open(false);');
  harap('menu terbuka utuh', await sampai('t.menu.isOpen && t._qr.width > 60 && t._autoSwitch.visible && !t._qualityItem.visible'),
    js('return [t._qr.width, t.menu.actor.width, t.menu.actor.height];'));
  const url = js('return t._urls;');
  js(`t._nextAddress();`);
  harap('klik QR = alamat berikutnya', url.length < 2 || await sampai('t._qrIndex === 1 && t._qrRows.length > 100'));
  js('t.menu.close(false);');

  hp = await hpJaringan();
  harap('HP baru ditanyakan dulu', await sampai('!!t._dialog && t._dialog.state === 0'), js('return !!t._dialog;'));
  harap('tidak masuk sebelum diizinkan', !hp.pesan.some((m) => m.isi.type === 'welcome'));
  harap('tombol Izinkan', klikDialog('Izinkan') === 'Izinkan');
  harap('HP masuk sesudah diizinkan', await hp.sampai((m) => m.isi.type === 'welcome', 6000), hp.kodeTutup);
  hp.info(false);
  harap('nama HP di tombol', await sampai(`t.subtitle === 'HP Uji tersambung'`), js('return t.subtitle;'));

  /* ---------- berkas dan papan klip ---------- */
  const isi = randomBytes(300000);
  await kirimBerkas(hp, 3, 'foto <1>.jpg', isi);
  await kirimBerkas(hp, 4, 'foto & dua.jpg', isi);
  harap('berkas beruntun jadi satu pemberitahuan', await sampai(`${kabar}.some((x) => x.startsWith('2 berkas diterima dari HP Uji|'))`), js(`return ${kabar};`));
  js(`for (const nama of ['satu.pdf', 'dua.pdf', 'tiga.pdf']) t._onLine(t._daemon, 'receive', JSON.stringify({event: 'berkas', state: 'terkirim', nama}));`);
  harap('berkas terkirim juga satu pemberitahuan', await sampai(`${kabar}.some((x) => x === '3 berkas terkirim|tiga.pdf dan 2 lainnya')`), js(`return ${kabar};`));
  hp.kirim('C', 'teks dari HP ✓');
  harap('teks dari HP masuk papan klip', await sampai(`(() => { const {St} = imports.gi; St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (c, x) => { t._uji = x; });
    return t._uji === 'teks dari HP ✓'; })()`), js('return String(t._uji);'));
  spawnSync('gdbus', ['emit', '--session', '--object-path', '/io/github/khaichi11/Tsunagupad', '--signal',
    'io.github.khaichi11.Tsunagupad.Perangkat.MintaKiriman', 'uji', 'iPad Uji', '3 berkas, 12 MB'], { env });
  harap('kiriman LocalSend ditanyakan', await sampai('!!t._dialog && t._dialog.state === 0'));
  harap('bisa ditolak', klikDialog('Tolak') === 'Tolak' && await sampai('!t._dialog'));

  /* ---------- Jetson lewat kabel ---------- */
  const jetson = (state) => js(`t._onLine(t._daemon, 'receive', JSON.stringify({event: 'jetson', state: '${state}'}));
    return [t.subtitle, t._windowItem.visible, t._windowItem.label.text];`);
  hp.tutup();
  await sampai(`t.subtitle === 'Menunggu HP atau iPad…'`);
  harap('Jetson tampil', jetson('tampil')?.[0] === 'Layar Jetson');
  const tertutup = jetson('ditutup');
  harap('jendela Jetson bisa dibuka lagi', tertutup?.[1] && tertutup[2] === 'Tampilkan layar Jetson', tertutup);
  harap('Jetson dicabut', jetson('dicabut')?.[1] === false);

  /* ---------- kendali iPad ---------- */
  const kendali = (bisa) => js(`t._ipadSupported = ${bisa}; t._sync(); return t._ipadItem.visible;`);
  harap('Kendalikan iPad hanya bila Bluetooth-nya bisa', kendali(true) === true && kendali(false) === false);

  /* ---------- layar terkunci ---------- */
  js(`Main.extensionManager.disableExtension('${UUID}');`);
  await tunggu(1500);
  harap('mati selama terkunci', hp.kodeTutup !== 0, hp.kodeTutup);
  js(`Main.extensionManager.enableExtension('${UUID}');`);
  harap('menyala lagi sesudah dibuka', await sampai(`t?._daemonKind === 'receive' && t._qrRows.length > 100`, 15000));
  hp = await hpJaringan();
  harap('HP yang sudah diizinkan tidak ditanyakan lagi', await hp.sampai((m) => m.isi.type === 'welcome', 5000) && !js('return !!t._dialog;'));
  hp.tutup();

  /* ---------- Ubuntu ke iPad ---------- */
  js(`t._setMode('share');`);
  kendali(true);
  harap('pindah mode', await sampai(`t._daemonKind === 'share' && t._qrRows.length > 100 && t.subtitle === 'Menunggu iPad…'`), js('return [t._daemonKind, t.subtitle];'));
  harap('kendali iPad tidak ada saat berbagi', js('return t._ipadItem.visible;') === false);
  js('t._stopDaemon();');
  harap('berhenti', await sampai('!t.checked && !t._infoItem.visible'));
  js(`Main.extensionManager.disableExtension('${UUID}');`);
  await tunggu(500);
  js(`Main.extensionManager.enableExtension('${UUID}');`);
  await tunggu(2000);
  harap('yang sudah dimatikan tidak menyala lagi sesudah kunci dibuka', js('return !t._daemon && !t._starting && t._config.autoStart;') === true);
  const baris = fs.readFileSync(log, 'utf8').split('\n');
  /* Jejak panggilan ditulis sesudah pesannya. Di GNOME 46 pipa keluaran program selalu
   * memunculkan peringatan nama pustaka lama dari GJS sendiri; itu bukan galat. */
  let pesan = '';
  const galat = baris.flatMap((b, i) => {
    if (/\*\*:|JS ERROR|-Message:/.test(b)) pesan = b;
    return /JS ERROR|tsunagu|TypeError|ReferenceError/i.test(b) && !pesan.includes('platform-specific library') ? [i] : [];
  });
  harap('tidak ada galat JavaScript', galat.length === 0);
  if (galat.length) console.log(baris.slice(Math.max(0, galat[0] - 12), galat[0] + 12).join('\n'));
  harap('argumen program', fs.readFileSync(path.join(rumah, 'argumen'), 'utf8').includes('receive --name Tsunagu-Pad Ubuntu'));
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  shell.kill();
  await tunggu(800);
  process.kill(Number(pidBus));
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
