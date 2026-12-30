#!/usr/bin/env node
/* Uji panel GNOME di gnome-shell sungguhan tanpa layar (headless), terpisah dari sesi
 * pengguna: menyala, menampilkan QR yang selalu terlihat utuh, menanyakan izin HP baru,
 * memberi tahu berkas yang datang, berpindah mode, dan pulih sesudah layar terkunci atau
 * versi baru dipasang.
 *
 *   dbus-run-session -- node tool/uji_panel.mjs PROGRAM [LEBARxTINGGI]
 * SPDX-License-Identifier: MIT
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bersihkan, izinkan, kode, lingkungan, port, portJendela, rumah, web } from './daemon.mjs';
import { buat, bukaGnome } from './desktop.mjs';
import { hex, hpJaringan, kirimBerkas, perangkatBaru, rahasia, sidik } from './hp_tiruan.mjs';
import { bukaPeramban, halamanTerbuka, harap, lulus, tunggu } from './peramban.mjs';

const program = path.resolve(process.argv[2]);
const UUID = 'tsunagu-pad@local';
const sini = path.dirname(fileURLToPath(import.meta.url));
const terpasang = buat('data', 'gnome-shell', 'extensions', UUID);
fs.cpSync(path.join(sini, '..', 'extension', UUID), terpasang, { recursive: true });

/* Seperti Jetson yang baru dinyalakan: panelnya sudah diatur untuk berbagi layar. */
const panel = path.join(buat('tsunagupad'), 'panel.json');
fs.writeFileSync(panel, JSON.stringify({ mode: 'share', autoStart: true }));

/* Panel menjalankan "tsunagupad" dari PATH; di sini diarahkan ke hasil build, dengan port
 * sendiri dan tanpa menyentuh AirPlay, USB, atau layar. Satu baris yang bukan UTF-8, mis. dari
 * catatan GStreamer, atau kejadian yang gagal ditangani tidak boleh membuat panel berhenti
 * mendengarkan. Berkas "berganti": programnya sekali keluar dengan kode 3, seperti saat
 * monitornya dicabut. */
fs.writeFileSync(path.join(buat('bin'), 'tsunagupad'), `#!/bin/sh
echo "$@" >>'${rumah}/argumen'
case "$1" in
receive) printf '\\377 baris yang bukan UTF-8\\n{"event":"warning"}\\n'; exec '${program}' "$@" --port ${port} --web-dir '${web}' --no-airplay --no-cable --no-window --no-localsend ;;
share) if [ -e '${rumah}/berganti' ]; then rm '${rumah}/berganti'; sleep 1; exit 3; fi
  exec '${program}' share --test-source --encoder cpu --no-input --no-localsend --port ${port} --web-dir '${web}' ;;
esac
exec '${program}' "$@"
`, { mode: 0o755 });
/* Jendela peninjau dibuka sungguhan di desktop ini, dan isinya digerakkan dari uji. */
process.env.TSUNAGUPAD_BROWSER = lingkungan.TSUNAGUPAD_BROWSER;
process.env.TSUNAGUPAD_BROWSER_ARGS = lingkungan.TSUNAGUPAD_BROWSER_ARGS.replace('--headless=new ', '--ozone-platform=wayland ');
const gnome = await bukaGnome({ ukuran: process.argv[3], setelan: [['org.gnome.shell', 'enabled-extensions', `['${UUID}']`]] });
const { env } = gnome;

