#!/usr/bin/env node
/* Uji jendela iPad (src/ipad.c, src/rtp.c, src/bthid.c, web/ipad.js) dengan UxPlay, BlueZ,
 * dan iPad tiruan: gambarnya, pemasangan, mouse, sentuhan, keyboard, tombol khusus,
 * putus-sambung, dan Bluetooth yang mati. Bus sistemnya buatan sendiri, jadi Bluetooth
 * komputer ini tidak tersentuh. Hanya Linux:
 *
 *   dbus-run-session -- node tool/uji_ipad.mjs PROGRAM
 *
 * Bila ADB diisi (mis. ADB="adb -s emulator-5554"), laporan yang dikirim program juga
 * dimainkan di emulator Android untuk memastikan sistem sungguhan membacanya sama.
 * SPDX-License-Identifier: MIT
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADB, ARG_ADB } from './android.mjs';
import { bersihkan, jalankan, portJendela, rumah } from './daemon.mjs';
import { halamanTerbuka, harap, lulus, tunggu } from './peramban.mjs';

const [, , program] = process.argv;
const sampai = async (f, ms = 8000) => {
  for (const batas = Date.now() + ms; Date.now() < batas; await tunggu(20)) { const v = await f(); if (v) return v; }
  return null;
};

const bus = spawn('dbus-daemon', ['--session', '--nofork', '--print-address=1'], { stdio: ['ignore', 'pipe', 'inherit'] });
const alamat = await new Promise((ok) => { bus.stdout.once('data', (d) => ok(String(d).trim())); });
const tool = path.dirname(fileURLToPath(import.meta.url));
const airplay = path.join(rumah, 'airplay');
for (const f of [airplay, path.join(rumah, '.local', 'bin')]) fs.mkdirSync(f, { recursive: true });
fs.writeFileSync(path.join(rumah, '.local', 'bin', 'uxplay'), `#!/bin/sh\nexec python3 '${tool}/uxplay_tiruan.py' "$@"\n`, { mode: 0o755 });
/* Setelan Blueman tiruan; punya pengguna tidak tersentuh. */
const skema = path.join(rumah, 'skema');
fs.mkdirSync(skema);
fs.writeFileSync(path.join(skema, 'blueman.gschema.xml'), `<schemalist><schema id="org.blueman.plugins.autoconnect"
  path="/org/blueman/plugins/autoconnect/"><key type="a(ss)" name="services"><default>[]</default></key></schema></schemalist>`);
execFileSync('glib-compile-schemas', [skema]);
/* Daftar sambungan Bluetooth yang di komputer asli dipegang kernel. */
const hci = path.join(rumah, 'hci_tiruan.so');
execFileSync('cc', ['-shared', '-fPIC', '-o', hci, path.join(tool, 'hci_tiruan.c'), '-ldl']);
const ENV = { DBUS_SYSTEM_BUS_ADDRESS: alamat, HOME: rumah, UXPLAY_TIRUAN: airplay, GSETTINGS_SCHEMA_DIR: skema, GSETTINGS_BACKEND: 'keyfile',
  HCI_TIRUAN: path.join(rumah, 'hci') };
/* Alamat iPad tiruan, dihitung sama seperti di bluez_tiruan.py. */
const alamatBt = (nama) => ['02', ...createHash('md5').update(nama).digest('hex').match(/../g).slice(0, 5)].join(':').toUpperCase();
const blueman = (...isi) => execFileSync('gsettings', [...isi.slice(0, 1), 'org.blueman.plugins.autoconnect', 'services', ...isi.slice(1)],
  { env: { ...process.env, ...ENV, XDG_CONFIG_HOME: rumah }, encoding: 'utf8' }).trim();

/* iPad tiruan yang mencerminkan layarnya. */
const uxplay = {
  minta: (...kata) => fs.appendFileSync(path.join(airplay, 'perintah'), `${kata.join(' ')}\n`),
  catatan: (nama) => (fs.existsSync(path.join(airplay, 'catatan')) ? fs.readFileSync(path.join(airplay, 'catatan'), 'utf8') : '')
    .split('\n').filter(Boolean).map((x) => JSON.parse(x)).filter((k) => k.event === nama),
  sampai: (nama, n) => sampai(() => uxplay.catatan(nama).length >= n),
};

function bluez(tambahan = {}) {
  const p = spawn('python3', [path.join(tool, 'bluez_tiruan.py')],
    { env: { ...process.env, ...ENV, ...tambahan }, stdio: ['pipe', 'pipe', 'inherit'] });
  const kejadian = [];
  let sisa = '';
  p.stdout.on('data', (d) => {
    const baris = (sisa + d).split('\n');
    sisa = baris.pop();
    for (const x of baris) {
      const k = { ...JSON.parse(x), waktu: Date.now() };
      kejadian.push(k);
      if (k.event === 'laporan') semua.push([k.nomor, ...Buffer.from(k.isi, 'hex')]);
    }
  });
  return {
    kejadian,
    minta: (...kata) => p.stdin.write(`${kata.join(' ')}\n`),
    sampai: (nama, cocok = () => true) => sampai(() => kejadian.find((k) => k.event === nama && cocok(k))),
    laporan: (n) => kejadian.filter((k) => k.event === 'laporan' && k.nomor === n).map((k) => k.isi),
    berapa: (nama) => kejadian.filter((k) => k.event === nama).length,
    berhenti: () => new Promise((ok) => { p.once('exit', ok); p.kill(); }),
  };
}

/* Peta laporan HID -> panjang tiap laporan masuk dalam byte dan daftar usage-nya. */
function bacaPeta(hex) {
  const b = Buffer.from(hex, 'hex'), ukuran = {}, usage = {};
  let id = 0, lebar = 0, jumlah = 0, halaman = 0, lokal = [];
  for (let i = 0; i < b.length;) {
    const n = [0, 1, 2, 4][b[i] & 3], jenis = b[i] & 0xfc, v = n ? b.readUIntLE(i + 1, n) : 0;
    i += 1 + n;
    if (jenis === 0x04) halaman = v;
    else if (jenis === 0x08) lokal.push(v);
    else if (jenis === 0x74) lebar = v;
    else if (jenis === 0x94) jumlah = v;
    else if (jenis === 0x84) id = v;
    if (jenis === 0x80) {
      ukuran[id] = (ukuran[id] || 0) + lebar * jumlah;
      if (halaman === 0x0c) (usage[id] ||= []).push(...lokal);
    }
    if (n >= 0 && [0x80, 0x90, 0xa0, 0xc0].includes(jenis)) lokal = [];
  }
  return { ukuran: Object.fromEntries(Object.entries(ukuran).map(([k, v]) => [k, v / 8])), usage };
}

