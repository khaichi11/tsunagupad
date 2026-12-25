/* Tsunagu-Pad, mouse dan keyboard laptop untuk iPad lewat Bluetooth. Dibuka program ini
 * sendiri di 127.0.0.1 (src/ipad.c); selama jendela ini memegang mouse, gerakan, klik,
 * dan ketikan dikirim ke iPad. Bentuk pesannya di src/ipad.h.
 * SPDX-License-Identifier: MIT
 */
'use strict';

const $ = (id) => document.getElementById(id);
const bidang = $('bidang');

const ID = (navigator.language || '').toLowerCase().startsWith('id');
const KATA = ID ? {
  mulai: ['Menyiapkan Bluetooth…', '', ''],
  menunggu: ['Sambungkan iPad', 'Di iPad, buka Pengaturan, Bluetooth, lalu ketuk “@”.', 'Cukup sekali. Berikutnya iPad menyambung sendiri.'],
  kode: ['Kodenya sama?', 'Cocokkan dengan kode yang tampil di iPad.', ''],
  izin: ['Izinkan iPad ini?', 'Izinkan hanya bila Anda baru saja mengetuknya di iPad.', ''],
  ketik: ['Ketik kode ini di iPad', '', ''],
  tersambung: ['@', 'Klik di sini untuk mengendalikannya.', 'Layarnya tampil lewat Pencerminan Layar di Pusat Kontrol iPad.'],
  dipakai: ['Mengendalikan @', 'Tekan Esc untuk kembali ke laptop.', 'Ctrl berlaku sebagai ⌘.'],
  gagal: ['Bluetooth belum siap', '@', ''],
  sebab: {
    mati: 'Nyalakan Bluetooth di laptop ini.',
    'tidak-ada': 'Bluetooth laptop ini tidak bisa menjadi mouse dan keyboard.',
    berhenti: 'Layanan Bluetooth di laptop ini berhenti.',
    ditolak: 'Matikan lalu nyalakan lagi Bluetooth di laptop ini.',
  },
  sama: 'Sama', beda: 'Tidak', izinkan: 'Izinkan', tolak: 'Tolak', ulangi: 'Coba lagi',
  beranda: 'Beranda (klik tengah)', terkini: 'Pindah aplikasi', cari: 'Cari', papan: 'Papan ketik layar',
  penuh: 'Layar penuh (tahan Esc untuk keluar)',
} : {
  mulai: ['Preparing Bluetooth…', '', ''],
  menunggu: ['Connect the iPad', 'On the iPad, open Settings, Bluetooth, then tap “@”.', 'Only once. After that the iPad connects by itself.'],
  kode: ['Same code?', 'Compare it with the code shown on the iPad.', ''],
  izin: ['Allow this iPad?', 'Only allow it if you just tapped it on the iPad.', ''],
  ketik: ['Type this code on the iPad', '', ''],
  tersambung: ['@', 'Click here to control it.', 'Its screen shows through Screen Mirroring in Control Center.'],
  dipakai: ['Controlling @', 'Press Esc to return to this computer.', 'Ctrl works as ⌘.'],
  gagal: ['Bluetooth isn’t ready', '@', ''],
  sebab: {
    mati: 'Turn on Bluetooth on this computer.',
    'tidak-ada': 'This computer’s Bluetooth can’t act as a mouse and keyboard.',
    berhenti: 'The Bluetooth service on this computer stopped.',
    ditolak: 'Turn Bluetooth on this computer off and on again.',
  },
  sama: 'Same', beda: 'No', izinkan: 'Allow', tolak: 'Don’t allow', ulangi: 'Try again',
  beranda: 'Home (middle click)', terkini: 'Switch apps', cari: 'Search', papan: 'On-screen keyboard',
  penuh: 'Full screen (hold Esc to leave)',
};
document.documentElement.lang = ID ? 'id' : 'en';
/* Nomor tombol khusus: urutan bit di src/bthid_laporan.c; 255 = pindah aplikasi. */
const KHUSUS = { beranda: 0, terkini: 255, cari: 1, papan: 2 };
for (const k of [...Object.keys(KHUSUS), 'penuh']) {
  $(k).title = KATA[k];
  $(k).setAttribute('aria-label', KATA[k]);
}

/* ---------- sambungan ke program ---------- */

