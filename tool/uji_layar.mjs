#!/usr/bin/env node
/* Uji "Ubuntu ke iPad" ujung ke ujung: gnome-shell sungguhan tanpa layar, program
 * sungguhan, dan halaman iPad di peramban. Yang diperiksa gambar yang benar-benar
 * sampai, kendali yang mendarat di titik yang benar, dan pulih sendiri sesudah layar
 * dikunci atau resolusinya diubah.
 *
 *   dbus-run-session -- node tool/uji_layar.mjs PROGRAM [--encoder E] [--colok MONITOR] [--ukur]
 *
 * --colok: hasil build tool/monitor_colok.c, monitor lain yang dicolok dan dicabut selama uji.
 * --ukur hanya mengukur jeda dan kelancaran untuk tiap kualitas.
 * SPDX-License-Identifier: MIT
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bersihkan, izinkan, jalankan, kode, port, rumah } from './daemon.mjs';
import { bukaGnome } from './desktop.mjs';
import { hex, rahasia, sidik } from './hp_tiruan.mjs';
import { bukaPeramban, harap, lulus, tunggu } from './peramban.mjs';

const program = path.resolve(process.argv[2]), sisa = process.argv.slice(3);
const nilai = (nama, bawaan) => (sisa.includes(nama) ? sisa[sisa.indexOf(nama) + 1] : bawaan);
const encoder = nilai('--encoder', 'auto');
const ukuran = nilai('--ukuran', '2560x1600');
const colok = nilai('--colok', '') && path.resolve(nilai('--colok', ''));
const AWAL = `localStorage.setItem('tsunagupad.perangkat', '${Buffer.from(rahasia).toString('base64')}')`;
/* Lewat alamat jaringan, seperti iPad: 127.0.0.1 dianggap kabel dan tidak memakai WebRTC. */
const alamat = Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address;

const gnome = await bukaGnome({ ukuran: process.env.HZ ? `${ukuran}@${process.env.HZ}` : ukuran, pipewire: true });
const lingkungan = { ...gnome.env, WAYLAND_DISPLAY: '' };
/* JEJAK=folder: jejak GStreamer dan PipeWire tiap program disimpan, untuk kegagalan yang hanya muncul di CI. */
let ke = 0;
const jejak = () => process.env.JEJAK ? { GST_DEBUG: '2,pipewire*:6', GST_DEBUG_NO_COLOR: '1', GST_DEBUG_FILE: path.join(process.env.JEJAK, `gst-${++ke}.log`),
  PIPEWIRE_DEBUG: '3,pw.stream:4,mod.client-node:4,conn.client-node:4', PIPEWIRE_LOG: path.join(process.env.JEJAK, `pw-${ke}.log`) } : {};
const berbagi = (...lain) => jalankan(program, ['share', '--encoder', encoder, '--pen', 'mouse', '--no-localsend', ...lain], { ...lingkungan, ...jejak() });

/* Jam dalam bentuk 16 kotak hitam putih di pojok kiri atas, diganti setiap frame. */
const PASANG_JAM = `const {Clutter, GLib, St} = imports.gi;
  global.jam?.destroy();
  const w = global.jam = new St.Widget({style: 'background-color: black', width: global.stage.width / 2, height: global.stage.height / 10});
  Main.layoutManager.uiGroup.add_child(w);
  const k = [...Array(16).keys()].map((i) => { const a = new St.Widget({style: 'background-color: white', x: i * w.width / 16, width: w.width / 16, height: w.height});
    w.add_child(a); return a; });
  const l = new Clutter.Timeline({actor: w, duration: 60000, repeat_count: -1});
  l.connect('new-frame', () => { const t = Math.floor(GLib.get_real_time() / 1000); k.forEach((a, i) => { a.opacity = (t >> i) & 1 ? 255 : 0; }); });
  l.start(); w._l = l; return true;`;
/* Yang dilihat peramban: waktu di gambar dibandingkan dengan jam komputer saat frame itu ditampilkan. */
const BACA_JAM = `(async (lama) => { const v = document.querySelector('video'); const c = new OffscreenCanvas(16, 1), g = c.getContext('2d', {willReadFrequently: true});
  const hasil = [], selesai = performance.now() + lama;
  let awal = 0, akhir = 0; await new Promise((ok) => { const satu = (now, meta) => { awal ||= meta.presentedFrames; akhir = meta.presentedFrames;
    const lebar = v.videoWidth / 32;
    for (let i = 0; i < 16; i++) g.drawImage(v, (i + .3) * lebar, v.videoHeight * .03, lebar * .4, v.videoHeight * .04, i, 0, 1, 1);
    const d = g.getImageData(0, 0, 16, 1).data; let t = 0; for (let i = 0; i < 16; i++) if (d[i * 4] > 127) t |= 1 << i;
    const kini = performance.timeOrigin + performance.now();
    hasil.push([(Math.floor(kini) - t) & 0xffff, now, t]);
    performance.now() < selesai ? v.requestVideoFrameCallback(satu) : ok(); };
    v.requestVideoFrameCallback(satu); setTimeout(ok, lama + 3000); });
  return {hasil, tampil: akhir - awal + 1}; })`;

