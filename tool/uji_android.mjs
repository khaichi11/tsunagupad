#!/usr/bin/env node
/* Uji aplikasi Android sungguhan di emulator: tautan sambungan, izin di laptop, layar
 * tampil di jendela laptop, layar diputar, berkas dua arah, dan kendali lewat Wi-Fi.
 *
 *   ADB="adb -s emulator-5554" node tool/uji_android.mjs PROGRAM FOLDER_APK
 *
 * adb hanya dipakai di sini untuk memasang aplikasi dan memeriksa hasilnya di emulator;
 * Tsunagu-Pad sendiri tidak pernah memakai mode debugging USB. Di Linux jalankan di
 * dalam dbus-run-session.
 * SPDX-License-Identifier: MIT
 */
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { adb, bukaKolom, bukaSetelan, coba, fokus, KOLOM, LAYAR, MENU, putar, sampai, sh, tangkapLayar, unsur } from './android.mjs';
import { bersihkan, jalankan, kode, perantara, portJendela, rumah } from './daemon.mjs';
import { halamanTerbuka, harap, lulus, tunggu } from './peramban.mjs';

const [, , program, folder] = process.argv;
const PAKET = 'io.github.khaichi11.tsunagupad';
const sha = (b) => createHash('sha256').update(b).digest('hex');

const d = jalankan(program, ['receive', '--no-airplay', '--no-cable', '--no-localsend']);
const jalan = await perantara();
let j = null;

/* Klik di jendela laptop pada titik 0..1 layar HP. */
async function klik(x, y) {
  const k = JSON.parse(await j.nilai(`(() => { const r = kanvas.getBoundingClientRect(), s = Math.min(r.width / kanvas.width, r.height / kanvas.height);
    const w = kanvas.width * s, h = kanvas.height * s; return JSON.stringify({ x: r.left + (r.width - w) / 2, y: r.top + (r.height - h) / 2, w, h }); })()`));
  for (const type of ['mousePressed', 'mouseReleased']) {
    await j.kirim('Input.dispatchMouseEvent', { type, x: k.x + x * k.w, y: k.y + y * k.h, button: 'left', clickCount: 1 });
    await tunggu(60);
  }
}

/* Beda warna rata-rata (0..255) antara jendela di laptop dan layar HP sekarang. */
async function beda() {
  return j.nilai(`(async () => {
    const g = new Image(); g.src = 'data:image/png;base64,${tangkapLayar()}'; await g.decode();
    const kecil = (s) => { const c = document.createElement('canvas'); c.width = 48; c.height = 48; const x = c.getContext('2d');
      x.imageSmoothingQuality = 'high'; x.drawImage(s, 0, 0, 48, 48); return x.getImageData(0, 0, 48, 48).data; };
    const a = kecil(g), b = kecil(kanvas); let n = 0;
    for (let i = 0; i < a.length; i++) n += Math.abs(a[i] - b[i]);
    return Math.round(n / (a.length * 3 / 4) * 10) / 10; })()`);
}

const pasang = (apk) => adb('install', '-r', '-g', path.join(folder, apk));

/* Menekan persetujuan Android sebelum layarnya dibagikan, seperti yang dilakukan pengguna,
 * sampai layarnya tampil di laptop. */
async function setujui() {
  let ditekan = '';
  const tampil = () => d.kejadian.some((k) => k.event === 'hp' && k.state === 'tampil');
  await sampai(async () => {
    if (tampil()) return true;
    const b = unsur(/resource-id="android:id\/button1"[^>]*package="com\.android\.systemui"/);
    if (b) {
      ditekan += `${b.simpul.match(/text="([^"]*)"/)[1]} `;
      sh(`input tap ${b.tengah}`);
    } else if (/^cur=(\d{4})x/.test(coba(LAYAR))) {
      sh('cmd window user-rotation lock 0');    // rebah: tombolnya di bawah layar
    }
    return tampil();
  }, 60000);
  return tampil() ? ditekan.trim() || 'tanpa jendela' : null;
}
const buka = (h, port, nama, k, tanda = '') => sh(`am start -W ${tanda} -a android.intent.action.VIEW -d 'tsunagupad://sambung?h=${h}&p=${port}&n=${nama}&k=${k}'`);
const sambungkan = () => buka('10.0.2.99,10.0.2.2', jalan.port, 'Laptop', kode());
/* Tombol di jendela "Sambungkan ke ...?" milik aplikasinya. */
const tanyaLaptop = (nomor) => unsur(new RegExp(`resource-id="android:id/button${nomor}"[^>]*package="${PAKET.replaceAll('.', '\\.')}"`));

