/* Tsunagu-Pad, layar iPad di laptop sekaligus kendalinya. Dibuka program ini sendiri di
 * 127.0.0.1 (src/ipad.c). Gambarnya datang lewat Pencerminan Layar; mouse dan keyboard
 * kembali ke iPad lewat Bluetooth, dengan salah satu cara:
 *   mouse   pointer iPad digerakkan mouse laptop, langsung jalan di semua iPad;
 *   sentuh  klik di gambar menjadi sentuhan jari di titik itu. iPadOS hanya menerimanya
 *           bila Zoom di Pengaturan, Aksesibilitas, menyala.
 * Bentuk pesannya di src/ipad.h. SPDX-License-Identifier: MIT
 */
'use strict';

const $ = (id) => document.getElementById(id);
const bidang = $('bidang'), kanvas = $('layar');

const ID = (navigator.language || '').toLowerCase().startsWith('id');
/* Isi kartu: judul, isi, catatan. @ = nama iPad, atau yang harus diketuk di iPad selama
 * belum tersambung; # = nama lain laptop ini di Bluetooth; % = namanya di Pencerminan
 * Layar. Yang berakhiran W berlaku di Windows. */
const KATA = ID ? {
  diam: ['Tampilkan layar iPad', 'Di iPad, buka Pusat Kontrol, ketuk Pencerminan Layar, lalu pilih “%”.', ''],
  mulai: ['Menyiapkan Bluetooth…', '', ''],
  menunggu: ['Sambungkan iPad', 'Di iPad, buka Pengaturan, Bluetooth, lalu ketuk “@”.', 'Cukup sekali; berikutnya iPad menyambung sendiri. Yang bernama “#” bukan yang ini.'],
  menungguW: ['Sambungkan iPad', 'Di iPad, buka Pengaturan, Bluetooth, lalu ketuk “@”. Setujui juga pemberitahuan yang muncul di Windows.', 'Cukup sekali; berikutnya iPad menyambung sendiri. Bila “@” tampil dua kali, sambungkan keduanya.'],
  kembali: ['Menunggu iPad…', 'Buka kunci iPad. Bila belum menyambung, ketuk “@” di Pengaturan, Bluetooth.', 'Di daftar itu namanya bisa juga “#”.'],
  suara: ['Mengalihkan iPad…', '@ sedang tersambung sebagai pengeras suara. Sebentar lagi menjadi mouse dan keyboard.', ''],
  dilepas: ['iPad dilepas', 'Bluetooth-nya diputuskan dari pengaturan laptop ini.', ''],
  kode: ['Kodenya sama?', 'Cocokkan dengan kode yang tampil di iPad.', ''],
  izin: ['Izinkan iPad ini?', 'Izinkan hanya bila Anda baru saja mengetuknya di iPad.', ''],
  ketik: ['Ketik kode ini di iPad', '', ''],
  hampir: ['Hampir selesai…', '@ sudah terhubung dan sedang menyiapkan mouse dan keyboard.', ''],
  lupa: ['Pasangkan ulang', 'Di iPad, buka Pengaturan, Bluetooth, ketuk ⓘ di sebelah “@”, lalu Lupakan Perangkat Ini. Sesudah itu ketuk “@” lagi.', 'Di daftar itu namanya bisa juga “#”.'],
  lupaW: ['Pasangkan ulang', 'Di iPad, buka Pengaturan, Bluetooth, ketuk ⓘ di sebelah “@”, lalu Lupakan Perangkat Ini. Sesudah itu ketuk “@” lagi.', 'Bila tetap tidak bisa, hapus juga iPad itu di Pengaturan Windows, Bluetooth.'],
  tersambung: ['@', 'Klik di sini untuk mengendalikannya.', 'Supaya layarnya tampil di sini: Pusat Kontrol, Pencerminan Layar, “%”.'],
  dipakai: ['Mengendalikan @', 'Tekan Esc untuk kembali ke laptop.', 'Ctrl berlaku sebagai ⌘.'],
  zoom: ['Nyalakan Zoom di iPad', 'Pengaturan, Aksesibilitas, Zoom. Cukup dinyalakan, tidak perlu diperbesar.', 'iPad hanya menerima sentuhan dari laptop bila Zoom menyala. Kalau tidak mau, pakai Mouse.'],
  diusik: ['Blueman mengganggu iPad ini', 'Aplikasi Bluetooth laptop ini (Blueman) memanggil iPad tiap menit sebagai pengeras suara. Akibatnya Bluetooth mati-nyala, dan yang sudah diputuskan tersambung lagi.', 'Hanya iPad ini yang dikeluarkan dari sambungan otomatis Blueman.'],
  gagal: ['Bluetooth belum siap', '@', ''],
  tua: ['Gambarnya tidak bisa tampil di sini', 'Mulai lagi Pencerminan Layar; layarnya akan tampil di jendela lain.', 'Google Chrome atau Edge terbaru bisa menampilkannya di sini.'],
  sebab: {
    mati: 'Nyalakan Bluetooth di laptop ini.',
    'tidak-ada': 'Bluetooth laptop ini tidak bisa menjadi mouse dan keyboard.',
    berhenti: 'Layanan Bluetooth di laptop ini berhenti.',
    ditolak: 'Matikan lalu nyalakan lagi Bluetooth di laptop ini.',
  },
  sama: 'Sama', beda: 'Tidak', izinkan: 'Izinkan', tolak: 'Tolak', ulangi: 'Coba lagi', nanti: 'Nanti saja', sudah: 'Sudah', mengerti: 'Mengerti', hentikan: 'Hentikan', lagi: 'Sambungkan lagi',
  kendali: 'Kendalikan iPad', mouse: 'Mouse', sentuh: 'Sentuh', klik: 'Klik gambarnya untuk memakai mouse', esc: 'Esc untuk kembali ke laptop',
  petunjuk: {
    kendali: 'Pakai mouse dan keyboard laptop di iPad', beranda: 'Beranda (klik tengah)', terkini: 'Pindah aplikasi', cari: 'Cari',
    papan: 'Papan ketik layar', mouse: 'Mouse laptop menggerakkan pointer iPad. Pointernya hilang bila diam: matikan di iPad, Aksesibilitas, Kontrol Pointer', sentuh: 'Klik di gambar langsung menyentuh iPad; klik kanan = tekan lama',
    putar: 'Sentuhannya terbalik? Klik ini', selesai: 'Berhenti mengendalikan', penuh: 'Layar penuh (tahan Esc untuk keluar)',
  },
} : {
  diam: ['Show the iPad’s screen', 'On the iPad, open Control Center, tap Screen Mirroring, then choose “%”.', ''],
  mulai: ['Preparing Bluetooth…', '', ''],
  menunggu: ['Connect the iPad', 'On the iPad, open Settings, Bluetooth, then tap “@”.', 'Only once; after that the iPad connects by itself. The one named “#” is not it.'],
  menungguW: ['Connect the iPad', 'On the iPad, open Settings, Bluetooth, then tap “@”. Also accept the notification that appears in Windows.', 'Only once; after that the iPad connects by itself. If “@” is listed twice, connect both.'],
  kembali: ['Waiting for the iPad…', 'Unlock the iPad. If it doesn’t connect, tap “@” in Settings, Bluetooth.', 'It may also be listed there as “#”.'],
  suara: ['Switching the iPad…', '@ is connected as a speaker. In a moment it will be the mouse and keyboard.', ''],
  dilepas: ['iPad disconnected', 'Its Bluetooth was disconnected in this computer’s settings.', ''],
  kode: ['Same code?', 'Compare it with the code shown on the iPad.', ''],
  izin: ['Allow this iPad?', 'Only allow it if you just tapped it on the iPad.', ''],
  ketik: ['Type this code on the iPad', '', ''],
  hampir: ['Almost there…', '@ is connected and is setting up the mouse and keyboard.', ''],
  lupa: ['Pair again', 'On the iPad, open Settings, Bluetooth, tap ⓘ next to “@”, then Forget This Device. After that tap “@” again.', 'It may also be listed there as “#”.'],
  lupaW: ['Pair again', 'On the iPad, open Settings, Bluetooth, tap ⓘ next to “@”, then Forget This Device. After that tap “@” again.', 'If it still doesn’t work, also remove that iPad in Windows Settings, Bluetooth.'],
  tersambung: ['@', 'Click here to control it.', 'To see its screen here: Control Center, Screen Mirroring, “%”.'],
  dipakai: ['Controlling @', 'Press Esc to return to this computer.', 'Ctrl works as ⌘.'],
  zoom: ['Turn on Zoom on the iPad', 'Settings, Accessibility, Zoom. Just turn it on, no need to zoom in.', 'The iPad only accepts touches from a computer while Zoom is on. If you’d rather not, use Mouse.'],
  diusik: ['Blueman keeps calling this iPad', 'This computer’s Bluetooth app (Blueman) calls the iPad every minute as if it were a speaker. Bluetooth then keeps dropping, and connects again after you disconnect it.', 'Only this iPad is taken off Blueman’s auto-connect list.'],
  gagal: ['Bluetooth isn’t ready', '@', ''],
  tua: ['The picture can’t be shown here', 'Start Screen Mirroring again; the screen will appear in another window.', 'The latest Google Chrome or Edge can show it here.'],
  sebab: {
    mati: 'Turn on Bluetooth on this computer.',
    'tidak-ada': 'This computer’s Bluetooth can’t act as a mouse and keyboard.',
    berhenti: 'The Bluetooth service on this computer stopped.',
    ditolak: 'Turn Bluetooth on this computer off and on again.',
  },
  sama: 'Same', beda: 'No', izinkan: 'Allow', tolak: 'Don’t allow', ulangi: 'Try again', nanti: 'Not now', sudah: 'Done', mengerti: 'OK', hentikan: 'Stop it', lagi: 'Connect again',
  kendali: 'Control the iPad', mouse: 'Mouse', sentuh: 'Touch', klik: 'Click the picture to use the mouse', esc: 'Esc returns to this computer',
  petunjuk: {
    kendali: 'Use this computer’s mouse and keyboard on the iPad', beranda: 'Home (middle click)', terkini: 'Switch apps', cari: 'Search',
    papan: 'On-screen keyboard', mouse: 'This computer’s mouse moves the iPad’s pointer. It hides when idle: turn that off on the iPad, Accessibility, Pointer Control', sentuh: 'Clicks in the picture touch the iPad directly; right click = long press',
    putar: 'Touches land upside down? Click this', selesai: 'Stop controlling', penuh: 'Full screen (hold Esc to leave)',
  },
};
document.documentElement.lang = ID ? 'id' : 'en';
/* Nomor tombol khusus: urutan bit di src/bthid_laporan.c; 255 = pindah aplikasi. */
const KHUSUS = { beranda: 0, terkini: 255, cari: 1, papan: 2 };
for (const [k, v] of Object.entries(KATA.petunjuk)) {
  $(k).title = v;
  if ($(k).firstElementChild) $(k).setAttribute('aria-label', v);
}
for (const k of ['kendali', 'mouse', 'sentuh']) $(k).textContent = KATA[k];