const persen = (a, p) => a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] : NaN;
const STATS = `(async () => { const s = [...(await pc.getStats()).values()].find((x) => x.type === 'inbound-rtp' && x.kind === 'video');
  return { t: s.timestamp, terima: s.framesReceived, dekode: s.framesDecoded, buang: s.framesDropped, lama: s.totalDecodeTime, antre: s.jitterBufferDelay, keluar: s.jitterBufferEmittedCount, bita: s.bytesReceived }; })()`;
async function ukur(h, lama = 4000) {
  const a = await h.nilai(STATS);
  const { hasil: semua, tampil } = await h.nilai(`${BACA_JAM}(${lama})`);
  const b = await h.nilai(STATS), dt = (b.t - a.t) / 1000, n = b.dekode - a.dekode;
  const jeda = semua.map(([j]) => j).filter((j) => j < 5000);
  const baru = semua.filter(([, , t], i) => !i || t !== semua[i - 1][2]);
  const jarak = baru.slice(1).map(([, now], i) => now - baru[i][1]);
  const langkah = baru.slice(1).map(([, , t], i) => (t - baru[i][2]) & 0xffff);
  const rata = langkah.reduce((a, b) => a + b, 0) / Math.max(langkah.length, 1);
  return {
    terima: Math.round((b.terima - a.terima) / dt), dekode: `${Math.round(n / dt)}@${((b.lama - a.lama) / n * 1000).toFixed(1)}ms`, buang: b.buang - a.buang,
    antre: Math.round((b.antre - a.antre) / (b.keluar - a.keluar) * 1000), mbps: Math.round((b.bita - a.bita) * 8 / dt / 1e5) / 10,
    ditampilkan: Math.round(tampil / lama * 1000), dibaca: Math.round(semua.length / lama * 1000), fps: Math.round(baru.length / lama * 10000) / 10, jeda: persen(jeda, .5), jeda95: persen(jeda, .95),
    jarak95: Math.round(persen(jarak, .95) * 10) / 10, tersendat: jarak.filter((x) => x > 40).length,
    goyang: Math.round(Math.sqrt(langkah.reduce((a, b) => a + (b - rata) ** 2, 0) / Math.max(langkah.length, 1)) * 10) / 10,
  };
}
const buka = (alamatnya = alamat) => peramban.halaman(`http://${alamatnya}:${port}/#k=${kode()}`, AWAL);
const TAMPIL = `ready && overlay.hidden && video.videoWidth > 0 && video.currentTime > 0`;
const keadaan = (h) => h.nilai(`document.body.innerText.trim().replace(/\\s+/g, ' ').slice(0, 200)`);
/* Kotak hijau di tengah monitor utama; sekaligus tombol yang menghitung kliknya. */
const PASANG_KOTAK = `const {St} = imports.gi; global.kotak?.destroy(); global.diklik = 0;
  const {x, y, width: w, height: h} = Main.layoutManager.primaryMonitor;
  const b = global.kotak = new St.Button({style: 'background-color: #20c060', x: x + Math.round(w * .4), y: y + Math.round(h * .4), width: Math.round(w * .2), height: Math.round(h * .2)});
  Main.layoutManager.addTopChrome(b); b.connect('clicked', () => { global.diklik++; }); return true;`;
/* Warna gambar yang diterima di titik itu (0..1). */
const WARNA = (x, y) => `(() => { const v = window.kabel?.kanvas ?? (kabel ? kabel.kanvas : video), w = kabel?.lebar || video.videoWidth, t = kabel?.tinggi || video.videoHeight;
  const c = new OffscreenCanvas(1, 1), g = c.getContext('2d'); g.drawImage(v, ${x} * w, ${y} * t, 1, 1, 0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3); })()`;
const hijau = (c) => c && c[1] > 140 && c[0] < 110 && c[2] < 150;
/* Tiap perubahan harus sampai, bukan hanya gambar pertamanya. Dengan animasi, warnanya baru
 * berganti di frame terakhir, tepat sesudah frame sebelumnya, dan tidak ada lagi yang menyusul. */