/* Laptop palsu di jaringan yang sama: sebelum kodenya terbukti pun isinya tidak boleh mematikan aplikasi. */
async function laptopPalsu() {
  const jahat = [`{"type":${'['.repeat(60000)}`, '{"type":"challenge","nonce":"%%%%"}'];
  let ke = 0;
  const s = http.createServer().on('upgrade', (q, soket) => {
    const isi = Buffer.from(jahat[ke++ % jahat.length]), kepala = Buffer.alloc(4);
    soket.on('error', () => {});
    soket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${
      createHash('sha1').update(`${q.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')}\r\n\r\n`);
    if (isi.length < 126) soket.write(Buffer.concat([Buffer.from([0x81, isi.length]), isi]));
    else { kepala[0] = 0x81; kepala[1] = 126; kepala.writeUInt16BE(isi.length, 2); soket.write(Buffer.concat([kepala, isi])); }
  });
  await new Promise((ok) => { s.listen(0, '127.0.0.1', ok); });
  sh('logcat -c');
  buka('10.0.2.2', s.address().port, 'Palsu', 'kodelaptoppalsu');
  await sampai(() => ke >= 1, 15000);
  await tunggu(1000);
  buka('10.0.2.2', s.address().port, 'Palsu', 'kodelaptoppalsu');
  const dua = await sampai(() => ke >= 2, 15000);
  await tunggu(1000);
  s.close();
  s.closeAllConnections();
  harap('pesan yang dirancang merusak tidak mematikan aplikasi', dua && coba(`pidof ${PAKET}`) && !/FATAL EXCEPTION/.test(coba('logcat -d')),
    [ke, coba("logcat -d | grep -A6 'FATAL EXCEPTION' | head -20")]);
}

try {
  harap('receive siap', await d.sampai((k) => k.event === 'ready'));
  /* Sesudah boot_completed, penyimpanan dan jaringan HP belum tentu siap. */
  harap('HP selesai menyala', await sampai(() => coba(`getprop sys.boot_completed | grep -q 1 && ping -c 1 -W 1 10.0.2.2 > /dev/null &&
    ! content query --uri content://media/external/downloads --projection _id 2>&1 | grep -qE 'Error|Exception' && echo siap`) === 'siap', 90000));
  sh('input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; settings put global stay_on_while_plugged_in 7; input keyevent KEYCODE_HOME');
  await putar(0);
  coba(`pm uninstall ${PAKET}`);
  coba(`content delete --uri content://media/external/downloads --where "_display_name like 'dari laptop%'"; rm -rf /sdcard/Download/Tsunagu-Pad`);
  await pasang('tsunagupad.apk');
  harap('tanpa layanan aksesibilitas di APK utama', !/AccessibilityService/.test(sh(`dumpsys package ${PAKET}`)));

  await laptopPalsu();

  /* ---------- menyambung ---------- */
  sambungkan();
  const tidak = await sampai(() => tanyaLaptop(2), 15000);
  harap('laptop lain ditanyakan dulu sebelum menggantikan yang tersimpan', tidak && !d.kejadian.some((k) => k.event === 'izin'), [fokus(), d.kejadian]);
  sh(`input tap ${tidak.tengah}`);
  await sampai(() => !tanyaLaptop(2) || null, 5000);
  buka('10.0.2.2', jalan.port, 'Laptop', kode(), '-f 0x00100000');       // dari daftar aplikasi terakhir
  await tunggu(1500);
  harap('tautan lama yang diulang Android diabaikan', !tanyaLaptop(2) && !d.kejadian.some((k) => k.event === 'izin'), [fokus(), d.kejadian]);
  sambungkan();
  const mau = await sampai(() => tanyaLaptop(1), 15000);
  sh(`input tap ${mau.tengah}`);
  const izin = await d.sampai((k) => k.event === 'izin' && k.state !== 'selesai', 30000);
  harap('perangkat baru ditanyakan di laptop', izin, coba('logcat -d -t 40 *:E'));
  d.panel('Jawab', izin.sidik ?? izin.id, true);
  const setuju = await setujui();
  harap('HP tersambung dan layarnya tampil sesudah disetujui', setuju, setuju ?? coba('uiautomator dump /sdcard/uji.xml > /dev/null; cat /sdcard/uji.xml').match(/text="[^"]+"/g));
  j = await halamanTerbuka(portJendela, '/hp.html');
  harap('jendela terbuka', j);
  harap('gambar datang', await j.sampai('statistik.frame > 0 && pesan.hidden', 20000), await j.nilai('JSON.stringify([statistik, gambar.setelan, pesan.textContent])'));
  bukaSetelan();
  await tunggu(1500);
  harap('isi jendela sama dengan layar HP', await sampai(async () => (await beda()) < 8), await beda());
  harap('ukuran gambar sesuai bentuk layar', await j.nilai('kanvas.height > kanvas.width && Math.abs(kanvas.height / kanvas.width - 1600 / 720) < 0.05'),
    await j.nilai('`${kanvas.width}x${kanvas.height}`'));

  /* ---------- diputar ---------- */
  await putar(1);
  harap('gambar ikut melebar saat HP diputar', await j.sampai('kanvas.width > kanvas.height && hp.w > hp.h', 15000), await j.nilai('`${kanvas.width}x${kanvas.height} ${hp.w}x${hp.h}`'));
  await tunggu(1200);
  harap('isi jendela tetap sama sesudah diputar', await sampai(async () => (await beda()) < 8), await beda());
  await putar(0);
  await j.sampai('kanvas.width < kanvas.height', 15000);

  /* ---------- berkas ---------- */
  const isi = randomBytes(5 * 1024 * 1024 + 17);
  const asal = path.join(rumah, 'dari laptop ✓.bin');
  fs.writeFileSync(asal, isi);
  d.panel('KirimBerkas', asal);
  harap('berkas dari laptop diterima HP', await d.sampai((k) => k.event === 'berkas' && k.state === 'terkirim', 30000), d.kejadian.slice(-3));
  const tersimpan = coba("cd /sdcard/Download/Tsunagu-Pad && sha256sum *");
  harap('tersimpan utuh di Unduhan/Tsunagu-Pad', tersimpan.startsWith(sha(isi)) && tersimpan.includes('dari laptop'), tersimpan);
  const id = (coba("content query --uri content://media/external/downloads --projection _id:_display_name").match(/_id=(\d+), _display_name=dari laptop/) || [])[1];
  d.kejadian.length = 0;
  const diterima = () => d.kejadian.filter((k) => k.event === 'berkas' && k.state === 'diterima');
  /* Yang dibagikan ditunjukkan dulu dan baru dikirim sesudah tombolnya ditekan. */
  const KIRIM = /text="(Send|Kirim)"[^>]*package="io\.github\.khaichi11\.tsunagupad"/i;
  const bagikan = async (siap = () => {}) => {
    coba(`am start -W -n ${PAKET}/.Kirim -a android.intent.action.SEND -t application/octet-stream --eu android.intent.extra.STREAM content://media/external/downloads/${id} --grant-read-uri-permission`);
    const b = await sampai(() => unsur(KIRIM), 30000);
    if (!b) return harap('tombol Kirim tampil di HP', false, [fokus(), diterima()]);
    siap(b);
    sh(`input tap ${b.tengah}`);
    return b;
  };
  await bagikan(() => harap('yang dibagikan ditunjukkan dulu di HP, belum dikirim', unsur(/text="dari laptop [^"]*\.bin"/) && unsur(/text="5[.,]2[^"]*MB"/) && !d.kejadian.some((k) => k.event === 'berkas'), d.kejadian));
  const balik = await sampai(() => diterima()[0]);
  harap('berkas dari menu Bagikan sampai utuh di laptop', balik && sha(fs.readFileSync(balik.path)) === sha(isi),
    balik ?? [id, tersimpan, coba(`logcat -d -t 2000 | grep -E 'tsunagupad|AndroidRuntime' | tail -25`)]);
  await bagikan();
  harap('dibagikan lagi langsung: sampai juga', await sampai(() => diterima().length === 2, 10000), [d.kejadian, fokus(),
    coba('uiautomator dump /sdcard/uji.xml > /dev/null; cat /sdcard/uji.xml').match(/text="[^"]+"/g), coba("logcat -d -t 400 | grep -E 'tsunagupad|AndroidRuntime|InputDispatcher' | tail -12")]);
  for (const [nama, putuskan] of [['terputus', () => jalan.putuskan()], ['hilang tanpa kabar', () => jalan.bekukan()]]) {
    let putus = false;
    d.kejadian.length = 0;
    await bagikan(() => jalan.sesudah(2 * 1024 * 1024, () => { putus = true; putuskan(); }));
    const lanjut = await sampai(() => diterima()[0], 60000);
    harap(`sambungan ${nama} di tengah kiriman: berkasnya tetap sampai utuh`, putus && lanjut && sha(fs.readFileSync(lanjut.path)) === sha(isi), [putus, d.kejadian]);
    harap(`sambungan ${nama}: layarnya kembali tanpa ditanya lagi`, await d.sampai((k) => k.event === 'hp' && k.state === 'tampil', 30000) &&
      !d.kejadian.some((k) => k.event === 'izin'), d.kejadian);
  }

  /* ---------- hemat daya: jendela ditutup, pengodean berhenti ---------- */
  d.kejadian.length = 0;
  sh(`am start -W -n ${PAKET}/.Utama`);
  const henti = await sampai(() => unsur(/text="(Stop|Berhenti|Hentikan)[^"]*"/));
  harap('tombol berhenti ada di aplikasi', henti);

  /* ---------- kendali lewat Wi-Fi (varian terpisah) ---------- */
  await pasang('tsunagupad-kontrol.apk');
  await d.sampai((k) => k.event === 'hp' && k.state === 'putus');
  const nyalakanKontrol = () => sh(`settings delete secure enabled_accessibility_services; settings put secure enabled_accessibility_services ${PAKET}/.Kontrol; settings put secure accessibility_enabled 1`);
  nyalakanKontrol();
  d.kejadian.length = 0;
  sambungkan();
  const tampil = await setujui() && d.kejadian.find((k) => k.event === 'hp' && k.state === 'tampil');
  harap('perangkat yang pernah diizinkan langsung masuk', tampil && !d.kejadian.some((k) => k.event === 'izin'), d.kejadian);
  j = await halamanTerbuka(portJendela, '/hp.html');
  await j.sampai('statistik.frame > 0 && keadaan.kontrol', 8000);
  /* Android kadang belum mengenali layanan dari paket yang baru saja dipasang. */
  for (let i = 0; i < 5 && !await j.nilai('keadaan.kontrol'); i++) {
    nyalakanKontrol();
    await j.sampai('keadaan.kontrol', 5000);
  }
  harap('kendali aktif', await j.nilai('keadaan.kontrol && !keadaan.hid'), await j.nilai('JSON.stringify(keadaan)'));
  /* unsur() memakai uiautomator, yang menghentikan layanan aksesibilitas aplikasi lain
   * selama ia membaca layar. Kendalinya baru dipakai sesudah layanan itu dipasang lagi. */
  const siapKendali = async () => {
    await sampai(() => /Bound services:\{Service/.test(coba('dumpsys accessibility')));
    await tunggu(500);
    await j.sampai('keadaan.kontrol', 10000);
  };
  for (const [nama, arah] of [['tegak', 0], ['rebah', 1]]) {
    await putar(arah);
    bukaSetelan();
    await j.sampai(`kanvas.width ${arah ? '>' : '<'} kanvas.height`, 15000);
    await tunggu(1500);
    const awal = fokus();
    const menu = await sampai(() => unsur(MENU));
    await siapKendali();
    await klik(menu.x, menu.y);
    const pindah = await sampai(() => { const f = fokus(); return f !== awal && f; }, 8000);
    harap(`klik membuka menu yang ditunjuk, layar ${nama}`, pindah, [menu.simpul.slice(0, 200), awal, fokus()]);
    await j.nilai('$("kembali").click()');
    harap(`tombol Kembali, layar ${nama}`, await sampai(() => fokus() === awal || null, 8000), fokus());
  }
  await putar(0);
  await j.sampai('kanvas.width < kanvas.height', 15000);
  await tunggu(1000);
  bukaKolom();
  const kolom = await sampai(() => unsur(KOLOM));
  await siapKendali();
  await klik(kolom.x, kolom.y);
  await sampai(() => /focused="true"/.test(unsur(KOLOM)?.simpul));
  await siapKendali();
  await j.nilai('bidang.focus()');
  for (const h of 'wifi') await j.kirim('Input.dispatchKeyEvent', { type: 'keyDown', key: h, code: `Key${h.toUpperCase()}`, text: h });
  harap('ketikan laptop masuk ke kolom di HP', await sampai(() => unsur(KOLOM)?.simpul.includes('text="wifi"')), [unsur(KOLOM)?.simpul, fokus()]);
  await siapKendali();
  await j.nilai('$("beranda").click()');
  harap('tombol Beranda', await sampai(() => /launcher/i.test(fokus()) || null, 8000), fokus());

  harap('tidak ada galat di jendela', j.catatan.length === 0, j.catatan);
  sh(`am force-stop ${PAKET}`);
  /* Kabar penutup dari HP yang dimatikan paksa kadang tidak sampai; laptop lalu tahu dari denyutnya. */
  harap('laptop tahu HP terputus', await d.sampai((k) => k.event === 'hp' && k.state === 'putus', 30000));

  /* ---------- kiriman pertama dari HP yang belum diizinkan, tanpa menampilkan layar ---------- */
  d.panel('LupakanSemua');
  d.kejadian.length = 0;
  await bagikan();
  const tanya = await d.sampai((k) => k.event === 'izin' && k.state !== 'selesai' && k.state !== 'forgotten', 20000);
  harap('kiriman dari HP yang belum dikenal ditanyakan dulu', tanya && !diterima().length, d.kejadian);
  if (tanya) d.panel('Jawab', tanya.sidik ?? tanya.id, true);
  const pertama = await sampai(() => diterima()[0]);
  harap('sesudah diizinkan berkasnya sampai utuh', pertama && sha(fs.readFileSync(pertama.path)) === sha(isi), d.kejadian);
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  coba('cmd window user-rotation lock 0; settings delete secure enabled_accessibility_services');
  harap('receive berhenti rapi', await d.berhenti() === 0);
  jalan.tutup();
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