/* Yang diingat untuk berikutnya: kendalinya dipakai, sudah pernah tersambung, caranya,
 * Zoom sudah dinyalakan, dan arah gambar yang mendatar. */
const ingat = (k, v) => { try { if (v === undefined) return localStorage.getItem(k) === '1'; localStorage.setItem(k, v ? '1' : '0'); } catch { /* penyimpanan dimatikan */ } return Boolean(v); };

/* ---------- sambungan ke program ---------- */

let ws = null, keadaan = '', teks = '', nama = '', alias = '', airplay = '', layar = false, bisa = false, windows = false;
let diusik = false, biarkan = false;
let putusSejak = 0, tutupTimer = 0, tua = false, otomatis = ingat('kendali');
let karenaGambar = null;        // jendela ini dibuka karena iPad mencerminkan layarnya

/* Karcis di alamat hanya berlaku sekali; muat ulang memakai kunci dari program. */
let kunci = '';
try { kunci = sessionStorage.getItem('kunci') || ''; } catch { /* penyimpanan dimatikan */ }
const karcis = location.hash.slice(1);
if (karcis) history.replaceState(null, '', location.pathname);

function kirim(jenis, isi = []) {
  if (ws?.readyState !== WebSocket.OPEN) return;
  ws.send(Uint8Array.of(jenis.charCodeAt(0), ...isi));
}