let ws = null, keadaan = 'mulai', teks = '', putusSejak = 0;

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
    const k = JSON.parse(e.data);
    kunci = k.kunci;
    putusSejak = 0;
    try { sessionStorage.setItem('kunci', kunci); } catch { /* hanya untuk muat ulang */ }
    keadaan = k.state;
    teks = k.teks;
    if (keadaan !== 'tersambung' && document.pointerLockElement) document.exitPointerLock();
    gambar();
  };
  s.onclose = () => {
    if (ws !== s) return;
    ws = null;
    if (document.pointerLockElement) document.exitPointerLock();
    putusSejak ||= Date.now();
    if (Date.now() - putusSejak > 4000) window.close();     // programnya berhenti
    keadaan = 'mulai';
    gambar();
    setTimeout(sambung, 1000);
  };
}

const dipegang = () => document.pointerLockElement === bidang;

function gambar() {
  const kode = keadaan === 'kode' || keadaan === 'ketik' ? teks : '';
  const kata = KATA[keadaan === 'kode' && !kode ? 'izin' : keadaan === 'tersambung' && dipegang() ? 'dipakai' : keadaan];
  ['judul', 'isi', 'catatan'].forEach((id, i) => { $(id).textContent = kata[i].replace('@', KATA.sebab[teks] ?? teks); });
  $('kode').hidden = !kode;
  $('kode').textContent = kode.replace(/(...)(...)/, '$1 $2');
  $('pilihan').hidden = keadaan !== 'kode' && keadaan !== 'gagal';
  $('tidak').hidden = keadaan === 'gagal';
  $('tidak').textContent = kode ? KATA.beda : KATA.tolak;
  $('ya').textContent = keadaan === 'gagal' ? KATA.ulangi : kode ? KATA.sama : KATA.izinkan;
  for (const id of Object.keys(KHUSUS)) $(id).disabled = keadaan !== 'tersambung';
  bidang.dataset.keadaan = dipegang() ? 'dipakai' : keadaan;
}

$('ya').addEventListener('click', (e) => { e.stopPropagation(); if (keadaan === 'gagal') kirim('U'); else kirim('J', [1]); });
$('tidak').addEventListener('click', (e) => { e.stopPropagation(); kirim('J', [0]); });
for (const [id, n] of Object.entries(KHUSUS)) $(id).addEventListener('click', () => { kirim('G', [n]); bidang.focus(); });

/* ---------- mouse ---------- */

async function pegang() {
  /* Tanpa percepatan dari laptop bila bisa: iPad sudah punya percepatannya sendiri. */
  try { await bidang.requestPointerLock({ unadjustedMovement: true }); } catch {
    try { await bidang.requestPointerLock(); } catch { /* browser belum mengizinkan; klik lagi */ }
  }
}
bidang.addEventListener('click', () => { if (keadaan === 'tersambung' && !dipegang()) pegang(); });

const gerak = { tombol: 0, x: 0, y: 0, roda: 0, samping: 0, terakhir: 0, timer: 0 };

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
/* Radio Bluetooth mengirim tiap 11 sampai 15 ms; lebih sering dari itu hanya menumpuk. */
function jadwalkan() {
  if (gerak.timer) return;
  const sisa = 11 - (performance.now() - gerak.terakhir);
  if (sisa <= 0) alirkan();
  else gerak.timer = setTimeout(alirkan, Math.ceil(sisa));
}

bidang.addEventListener('mousemove', (e) => {
  if (!dipegang()) return;
  gerak.x += e.movementX;
  gerak.y += e.movementY;
  if (Math.trunc(gerak.x) || Math.trunc(gerak.y)) jadwalkan();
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
/* Arahnya dibalik: iPad memakai arah gulir alami. */
bidang.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (!dipegang() || e.ctrlKey) return;
  gerak.roda -= e.wheelDeltaY / 120;
  gerak.samping += e.wheelDeltaX / 120;
  if (Math.trunc(gerak.roda) || Math.trunc(gerak.samping)) jadwalkan();
}, { passive: false });

/* ---------- keyboard ---------- */

/* Ctrl+C di laptop = ⌘C di iPad. */
const TUKAR = { ControlLeft: 0xe3, ControlRight: 0xe7, MetaLeft: 0xe0, MetaRight: 0xe4 };
const turun = new Map();

addEventListener('keydown', (e) => {
  if (!dipegang()) return;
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
  kirim('L');
}
document.addEventListener('pointerlockchange', () => { if (!dipegang()) lepas(); gambar(); });
addEventListener('blur', lepas);

/* Di layar penuh semua tombol, termasuk Esc dan Alt+Tab, ikut ke iPad. */
$('penuh').addEventListener('click', async () => {
  if (document.fullscreenElement) { document.exitFullscreen(); return; }
  await document.documentElement.requestFullscreen();
  try { await navigator.keyboard?.lock(); } catch { /* tidak didukung */ }
  bidang.focus();
});

gambar();
sambung();
bidang.focus();
