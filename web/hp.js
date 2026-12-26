/* Tsunagu-Pad, layar HP di laptop. Dibuka program ini sendiri di 127.0.0.1 saat HP
 * tersambung (src/hp.c, src/jendela.c). Gambarnya H.264 dari HP, dibuka WebCodecs
 * tanpa penyangga; mouse dan keyboard dikembalikan ke HP. Bentuk pesannya di src/hp.h.
 * SPDX-License-Identifier: MIT
 */
'use strict';

const $ = (id) => document.getElementById(id);
const bidang = $('bidang'), kanvas = $('layar'), pesan = $('pesan');

const ID = (navigator.language || '').toLowerCase().startsWith('id');
const KATA = ID ? {
  sambung: 'Menyambung ke HP…', izin: 'Ketuk "Mulai" di jendela izin yang muncul di HP.', putus: 'HP terputus.',
  tua: 'Peramban ini belum bisa menampilkan videonya. Pasang Google Chrome atau Edge.',
  usb: 'Tancapkan kabel USB untuk mengendalikan HP dari sini.', kembali: 'Kembali (klik kanan)',
  beranda: 'Beranda (klik tengah)', terkini: 'Aplikasi terkini', kirim: 'Kirim berkas ke HP (atau seret ke sini)',
  penuh: 'Layar penuh (F11)',
  lewat: { usb: 'Kabel USB-C', wifi: 'Wi-Fi', hotspot: 'Hotspot laptop', tailscale: 'Tailscale', komputer: 'Komputer ini' },
} : {
  sambung: 'Connecting to the phone…', izin: 'Tap "Start" in the permission window on the phone.', putus: 'The phone disconnected.',
  tua: 'This browser cannot show the video yet. Install Google Chrome or Edge.',
  usb: 'Plug in the USB cable to control the phone from here.', kembali: 'Back (right click)',
  beranda: 'Home (middle click)', terkini: 'Recent apps', kirim: 'Send files to the phone (or drop them here)',
  penuh: 'Full screen (F11)',
  lewat: { usb: 'USB-C cable', wifi: 'Wi-Fi', hotspot: 'Laptop hotspot', tailscale: 'Tailscale', komputer: 'This computer' },
};
document.documentElement.lang = ID ? 'id' : 'en';
for (const k of ['kembali', 'beranda', 'terkini', 'kirim', 'penuh']) {
  $(k).title = KATA[k];
  $(k).setAttribute('aria-label', KATA[k]);
}
pesan.textContent = KATA.sambung;

/* ---------- sambungan ke program ---------- */

let ws = null;
let keadaan = { usb: false, hid: false, kontrol: false, layar: false };
let pernahTampil = false;
let ulang = 0;

/* Karcis di alamat hanya berlaku sekali; muat ulang memakai kunci dari program. */
let kunci = '';
try { kunci = sessionStorage.getItem('kunci') || ''; } catch { /* penyimpanan dimatikan */ }
const karcis = location.hash.slice(1);
if (karcis) history.replaceState(null, '', location.pathname);

const enc = new TextEncoder();
const dec = new TextDecoder();

function kirim(jenis, isi = []) {
  if (ws?.readyState !== WebSocket.OPEN) return;
  const b = new Uint8Array(1 + isi.length);
  b[0] = jenis.charCodeAt(0);
  b.set(isi, 1);
  ws.send(b);
}

function sambung() {
  clearTimeout(ulang);
  const s = new WebSocket(`ws://${location.host}/lihat?${karcis && !kunci ? karcis : kunci}`);
  s.binaryType = 'arraybuffer';
  ws = s;
  s.onopen = () => {
    const d = window.devicePixelRatio || 1;
    s.send(JSON.stringify({ lw: Math.round(screen.width * d), lh: Math.round(screen.height * d) }));
    berkas.tersambung();
  };
  s.onmessage = (e) => {
    if (typeof e.data === 'string') return terapkan(JSON.parse(e.data));
    const d = new Uint8Array(e.data);
    switch (d[0]) {
      case 73: return info(JSON.parse(dec.decode(d.subarray(1))));    // I
      case 75: return gambar.konfig(d.subarray(1));                   // K
      case 86: return gambar.bingkai(d.subarray(1));                  // V
      case 70: return berkas.pesan(d.subarray(1));                    // F
      default: return undefined;
    }
  };
  s.onclose = () => {
    if (ws !== s) return;
    ws = null;
    berkas.putus();
    lepasSemua();
    /* Program ini berhenti atau sedang dimulai ulang; kuncinya lalu berganti dan jendela baru dibuka. */
    if (pernahTampil) window.close();
    tulis(KATA.putus);
    ulang = setTimeout(sambung, 1000);
  };
}