/* Laporan berikutnya menunggu yang ini terbaca: penampung getevent kecil, dan emulator yang
 * lambat membuang yang tidak muat. Yang tidak mengubah apa pun memang tidak terbaca. */
async function sampaikan(perintah, report, panjang) {
  const awal = panjang();
  perintah({ command: 'report', report });
  for (let i = 0; i < 10 && panjang() === awal; i++) await tunggu(4);
}

/* Pembaca HID di kernel Android, lewat alat hid dan getevent bawaannya. */
async function diAndroid(deskriptor) {
  let teks = '';
  const dengar = spawn(ADB, [...ARG_ADB, 'shell', 'getevent', '-l'], { stdio: ['ignore', 'pipe', 'inherit'] });
  dengar.stdout.on('data', (x) => { teks += x; });
  const hid = spawn(ADB, [...ARG_ADB, 'shell', 'hid', '-'], { stdio: ['pipe', 'inherit', 'inherit'] });
  const perintah = (o) => hid.stdin.write(`${JSON.stringify({ id: 1, ...o })}\n`);
  perintah({ command: 'register', name: 'Uji iPad', vid: 0x18d1, pid: 0x2c01, bus: 'bluetooth', descriptor: [...Buffer.from(deskriptor, 'hex')] });
  harap('Android: dikenali', await sampai(() => (teks.match(/name:\s+"Uji iPad/g) || []).length >= 2), teks.slice(-600));
  await tunggu(500);
  teks = '';
  for (const report of semua) await sampaikan(perintah, report, () => teks.length);
  await tunggu(800);
  /* Bagi Android mouse dan keyboard dua perangkat: urutannya hanya pasti di dalam masing-masing. */
  const tombolnya = {};
  for (const [, alat, tombol] of teks.matchAll(/(\/dev\/input\/\w+): EV_KEY\s+(\S+)\s+DOWN/g))
    if (!tombol.startsWith('BTN_TOOL')) (tombolnya[alat] ||= []).push(tombol);
  const total = (nama) => [...teks.matchAll(new RegExp(`EV_REL\\s+${nama}\\s+([0-9a-f]{8})`, 'g'))].reduce((n, m) => n + (parseInt(m[1], 16) | 0), 0);
  const dikirim = semua.filter((r) => r[0] === 3).map((r) => mouse(Buffer.from(r.slice(1)).toString('hex')));
  const jumlah = (k) => dikirim.reduce((n, g) => n + g[k], 0);
  harap('Android: gerakan dan roda sama persis', total('REL_X') === jumlah('x') && total('REL_Y') === jumlah('y') && total('REL_WHEEL') === jumlah('roda'),
    [total('REL_X'), total('REL_Y'), total('REL_WHEEL')]);
  harap('Android: tombol sama', Object.values(tombolnya).map((x) => x.join(' ')).sort().join(' | ') ===
    'BTN_MOUSE BTN_RIGHT | KEY_MENU KEY_A KEY_B KEY_LEFTMETA KEY_C KEY_D KEY_MENU KEY_MENU', tombolnya);
  hid.stdin.end();
  dengar.kill();
}

/* Layar sentuhnya dibaca pembaca multitouch kernel Android. */
async function sentuhDiAndroid(deskriptor) {
  let teks = '';
  const dengar = spawn(ADB, [...ARG_ADB, 'shell', 'getevent', '-l'], { stdio: ['ignore', 'pipe', 'inherit'] });
  dengar.stdout.on('data', (x) => { teks += x; });
  const hid = spawn(ADB, [...ARG_ADB, 'shell', 'hid', '-'], { stdio: ['pipe', 'inherit', 'inherit'] });
  const perintah = (o) => hid.stdin.write(`${JSON.stringify({ id: 1, ...o })}\n`);
  perintah({ command: 'register', name: 'Uji sentuh iPad', vid: 0x18d1, pid: 0x2c02, bus: 'bluetooth', descriptor: [...Buffer.from(deskriptor, 'hex')] });
  await sampai(() => (teks.match(/name:\s+"Uji sentuh iPad/g) || []).length >= 2);
  await tunggu(500);
  teks = '';
  const laporan = semua.filter((r) => r[0] === 4);
  for (const report of laporan) await sampaikan(perintah, report, () => teks.length);
  await tunggu(800);
  const nilai = (nama) => new Set([...teks.matchAll(new RegExp(`${nama}\\s+([0-9a-f]{8})`, 'g'))].map((m) => parseInt(m[1], 16)));
  const titik = laporan.flatMap((r) => jari(Buffer.from(r.slice(1)).toString('hex')));
  const x = nilai('ABS_MT_POSITION_X'), y = nilai('ABS_MT_POSITION_Y');
  harap('Android: letak semua sentuhan sama persis', titik.length > 20 && titik.every((t) => x.has(t[2]) && y.has(t[3])), [titik.length, x.size, y.size, teks.slice(0, 600)]);
  const id = [...teks.matchAll(/ABS_MT_TRACKING_ID\s+([0-9a-f]{8})/g)].map((m) => m[1]);
  harap('Android: tiap jari yang turun diangkat lagi', id.length > 4 && id.filter((v) => v === 'ffffffff').length * 2 === id.length, id);
  hid.stdin.end();
  dengar.kill();
}

const semua = [];
const kemampuan = () => JSON.parse(execFileSync(program, ['capabilities'], { env: { ...process.env, ...ENV }, encoding: 'utf8' })).ipad;
let bt = null, j = null;
const d = jalankan(program, ['receive', '--name', 'Laptop Uji', '--no-cable', '--no-localsend'], { ...ENV, LD_PRELOAD: hci });
const status = (s, ms = 8000) => sampai(() => j.nilai(`keadaan === ${JSON.stringify(s)}`), ms);
const tulisan = () => j.nilai("[$('judul'), $('isi'), $('kode'), $('ya'), $('tidak')].map((e) => (e.hidden || e.parentNode.hidden ? '' : e.textContent)).join(' | ')");
const klik = async (id) => {
  const { x, y } = JSON.parse(await j.nilai(`(() => { const r = $(${JSON.stringify(id)}).getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 }); })()`));
  await tetikus('mousePressed', x, y);
  await tetikus('mouseReleased', x, y);
};
const tetikus = (type, x, y, lain = {}) => j.kirim('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' || type === 'mouseWheel' ? 'none' : 'left', clickCount: 1, ...lain });
const tombol = (type, code, key = code) => j.kirim('Input.dispatchKeyEvent', { type, code, key });
const jendelaHilang = () => sampai(async () => { try { await fetch(`http://127.0.0.1:${portJendela}/json`); return false; } catch { return true; } }, 12000);
/* Letak (u, v) di gambar iPad -> piksel halaman, dan warna gambarnya di sana. */
const letak = async (u, v) => { const k = JSON.parse(await j.nilai('JSON.stringify(gambar.kotak())')); return [k.x + u * k.w, k.y + v * k.h]; };
const titikWarna = async (u, v) => JSON.parse(await j.nilai(`JSON.stringify([...gambar.ctx.getImageData(kanvas.width * ${u}, kanvas.height * ${v}, 1, 1).data].slice(0, 3))`));
const [KUNING, HIJAU, BIRU, PUTIH] = [[240, 210, 40], [30, 180, 60], [40, 60, 220], [235, 235, 235]];
const mirip = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 24);
const klikDi = async (u, v, button = 'left') => {
  const [x, y] = await letak(u, v);
  for (const jenis of ['mouseMoved', 'mousePressed', 'mouseReleased']) await tetikus(jenis, x, y, jenis === 'mouseMoved' ? {} : { button });
};
/* Laporan layar sentuh -> [menyentuh, nomor, x, y] tiap jari yang disebut. */
const jari = (hex) => { const b = Buffer.from(hex, 'hex'); return Array.from({ length: b[12] || 0 }, (_, i) => [b[6 * i], b[6 * i + 1], b.readUInt16LE(6 * i + 2), b.readUInt16LE(6 * i + 4)]); };
const sama = (a, b) => a.length === b.length && a.every((x, i) => x[0] === b[i][0] && x[1] === b[i][1] && Math.abs(x[2] - b[i][2]) < 60 && Math.abs(x[3] - b[i][3]) < 60);
const mouse = (hex) => { const b = Buffer.from(hex, 'hex'); return { tombol: b[0], x: b.readInt16LE(1), y: b.readInt16LE(3), roda: b.readInt8(5), samping: b.readInt8(6) }; };

try {
  harap('receive siap', await d.sampai((k) => k.event === 'ready'));
  harap('tanpa Bluetooth: kendali iPad tidak ditawarkan', kemampuan() === 'no');
  bt = bluez();
  await bt.sampai('siap');
  harap('dengan Bluetooth: ditawarkan', kemampuan() === 'yes');
  harap('Bluetooth tidak dipakai sebelum diminta', !bt.kejadian.some((k) => k.event === 'agen'), bt.kejadian);

  /* ---------- memasangkan ---------- */
  d.panel('KendaliIpad');
  j = await halamanTerbuka(portJendela, '/ipad.html');
  harap('jendela terbuka', j);
  const iklan = await bt.sampai('iklan', (k) => k.nyala);
  harap('diiklankan sebagai keyboard dan mouse', iklan && iklan.isi.ServiceUUIDs[0].startsWith('00001812') && iklan.isi.LocalName === 'Tsunagu-Pad' && iklan.isi.Discoverable, iklan);
  harap('layanan HID dan baterai terbit', bt.kejadian.find((k) => k.event === 'layanan')?.uuid.join() === '180f,1812', bt.kejadian);
  harap('halaman memberi tahu caranya', await status('menunggu') && /Bluetooth.*Tsunagu-Pad/.test(await tulisan()), await tulisan());
  harap('nama laptop yang mirip disebut supaya tidak salah pilih', (await j.nilai("$('catatan').textContent")).includes('“laptop-uji” is not it'));
  bt.minta('headset', 'Headset');
  await tunggu(300);
  harap('headset milik laptop ini tidak dikira iPad', await j.nilai("keadaan === 'menunggu'"));

  bt.minta('pasang', 'iPadPertama', 'kode');
  harap('kode pemasangan tampil lengkap dengan nol di depan', await status('kode') && (await tulisan()).includes('007 421'), await tulisan());
  await klik('ya');
  harap('pemasangan disetujui', (await bt.sampai('dipasangkan'))?.galat === null, bt.kejadian.slice(-3));
  const langganan = await bt.sampai('berlangganan');
  harap('iPad berlangganan laporan', langganan && JSON.stringify(langganan.rujukan) === '[[1,1],[1,2],[2,1],[3,1],[4,1]]', langganan);
  const petaMentah = (await bt.sampai('peta')).isi;
  const peta = bacaPeta(petaMentah);
  harap('peta laporan terbaca utuh dan ukurannya cocok', JSON.stringify(peta.ukuran) === '{"1":8,"2":2,"3":7,"4":13}', peta);
  harap('tombol khusus sesuai urutan yang dipakai program', JSON.stringify(peta.usage[2].slice(0, 5)) === '[64,545,430,101,48]' && peta.usage[2].length === 12, peta.usage);
  const pertama = Date.now();
  harap('tersambung, dengan nama iPad-nya', await status('tersambung') && (await tulisan()).startsWith('iPadPertama'), await tulisan());
  harap('cara menampilkan layarnya disebut', (await j.nilai("$('catatan').textContent")).includes('“Laptop Uji”'));
  harap('panel diberi tahu', d.kejadian.find((k) => k.event === 'ipad' && k.state === 'tersambung')?.nama === 'iPadPertama', d.kejadian);
  harap('tidak terlihat lagi oleh perangkat lain', await bt.sampai('iklan', (k) => !k.nyala));

  /* ---------- mouse ---------- */
  await tetikus('mouseMoved', 200, 80);
  await tunggu(100);
  harap('gerakan di luar kendali tidak dikirim', bt.laporan(3).every((x) => /^0+$/.test(x)), bt.laporan(3));
  await tetikus('mousePressed', 200, 80);
  await tetikus('mouseReleased', 200, 80);
  harap('satu klik: mouse dipegang iPad', await sampai(() => j.nilai('dipegang()')), await tulisan());
  await tunggu(100);
  bt.kejadian.length = 0;
  for (let i = 1; i <= 10; i++) await tetikus('mouseMoved', 200 + i * 3, 80 + i * 2);
  await tunggu(100);
  const jumlah = (k) => bt.laporan(3).map(mouse).reduce((n, g) => n + g[k], 0);
  harap('gerakan sampai utuh', jumlah('x') === 30 && jumlah('y') === 20, bt.laporan(3));
  bt.kejadian.length = 0;
  /* Mouse 1000 Hz: digabung sesuai kecepatan radio, tanpa ada yang hilang. */
  const lama = await j.nilai(`(async () => { const t = performance.now();
    for (let i = 0; i < 300; i++) { bidang.dispatchEvent(new PointerEvent(TSUNAGU_GERAK, { movementX: 2, movementY: -1, bubbles: true })); await new Promise((r) => setTimeout(r, 1)); }
    return performance.now() - t; })()`);
  await tunggu(100);
  harap('mouse cepat digabung tanpa kehilangan gerakan', jumlah('x') === 600 && jumlah('y') === -300 && bt.laporan(3).length <= lama / 11 + 2, [bt.laporan(3).length, lama, jumlah('x'), jumlah('y')]);
  bt.kejadian.length = 0;
  for (const [button, bit] of [['left', 1], ['right', 2]]) {
    await tetikus('mousePressed', 320, 160, { button });
    await tetikus('mouseReleased', 320, 160, { button });
    await sampai(() => bt.laporan(3).length >= 2);
    harap(`klik ${button === 'left' ? 'kiri' : 'kanan'}`, JSON.stringify(bt.laporan(3).map((x) => mouse(x).tombol)) === JSON.stringify([bit, 0]), bt.laporan(3));
    bt.kejadian.length = 0;
  }
  await tetikus('mousePressed', 320, 160, { button: 'middle' });
  await tetikus('mouseReleased', 320, 160, { button: 'middle' });
  await sampai(() => bt.laporan(2).length >= 2);
  harap('klik tengah = Beranda', bt.laporan(2).join() === '0100,0000', bt.laporan(2));
  bt.kejadian.length = 0;
  await tetikus('mouseWheel', 320, 160, { deltaX: 0, deltaY: 240 });
  await sampai(() => bt.laporan(3).length);
  await tunggu(100);
  harap('roda ke bawah menggulir ke bawah di iPad', bt.laporan(3).map(mouse).reduce((n, g) => n + g.roda, 0) > 0, bt.laporan(3));

  /* ---------- keyboard ---------- */
  bt.kejadian.length = 0;
  await tombol('keyDown', 'KeyA', 'a');
  await tombol('keyDown', 'KeyB', 'b');
  await tombol('keyUp', 'KeyA', 'a');
  await tombol('keyUp', 'KeyB', 'b');
  await sampai(() => bt.laporan(1).length >= 4);
  harap('dua tombol bertumpuk', bt.laporan(1).join() === '0000040000000000,0000040500000000,0000000500000000,0000000000000000', bt.laporan(1));
  bt.kejadian.length = 0;
  await tombol('keyDown', 'ControlLeft', 'Control');
  await tombol('keyDown', 'KeyC', 'c');
  await tombol('keyUp', 'KeyC', 'c');
  await tombol('keyUp', 'ControlLeft', 'Control');
  await sampai(() => bt.laporan(1).length >= 4);
  harap('Ctrl+C menjadi ⌘C', bt.laporan(1)[1] === '0800060000000000', bt.laporan(1));
  bt.kejadian.length = 0;
  await tombol('keyDown', 'KeyD', 'd');
  await sampai(() => bt.laporan(1).length);
  await j.nilai('document.exitPointerLock()');
  harap('keluar kendali: semua tombol dilepas', await sampai(() => bt.laporan(1).at(-1) === '0000000000000000'), bt.laporan(1));
  bt.kejadian.length = 0;
  await klik('terkini');
  await sampai(() => bt.laporan(2).length >= 4);
  harap('pindah aplikasi = Beranda dua kali', bt.laporan(2).join() === '0100,0000,0100,0000', bt.laporan(2));

  /* Tanpa bagian layar sentuhnya: pembaca multitouch Linux melewati mouse pada perangkat yang sama, iPad tidak. */
  if (process.env.ADB) await diAndroid(petaMentah.slice(0, petaMentah.indexOf('050d0904a101')));

  /* ---------- diputuskan pengguna di pengaturan Bluetooth laptopnya ---------- */
  await tunggu(Math.max(0, 10500 - (Date.now() - pertama)));      // yang baru tersambung bisa terputus sendiri
  bt.kejadian.length = 0;
  d.kejadian.length = 0;
  bt.minta('putus', 'iPadPertama', 'laptop');
  harap('diputuskan dari laptop: kendalinya ikut selesai', await sampai(async () => /iPad disconnected/.test(await tulisan())) && await status('diam') &&
    d.kejadian.some((k) => k.event === 'ipad' && k.state === 'ditutup'), [await tulisan(), d.kejadian]);
  await tunggu(1500);
  harap('dan iPad tidak dipanggil lagi', !bt.kejadian.some((k) => k.event === 'iklan' && k.nyala), bt.kejadian);
  await klik('ya');
  harap('sambungkan lagi: menunggu iPad', await status('menunggu') && await bt.sampai('iklan', (k) => k.nyala), bt.kejadian);
  bt.minta('kembali', 'iPadPertama');
  harap('dan langsung tersambung', await status('tersambung'), await tulisan());

  /* ---------- pergi lalu kembali ---------- */
  bt.kejadian.length = 0;
  bt.minta('putus', 'iPadPertama');
  harap('iPad pergi: diiklankan lagi', await bt.sampai('iklan', (k) => k.nyala) && await status('menunggu'), await tulisan());
  bt.minta('kembali', 'iPadPertama');
  harap('iPad kembali: tersambung tanpa memasangkan ulang', await status('tersambung') && await bt.sampai('iklan', (k) => !k.nyala), bt.kejadian);
  bt.kejadian.length = 0;
  await klik('beranda');
  harap('laporan mengalir lagi', await sampai(() => bt.laporan(2).join() === '0100,0000'), bt.laporan(2));

  /* ---------- iPad yang sama juga memakai laptop ini sebagai pengeras suara ---------- */
  bt.kejadian.length = 0;
  bt.minta('suara', 'iPadPertama');
  await tunggu(3200);
  harap('suaranya menyusul: kendalinya tidak terganggu', await j.nilai("keadaan === 'tersambung'") && !bt.berapa('diputuskan') && !bt.berapa('iklan'), bt.kejadian);
  bt.minta('putus', 'iPadPertama', 'le');
  harap('mouse dan keyboardnya pergi, suaranya tinggal: diiklankan lagi', await bt.sampai('iklan', (k) => k.nyala), bt.kejadian);
  harap('suaranya dilepas supaya iPad bisa kembali', await status('suara') && /iPadPertama is connected as a speaker/.test(await tulisan()) &&
    await bt.sampai('diputuskan') && await status('menunggu'), [await tulisan(), bt.kejadian]);
  bt.minta('kembali', 'iPadPertama');
  harap('lalu iPad kembali', await status('tersambung'), await tulisan());
  bt.minta('putus', 'iPadPertama');
  await status('menunggu');
  bt.kejadian.length = 0;
  bt.minta('suara', 'iPadPertama');
  await tunggu(300);
  harap('pengeras suara saja belum berarti tersambung', await j.nilai("keadaan === 'menunggu'") && !bt.berapa('iklan'), [await tulisan(), bt.kejadian]);
  bt.minta('kembali', 'iPadPertama');
  harap('mouse dan keyboardnya menyusul: tersambung tanpa diputuskan dulu', await status('tersambung') && !bt.berapa('diputuskan'), bt.kejadian);
  bt.minta('putus', 'iPadPertama');
  await status('menunggu');
  bt.kejadian.length = 0;
  for (let i = 1; i <= 3; i++) {
    bt.minta('suara', 'iPadPertama');
    await sampai(() => bt.berapa('diputuskan') === i);
    await status('menunggu');
  }
  bt.minta('suara', 'iPadPertama');
  harap('iPad berkeras memilih suara: diminta memasangkan ulang', await status('lupa') && /Forget This Device/.test(await tulisan()), [await tulisan(), bt.kejadian]);
  await tunggu(5500);
  harap('dan sesudah tiga kali tidak dilawan lagi', bt.berapa('diputuskan') === 3 && await j.nilai("keadaan === 'lupa'"), [await tulisan(), bt.kejadian]);
  bt.minta('putus', 'iPadPertama');
  bt.minta('kembali', 'iPadPertama');
  harap('kalau iPad datang juga, tetap diterima', await status('tersambung'), await tulisan());
  bt.kejadian.length = 0;
  d.kejadian.length = 0;
  bt.minta('basi', 'iPadPertama');
  harap('hilang tanpa BlueZ dikabari: dibetulkan, dan iPad ditunggu lagi', await status('menunggu', 12000) && bt.berapa('diputuskan') === 1 &&
    !d.kejadian.some((k) => k.state === 'dilepas'), [await tulisan(), bt.kejadian]);
  bt.minta('kembali', 'iPadPertama');
  harap('dan bisa tersambung lagi', await status('tersambung'), await tulisan());

  /* ---------- Blueman memanggil iPad ini tiap menit ---------- */
  harap('tanpa Blueman tidak ada yang ditanyakan', await j.nilai('!diusik'));
  /* Setelan tiruannya berupa berkas; di mesin yang sibuk programnya baru membacanya sesaat kemudian. */
  const dipanggilBlueman = async (keadaannya) => {
    blueman('set', `[('${alamatBt('iPadPertama')}', '0'), ('AA:BB', '1')]`);
    for (let i = 0; i < 6; i++) {
      await j.kirim('Page.reload');
      await tunggu(500);
      await sampai(async () => { try { return await j.nilai(`keadaan === '${keadaannya}'`); } catch { return false; } });
      if (await j.nilai('diusik')) break;
      await tunggu(1000);
    }
    return sampai(async () => /Blueman keeps calling/.test(await tulisan()));
  };
  harap('dipanggil Blueman: ditawarkan dihentikan', await dipanggilBlueman('tersambung'), await tulisan());
  await klik('ya');
  harap('dihentikan, dan hanya untuk iPad ini', await sampai(async () => !/Blueman/.test(await tulisan())) && blueman('get') === "[('AA:BB', '1')]", blueman('get'));

  /* ---------- halaman dimuat ulang ---------- */
  bt.kejadian.length = 0;
  await j.kirim('Page.reload');
  await tunggu(500);
  harap('halaman dimuat ulang tetap tersambung', await status('tersambung') && !bt.kejadian.some((k) => k.event === 'diputuskan'), bt.kejadian);

  /* ---------- iPad lain, ditolak ---------- */
  bt.minta('putus', 'iPadPertama');
  await status('menunggu');
  harap('dipanggil Blueman selagi menunggu iPad: juga diberi tahu', await dipanggilBlueman('menunggu'), await tulisan());
  await klik('tidak');
  harap('boleh dibiarkan', await sampai(async () => /Waiting for the iPad/.test(await tulisan())), await tulisan());
  blueman('set', '[]');
  bt.kejadian.length = 0;
  bt.minta('pasang', 'iPadLain', 'izin');
  harap('tanpa kode: ditanyakan', await status('kode') && /Allow this iPad/.test(await tulisan()), await tulisan());
  await klik('tidak');
  harap('ditolak', (await bt.sampai('dipasangkan'))?.galat === 'org.bluez.Error.Rejected' && await status('menunggu'), bt.kejadian);
  bt.kejadian.length = 0;
  bt.minta('pasang', 'iPadKetik', 'ketik');
  await bt.sampai('berlangganan');
  harap('kode yang diketik di iPad', await status('tersambung') && d.kejadian.some((k) => k.event === 'ipad' && k.state === 'ketik'), d.kejadian);
  harap('ketikan tidak terbaca program lain di bus sistem', !bt.kejadian.some((k) => k.event === 'bocor'), bt.kejadian);

  /* ---------- Bluetooth dimatikan, lalu layanannya berhenti ---------- */
  bt.kejadian.length = 0;
  bt.minta('mati');
  harap('Bluetooth dimatikan: diberi tahu', await status('gagal') && /Try again/.test(await tulisan()), await tulisan());
  await klik('ya');
  harap('coba lagi menyalakannya', (await bt.sampai('adaptor'))?.nyala && await status('menunggu'), bt.kejadian);
  await bt.berhenti();
  harap('layanan Bluetooth berhenti: diberi tahu', await status('gagal'), await tulisan());
  bt = bluez({ BLUEZ_MATI: '1' });
  await bt.sampai('siap');
  await klik('ya');
  harap('pulih sesudah layanannya kembali', await status('menunggu'), await tulisan());

  /* ---------- jendela ditutup ---------- */
  bt.minta('pasang', 'iPadPertama', 'kode');
  await status('kode');
  await klik('ya');
  await status('tersambung');
  harap('tidak ada galat di halaman', j.catatan.length === 0, j.catatan);
  d.kejadian.length = 0;
  j.kirim('Page.close');
  harap('jendela ditutup: iPad dilepas', await bt.sampai('diputuskan') && await d.sampai((k) => k.event === 'ipad' && k.state === 'ditutup'), d.kejadian);
  await jendelaHilang();
  harap('pemasangan perangkat lain kembali ke desktop', await bt.sampai('agen dicabut'), bt.kejadian);
  bt.kejadian.length = 0;
  bt.minta('kembali', 'iPadPertama');
  harap('iPad yang terlanjur kembali sebagai mouse dan keyboard dilepas', await bt.sampai('diputuskan'), bt.kejadian);
  bt.kejadian.length = 0;
  bt.minta('suara', 'iPadPertama');
  await tunggu(2500);
  harap('tetapi boleh tersambung sebagai pengeras suara', !bt.berapa('diputuskan'), bt.kejadian);
  bt.minta('basi', 'iPadPertama');
  harap('kendalinya mati: sambungan yang sudah tidak ada tetap dibetulkan', await sampai(() => bt.berapa('diputuskan') === 1, 10000), bt.kejadian);
  bt.kejadian.length = 0;
  bt.minta('suara', 'iPadPertama');
  d.kejadian.length = 0;
  d.panel('KendaliIpad');
  j = await halamanTerbuka(portJendela, '/ipad.html');
  harap('bisa dibuka lagi: pengeras suaranya dialihkan', j && await d.sampai((k) => k.event === 'ipad' && k.state === 'suara') &&
    await bt.sampai('diputuskan') && await status('menunggu'), [d.kejadian, bt.kejadian]);
  harap('layanannya tetap terpasang selama itu', !bt.kejadian.some((k) => k.event.startsWith('layanan')), bt.kejadian);
  bt.minta('kembali', 'iPadPertama');
  harap('iPad yang sama langsung tersambung', await status('tersambung'), bt.kejadian);
  bt.kejadian.length = 0;
  await j.nilai("kirim('G', [KHUSUS.beranda]); kirim('K', [0]); true");
  harap('dimatikan selagi tombol khusus ditekan: tombolnya dilepas', await sampai(() => bt.laporan(2).join() === '0100,0000'), bt.laporan(2));
  await bt.sampai('diputuskan');
  bt.kejadian.length = 0;
  await j.nilai("kirim('K', [1]); true");
  await bt.sampai('iklan', (k) => k.nyala);
  bt.minta('kembali', 'iPadPertama');
  await status('tersambung');

  /* ---------- dipasangkan ulang di iPad: BlueZ mengirim semuanya dua kali ---------- */
  bt.kejadian.length = 0;
  bt.minta('ulang', 'iPadPertama');
  harap('langganan ganda dibersihkan sesudah iPad selesai', await bt.sampai('layanan dicabut') &&
    bt.kejadian.findIndex((k) => k.event === 'berlangganan') < bt.kejadian.findIndex((k) => k.event === 'layanan dicabut'), bt.kejadian);
  harap('iPad berlangganan lagi', await sampai(() => bt.kejadian.filter((k) => k.event === 'berlangganan').length >= 2), bt.kejadian);
  await tunggu(2000);
  harap('sekali saja, dan tetap tersambung', bt.kejadian.filter((k) => k.event === 'layanan dicabut').length === 1 && await j.nilai("keadaan === 'tersambung'"), bt.kejadian);
  bt.minta('putus', 'iPadPertama');
  await status('menunggu');

  /* ---------- iPad yang mengingat susunan layanan lama ---------- */
  bt.kejadian.length = 0;
  bt.minta('diam', 'iPadLama', 'sembuh');
  harap('menyambung tanpa memakai: diberi tahu', await status('hampir') && (await tulisan()).includes('iPadLama is connected'), await tulisan());
  harap('layanannya diumumkan ulang, lalu tersambung', await status('tersambung', 12000) && bt.kejadian.some((k) => k.event === 'layanan dicabut'), bt.kejadian);
  await bt.sampai('berlangganan', (k) => k.nama === 'iPadLama');
  bt.minta('putus', 'iPadLama');
  await status('menunggu');
  bt.minta('diam', 'iPadBandel', 'tetap');
  harap('tetap tidak memakai: diminta memasangkan ulang', await status('lupa', 16000) && /Forget This Device/.test(await tulisan()), await tulisan());
  bt.kejadian.length = 0;
  await klik('ya');
  harap('coba lagi: diiklankan lagi', await status('menunggu'), await tulisan());
  harap('dan sambungan yang lama diputuskan', await bt.sampai('diputuskan', (k) => k.path.endsWith('iPadBandel')), bt.kejadian);
  bt.minta('sebentar', 'iPadKunciLama');
  await tunggu(800);
  harap('pergi seketika satu kali: belum tentu apa-apa', await j.nilai("keadaan === 'menunggu'"), await tulisan());
  bt.minta('sebentar', 'iPadKunciLama');
  harap('dua kali: diminta memasangkan ulang', await status('lupa') && /Forget This Device/.test(await tulisan()), await tulisan());
  await klik('ya');
  harap('dan bisa dicoba lagi', await status('menunggu'), await tulisan());

  /* ---------- iPad mencerminkan layarnya ---------- */
  await j.nilai('localStorage.clear()');
  j.kirim('Page.close');
  await jendelaHilang();
  await uxplay.sampai('siap', 1);
  harap('UxPlay menyerahkan gambarnya ke program ini', uxplay.catatan('jalan').at(-1).argumen.includes('-vrtp'), uxplay.catatan('jalan'));
  bt.kejadian.length = 0;
  d.kejadian.length = 0;
  uxplay.minta('mulai', 'mendatar');
  j = await halamanTerbuka(portJendela, '/ipad.html');
  harap('jendelanya terbuka sendiri', j && await sampai(() => j.nilai('!kanvas.hidden')), await j?.nilai('JSON.stringify([keadaan, layar, gambar.statistik])'));
  harap('panel diberi tahu', await d.sampai((k) => k.event === 'ipad' && k.state === 'layar' && k.ukuran === '480x360'), d.kejadian);
  harap('gambar terakhir tampil walau layarnya lalu diam', await sampai(async () => mirip(await titikWarna(0.25, 0.25), KUNING)), await titikWarna(0.25, 0.25));
  harap('warna dan letaknya benar', mirip(await titikWarna(0.75, 0.25), HIJAU) && mirip(await titikWarna(0.25, 0.75), BIRU) && mirip(await titikWarna(0.75, 0.75), PUTIH));
  harap('tidak ada gambar yang terlewat', await j.nilai('gambar.statistik.buang === 0 && gambar.waktu === 21000'), await j.nilai('JSON.stringify([gambar.waktu, gambar.statistik])'));
  harap('gambarnya tidak tertutup kartu', await j.nilai("$('kartu').hidden"), await tulisan());
  harap('Bluetooth tidak dipakai sebelum diminta', await j.nilai("keadaan === 'diam'") && !bt.kejadian.some((k) => k.event === 'iklan'), bt.kejadian);
  await j.kirim('Page.reload');
  harap('halaman dimuat ulang: gambarnya kembali', await sampai(() => j.nilai('typeof kanvas !== "undefined" && !kanvas.hidden')) &&
    await sampai(async () => mirip(await titikWarna(0.25, 0.25), KUNING)), await titikWarna(0.25, 0.25));
  harap('pencerminannya tidak terputus karenanya', uxplay.catatan('jalan').length === 1, uxplay.catatan('jalan'));

  /* ---------- gambar dan kendali di satu jendela ---------- */
  await klik('kendali');
  harap('kendali dinyalakan dari jendela itu', await status('menunggu') && await bt.sampai('iklan', (k) => k.nyala), await tulisan());
  bt.minta('pasang', 'iPadLayar', 'kode');
  await status('kode');
  await klik('ya');
  const layarTersambung = Date.now();
  harap('tersambung: kartunya menyingkir', await status('tersambung') && await j.nilai("$('kartu').hidden && !$('cara').hidden"), await tulisan());
  await klikDi(0.5, 0.5);
  harap('mouse: klik gambar memegang pointer iPad', await sampai(() => j.nilai('dipegang()')));
  bt.kejadian.length = 0;
  const [tx, ty] = await letak(0.5, 0.5);
  await tetikus('mouseMoved', tx + 40, ty + 10);
  harap('mouse: gerakannya sampai', await sampai(() => bt.laporan(3).map(mouse).reduce((n, g) => n + g.x, 0) > 0), bt.laporan(3));
  await j.nilai('document.exitPointerLock()');

  await klik('sentuh');
  harap('sentuh: syaratnya dijelaskan sekali', /Zoom/.test(await tulisan()), await tulisan());
  await klik('ya');
  harap('sentuh: penjelasannya menyingkir', await j.nilai("$('kartu').hidden"));
  bt.kejadian.length = 0;
  await klikDi(0.25, 0.5);
  harap('sentuh: klik menjadi satu ketukan di titik itu', await sampai(() => bt.laporan(4).length === 2) &&
    sama(jari(bt.laporan(4)[0]), [[1, 0, 5000, 2500]]) && sama(jari(bt.laporan(4)[1]), [[0, 0, 5000, 2500]]), bt.laporan(4).map(jari));
  await klik('putar');
  bt.kejadian.length = 0;
  await klikDi(0.25, 0.5);
  harap('sentuh: iPad yang mendatar ke arah lain', await sampai(() => bt.laporan(4).length === 2) && sama(jari(bt.laporan(4)[0]), [[1, 0, 5000, 7500]]), bt.laporan(4).map(jari));
  await klik('putar');
  bt.kejadian.length = 0;
  await klikDi(0.5, 0.5, 'right');
  const tahan = await sampai(() => bt.laporan(4).length === 2 && bt.kejadian.filter((k) => k.nomor === 4).map((k) => k.waktu));
  harap('sentuh: klik kanan menjadi tekan lama', tahan && tahan[1] - tahan[0] >= 600 && tahan[1] - tahan[0] < 900, tahan);
  bt.kejadian.length = 0;
  await tetikus('mousePressed', ...await letak(0.3, 0.5));
  for (let i = 1; i <= 10; i++) { await tetikus('mouseMoved', ...await letak(0.3 + i * 0.04, 0.5), { buttons: 1, button: 'left' }); await tunggu(12); }
  await tetikus('mouseReleased', ...await letak(0.7, 0.5));
  await sampai(() => jari(bt.laporan(4).at(-1) ?? '')[0]?.[0] === 0);
  const seret = bt.laporan(4).map(jari).flat();
  harap('sentuh: menyeret', seret.length > 5 && seret.every((x, i) => !i || x[3] >= seret[i - 1][3]) && sama([seret.at(-1)], [[0, 0, 5000, 7000]]), seret);
  bt.kejadian.length = 0;
  await tetikus('mouseWheel', ...await letak(0.5, 0.5), { deltaX: 0, deltaY: 120 });
  await sampai(() => jari(bt.laporan(4).at(-1) ?? '')[0]?.[0] === 0);
  const gulir = bt.laporan(4).map(jari).flat();
  harap('sentuh: roda menjadi satu jari yang mengusap halus', gulir.length > 5 && gulir[0][0] === 1 && gulir.at(-1)[2] > gulir[0][2] + 500 &&
    gulir.every((x, i) => !i || (x[2] >= gulir[i - 1][2] && x[2] - gulir[i - 1][2] < 1500)), gulir);
  bt.kejadian.length = 0;
  for (let i = 0; i < 3; i++) await tetikus('mouseWheel', ...await letak(0.5, 0.5), { deltaX: 0, deltaY: -120, modifiers: 2 });
  await sampai(() => bt.laporan(4).length && jari(bt.laporan(4).at(-1)).every((x) => x[0] === 0));
  const dua = bt.laporan(4).map(jari), jarak = (x) => Math.abs(x[0][3] - x[1][3]);
  harap('sentuh: Ctrl + roda merenggangkan dua jari', dua.length > 2 && dua.every((x) => x.length === 2 && x[0][1] !== x[1][1]) && jarak(dua.at(-1)) > jarak(dua[0]) * 1.8, dua);
  bt.kejadian.length = 0;
  await tombol('keyDown', 'KeyA', 'a');
  await tombol('keyUp', 'KeyA', 'a');
  harap('sentuh: keyboard langsung ke iPad', await sampai(() => bt.laporan(1).join() === '0000040000000000,0000000000000000'), bt.laporan(1));
  if (process.env.ADB) await sentuhDiAndroid(petaMentah);

  uxplay.minta('putar', 'tegak');
  harap('iPad diputar: gambarnya ikut', await sampai(() => j.nilai('kanvas.width === 360 && kanvas.height === 480')) &&
    await sampai(async () => mirip(await titikWarna(0.25, 0.25), KUNING)), await j.nilai('`${kanvas.width}x${kanvas.height}`'));
  bt.kejadian.length = 0;
  await klikDi(0.25, 0.75);
  harap('sentuh: letaknya benar sesudah diputar', await sampai(() => bt.laporan(4).length === 2) && sama(jari(bt.laporan(4)[0]), [[1, 0, 2500, 7500]]), bt.laporan(4).map(jari));
  await tetikus('mousePressed', ...await letak(0.5, 0.5));
  await sampai(() => bt.laporan(4).length === 3);
  await klik('mouse');
  harap('berganti cara: jarinya tidak tertinggal', await sampai(() => jari(bt.laporan(4).at(-1))[0][0] === 0), bt.laporan(4).map(jari));
  harap('tidak ada galat di halaman', j.catatan.length === 0, j.catatan);

  await tunggu(Math.max(0, 10500 - (Date.now() - layarTersambung)));
  bt.minta('putus', 'iPadLayar', 'laptop');
  harap('diputuskan dari laptop: gambarnya tetap', await sampai(async () => /iPad disconnected.*Connect again/.test(await tulisan())) &&
    await j.nilai('!kanvas.hidden'), await tulisan());
  await klik('tidak');
  harap('nanti saja: kartunya selesai', await sampai(() => j.nilai("$('kartu').hidden && keadaan === 'diam'")), await tulisan());
  await klik('kendali');
  harap('kendalinya bisa dinyalakan lagi', await status('menunggu'), await tulisan());
  bt.minta('kembali', 'iPadLayar');
  harap('tersambung lagi, kartunya menyingkir', await status('tersambung') && await sampai(() => j.nilai("$('kartu').hidden")), await tulisan());

  /* ---------- selesai mencerminkan ---------- */
  bt.kejadian.length = 0;
  d.kejadian.length = 0;
  uxplay.minta('henti');
  harap('iPad selesai: jendelanya menutup diri', await jendelaHilang() && d.kejadian.some((k) => k.event === 'ipad' && k.state === 'layar_habis'), d.kejadian);
  harap('dan iPad dilepas', await bt.sampai('diputuskan'), bt.kejadian);
  uxplay.minta('mulai', 'tegak');
  j = await halamanTerbuka(portJendela, '/ipad.html');
  harap('mencerminkan lagi: jendela dan kendalinya kembali', j && await sampai(() => j.nilai('!kanvas.hidden')) && await status('menunggu') &&
    /Waiting for the iPad/.test(await tulisan()), await tulisan());
  uxplay.minta('henti');
  await jendelaHilang();
  bt.minta('mati');
  await tunggu(300);
  bt.kejadian.length = 0;
  uxplay.minta('mulai', 'tegak');
  j = await halamanTerbuka(portJendela, '/ipad.html');
  await sampai(() => j.nilai('!kanvas.hidden'));
  await tunggu(1000);
  harap('Bluetooth sedang dimatikan: tidak dinyalakan diam-diam', await j.nilai("keadaan === 'diam' && $('kartu').hidden") && !bt.berapa('adaptor'),
    [await tulisan(), bt.kejadian]);
  await klik('kendali');
  harap('baru menyala kalau diminta', (await bt.sampai('adaptor'))?.nyala && await status('menunggu'), [await tulisan(), bt.kejadian]);
  await klik('tidak');
  harap('nanti saja: tinggal gambarnya', await status('diam') && await j.nilai("$('kartu').hidden && !$('kendali').hidden"), await tulisan());
  j.kirim('Page.close');
  await jendelaHilang();
  harap('jendela ditutup: pencerminannya diakhiri', await uxplay.sampai('jalan', 2) && await uxplay.sampai('siap', 2), uxplay.catatan('jalan'));
  uxplay.minta('mulai', 'mendatar');
  j = await halamanTerbuka(portJendela, '/ipad.html');
  harap('sesudah itu bisa mulai lagi, tanpa Bluetooth', j && await sampai(() => j.nilai('!kanvas.hidden')) && await status('diam'), await tulisan());
  await j.nilai('gambar.saat.tidakBisa()');
  harap('gambar tidak bisa tampil: UxPlay memakai jendelanya sendiri', await uxplay.sampai('jalan', 3) &&
    !uxplay.catatan('jalan').at(-1).argumen.includes('-vrtp') && uxplay.catatan('jalan').at(-1).argumen.includes('xvimagesink'), uxplay.catatan('jalan').at(-1));
  harap('dan sebabnya disebutkan', /can’t be shown here/.test(await tulisan()), await tulisan());
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  harap('receive berhenti rapi', await d.berhenti() === 0);
  await bt?.berhenti();
  bus.kill();
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