function sambung() {
  const s = new WebSocket(`ws://${location.host}/kendali?${karcis && !kunci ? karcis : kunci}`);
  s.binaryType = 'arraybuffer';
  ws = s;
  s.onmessage = (e) => {
    if (typeof e.data === 'string') { terapkan(JSON.parse(e.data)); return; }
    const d = new Uint8Array(e.data);
    if (d[0] === 75) {                                          // K
      tua = false;
      gambar.konfig(d.subarray(1));
      pasJendela(d[1] | d[2] << 8, d[3] | d[4] << 8);
    } else if (d[0] === 86) {                                   // V
      gambar.bingkai(d.subarray(1));
    }
  };
  s.onclose = () => {
    if (ws !== s) return;
    ws = null;
    if (document.pointerLockElement) document.exitPointerLock();
    putusSejak ||= Date.now();
    if (Date.now() - putusSejak > 4000) window.close();         // programnya berhenti
    keadaan = '';
    segarkan();
    setTimeout(sambung, 1000);
  };
}

function terapkan(k) {
  putusSejak = 0;
  kunci = k.kunci;
  try { sessionStorage.setItem('kunci', kunci); } catch { /* hanya untuk muat ulang */ }
  if (keadaan === 'tersambung' && k.state !== 'tersambung') lepas();
  ({ state: keadaan, teks, nama, alias, airplay, bisa, windows, diusik } = k);
  karenaGambar ??= k.layar;
  if (keadaan === 'tersambung') { ingat('kendali', true); ingat('pernah', true); }
  if (keadaan === 'diam' && k.layar && bisa && otomatis) kirim('K', [2]);
  if (keadaan !== 'diam' || k.layar) otomatis = false;
  if (layar && !k.layar) {
    gambar.habis();
    kanvas.hidden = true;
    lepas();
  }
  layar = k.layar;
  /* Pencerminannya selesai: jendela yang muncul karenanya ikut menutup diri. iPad yang
   * hanya tersendat menyambung lagi dalam sekejap. */
  clearTimeout(tutupTimer);
  if (!layar && karenaGambar && !tua) tutupTimer = setTimeout(() => window.close(), 1500);
  if (keadaan !== 'tersambung' && document.pointerLockElement) document.exitPointerLock();
  segarkan();
}