function terapkan(k) {
  keadaan = k;
  if (k.kunci) {
    kunci = k.kunci;
    try { sessionStorage.setItem('kunci', kunci); } catch { /* hanya untuk muat ulang */ }
  }
  for (const b of document.querySelectorAll('.kendali')) b.hidden = !k.kontrol;
  /* Lewat kabel atau tanpa kabel, dan apa yang kurang untuk mengendalikan. */
  $('ket').textContent = [KATA.lewat[k.lewat], k.kontrol || !k.layar ? '' : KATA.usb].filter(Boolean).join(' · ');
  $('ket').title = $('ket').textContent;
  $('ket').classList.toggle('kabel', k.lewat === 'usb');
  bidang.style.cursor = k.kontrol ? 'default' : 'not-allowed';
  if (k.layar) {
    pernahTampil = true;
  } else {
    lepasSemua();
    if (pernahTampil) window.close();       // jendela yang dibuka program ini boleh menutup diri
    tulis(KATA.izin);
  }
}

function tulis(t) {
  pesan.textContent = t;
  pesan.hidden = !t;
}

/* ---------- ukuran jendela ---------- */

let hp = { w: 0, h: 0 };

function info(o) {
  document.title = o.nama || 'Tsunagu-Pad';
  if (!o.w || !o.h || (o.w === hp.w && o.h === hp.h)) return;
  hp = { w: o.w, h: o.h };
  TsunaguGambar.pasJendela(hp.w, hp.h, hp.w > hp.h ? 1100 : 860, $('bilah').offsetHeight);
}

/* ---------- gambar ---------- */

const gambar = new TsunaguGambar(kanvas, {
  tampil: () => { if (!pesan.hidden) tulis(''); },
  minta: () => kirim('R'),
  terima: () => kirim('A'),
  tidakBisa: () => tulis(KATA.tua),
});
const statistik = gambar.statistik;

/* ---------- mouse dan layar sentuh ---------- */

const JARI_RODA = 4;
const JEDA = 8;             // milidetik antargerakan yang dikirim
const jari = new Map();     // pointerId -> { id, p, terakhir, timer }

function sentuh(aksi, id, p) {
  const [u, v] = p.map((t) => Math.round(t * 65535));
  kirim('T', [aksi, id, u & 255, u >> 8, v & 255, v >> 8]);
}

const aksi = (n) => { if (keadaan.kontrol) kirim('G', [n]); };

bidang.addEventListener('pointerdown', (e) => {
  bidang.focus();
  if (!keadaan.kontrol) return;
  if (e.button === 2) { aksi(1); return; }
  if (e.button === 1) { e.preventDefault(); aksi(2); return; }
  const p = gambar.titik(e.clientX, e.clientY, false);
  if (!p || e.button !== 0) return;
  let id = 0;
  while (id < JARI_RODA && [...jari.values()].some((j) => j.id === id)) id++;
  if (id === JARI_RODA) return;
  geser.lepas();
  jari.set(e.pointerId, { id, p, terakhir: 0, timer: 0 });
  bidang.setPointerCapture(e.pointerId);
  sentuh(0, id, p);
});

function geserkan(j) {
  j.timer = 0;
  j.terakhir = performance.now();
  sentuh(1, j.id, j.p);
}
bidang.addEventListener(TSUNAGU_GERAK, (e) => {
  const j = jari.get(e.pointerId);
  if (!j) return;
  j.p = gambar.titik(e.clientX, e.clientY, true);
  if (j.timer) return;
  const sisa = JEDA - (performance.now() - j.terakhir);
  if (sisa <= 0) geserkan(j);
  else j.timer = setTimeout(geserkan, sisa, j);
});

