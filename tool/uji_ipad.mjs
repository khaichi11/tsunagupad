#!/usr/bin/env node
/* Uji kendali iPad (src/bthid.c, src/ipad.c, web/ipad.js) dengan BlueZ dan iPad tiruan:
 * pemasangan, mouse, keyboard, tombol khusus, putus-sambung, dan Bluetooth yang mati.
 * Bus sistemnya buatan sendiri, jadi Bluetooth komputer ini tidak tersentuh. Hanya Linux:
 *
 *   dbus-run-session -- node tool/uji_ipad.mjs PROGRAM
 *
 * Bila ADB diisi (mis. ADB="adb -s emulator-5554"), laporan yang dikirim program juga
 * dimainkan di emulator Android untuk memastikan sistem sungguhan membacanya sama.
 * SPDX-License-Identifier: MIT
 */
import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADB, ARG_ADB } from './android.mjs';
import { bersihkan, jalankan, portJendela } from './daemon.mjs';
import { halamanTerbuka, harap, lulus, tunggu } from './peramban.mjs';

const [, , program] = process.argv;
const sampai = async (f, ms = 8000) => {
  for (const batas = Date.now() + ms; Date.now() < batas; await tunggu(20)) { const v = await f(); if (v) return v; }
  return null;
};

const bus = spawn('dbus-daemon', ['--session', '--nofork', '--print-address=1'], { stdio: ['ignore', 'pipe', 'inherit'] });
const alamat = await new Promise((ok) => { bus.stdout.once('data', (d) => ok(String(d).trim())); });
const ENV = { DBUS_SYSTEM_BUS_ADDRESS: alamat };

function bluez(tambahan = {}) {
  const p = spawn('python3', [path.join(path.dirname(fileURLToPath(import.meta.url)), 'bluez_tiruan.py')],
    { env: { ...process.env, ...ENV, ...tambahan }, stdio: ['pipe', 'pipe', 'inherit'] });
  const kejadian = [];
  let sisa = '';
  p.stdout.on('data', (d) => {
    const baris = (sisa + d).split('\n');
    sisa = baris.pop();
    for (const x of baris) {
      const k = JSON.parse(x);
      kejadian.push(k);
      if (k.event === 'laporan') semua.push([k.nomor, ...Buffer.from(k.isi, 'hex')]);
    }
  });
  return {
    kejadian,
    minta: (...kata) => p.stdin.write(`${kata.join(' ')}\n`),
    sampai: (nama, cocok = () => true) => sampai(() => kejadian.find((k) => k.event === nama && cocok(k))),
    laporan: (n) => kejadian.filter((k) => k.event === 'laporan' && k.nomor === n).map((k) => k.isi),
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
  for (const report of semua) { perintah({ command: 'report', report }); await tunggu(5); }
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

const semua = [];
const kemampuan = () => JSON.parse(execFileSync(program, ['capabilities'], { env: { ...process.env, ...ENV }, encoding: 'utf8' })).ipad;
let bt = null, j = null;
const d = jalankan(program, ['receive', '--no-airplay', '--no-cable', '--no-localsend'], ENV);
const status = (s, ms = 8000) => sampai(() => j.nilai(`keadaan === ${JSON.stringify(s)}`), ms);
const tulisan = () => j.nilai("[$('judul'), $('isi'), $('kode'), $('ya'), $('tidak')].map((e) => (e.hidden || e.parentNode.hidden ? '' : e.textContent)).join(' | ')");
const klik = async (id) => {
  const { x, y } = JSON.parse(await j.nilai(`(() => { const r = $(${JSON.stringify(id)}).getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 }); })()`));
  await tetikus('mousePressed', x, y);
  await tetikus('mouseReleased', x, y);
};
const tetikus = (type, x, y, lain = {}) => j.kirim('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' || type === 'mouseWheel' ? 'none' : 'left', clickCount: 1, ...lain });
const tombol = (type, code, key = code) => j.kirim('Input.dispatchKeyEvent', { type, code, key });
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

  bt.minta('pasang', 'iPadPertama', 'kode');
  harap('kode pemasangan tampil lengkap dengan nol di depan', await status('kode') && (await tulisan()).includes('007 421'), await tulisan());
  await klik('ya');
  harap('pemasangan disetujui', (await bt.sampai('dipasangkan'))?.galat === null, bt.kejadian.slice(-3));
  const langganan = await bt.sampai('berlangganan');
  harap('iPad berlangganan laporan', langganan && JSON.stringify(langganan.rujukan) === '[[1,1],[1,2],[2,1],[3,1]]', langganan);
  const petaMentah = (await bt.sampai('peta')).isi;
  const peta = bacaPeta(petaMentah);
  harap('peta laporan terbaca utuh dan ukurannya cocok', JSON.stringify(peta.ukuran) === '{"1":8,"2":2,"3":7}', peta);
  harap('tombol khusus sesuai urutan yang dipakai program', JSON.stringify(peta.usage[2].slice(0, 5)) === '[64,545,430,101,48]' && peta.usage[2].length === 12, peta.usage);
  harap('tersambung, dengan nama iPad-nya', await status('tersambung') && (await tulisan()).startsWith('iPadPertama'), await tulisan());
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
    for (let i = 0; i < 300; i++) { bidang.dispatchEvent(new MouseEvent('mousemove', { movementX: 2, movementY: -1, bubbles: true })); await new Promise((r) => setTimeout(r, 1)); }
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

  if (process.env.ADB) await diAndroid(petaMentah);

  /* ---------- pergi lalu kembali ---------- */
  bt.kejadian.length = 0;
  bt.minta('putus', 'iPadPertama');
  harap('iPad pergi: diiklankan lagi', await bt.sampai('iklan', (k) => k.nyala) && await status('menunggu'), await tulisan());
  bt.minta('kembali', 'iPadPertama');
  harap('iPad kembali: tersambung tanpa memasangkan ulang', await status('tersambung') && await bt.sampai('iklan', (k) => !k.nyala), bt.kejadian);
  bt.kejadian.length = 0;
  await klik('beranda');
  harap('laporan mengalir lagi', await sampai(() => bt.laporan(2).join() === '0100,0000'), bt.laporan(2));

  /* ---------- halaman dimuat ulang ---------- */
  await j.kirim('Page.reload');
  await tunggu(500);
  harap('halaman dimuat ulang tetap tersambung', await status('tersambung') && !bt.kejadian.some((k) => k.event === 'diputuskan'), bt.kejadian);

  /* ---------- iPad lain, ditolak ---------- */
  bt.minta('putus', 'iPadPertama');
  await status('menunggu');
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
  d.panel('KendaliIpad');
  j = await halamanTerbuka(portJendela, '/ipad.html');
  harap('bisa dibuka lagi', j && await status('menunggu'));
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  harap('receive berhenti rapi', await d.berhenti() === 0);
  await bt?.berhenti();
  bus.kill();
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