async function berubah(h, nama, animasi = 0) {
  const lama = [];
  for (let i = 0; i < (animasi ? 16 : 8); i++) {
    const mulai = Date.now() + animasi, jadi = `global.kotak.style = 'background-color: ${i % 2 ? '#20c060' : '#2040e0'}'`;
    gnome.js(animasi ? `const {Clutter} = imports.gi, k = global.kotak, l = global.garis = new Clutter.Timeline({actor: k, duration: ${animasi}}); let n = 0;
      l.connect('new-frame', () => { k.style = 'background-color: #' + (n++ % 2 ? 'd02020' : 'c03010'); }); l.connect('completed', () => { ${jadi}; }); l.start(); return 1;` : `${jadi}; return 1;`);
    const ok = await h.sampai(`(([r, g, b]) => ${i % 2 ? 'g > 140 && b < 150' : 'b > 150 && g < 120'})(${WARNA(.5, .5)})`, 3000);
    lama.push(ok ? Date.now() - mulai : 9999);
    await tunggu(120);
  }
  harap(nama, Math.max(...lama) < 1000 && persen(lama, .5) < 300, lama);
}
/* Titik di gambar (0..1) menjadi titik di halaman, seperti jari yang menyentuhnya. */
const DI_HALAMAN = (x, y) => `(() => { const k = (kabel ? kabel.kanvas : video).getBoundingClientRect(), vw = kabel?.lebar || video.videoWidth, vh = kabel?.tinggi || video.videoHeight;
  const s = Math.min(k.width / vw, k.height / vh); return [k.left + (k.width - vw * s) / 2 + ${x} * vw * s, k.top + (k.height - vh * s) / 2 + ${y} * vh * s]; })()`;
async function sentuh(h, x, y, geser = true) {
  const [px, py] = await h.nilai(DI_HALAMAN(x, y));
  const t = { x: px, y: py, button: 'left', clickCount: 1, pointerType: 'mouse' };
  if (geser) await h.kirim('Input.dispatchMouseEvent', { ...t, type: 'mouseMoved', button: 'none' });
  await h.kirim('Input.dispatchMouseEvent', { ...t, type: 'mousePressed' });
  await h.kirim('Input.dispatchMouseEvent', { ...t, type: 'mouseReleased' });
}
/* Penunjuk GNOME harus sampai di titik yang sama, paling jauh 1% layar. */
async function mendarat(h, nama, titik, area) {
  const hasil = [];
  for (const [x, y] of titik) {
    await sentuh(h, x, y);
    await tunggu(250);
    const [gx, gy] = gnome.js('return global.get_pointer().slice(0, 2);'), a = gnome.js(area);
    hasil.push([x, y, Math.round((gx - a.x) / a.width * 1000) / 1000, Math.round((gy - a.y) / a.height * 1000) / 1000]);
  }
  harap(nama, hasil.every(([x, y, gx, gy]) => Math.abs(x - gx) < .01 && Math.abs(y - gy) < .01), hasil);
}
const UTAMA = `const m = Main.layoutManager.primaryMonitor; return {x: m.x, y: m.y, width: m.width, height: m.height};`;
const KEDUA = UTAMA.replace('primaryMonitor', 'monitors.find((m) => m !== Main.layoutManager.primaryMonitor)');
const TITIK = [[.1, .2], [.5, .5], [.9, .85]];
/* Dua monitor ditata seperti lewat Pengaturan GNOME: yang bukan utama di kiri atau di kanan. */
const TATA = (diKiri) => `const {Gio, GLib} = imports.gi; const D = 'org.gnome.Mutter.DisplayConfig', J = '/org/gnome/Mutter/DisplayConfig';
  Gio.DBus.session.call(D, J, D, 'GetCurrentState', null, null, 0, -1, null, (b, r) => { const st = b.call_finish(r).recursiveUnpack();
    const satu = (utama) => { const l = st[2].find((q) => q[4] === utama), n = l[5][0][0], m = st[1].find((q) => q[0][0] === n)[1].find((q) => q[6]['is-current']);
      return {skala: l[2], lebar: Math.round(m[1] / l[2]), isi: [[n, m[0], {}]]}; };
    const u = satu(true), k = satu(false);
    b.call(D, J, D, 'ApplyMonitorsConfig', new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', [st[0], 1, [
      [${diKiri} ? k.lebar : 0, 0, u.skala, 0, true, u.isi], [${diKiri} ? 0 : u.lebar, 0, k.skala, 0, false, k.isi]], {}]), null, 0, -1, null, null); }); return true;`;
/* Skala monitor diubah seperti lewat Pengaturan GNOME. */
const SKALA = (s) => `const {Gio, GLib} = imports.gi; const D = 'org.gnome.Mutter.DisplayConfig', J = '/org/gnome/Mutter/DisplayConfig';
  Gio.DBus.session.call(D, J, D, 'GetCurrentState', null, null, 0, -1, null, (b, r) => { const st = b.call_finish(r).recursiveUnpack();
    const [[konektor], mode] = st[1][0], m = mode.find((x) => x[6]['is-current']), dekat = m[5].reduce((a, x) => Math.abs(x - ${s}) < Math.abs(a - ${s}) ? x : a);
    global.skalaUji = dekat;
    b.call(D, J, D, 'ApplyMonitorsConfig', new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', [st[0], 1, [[0, 0, dekat, 0, true, [[konektor, m[0], {}]]]], {}]), null, 0, -1, null, null); }); return true;`;