/* ---------- tampilan ---------- */

const gambar = new TsunaguGambar(kanvas, {
  tampil: () => { if (kanvas.hidden) { kanvas.hidden = false; segarkan(); } },
  minta: () => kirim('R'),
  terima: () => kirim('A'),
  tidakBisa: () => { if (!tua) { tua = true; kirim('X'); segarkan(); } },
}, { sabar: true });

let ukuran = '';
function pasJendela(w, h) {
  if (!w || !h || ukuran === `${w}x${h}`) return;
  ukuran = `${w}x${h}`;
  TsunaguGambar.pasJendela(w, h, w > h ? 1360 : 900, $('bilah').offsetHeight);
  segarkan();
}

const dipegang = () => document.pointerLockElement === bidang;
/* Menyentuh titik di gambar hanya mungkin selama gambarnya ada. */
const caraSentuh = () => !kanvas.hidden && ingat('sentuh');
const menyentuh = () => keadaan === 'tersambung' && caraSentuh();
const mendatar = () => kanvas.width > kanvas.height;

const terusik = () => diusik && !biarkan && ['menunggu', 'suara', 'tersambung'].includes(keadaan);

/* Kartu yang perlu tampil sekarang: kata, tulisan tombol ya, dan tombol tidak. */
function kartu() {
  const ada = !kanvas.hidden;
  if (tua) return ['tua', KATA.mengerti];
  if (terusik()) return ['diusik', KATA.hentikan, KATA.nanti];
  switch (keadaan) {
    case '': return null;
    case 'diam': return teks === 'dilepas' ? ['dilepas', KATA.lagi, KATA.nanti] : ada ? null : ['diam'];
    case 'menunggu': return [ingat('pernah') ? 'kembali' : 'menunggu', '', KATA.nanti];
    case 'mulai': case 'hampir': case 'suara': return [keadaan];
    case 'kode': return teks ? ['kode', KATA.sama, KATA.beda] : ['izin', KATA.izinkan, KATA.tolak];
    case 'ketik': return ['ketik'];
    case 'lupa': return ['lupa', KATA.ulangi, KATA.nanti];
    case 'gagal': return ['gagal', KATA.ulangi, ada ? KATA.nanti : ''];
    default:
      if (caraSentuh()) return ingat('zoom') ? null : ['zoom', KATA.sudah, KATA.mouse];
      return ada ? null : [dipegang() ? 'dipakai' : 'tersambung'];
  }
}