/* t: tombol Tsunagu-Pad di Pengaturan Cepat. */
const js = (kode) => gnome.js(`const t = Main.extensionManager.lookup('${UUID}')?.stateObj?._indicator?.toggle; ${kode}`);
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
    js(`return Main.extensionManager.lookup('${UUID}')?.error ?? '';`) || gnome.log().slice(-600));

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
  harap('menu terbuka utuh', await sampai('t.menu.isOpen && t._qr.width > 60 && t._autoSwitch.visible && !t._kualitasMenu.visible'),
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
  harap('nama HP dan jalurnya di tombol', await sampai(`t.subtitle === 'HP Uji · komputer ini'`), js('return t.subtitle;'));

  /* Dua perangkat bertanya bersamaan: yang kedua ditanyakan sesudah yang pertama dijawab. */
  const asing = [await hpJaringan(undefined, 0, perangkatBaru()), await hpJaringan(undefined, 0, perangkatBaru())];
  const ditanya = [];
  for (let i = 0; i < 2; i++) {
    ditanya.push(await sampai('!!t._dialog && t._dialog.state === 0') && klikDialog(i ? 'Izinkan' : 'Tolak'));
    await sampai(i ? '!t._dialog' : 't._tanya.length === 1 && t._dialog?.state === 0');
  }
  harap('dua perangkat baru ditanyakan bergantian', ditanya.join() === 'Tolak,Izinkan' && js('return t._tanya.length;') === 0, ditanya);
  harap('jawabannya untuk perangkat yang benar', await asing[1].sampai((m) => m.isi.type === 'welcome', 6000) && !asing[0].pesan.some((m) => m.isi.type === 'welcome'),
    asing.map((a) => a.pesan.map((m) => m.isi.type)));
  asing.forEach((a) => a.tutup());

  /* Yang bertanya pergi sebelum dijawab: yang antre dilupakan, yang tampil menutup sendiri. */
  const pergi = [];
  for (let i = 0; i < 3; i++) {
    const milik = perangkatBaru();
    pergi.push([await hpJaringan(undefined, 0, milik), milik.sidik]);
    await sampai(`t._tanya.length === ${i + 1}`);
  }
  const antre = () => js('return t._tanya.map((x) => x.id);');
  const semula = antre();
  await sampai('t._dialog?.state === 0');
  pergi[1][0].tutup();
  await sampai('t._tanya.length === 2');
  const tetap = js('return t._dialog?.state;') === 0 && antre()[0] === pergi[0][1];
  js('t._ujiDialog = t._dialog;');
  pergi[0][0].tutup();
  const berganti = await sampai('t._tanya.length === 1 && t._dialog && t._dialog !== t._ujiDialog && t._dialog.state === 0') && antre()[0] === pergi[2][1];
  /* Selagi menu aplikasi lain memegang mouse (X11), kotaknya belum bisa tampil: dicoba lagi. */
  js(`const P = Object.getPrototypeOf(Object.getPrototypeOf(t._dialog)), asli = P.open; t._ujiCoba = 0;
    P.open = function () { if (++t._ujiCoba < 3) return false; P.open = asli; return asli.call(this); };`);
  pergi[2][0].tutup();
  harap('kotaknya menutup sendiri saat yang bertanya pergi', semula.length === 3 && tetap && berganti && await sampai('!t._dialog && !t._tanya.length'),
    [semula.length, tetap, berganti, antre()]);
  const tertunda = await hpJaringan(undefined, 0, perangkatBaru());
  harap('kotak yang belum bisa tampil dicoba lagi', await sampai('t._dialog?.state === 0') && js('return t._ujiCoba;') === 3, js('return t._ujiCoba;'));
  tertunda.tutup();
  await sampai('!t._dialog');
  hp.tutup();
  await sampai(`t.subtitle === 'Menunggu HP atau iPad…'`);
  hp = await hpJaringan();
  await hp.sampai((m) => m.isi.type === 'welcome', 6000);
  hp.info(false);
  await sampai(`t.subtitle === 'HP Uji · komputer ini'`);

  /* ---------- penanda kabel USB-C atau tanpa kabel ---------- */
  const penanda = () => js(`return t._baris.filter((b) => b.actor.mapped && t._perangkatItem.visible).map((b) =>
    [b._nama.text, b._ket.text, b._jalurNama.text, !!b._jalurIkon.gicon && b._jalurIkon.width > 0]);`);
  const kabarHp = (kode) => js(`${kode.map((k) => `t._onLine(t._daemon, t._daemonKind, ${JSON.stringify(typeof k === 'string' ? k : JSON.stringify(k))});`).join('')} return t.subtitle;`);
  js('Main.panel.statusArea.quickSettings.menu.open(false); return 1;');
  await tunggu(400);
  js('t.menu.open(false);');
  await sampai('t.menu.isOpen');
  for (const [lewat, nama] of [['wifi', 'Wi-Fi'], ['hotspot', 'Hotspot laptop'], ['tailscale', 'Tailscale'], ['usb', 'Kabel USB-C']]) {
    const tombol = kabarHp([{ event: 'hp', state: 'tampil', nama: 'Galaxy Uji', lewat }]);
    await tunggu(150);
    const b = penanda();
    harap(`penanda ${nama}`, b.length === 1 && b[0].join('|') === `Galaxy Uji|Layarnya tampil di sini|${nama}|true` && tombol.startsWith('Galaxy Uji · '), [tombol, b]);
  }
  harap('HP di kabel, aplikasinya belum dibuka', kabarHp([{ event: 'hp', state: 'tertancap', nama: 'Galaxy Uji', lewat: 'usb' }]) === 'Galaxy Uji · USB-C'
    && penanda()[0]?.[1] === 'Buka Tsunagu-Pad di HP itu', penanda());
  /* Bentuk log UxPlay; jalurnya dari alamat laptop yang dihubungi iPad. */
  js(`t._urls = ['http://10.1.2.3:8765/#k=x', 'http://192.168.9.1:8765/#k=x']; t._jalur = ['wifi', 'hotspot']; return 1;`);
  kabarHp(['Local : 192.168.9.1', 'Remote: 192.168.9.20', 'connection request from iPad Uji (iPad13,4) with deviceID = 00:11', 'Begin streaming to GStreamer video pipeline']);
  await tunggu(150);
  harap('layar iPad paling atas, lewat hotspot', penanda().map((b) => `${b[0]}|${b[2]}`).join(' ') === 'iPad Uji|Hotspot laptop Galaxy Uji|Kabel USB-C', penanda());
  kabarHp([{ event: 'ipad', state: 'layar_habis' }]);
  await tunggu(150);
  harap('layar iPad selesai: penandanya hilang', penanda().map((b) => b[0]).join() === 'Galaxy Uji', penanda());
  kabarHp([{ event: 'ipad', state: 'layar', ukuran: '1440x1080' }]);
  await tunggu(150);
  harap('layar iPad di jendela sendiri: tercatat tampil', penanda()[0]?.slice(0, 2).join('|') === 'iPad|Layarnya tampil di sini', penanda());
  kabarHp(['Connection closed on socket 9', { event: 'hp', state: 'putus' }]);
  await tunggu(150);
  harap('penandanya hilang bersama perangkatnya', penanda().length === 0, penanda());
  js('t.menu.close(false); Main.panel.statusArea.quickSettings.menu.close(false); return 1;');

  /* ---------- berkas ditinjau dulu ---------- */
  const isi = randomBytes(300000), unduhan = path.join(rumah, 'unduhan', 'Tsunagu-Pad');
  harap('tidak ada yang perlu ditinjau', js('return t._tinjauItem.visible;') === false);
  await kirimBerkas(hp, 3, 'foto <1>.jpg', isi);
  await kirimBerkas(hp, 4, 'foto & dua.jpg', isi);
  harap('berkas beruntun jadi satu pemberitahuan', await sampai(`${kabar}.some((x) => x.startsWith('2 berkas dari HP Uji menunggu ditinjau|'))`), js(`return ${kabar};`));
  harap('barisnya ada di panel', js('return t._tinjauItem.visible && t._tinjauItem.label.text;') === 'Tinjau 2 berkas yang masuk…', js('return t._tinjauItem.label.text;'));
  harap('belum masuk Unduhan', !fs.existsSync(unduhan));
  js('t._stopDaemon();');
  harap('dimatikan: pemberitahuannya ikut hilang', await sampai(`!t.checked && !t._tinjauItem.visible && !${kabar}.some((x) => x.includes('menunggu ditinjau'))`), js(`return ${kabar};`));
  js(`t.emit('clicked', 1);`);
  harap('dinyalakan lagi: diingatkan', await sampai(`t._tinjauItem.visible && ${kabar}.some((x) => x.startsWith('2 berkas menunggu ditinjau|'))`), js(`return ${kabar};`));
  js(`Main.messageTray.getSources().flatMap((s) => s.notifications).find((n) => n.title.includes('menunggu ditinjau')).activate(); return 1;`);
  harap('pemberitahuannya membuka jendela peninjau di depan', await sampai(`['Tinjau berkas', 'Review files'].includes(global.display.get_focus_window()?.get_title())`, 15000),
    js('return global.display.get_tab_list(0, null).map((w) => w.get_title());'));
  const tinjau = await halamanTerbuka(portJendela, '/tinjau.html', 10000);
  if (!tinjau) {
    harap('halaman peninjau terbaca', false, [js('return global.display.get_tab_list(0, null).map((w) => w.get_title());'), gnome.log().slice(-1500),
      await fetch(`http://127.0.0.1:${portJendela}/json`).then((r) => r.text()).catch((e) => String(e.cause ?? e))]);
  }
  await tinjau.sampai('berkas.length === 2 && berkas.every((b) => b.hasil)', 10000);
  await tinjau.nilai(`$('simpan-semua').click(); true`);
  harap('sesudah disimpan barisnya hilang', await sampai('!t._tinjauItem.visible') && fs.readdirSync(unduhan).length === 2, fs.existsSync(unduhan) && fs.readdirSync(unduhan));
  harap('pemberitahuannya juga', await sampai(`!${kabar}.some((x) => x.includes('menunggu ditinjau'))`), js(`return ${kabar};`));
  await tinjau.tutup();

  /* ---------- tanpa ditinjau ---------- */
  js(`t._tinjauSwitch.toggle(); return 1;`);
  harap('sakelarnya menyalakan ulang tanpa peninjauan', await sampai(`t._config.tinjau === false && t._daemonKind === 'receive' && t._qrRows.length > 100`, 15000));
  hp = await hpJaringan();
  await hp.sampai((m) => m.isi.type === 'welcome', 6000);
  hp.info(false);
  await kirimBerkas(hp, 5, 'tiga.jpg', isi);
  await kirimBerkas(hp, 6, 'empat.jpg', isi);
  harap('langsung diterima', await sampai(`${kabar}.some((x) => x.startsWith('2 berkas diterima dari HP Uji|'))`) && fs.readdirSync(unduhan).length === 4, js(`return ${kabar};`));
  js(`for (const nama of ['satu.pdf', 'dua.pdf', 'tiga.pdf']) t._onLine(t._daemon, 'receive', JSON.stringify({event: 'berkas', state: 'terkirim', nama}));`);
  harap('berkas terkirim juga satu pemberitahuan', await sampai(`${kabar}.some((x) => x === '3 berkas terkirim|tiga.pdf dan 2 lainnya')`), js(`return ${kabar};`));
  hp.kirim('C', 'teks dari HP ✓');
  harap('teks dari HP masuk papan klip', await sampai(`(() => { const {St} = imports.gi; St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (c, x) => { t._uji = x; });
    return t._uji === 'teks dari HP ✓'; })()`), js('return String(t._uji);'));
  spawnSync('gdbus', ['emit', '--session', '--object-path', '/io/github/khaichi11/Tsunagupad', '--signal',
    'io.github.khaichi11.Tsunagupad.Perangkat.MintaKiriman', 'uji', 'iPad Uji', '3 berkas, 12 MB'], { env });
  harap('kiriman LocalSend ditanyakan', await sampai('!!t._dialog && t._dialog.state === 0'));
  harap('bisa ditolak', klikDialog('Tolak') === 'Tolak' && await sampai('!t._dialog'));
  spawnSync('gdbus', ['emit', '--session', '--object-path', '/io/github/khaichi11/Tsunagupad', '--signal',
    'io.github.khaichi11.Tsunagupad.Perangkat.MintaTujuan', 'uji2', 'iPad Uji', 'foto.jpg dan 2 lainnya'], { env });
  harap('mengirim ke perangkat baru dipastikan dulu', await sampai('!!t._dialog && t._dialog.state === 0') &&
    klikDialog('Batal') === 'Batal' && await sampai('!t._dialog'));
  const lama = await hpJaringan(undefined, 0, perangkatBaru());
  await sampai('!!t._dialog && t._dialog.state === 0');
  js('t._restart(); return 1;');
  const ditutup = await sampai('!t._dialog');
  for (let i = 0; i < 40 && lama.kodeTutup === 0; i++) await tunggu(50);
  harap('pertanyaan dari program yang sudah berhenti ditutup', ditutup && lama.kodeTutup !== 0, lama.kodeTutup);
  await sampai(`t._daemonKind === 'receive' && t._qrRows.length > 100`, 15000);
  hp = await hpJaringan();
  await hp.sampai((m) => m.isi.type === 'welcome', 6000);
  hp.info(false);

  /* ---------- Jetson lewat kabel ---------- */
  const jetson = (state) => js(`t._onLine(t._daemon, 'receive', JSON.stringify({event: 'jetson', state: '${state}'}));
    return [t.subtitle, t._windowItem.visible, t._windowItem.label.text];`);
  hp.tutup();
  await sampai(`t.subtitle === 'Menunggu HP atau iPad…'`);
  harap('Jetson tampil', jetson('tampil')?.[0] === 'Jetson · USB-C');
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

  /* ---------- memasang versi baru ---------- */
  const berkas = path.join(terpasang, 'panel.js');
  fs.writeFileSync(berkas, fs.readFileSync(berkas, 'utf8').replace('this._sesi = sesi;', '$& this.versiBaru = true;'));
  const muat = spawnSync(path.join(sini, '..', 'system', 'muat-panel'), [UUID, path.join(terpasang, 'metadata.json')], { env, encoding: 'utf8' });
  if (Number(spawnSync('gnome-shell', ['--version'], { encoding: 'utf8' }).stdout.match(/\d+/)) >= 47) {
    harap('panel versi baru terpakai tanpa logout, dan yang jalan dilanjutkan', /no need to log out/.test(muat.stdout) &&
      await sampai(`t?.versiBaru && t._daemonKind === 'receive' && t._qrRows.length > 100`, 15000), [muat.stdout, muat.stderr]);
  } else {
    harap('GNOME lama: diminta logout, panelnya tetap jalan', /Log out/.test(muat.stdout) && js(`return t._daemonKind === 'receive' && !t.versiBaru;`) === true, [muat.stdout, muat.stderr]);
  }

  /* ---------- Ubuntu ke iPad ---------- */
  js(`t._setMode('share');`);
  kendali(true);
  harap('pindah mode', await sampai(`t._daemonKind === 'share' && t._qrRows.length > 100 && t.subtitle === 'Menunggu iPad…'`), js('return [t._daemonKind, t.subtitle];'));
  harap('kendali iPad tidak ada saat berbagi', js('return t._ipadItem.visible;') === false);

  /* ---------- kode QR selalu terlihat, tanpa menggulir ---------- */
  js(`Main.panel.statusArea.quickSettings.menu.open(false); return 1;`);
  await tunggu(400);
  js('t.menu.open(false);');
  await sampai('t.menu.isOpen && t._outputs.length > 0');
  /* Tepi bawah QR dan menunya harus di dalam layar; isi yang tidak muat digulirkan, dengan
   * batang gulir di samping isinya. Tidak ada tulisan yang terpotong. */
  const letak = async (nama, kode, jumlahQr = 1) => {
    js(`${kode} t._sync(); return 1;`);
    await tunggu(600);
    const r = js(`const qr = [t._qr, t._hotspotQr].filter((q) => q.mapped); const [, y] = qr[0]?.get_transformed_position() ?? [0, 0];
      const [, my] = t.menu.actor.get_transformed_position(), tinggi = Main.layoutManager.primaryMonitor.height;
      const batang = t._gulir.get_children().find((a) => a.mapped && a.constructor.name.includes('ScrollBar') && a.height > a.width);
      const potong = (a) => [a.mapped && a.clutter_text?.get_layout().is_ellipsized() ? a.text : '', ...a.get_children().flatMap(potong)].filter(Boolean);
      return {qr: qr.length, bawahQr: Math.round(y + (qr[0]?.height ?? 0)), bawahMenu: Math.round(my + t.menu.actor.height), tinggi, menu: Math.round(t.menu.actor.height),
        tertutup: batang ? Math.max(0, Math.round(t._isi.actor.allocation.x2 - batang.allocation.x1)) : 0, potong: potong(t._gulir)};`);
    harap(nama, r.qr === jumlahQr && r.bawahQr <= r.tinggi && r.bawahMenu <= r.tinggi && r.tertutup === 0 && r.potong.length === 0, r);
    return r;
  };
  js(`t._doRefreshHotspot = async () => {}; t._hotspotQr.setRows(t._qrRows); t._hotspotText = 'uji'; return 1;`);
  await letak('satu QR terlihat', '');
  await letak('hotspot menyala: QR Wi-Fi dulu', `t._hotspotActive = true; t._langkah = 'wifi';`);
  harap('yang tampil QR Wi-Fi', js('return t._hotspotQr.visible && !t._qrButton.visible && t._langkahItem.visible;') === true);
  await letak('lalu QR alamatnya', `t._langkahControl.emit('selected', 'buka');`);
  harap('yang tampil QR alamat', js('return !t._hotspotQr.visible && t._qrButton.visible;') === true);
  harap('hotspot tidak dinyalakan ulang oleh panel sendiri', js('return t._hotspotSwitch.state && !t._hotspotBusy;') === true);
  js(`t._hotspotActive = false; t._sync(); return 1;`);
  harap('jalur alamatnya ditulis', js('return t._infoLabel.text;').split('\n').length === 3 && js('return t._jalur.length === t._urls.length;') === true, js('return [t._infoLabel.text.split("#")[0], t._jalur];'));

  harap('iPad tersambung: jalurnya di tombol', kabarHp([{ event: 'client', state: 'connected', addr: '10.1.2.9', lewat: 'wifi' }, { event: 'stats', fps: '60', delay: '9' }]) === 'iPad · Wi-Fi');
  const depan = await letak('sudah tersambung: QR-nya menyingkir', '', 0);
  harap('dan di panel', penanda().map((b) => b.join('|')).join() === 'iPad|Tersambung, 60 fps|Wi-Fi|true', penanda());
  harap('dan bisa dibuka lagi', js('return t._kodeMenu.visible && t._sendButton.mapped;') === true);
  await letak('halaman kode: satu QR', 't._kodeMenu.activate();');
  harap('halaman kode menggantikan yang lain', js('return t._kembaliItem.label.text === t._kodeMenu.label.text && !t._modeControl.mapped && !t._sendButton.mapped;') === true);
  harap('iPad terputus', kabarHp([{ event: 'client', state: 'disconnected', addr: '10.1.2.9' }]) === 'Menunggu iPad…' && penanda().length === 0, penanda());

  /* ---------- halaman pilihan ----------
   * Pilihan menggantikan isi panel, jadi panel tidak memanjang dan tidak ada yang bertumpuk. */
  harap('kode kembali ke halaman depan sesudah semuanya terputus', js('return t._halaman === null && t._qr.mapped && t._modeControl.mapped;') === true);
  for (const nama of ['_lainMenu', '_kualitasMenu', '_monitorMenu']) {
    const r = await letak(`halaman ${nama} muat`, `t.${nama}.activate();`, 0);
    harap(`halaman ${nama} sendirian`, js(`return t._kembaliItem.label.text === t.${nama}.label.text && !t._modeControl.mapped && !t._hotspotSwitch.mapped
      && t.${nama}.menu._getMenuItems().some((i) => i.mapped);`) === true && r.menu < depan.menu + 120, [r.menu, depan.menu]);
    js('t._kembaliItem.activate(); return 1;');
  }
  js('t._buka(t._lainMenu, {type: () => imports.gi.Clutter.EventType.KEY_PRESS}); return 1;');
  harap('dibuka dengan papan ketik: tombol kembali yang terpilih', js('return global.stage.key_focus === t._kembaliItem;') === true);
  const sakelar = js('const awal = t._autoSwitch.state; t._autoSwitch.activate(); const ganti = t._autoSwitch.state; t._autoSwitch.activate(); return [awal, ganti, t._autoSwitch.state, t.menu.isOpen, t._halaman === t._lainMenu];');
  harap('mengubah sakelar tidak menutup panel', sakelar.join() === 'true,false,true,true,true', sakelar);
  js('t.menu.close(false); t.menu.open(false); return 1;');
  harap('dibuka lagi: halaman depan', js('return t._halaman === null && t._modeControl.visible && t._atas.actor.visible && !t._lainMenu.menu.actor.visible;') === true);

  /* ---------- pilihan dengan penjelasannya ---------- */
  const pilihan = (menu) => js(`return t.${menu}.menu._getMenuItems().filter((i) => i.label_actor).map((i) =>
    [i.label_actor.text, i.label_actor.get_next_sibling()?.text ?? '', i._ornament === 2]);`);
  const mutu = pilihan('_kualitasMenu');
  harap('tiga kualitas, semuanya dijelaskan', mutu.length === 3 && mutu.every(([, jelas]) => jelas.length > 20), mutu);
  const layarnya = pilihan('_monitorMenu');
  harap('monitor dan layar tambahan', layarnya.length === 2 && layarnya[1][0] === 'Layar tambahan' && layarnya[0][2], layarnya);
  const nyalaUlang = async (kode, cari) => { js(`${kode} return 1;`);
    for (const batas = Date.now() + 8000; Date.now() < batas; await tunggu(200))
      if (cari.test(fs.readFileSync(path.join(rumah, 'argumen'), 'utf8').trim().split('\n').filter((b) => b.startsWith('share')).at(-1))) return true;
    return false; };
  const pilih = (menu, ke) => `t.${menu}.menu._getMenuItems()[${ke}].activate();`;
  harap('kualitas dipakai', await nyalaUlang(pilih('_kualitasMenu', 2), /--quality tajam/) && js('return t._kualitasMenu.nilai.text;') === 'Tajam');
  harap('layar tambahan dipakai', await nyalaUlang(pilih('_monitorMenu', 1), /--second 1280x800/)
    && js('return t._tulisanMenu.visible && !t._kualitasMenu.visible;') === true);
  harap('ukuran tulisannya juga', await nyalaUlang(pilih('_tulisanMenu', 2), /--second 2360x1640/));
  harap('kembali ke monitor', await nyalaUlang(pilih('_monitorMenu', 0), /--monitor \S+/));
  const jalan = `t._daemonKind === 'share' && t._qrRows.length > 100`;
  await sampai(jalan);
  js('t.menu.close(false); Main.panel.statusArea.quickSettings.menu.close(false); return 1;');

  /* ---------- monitor yang dibagikan dicabut ----------
   * Programnya minta dinyalakan lagi (kode 3), juga bila itu terjadi tepat sesudah menyala. */
  const berapa = () => fs.readFileSync(path.join(rumah, 'argumen'), 'utf8').split('\n').filter((b) => b.startsWith('share')).length;
  fs.writeFileSync(path.join(rumah, 'berganti'), '');
  const sebelumnya = berapa(), padam = [];
  js('t._restart(); return 1;');
  for (const batas = Date.now() + 10000; Date.now() < batas && !(berapa() === sebelumnya + 2 && js(`return ${jalan};`)); await tunggu(100))
    if (js('return t.checked;') !== true) padam.push(js('return t.subtitle;'));
  harap('monitor berganti: menyala lagi sendiri', berapa() === sebelumnya + 2 && js(`return ${jalan};`) === true, [sebelumnya, berapa(), js('return t.subtitle;')]);
  harap('dan tombolnya tidak pernah tampak mati', padam.length === 0, padam);

  /* ---------- coretan dari mode presentasi ---------- */
  const coret = (...isi) => { for (const [aksi, x, y, warna = '#ff0000'] of isi)
    js(`t._onLine(t._daemon, 'share', JSON.stringify({event: 'gambar', aksi: '${aksi}', x: '${x}', y: '${y}', warna: '${warna}', tebal: '20'})); return 1;`); };
  const warna = async (x, y) => {
    js(`global.uji = null; new imports.gi.Shell.Screenshot().pick_color(${x}, ${y}, (o, r) => { const [, c] = o.pick_color_finish(r); global.uji = [c.red, c.green, c.blue]; }); return 1;`);
    await gnome.sampai('!!global.uji', 3000);
    const [r, g, b] = js('return global.uji;') ?? [];
    return r > 200 && g < 60 && b < 60 ? 'merah' : g > 200 && r < 60 && b < 60 ? 'hijau' : 'lain';
  };
  const terlihat = async () => { await tunggu(150); return [await warna(200, 300), await warna(600, 300), await warna(900, 500)].join(); };
  coret(['mulai', 200, 300], ['titik', 400, 300], ['titik', 600, 300]);
  const satu = await terlihat();
  coret(['mulai', 900, 200, '#00ff00'], ['titik', 900, 500]);
  const dua = await terlihat();
  harap('coretan tampil di atas layar', satu === 'merah,merah,lain' && dua === 'merah,merah,hijau', [satu, dua]);
  harap('yang sedang ditarik tidak menggambar ulang seluruh layar', js('return t._coretan._baru.width * t._coretan._baru.height < global.stage.width * global.stage.height / 3;') === true,
    js('return [t._coretan._baru.width, t._coretan._baru.height];'));
  coret(['undo', 0, 0]);
  const batal = await terlihat();
  coret(['titik', 600, 500], ['titik', 900, 500]);
  const sambung = await terlihat();
  coret(['hapus', 0, 0]);
  const kosong = await terlihat();
  /* ---------- memilih jendela dari mode presentasi ----------
   * Dua jendela sungguhan; daftarnya sampai di halaman HP, dan yang dipilih diangkat ke depan. */
  const jendela = ['Catatan.ipynb - Uji Kode', 'Slide - Uji Canva'].map((judul) => spawn('gjs', ['-c', `imports.gi.versions.Gtk = '4.0'; const { Gtk, GLib } = imports.gi; Gtk.init();
    new Gtk.Window({ title: ${JSON.stringify(judul)}, default_width: 300, default_height: 200 }).present(); new GLib.MainLoop(null, false).run();`], { env, stdio: 'ignore' }));
  const peramban = await bukaPeramban();
  try {
    izinkan(sidik, hex(rahasia));
    const h = await peramban.halaman(`http://127.0.0.1:${port}/presentasi.html#k=${kode()}`,
      `localStorage.setItem('tsunagupad.perangkat', '${Buffer.from(rahasia).toString('base64')}'); localStorage.setItem('tsunagupad.lang', 'id')`);
    await h.sampai('siap');
    const judul = `[...document.querySelectorAll('.baris-jendela small')].map((x) => x.textContent)`;
    let terdaftar = false;
    for (const batas = Date.now() + 15000; Date.now() < batas && !terdaftar; )
      terdaftar = await h.nilai(`$('btn-jendela').click(); true`) && await h.sampai(`${judul}.some((x) => x.startsWith('Catatan.ipynb')) && ${judul}.some((x) => x.startsWith('Slide'))`, 1500);
    harap('jendela laptop terdaftar di HP', terdaftar, await h.nilai(`$('jendela-isi').textContent`));
    harap('yang ada di layar yang dibagikan tidak perlu dibawa', await h.nilai(`!document.querySelector('.bawa')`));
    const urut = (awal) => js(`const w = global.display.get_tab_list(0, null).find((w) => w.get_title()?.startsWith('${awal}')); return w?.get_stable_sequence();`);
    const pilih = async (awal) => {
      js(`t._onLine(t._daemon, 'share', JSON.stringify({event: 'jendela_pilih', id: '${urut(awal)}', bawa: '1', x: '10', y: '10'})); return 1;`);
      return sampai(`global.display.get_focus_window()?.get_title()?.startsWith('${awal}') === true`, 4000);
    };
    harap('jendela yang dipilih diangkat ke depan', await pilih('Catatan') && await pilih('Slide') && await pilih('Catatan'), js('return global.display.get_focus_window()?.get_title();'));
    harap('tidak ada galat di halaman HP', h.catatan.length === 0, h.catatan);
    await h.tutup();
  } finally {
    await peramban.tutup();
    jendela.forEach((p) => p.kill());
  }

  harap('bisa dibatalkan dan dihapus', batal === 'merah,merah,lain' && sambung === 'merah,merah,merah' && kosong === 'lain,lain,lain', [batal, sambung, kosong]);

  js('t._stopDaemon();');
  harap('berhenti', await sampai('!t.checked && !t._infoItem.visible'));

  /* ---------- dinyalakan service login ----------
   * Pilihan di panel tetap berlaku: panel mengambil alih. */
  await tunggu(800);
  js('t._serviceActive = true; t._sync(); return 1;');
  harap('service login terlihat di tombol', js('return t.checked && t.subtitle;') === 'Aktif · iPad', js('return t.subtitle;'));
  harap('layar tambahan dipilih: panel mengambil alih', await nyalaUlang(pilih('_monitorMenu', 1), /--second/) && await sampai(jalan), js('return [t.checked, t.subtitle];'));
  await nyalaUlang(pilih('_monitorMenu', 0), /--monitor \S+/);
  await sampai(jalan);
  js('t._stopDaemon();');
  await sampai('!t.checked');
  js(`Main.extensionManager.disableExtension('${UUID}');`);
  await tunggu(500);
  js(`Main.extensionManager.enableExtension('${UUID}');`);
  await tunggu(2000);
  harap('yang sudah dimatikan tidak menyala lagi sesudah kunci dibuka', js('return !t._daemon && !t._starting && t._config.autoStart;') === true);
  const baris = gnome.log().split('\n');
  /* Jejak panggilan ditulis sesudah pesannya. Di GNOME 46 pipa keluaran program selalu
   * memunculkan peringatan nama pustaka lama dari GJS sendiri; itu bukan galat. */
  let pesan = '';
  const galat = baris.flatMap((b, i) => {
    if (b.startsWith('Tsunagu-Pad-Message:')) return [];        // catatan dari catat()
    if (/\*\*:|JS ERROR|-Message:/.test(b)) pesan = b;
    return /JS ERROR|tsunagu|TypeError|ReferenceError/i.test(b) && !pesan.includes('platform-specific library') && !pesan.includes('{"event":"warning"}') ? [i] : [];
  });
  harap('tidak ada galat JavaScript', galat.length === 0);
  const catatan = baris.filter((x) => x.startsWith('Tsunagu-Pad-Message:'));
  harap('jejaknya tercatat tanpa kode akses', catatan.some((x) => x.includes('mulai: share')) && catatan.some((x) => x.includes('"event":"ready"'))
    && catatan.every((x) => !/#k=[^…]|"qr":"[^…]/.test(x)), catatan.slice(0, 3));
  if (galat.length) console.log(baris.slice(Math.max(0, galat[0] - 12), galat[0] + 12).join('\n'));
  const argumen = fs.readFileSync(path.join(rumah, 'argumen'), 'utf8').split('\n');
  harap('argumen program', argumen.includes('receive --name Tsunagu-Pad Ubuntu --review') && argumen.includes('receive --name Tsunagu-Pad Ubuntu'), argumen);
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  await gnome.tutup();
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