/* Tanpa logind GNOME tidak punya layar kunci, dan tanpa layar ia tidak menutup berbagi
 * layarnya. Keduanya ditirukan: sesinya ditutup dan yang baru ditolak, dan GNOME menjawab
 * "sedang terkunci". */
const PASANG_KUNCI = `const {Gio} = imports.gi; const o = global.kunci = Gio.DBusExportedObject.wrapJSObject(
  '<node><interface name="org.gnome.ScreenSaver"><method name="GetActive"><arg type="b" direction="out"/></method></interface></node>',
  {GetActive: () => Main.sessionMode.currentMode === 'unlock-dialog'});
  o.export(Gio.DBus.session, '/org/gnome/ScreenSaver'); Gio.DBus.session.own_name('org.gnome.ScreenSaver', 0, null, null); return true;`;
/* Tanda kutip dan garis panjang dibuat sendiri oleh keyboard layar iPad. */
async function ketik(h, nama) {
  await h.nilai(`send({ type: 'text', s: 'Halo? “A” it’s—ok…' }); true`);
  harap(nama, await gnome.sampai(`Main.overview.searchEntry.text === 'Halo? "A" it\\'s--ok...'`, 5000), [gnome.js('return Main.overview.searchEntry.text;'), d.p.signalCode]);
  const isian = () => gnome.js('return Main.overview.searchEntry.text;'), kosongkan = () => gnome.js(`Main.overview.searchEntry.text = ''; return 1;`);
  kosongkan();
  await h.nilai(`kbd.focus(); kbd.value = ' tempelan'; kbd.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste' })); kbd.blur(); true`);
  harap('  tempelan juga', await gnome.sampai(`Main.overview.searchEntry.text === 'tempelan'`, 3000), isian());
  /* Ditahan: kabar "ditekan" berulang, "dilepas" hanya sekali atau tidak datang sama sekali. */
  const tekan = (type, autoRepeat = false) => h.kirim('Input.dispatchKeyEvent', { type, key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, autoRepeat });
  for (const [cara, lepas] of [['dilepas', () => tekan('keyUp')], ['halamannya ditinggalkan', () => h.nilai(`window.dispatchEvent(new Event('blur')); true`)]]) {
    kosongkan();
    for (let i = 0; i < 15; i++) {
      await tekan('rawKeyDown', i > 0);
      await tunggu(60);
    }
    await lepas();
    await tunggu(300);
    const awal = isian();
    await tunggu(900);
    harap(`  tombol yang ditahan berhenti saat ${cara}`, /^zz+$/.test(awal) && isian() === awal, [awal.length, isian().length]);
    await tekan('keyUp');
  }
}
/* Tombol mouse kedua datang ke halaman sebagai pointermove, bukan pointerdown. */
async function duaTombol(h) {
  const [x, y] = await h.nilai(DI_HALAMAN(.5, .5));
  gnome.js(`const {Clutter} = imports.gi; const T = {[Clutter.EventType.BUTTON_PRESS]: '+', [Clutter.EventType.BUTTON_RELEASE]: '-'};
    global.tombolUji = []; global.tombolId = global.stage.connect('captured-event', (a, e) => {
      if (T[e.type()]) global.tombolUji.push(T[e.type()] + e.get_button()); return false; }); return 1;`);
  for (const [type, button, buttons] of [['mousePressed', 'left', 1], ['mousePressed', 'right', 3], ['mouseReleased', 'left', 2], ['mouseReleased', 'right', 0]]) {
    await h.kirim('Input.dispatchMouseEvent', { x, y, type, button, buttons, clickCount: 1, pointerType: 'mouse' });
    await tunggu(80);
  }
  await tunggu(200);
  const hasil = gnome.js('global.stage.disconnect(global.tombolId); return global.tombolUji;');
  harap('dua tombol mouse ditahan bersamaan', hasil.join() === '+1,+3,-1,-3', hasil);
}
async function dikunci(h) {
  const awal = d.kejadian.length;
  gnome.js(`Main.sessionMode.pushMode('unlock-dialog'); global.backend.get_remote_access_controller().inhibit_remote_access(); return 1;`);
  harap('dikunci: iPad diberi tahu', await d.sampai((k) => d.kejadian.indexOf(k) >= awal && k.event === 'portal' && k.state === 'locked', 8000)
    && await h.sampai(`document.body.innerText.includes('terkunci')`, 3000), await keadaan(h));
  /* Yang disentuh atau diketik di iPad selagi terkunci tidak ke mana-mana, juga tidak mematikan programnya. */
  await h.nilai(`for (const p of [{ type: 'mouse', e: 'click', x: .5, y: .5 }, { type: 'scroll', x: .5, y: .5, dy: 2 }, { type: 'key', e: 'down', code: 'KeyA' },
    { type: 'key', e: 'up', code: 'KeyA' }, { type: 'text', s: 'a' }, { type: 'pen', e: 'hover', pts: [[.4, .4, .5]] }]) send(p); true`);
  await tunggu(300);
  harap('  disentuh selagi terkunci: programnya tetap jalan', d.p.exitCode === null && d.p.signalCode === null, [d.p.exitCode, d.p.signalCode]);
}
async function kunciDibuka(h) {
  await h.nilai('window.lama = video.srcObject; true');
  await tunggu(500);
  gnome.js(`global.backend.get_remote_access_controller().uninhibit_remote_access(); Main.sessionMode.popMode('unlock-dialog'); return 1;`);
  harap('dibuka: gambarnya lanjut sendiri', await h.sampai(`${TAMPIL} && video.srcObject !== window.lama`, 15000), [await keadaan(h), d.kejadian.slice(-4)]);
}
/* Pilihan skala berbeda antarversi GNOME: 1,25 di GNOME 46, 1,3333 sejak GNOME 47. */
const pecahan = (w) => `global.skalaUji % 1 > .2 && Math.abs(global.stage.width - ${w} / global.skalaUji) < 4`;
const cpu = () => ['cpu', 'cpu-sw', 'vic-x264'].includes(d.kejadian.find((k) => k.event === 'ready')?.encoder);