function angkat(e) {
  const j = jari.get(e.pointerId);
  if (!j) return;                 // pointerup baru datang sesudah semua tombol mouse dilepas
  jari.delete(e.pointerId);
  clearTimeout(j.timer);
  sentuh(e.type === 'pointerup' ? 2 : 3, j.id, gambar.titik(e.clientX, e.clientY, true));
}
bidang.addEventListener('pointerup', angkat);
bidang.addEventListener('pointercancel', angkat);
bidang.addEventListener('contextmenu', (e) => e.preventDefault());
bidang.addEventListener('auxclick', (e) => e.preventDefault());

const geser = new TsunaguGeser(gambar, {
  turun: (p) => sentuh(0, JARI_RODA, p),
  gerak: (p) => sentuh(1, JARI_RODA, p),
  angkat: (p) => sentuh(2, JARI_RODA, p),
});
bidang.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (keadaan.kontrol && !jari.size && !e.ctrlKey) geser.roda(e);
}, { passive: false });

/* ---------- keyboard ---------- */

/* event.key -> KEYCODE_* Android, untuk kendali lewat aplikasi (Wi-Fi). */
const TOMBOL = { Enter: 66, Backspace: 67, Delete: 112, Tab: 61, ArrowUp: 19, ArrowDown: 20, ArrowLeft: 21, ArrowRight: 22,
  Home: 122, End: 123, PageUp: 92, PageDown: 93 };

const turun = new Set();

bidang.addEventListener('keydown', (e) => {
  if (!keadaan.kontrol || e.key === 'F11') return;
  /* Ctrl+V: teks dari papan klip laptop, lewat peristiwa "paste" di bawah. */
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyV') { lepasTombol(); return; }
  e.preventDefault();
  if (keadaan.hid) {
    const u = USAGE[e.code];
    if (u && !e.repeat) { turun.add(u); kirim('D', [u, 1]); }
  } else if (e.key === 'Escape') {
    if (!e.repeat) aksi(1);
  } else if (TOMBOL[e.key]) {
    kirim('B', [TOMBOL[e.key]]);
  } else if ([...e.key].length === 1 && !e.ctrlKey && !e.metaKey) {
    kirim('X', enc.encode(e.key));
  }
});

bidang.addEventListener('keyup', (e) => {
  const u = USAGE[e.code];
  if (turun.delete(u)) kirim('D', [u, 0]);
});

function lepasTombol() {
  for (const u of turun) kirim('D', [u, 0]);
  turun.clear();
}

function lepasSemua() {
  lepasTombol();
  geser.lepas();
  for (const j of jari.values()) {
    clearTimeout(j.timer);
    sentuh(3, j.id, j.p);
  }
  jari.clear();
}

addEventListener('blur', lepasSemua);
document.addEventListener('paste', (e) => {
  const t = e.clipboardData?.getData('text');
  if (e.clipboardData?.files.length) kirimBerkas(e.clipboardData.files);
  else if (t) kirim(keadaan.kontrol ? 'X' : 'C', enc.encode(t.slice(0, 60000)));    // batas pesannya 256 KB (src/hp.c)
  e.preventDefault();
});

/* ---------- bilah ---------- */

for (const [id, n] of [['kembali', 1], ['beranda', 2], ['terkini', 3]]) $(id).addEventListener('click', () => { aksi(n); bidang.focus(); });
$('penuh').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen();
  bidang.focus();
});

/* ---------- berkas ---------- */

const berkas = new TsunaguBerkas.Berkas((p) => { if (ws?.readyState === WebSocket.OPEN) ws.send(p); },
  TsunaguBerkas.daftar($('daftar')));
async function kirimBerkas(files) {
  lepasSemua();
  berkas.tambah(await TsunaguBerkas.pilihDulu(files));
  bidang.focus();
}
$('kirim').addEventListener('click', () => $('pilih').click());
$('pilih').addEventListener('change', (e) => { kirimBerkas(e.target.files); e.target.value = ''; });
addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('tarik'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('tarik'); });
addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('tarik');
  kirimBerkas(e.dataTransfer.files);
});

sambung();
bidang.focus();