function segarkan() {
  const k = kartu(), hidup = keadaan === 'tersambung';
  $('kartu').hidden = !k;
  if (k) {
    const isi = { '@': keadaan === 'menunggu' || keadaan === 'lupa' ? nama : (keadaan === 'gagal' && KATA.sebab[teks]) || teks || 'iPad', '#': alias, '%': airplay };
    const kata = (windows && KATA[`${k[0]}W`]) || KATA[k[0]];
    ['judul', 'isi', 'catatan'].forEach((id, i) => {
      const t = kata[i], kosong = (/#/.test(t) && !alias) || (/%/.test(t) && !airplay);
      $(id).textContent = kosong ? '' : t.replace(/[@#%]/g, (x) => isi[x]);
    });
    const kode = keadaan === 'kode' || keadaan === 'ketik' ? teks : '';
    $('kode').hidden = !kode;
    $('kode').textContent = kode.replace(/(...)(...)/, '$1 $2');
    $('ya').textContent = k[1] ?? '';
    $('tidak').textContent = k[2] ?? '';
    $('ya').hidden = !k[1];
    $('tidak').hidden = !k[2];
    $('pilihan').hidden = !k[1] && !k[2];
  }
  $('kendali').hidden = keadaan !== 'diam' || !bisa;
  for (const e of document.querySelectorAll('.tombol')) e.hidden = !hidup;
  $('selesai').hidden = keadaan === 'diam' || kanvas.hidden;
  $('cara').hidden = !hidup || kanvas.hidden;
  $('mouse').setAttribute('aria-checked', !caraSentuh());
  $('sentuh').setAttribute('aria-checked', caraSentuh());
  $('putar').hidden = !menyentuh() || !mendatar();
  $('ket').textContent = !hidup || kanvas.hidden || caraSentuh() ? '' : dipegang() ? KATA.esc : KATA.klik;
  bidang.dataset.keadaan = dipegang() ? 'dipakai' : keadaan;
  bidang.dataset.cara = caraSentuh() ? 'sentuh' : 'mouse';
  bidang.classList.toggle('bergambar', !kanvas.hidden);
}

$('kartu').addEventListener('pointerdown', (e) => { if (!kanvas.hidden) e.stopPropagation(); });
$('ya').addEventListener('click', (e) => {
  e.stopPropagation();
  if (tua) window.close();
  else if (keadaan === 'kode') kirim('J', [1]);
  else if (terusik()) kirim('B');
  else if (keadaan === 'diam') kirim('K', [1]);
  else if (keadaan === 'tersambung') { ingat('zoom', true); segarkan(); }
  else kirim('U');
  bidang.focus();
});
$('tidak').addEventListener('click', (e) => {
  e.stopPropagation();
  if (keadaan === 'kode') kirim('J', [0]);
  else if (terusik()) { biarkan = true; segarkan(); }
  else if (keadaan === 'tersambung') pilihCara(false);
  else berhenti();
  bidang.focus();
});
for (const [id, n] of Object.entries(KHUSUS)) $(id).addEventListener('click', () => { kirim('G', [n]); bidang.focus(); });
$('kendali').addEventListener('click', () => { kirim('K', [1]); bidang.focus(); });
$('selesai').addEventListener('click', () => { berhenti(); bidang.focus(); });

function berhenti() {
  ingat('kendali', false);
  kirim('K', [0]);
  if (kanvas.hidden) window.close();
}

function pilihCara(sentuh) {
  lepas();
  ingat('sentuh', sentuh);
  if (sentuh && dipegang()) document.exitPointerLock();
  segarkan();
  bidang.focus();
}
$('mouse').addEventListener('click', () => pilihCara(false));
$('sentuh').addEventListener('click', () => pilihCara(true));
$('putar').addEventListener('click', () => { lepas(); ingat('balik', !ingat('balik')); bidang.focus(); });

/* ---------- mouse ---------- */

async function pegang() {
  /* Sesaat sesudah Esc browser menolak memegang mouse lagi, jadi dicoba beberapa kali.
   * Tanpa percepatan dari laptop bila bisa: iPad sudah punya percepatannya sendiri. */
  for (let i = 0, opsi = { unadjustedMovement: true }; i < 4 && keadaan === 'tersambung' && !caraSentuh() && !dipegang(); i++) {
    try { await bidang.requestPointerLock(opsi); return; } catch (e) {
      if (e.name === 'NotSupportedError') opsi = undefined;
      else await new Promise((r) => { setTimeout(r, 450); });
    }
  }
}
bidang.addEventListener('click', () => { if (keadaan === 'tersambung' && !caraSentuh() && !dipegang()) pegang(); });

const gerak = { tombol: 0, x: 0, y: 0, roda: 0, samping: 0, terakhir: 0, timer: 0 };
/* Radio Bluetooth mengirim tiap 11 sampai 15 ms; lebih sering dari itu hanya menumpuk. */
const JEDA = 11;

/* Isinya tepat laporan mouse HID. Sisa pecahan disimpan untuk laporan berikutnya. */
function alirkan() {
  clearTimeout(gerak.timer);
  gerak.timer = 0;
  gerak.terakhir = performance.now();
  const ambil = (k, maks) => {
    const v = Math.max(-maks, Math.min(maks, Math.trunc(gerak[k])));
    gerak[k] -= v;
    return v;
  };
  const x = ambil('x', 32767), y = ambil('y', 32767);
  kirim('N', [gerak.tombol, x & 255, x >> 8 & 255, y & 255, y >> 8 & 255, ambil('roda', 127) & 255, ambil('samping', 127) & 255]);
}
function jadwalkan(alat, alir) {
  if (alat.timer) return;
  const sisa = JEDA - (performance.now() - alat.terakhir);
  if (sisa <= 0) alir();
  else alat.timer = setTimeout(alir, Math.ceil(sisa));
}

bidang.addEventListener(TSUNAGU_GERAK, (e) => {
  if (!dipegang()) return;
  gerak.x += e.movementX;
  gerak.y += e.movementY;
  if (Math.trunc(gerak.x) || Math.trunc(gerak.y)) jadwalkan(gerak, alirkan);
});
/* button: 0 kiri, 1 tengah, 2 kanan -> bit HID: 1 kiri, 2 kanan */
const BIT = [1, 0, 2];
bidang.addEventListener('mousedown', (e) => {
  if (!dipegang()) return;
  e.preventDefault();
  if (e.button === 1) { kirim('G', [KHUSUS.beranda]); return; }
  gerak.tombol |= BIT[e.button] ?? 0;
  alirkan();
});
bidang.addEventListener('mouseup', (e) => {
  if (!dipegang() || !(gerak.tombol & BIT[e.button])) return;
  gerak.tombol &= ~BIT[e.button];
  alirkan();
});
bidang.addEventListener('contextmenu', (e) => e.preventDefault());
bidang.addEventListener('auxclick', (e) => e.preventDefault());

/* ---------- sentuhan ---------- */

const jari = new Map();         // nomor jari -> [x, y] di kaca iPad, 0..10000
const laporan = { terakhir: 0, timer: 0 };
const tekan = new Map();        // pointerId -> { id, sejak, lama }
const TEKAN_LAMA = 650;         // milidetik sampai iPad menganggapnya tekan lama

/* Kaca iPad selalu diukur dalam keadaan tegak, ke mana pun layarnya diputar. */
function kaca([u, v]) {
  const p = !mendatar() ? [u, v] : ingat('balik') ? [v, 1 - u] : [1 - v, u];
  return p.map((t) => Math.round(t * 10000));
}

/* Jari yang diangkat tetap disebut sekali lagi di letak terakhirnya. */
function laporkan(...angkat) {
  clearTimeout(laporan.timer);
  laporan.timer = 0;
  laporan.terakhir = performance.now();
  const b = new Uint8Array(13);
  let n = 0;
  for (const [id, [x, y]] of jari) b.set([angkat.includes(id) ? 0 : 1, id, x & 255, x >> 8, y & 255, y >> 8], 6 * n++);
  b[12] = n;
  if (n) kirim('S', b);
  for (const id of angkat) jari.delete(id);
}
function letakkan(id, p) {
  const baru = !jari.has(id);
  jari.set(id, kaca(p));
  if (baru) laporkan();
  else jadwalkan(laporan, laporkan);
}
function angkat(id, p) {
  if (!jari.has(id)) return;
  if (p) jari.set(id, kaca(p));
  laporkan(id);
}
function angkatSemua() {
  tekan.clear();
  geser.lepas();
  lepasCubit();
  if (jari.size) laporkan(...jari.keys());
}

bidang.addEventListener('pointerdown', (e) => {
  bidang.focus();
  if (!menyentuh()) return;
  if (e.button === 1) { e.preventDefault(); kirim('G', [KHUSUS.beranda]); return; }
  const p = gambar.titik(e.clientX, e.clientY, false);
  if (!p || e.button > 2) return;
  if (e.pointerType !== 'touch' || !tekan.size) angkatSemua();
  const id = jari.has(0) ? 1 : 0;
  if (jari.has(id)) return;
  tekan.set(e.pointerId, { id, sejak: performance.now(), lama: e.button === 2 });
  bidang.setPointerCapture(e.pointerId);
  letakkan(id, p);
});
bidang.addEventListener(TSUNAGU_GERAK, (e) => {
  const t = tekan.get(e.pointerId);
  if (t) letakkan(t.id, gambar.titik(e.clientX, e.clientY, true));
});
function lepasPointer(e) {
  const t = tekan.get(e.pointerId);
  if (!t) return;
  const p = gambar.titik(e.clientX, e.clientY, true), sisa = t.lama ? TEKAN_LAMA - (performance.now() - t.sejak) : 0;
  const lepaskan = () => { if (tekan.get(e.pointerId) === t) { tekan.delete(e.pointerId); angkat(t.id, p); } };
  if (sisa > 0) setTimeout(lepaskan, sisa);
  else lepaskan();
}
bidang.addEventListener('pointerup', lepasPointer);
bidang.addEventListener('pointercancel', lepasPointer);

const geser = new TsunaguGeser(gambar, { turun: (p) => letakkan(0, p), gerak: (p) => letakkan(0, p), angkat: (p) => angkat(0, p) });

/* Ctrl + roda, atau mencubit di touchpad: dua jari yang merenggang atau merapat. */
let cubit = null;               // { p, r, timer }: titik tengah dan jarak jarinya

function cubitKe(k) {
  const { p: [u, v], r } = cubit, jauh = Math.min(0.48, r / k.w), x = Math.min(0.99 - jauh, Math.max(0.01 + jauh, u));
  const baru = !jari.size;
  jari.set(0, kaca([x - jauh, v]));
  jari.set(1, kaca([x + jauh, v]));
  if (baru) laporkan();
  else jadwalkan(laporan, laporkan);
}
function lepasCubit() {
  if (!cubit) return;
  clearTimeout(cubit.timer);
  cubit = null;
  laporkan(0, 1);
}
function rodaCubit(e) {
  const k = gambar.kotak(), sisi = Math.min(k.w, k.h);
  if (cubit && (cubit.r < sisi * 0.03 || cubit.r > sisi * 0.45)) lepasCubit();
  if (!cubit) {
    const p = gambar.titik(e.clientX, e.clientY, false);
    if (!p) return;
    cubit = { p, r: sisi * 0.12, timer: 0 };
    cubitKe(k);
  }
  cubit.r *= Math.exp(-e.deltaY * (e.deltaMode === 1 ? 32 : 1) * 0.0025);
  cubitKe(k);
  clearTimeout(cubit.timer);
  cubit.timer = setTimeout(lepasCubit, 120);
}

bidang.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (menyentuh()) {
    if (tekan.size) return;
    if (e.ctrlKey) { geser.lepas(); rodaCubit(e); } else { lepasCubit(); geser.roda(e); }
    return;
  }
  /* Arahnya dibalik: iPad memakai arah gulir alami. */
  if (!dipegang() || e.ctrlKey) return;
  gerak.roda -= e.wheelDeltaY / 120;
  gerak.samping += e.wheelDeltaX / 120;
  if (Math.trunc(gerak.roda) || Math.trunc(gerak.samping)) jadwalkan(gerak, alirkan);
}, { passive: false });

/* ---------- keyboard ---------- */

/* Ctrl+C di laptop = ⌘C di iPad. */
const TUKAR = { ControlLeft: 0xe3, ControlRight: 0xe7, MetaLeft: 0xe0, MetaRight: 0xe4 };
const turun = new Map();

addEventListener('keydown', (e) => {
  if (!dipegang() && !menyentuh()) return;
  if (e.code === 'F11') return;
  e.preventDefault();
  const u = TUKAR[e.code] ?? USAGE[e.code];
  if (!u || e.repeat || turun.has(e.code)) return;
  turun.set(e.code, u);
  kirim('D', [u, 1]);
});
addEventListener('keyup', (e) => {
  const u = turun.get(e.code);
  if (turun.delete(e.code)) kirim('D', [u, 0]);
});

function lepas() {
  clearTimeout(gerak.timer);
  Object.assign(gerak, { tombol: 0, x: 0, y: 0, roda: 0, samping: 0, timer: 0 });
  turun.clear();
  angkatSemua();
  if (keadaan === 'tersambung') kirim('L');
}
document.addEventListener('pointerlockchange', () => { if (!dipegang()) lepas(); segarkan(); });
addEventListener('blur', lepas);

/* Di layar penuh semua tombol, termasuk Esc dan Alt+Tab, ikut ke iPad. */
$('penuh').addEventListener('click', async () => {
  if (document.fullscreenElement) { document.exitFullscreen(); return; }
  await document.documentElement.requestFullscreen();
  try { await navigator.keyboard?.lock(); } catch { /* tidak didukung */ }
  bidang.focus();
});

segarkan();
sambung();
bidang.focus();