let d = null, lain = null;
const peramban = await bukaPeramban();
/* Nyala, lalu halaman iPad dibuka sampai gambarnya tampil. */
async function mulai(nama, argumen, { siapMs = 20000, di } = {}) {
  await d?.berhenti();
  d = berbagi(...argumen);
  const siap = await d.sampai((k) => k.event === 'ready', siapMs);
  harap(`${nama}: siap tanpa jendela izin`, siap && !d.kejadian.some((k) => k.event === 'portal' && k.state === 'waiting'), d.kejadian);
  if (!siap) return null;
  const h = await buka(di);
  const ok = await h.sampai(di ? 'overlay.hidden && kabel && kabel.frame > 0' : TAMPIL, 15000);
  harap(`${nama}: gambar tampil di iPad`, ok, ok ? undefined : [await keadaan(h), d.kejadian.slice(-4)]);
  return ok ? h : null;
}
try {
  harap('gnome-shell menyala', await gnome.sampai('Main.layoutManager.monitors.length === 1', 40000), gnome.log().slice(-500));
  await tunggu(1500);
  gnome.js('Main.overview.hide(); return 1;');
  izinkan(sidik, hex(rahasia));

  if (sisa.includes('--ukur')) {
    gnome.js(PASANG_JAM);
    for (const ujian of nilai('--kualitas', 'hemat,lancar,tajam').split(',')) {
      const [kualitas, laju] = ujian.split(':');
      if (laju) lingkungan.TSUNAGUPAD_CAPTURE_CAPS = laju === 'bebas' ? 'video/x-raw(memory:DMABuf); video/x-raw' : `video/x-raw(memory:DMABuf),max-framerate=${laju}/1; video/x-raw,max-framerate=${laju}/1`;
      const h = await mulai(ujian, ['--quality', kualitas]);
      if (!h) continue;
      await tunggu(1500);
      console.log(ujian.padEnd(12), JSON.stringify({ ...await ukur(h, Number(nilai('--lama', 4000))), ukuran: await h.nilai(`video.videoWidth + 'x' + video.videoHeight`) }),
        d.kejadian.filter((k) => ['error', 'warning'].includes(k.event)).map((k) => k.message).join('; '));
      await h.tutup();
    }
  } else {
    /* ---------- layar yang diskala, seperti layar laptop ---------- */
    const [W] = ukuran.split('x').map(Number);
    gnome.js(SKALA(1.3333));
    harap('layar diskala pecahan', await gnome.sampai(pecahan(W)), gnome.js('return [global.skalaUji, global.stage.width, global.stage.height];'));
    await tunggu(800);
    gnome.js(PASANG_KOTAK);
    const daftar = JSON.parse(spawnSync(program, ['monitors'], { env: gnome.env, encoding: 'utf8' }).stdout || '{}').monitors;
    harap('daftar monitor', daftar?.length === 1 && daftar[0].width === W && daftar[0].primary === true, daftar);

    let h = await mulai('tajam', ['--quality', 'tajam', '--monitor', daftar[0].device]);
    /* Lewat alamat yang dipakai: Wi-Fi, hotspot, atau Tailscale, tetapi bukan kabel. */
    const lewat = d.kejadian.find((k) => k.event === 'client' && k.state === 'connected')?.lewat;
    harap('penandanya tanpa kabel', ['wifi', 'hotspot', 'tailscale'].includes(lewat) && await h.nilai(`info.lewat === '${lewat}'
      && $('jalur').className === 'ada sebentar' && $('jalur').offsetHeight > 0 && $('jalur').innerText.trim() === t('lewat_${lewat}')`),
      [lewat, await h.nilai(`[$('jalur').className, $('jalur').innerText]`)]);
    harap('ukurannya sejernih layarnya', await h.nilai('video.videoWidth') === (cpu() ? 1920 : W), await h.nilai('[video.videoWidth, video.videoHeight]'));
    harap('isinya layar yang benar', await h.sampai(`(([r, g, b]) => g > 140 && r < 110 && b < 150)(${WARNA(.5, .5)})`, 5000) && !hijau(await h.nilai(WARNA(.2, .2))), [await h.nilai(WARNA(.5, .5)), await h.nilai(WARNA(.2, .2))]);
    /* Masukan paling pertama di komputer tanpa mouse, dengan penunjuk masih tepat di pojok aktif. */
    const aktivitas = gnome.js('return Main.overview.visible;');
    await sentuh(h, .45, .45, false);       // bukan di tengah, supaya penunjuknya tidak menutupi titik yang diperiksa
    await tunggu(400);
    harap('ketukan pertama langsung mengenai sasarannya', gnome.js('return global.diklik === 1 && Main.overview.visible;') === aktivitas, gnome.js('return [global.diklik, Main.overview.visible, ...global.get_pointer()];'));
    gnome.js('global.diklik = 0; return 1;');
    await berubah(h, 'tiap perubahan di layar sampai');
    await mendarat(h, 'sentuhan mendarat di titik yang sama', TITIK, UTAMA);
    harap('kliknya diterima', gnome.js('return global.diklik;') === 1, gnome.js('return global.diklik;'));
    await duaTombol(h);
    gnome.js('Main.overview.show(); return 1;');
    await tunggu(700);
    await ketik(h, 'ketikan sampai');
    gnome.js('Main.overview.hide(); return 1;');

    /* ---------- halaman ditutup dan dibuka berulang ----------
     * Layarnya bergerak terus: di GNOME 46 itu yang membuat sambungan kesembilan mendapat frame
     * kosong (lihat sambung_lagi di src/share.c). */
    let tampil = 0;
    gnome.js(PASANG_JAM);
    for (let i = 0; i < 12; i++) {
      await h.tutup();
      h = await buka();
      if (await h.sampai(TAMPIL, 10000)) tampil++;
      else console.log('    ', await keadaan(h), d.kejadian.slice(-3));
    }
    gnome.js('global.jam.destroy(); global.jam = null; return 1;');
    harap('dua belas kali disambung ulang, selalu tampil', tampil === 12, tampil);

    /* ---------- layar dikunci ---------- */
    gnome.js(PASANG_KUNCI);
    await dikunci(h);
    /* iPad yang baru dibuka selagi terkunci juga menunggu, lalu mendapat gambarnya. */
    await h.tutup();
    h = await buka();
    harap('iPad yang menyambung selagi terkunci diberi tahu', await h.sampai(`document.body.innerText.includes('terkunci')`, 5000), await keadaan(h));
    await kunciDibuka(h);
    await tunggu(500);
    await mendarat(h, 'dan tetap bisa dikendalikan', [[.3, .3]], UTAMA);
    const galat = h.catatan.filter((x) => !x.includes('Cross-Origin-Opener-Policy'));     // hanya soal http, bukan https
    harap('tidak ada galat', !d.kejadian.some((k) => k.event === 'error') && galat.length === 0, [d.kejadian.filter((k) => ['error', 'warning'].includes(k.event)), galat]);

    /* ---------- skala layar diganti: panel menyalakan ulang karena kode 3 ---------- */
    const keluar = new Promise((ok) => { d.p.once('exit', ok); });
    gnome.js(SKALA(1));
    harap('skala diganti: keluar dengan kode 3', await Promise.race([keluar, tunggu(8000)]) === 3, d.p.exitCode);
    await h.tutup();
    gnome.js(PASANG_KOTAK);
    h = await mulai('hemat, skala 100%', ['--quality', 'hemat']);
    harap('gambarnya kecil', await h.nilai('video.videoWidth') === 960, await h.nilai('[video.videoWidth, video.videoHeight]'));
    await mendarat(h, 'sentuhan tetap tepat', TITIK, UTAMA);
    await h.tutup();

    /* ---------- monitor lain dicolok, digeser, dan dicabut ---------- */
    if (colok) {
      const dua = 'Main.layoutManager.monitors.length === 2', satu = 'Main.layoutManager.monitors.length === 1';
      const pasang = async () => {
        lain = spawn(colok, ['1024', '768'], { env: lingkungan, stdio: 'inherit' });
        return gnome.sampai(dua, 8000);
      };
      /* Dicolok di sebelah kiri: monitor yang dibagikan bergeser, dan GNOME menghentikan rekamannya. */
      h = await mulai('sebelum monitor lain dicolok', ['--quality', 'hemat', '--monitor', daftar[0].device]);
      harap('monitor lain dicolok', await pasang());
      await tunggu(500);
      gnome.js(TATA(true));
      harap('di sebelah kiri', await gnome.sampai('Main.layoutManager.primaryMonitor.x === 1024', 5000), gnome.js(UTAMA));
      await tunggu(1500);
      gnome.js(PASANG_KOTAK);
      await berubah(h, 'monitor yang bergeser tetap tampil');
      await berubah(h, 'frame terakhir sebuah animasi tidak tertinggal', 200);
      await mendarat(h, 'dan tetap bisa dikendalikan sesudah bergeser', [[.3, .3], [.9, .85]], UTAMA);
      for (const kiri of [false, true, false, true]) {
        gnome.js(TATA(kiri));
        await tunggu(400);
      }
      await tunggu(1500);
      gnome.js(PASANG_KOTAK);
      await berubah(h, 'digeser empat kali berturut-turut: tetap tampil');
      await h.tutup();
      harap('programnya tidak perlu diulang', d.p.exitCode === null && await d.berhenti() === 0);
      /* Yang dibagikan dicabut, lalu dipasang lagi: panel menyalakan ulang karena kode 3. */
      const nama = JSON.parse(spawnSync(program, ['monitors'], { env: gnome.env, encoding: 'utf8' }).stdout).monitors.find((m) => !m.primary)?.device;
      const kodenya = async (aksi) => {
        d = berbagi('--quality', 'hemat', '--monitor', nama);
        await d.sampai((k) => k.event === 'ready', 20000);
        const usai = new Promise((ok) => { d.p.once('exit', ok); });
        await aksi();
        return Promise.race([usai, tunggu(8000).then(() => 'masih jalan')]);
      };
      const dicabut = await kodenya(() => lain.kill('SIGTERM'));
      await gnome.sampai(satu);
      harap('monitor yang dibagikan dicabut: keluar dengan kode 3', dicabut === 3, [nama, dicabut, d.kejadian.slice(-2)]);
      const kembali = await kodenya(pasang);
      harap('dipasang lagi: kembali ke monitor itu', kembali === 3, [nama, kembali, d.kejadian.slice(-2)]);
      lain.kill('SIGTERM');
      await gnome.sampai(satu);
      gnome.js(PASANG_KOTAK);
    }

    /* Dinyalakan dari terminal (`tsunagupad on`): tidak ada panel yang menyalakannya lagi, jadi
     * programnya mengulang dirinya sendiri dengan kode akses yang sama. */
    await d.berhenti();
    lingkungan.TSUNAGUPAD_DETACHED = '1';
    d = berbagi('--quality', 'hemat', '--reset-token');
    delete lingkungan.TSUNAGUPAD_DETACHED;
    const siap = () => d.kejadian.filter((k) => k.event === 'ready');
    await d.sampai((k) => k.event === 'ready', 20000);
    const semula = kode();
    gnome.js(SKALA(1.3333));
    await gnome.sampai(pecahan(W));
    for (let i = 0; i < 100 && siap().length < 2; i++) await tunggu(200);
    harap('dari terminal: menyala lagi sendiri', siap().length === 2 && siap()[0].urls === siap()[1].urls && kode() === semula && d.p.exitCode === null, [siap().length, d.p.exitCode]);
    h = await buka();
    harap('dan gambarnya tampil', await h.sampai(TAMPIL, 15000), await keadaan(h));
    await h.tutup();
    harap('lalu berhenti rapi', await d.berhenti() === 0);

    /* ---------- kabel USB-C ---------- */
    lingkungan.TSUNAGUPAD_UJI_KABEL = '127.0.0.1';
    await tunggu(800);
    gnome.js(PASANG_KOTAK);
    h = await mulai('kabel', ['--quality', 'tajam'], { di: '127.0.0.1' });
    harap('penandanya kabel USB-C', d.kejadian.find((k) => k.event === 'client' && k.state === 'connected')?.lewat === 'usb'
      && await h.nilai(`$('jalur').className === 'ada kabel sebentar' && /USB-C/.test($('jalur').textContent)`), await h.nilai(`[$('jalur').className, $('jalur').innerText]`));
    harap('lewat kabel ukurannya utuh', await h.nilai('kabel.lebar') === W, await h.nilai('[kabel.lebar, kabel.tinggi]'));
    await berubah(h, 'tiap perubahan sampai lewat kabel');
    await mendarat(h, 'sentuhan lewat kabel', TITIK, UTAMA);
    await h.tutup();
    delete lingkungan.TSUNAGUPAD_UJI_KABEL;

    /* ---------- layar tambahan ---------- */
    /* Letak yang dipilih pengguna: di kiri, dicatat sewaktu ukurannya masih lain. Harus tetap di
     * kiri, juga sesudah monitornya dibuat ulang karena layar dikunci. */
    const letak = path.join(rumah, 'tsunagupad', 'second-screen');
    const diKiri = `Main.layoutManager.monitors.length === 2 && (() => { const a = Main.layoutManager.primaryMonitor, b = Main.layoutManager.monitors.find((m) => m !== a); return b.x - a.x === -2360; })()`;
    const susunan = () => [gnome.js('return Main.layoutManager.monitors.map((m) => [m.x, m.y, m.width]);'), fs.readFileSync(letak, 'utf8')];
    fs.mkdirSync(path.dirname(letak), { recursive: true });
    fs.writeFileSync(letak, '-1000 0\n');
    h = await mulai('layar tambahan', ['--second', '2360x1640', '--quality', 'lancar']);
    harap('dikirim utuh', await h.nilai('video.videoWidth') === 2360, await h.nilai('[video.videoWidth, video.videoHeight]'));
    harap('GNOME menaruhnya di sisi yang dipilih', await gnome.sampai(diKiri, 8000), susunan());
    await mendarat(h, 'sentuhan di layar tambahan', TITIK, KEDUA);
    await h.nilai(`send({ type: 'gambar', aksi: 'mulai', x: .25, y: .5 }); true`);
    const coretan = await d.sampai((k) => k.event === 'gambar' && k.aksi === 'mulai', 3000), di = gnome.js(KEDUA);
    harap('coretan jatuh di layar tambahan', coretan && Math.abs(coretan.x - di.x - di.width / 4) < 2 && Math.abs(coretan.y - di.y - di.height / 2) < 2, [coretan, di]);
    /* Digeser pengguna: dicatat. Ditata ulang GNOME karena monitor lain dicolok: tidak. */
    const catatan = () => fs.readFileSync(letak, 'utf8').trim(), lebarUtama = gnome.js(UTAMA).width;
    gnome.js(TATA(false));
    await gnome.sampai('Main.layoutManager.primaryMonitor.x === 0', 5000);
    for (let i = 0; i < 20 && catatan() !== `${lebarUtama} 0`; i++) await tunggu(100);
    harap('letak yang dipilih pengguna dicatat', catatan() === `${lebarUtama} 0`, catatan());
    gnome.js(TATA(true));
    await gnome.sampai(diKiri, 5000);
    for (let i = 0; i < 20 && catatan() !== '-2360 0'; i++) await tunggu(100);
    if (colok) {
      lain = spawn(colok, ['1024', '768'], { env: lingkungan, stdio: 'inherit' });
      await gnome.sampai('Main.layoutManager.monitors.length === 3', 8000);
      await tunggu(800);
      harap('monitor lain dicolok: pilihannya tidak tertimpa', catatan() === '-2360 0', [catatan(), gnome.js('return Main.layoutManager.monitors.map((m) => [m.x, m.width]);')]);
      lain.kill('SIGTERM');
      await gnome.sampai(diKiri, 8000);
    }
    gnome.js('Main.overview.show(); return 1;');
    await tunggu(700);
    await ketik(h, 'ketikan sampai dari layar tambahan');
    gnome.js('Main.overview.hide(); return 1;');
    await dikunci(h);
    harap('monitor tambahannya dilepas selama terkunci', await gnome.sampai('Main.layoutManager.monitors.length === 1'));
    await kunciDibuka(h);
    harap('monitor tambahannya kembali di tempatnya', await gnome.sampai(diKiri, 8000), susunan());
    await mendarat(h, 'dan tetap bisa disentuh', [[.3, .3]], KEDUA);
    await h.tutup();
    harap('berhenti rapi', await d.berhenti() === 0);
    harap('monitornya dilepas lagi', await gnome.sampai('Main.layoutManager.monitors.length === 1'));

    /* ---------- dihentikan dari bar atas GNOME ---------- */
    d = berbagi('--second', '1280x800', '--quality', 'hemat');
    await d.sampai((k) => k.event === 'ready', 20000);
    const usai = new Promise((ok) => { d.p.once('exit', ok); });
    gnome.js(`const r = global.backend.get_remote_access_controller(); r.inhibit_remote_access(); r.uninhibit_remote_access(); return 1;`);
    harap('dihentikan dari GNOME: programnya ikut selesai', await Promise.race([usai, tunggu(8000).then(() => 'masih jalan')]) !== 'masih jalan' && d.kejadian.some((k) => k.event === 'error' && /dihentikan dari GNOME/.test(k.message)), d.kejadian.slice(-2));
  }
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
  console.log(d?.kejadian.slice(-5));
} finally {
  lain?.kill('SIGTERM');
  await d?.berhenti();
  await peramban.tutup();
  await gnome.tutup();
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
