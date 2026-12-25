/* Tsunagu-Pad, layar HP di laptop. Dibuka program ini sendiri di 127.0.0.1 saat HP
 * tersambung (src/hp.c, src/jendela.c). Gambarnya H.264 dari HP, dibuka WebCodecs
 * tanpa penyangga; mouse dan keyboard dikembalikan ke HP. Bentuk pesannya di src/hp.h.
 * SPDX-License-Identifier: MIT
 */
'use strict';

const $ = (id) => document.getElementById(id);
const bidang = $('bidang'), kanvas = $('layar'), pesan = $('pesan');
const gambar = kanvas.getContext('2d', { alpha: false, desynchronized: true });

const ID = (navigator.language || '').toLowerCase().startsWith('id');
const KATA = ID ? {
  sambung: 'Menyambung ke HP…', izin: 'Ketuk "Mulai" di jendela izin yang muncul di HP.', putus: 'HP terputus.',
  tua: 'Peramban ini belum bisa menampilkan videonya. Pasang Google Chrome atau Edge.',
  usb: 'Tancapkan kabel USB untuk mengendalikan HP dari sini.', kembali: 'Kembali (klik kanan)',
  beranda: 'Beranda (klik tengah)', terkini: 'Aplikasi terkini', kirim: 'Kirim berkas ke HP (atau seret ke sini)',
  penuh: 'Layar penuh (F11)', simpan: 'Simpan', antre: 'Menunggu', gagal: 'Gagal',
} : {
  sambung: 'Connecting to the phone…', izin: 'Tap "Start" in the permission window on the phone.', putus: 'The phone disconnected.',
  tua: 'This browser cannot show the video yet. Install Google Chrome or Edge.',
  usb: 'Plug in the USB cable to control the phone from here.', kembali: 'Back (right click)',
  beranda: 'Home (middle click)', terkini: 'Recent apps', kirim: 'Send files to the phone (or drop them here)',
  penuh: 'Full screen (F11)', simpan: 'Save', antre: 'Waiting', gagal: 'Failed',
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
      case 75: return konfig(d.subarray(1));                          // K
      case 86: return bingkai(d.subarray(1));                         // V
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
  $('ket').textContent = k.kontrol || !k.layar ? '' : KATA.usb;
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
  if (document.fullscreenElement || !matchMedia('(display-mode: standalone)').matches) return;
  /* Jendela mengikuti bentuk layar HP, juga saat HP diputar. */
  const bilah = $('bilah').offsetHeight, bx = outerWidth - innerWidth, by = outerHeight - innerHeight;
  const maksW = screen.availWidth * 0.9 - bx, maksH = screen.availHeight * 0.9 - by - bilah;
  const s = Math.min(maksW / hp.w, maksH / hp.h, (hp.w > hp.h ? 1100 : 860) / Math.max(hp.w, hp.h));
  resizeTo(Math.round(hp.w * s) + bx, Math.round(hp.h * s) + by + bilah);
}

/* ---------- gambar ---------- */

let dekoder = null, setelan = null, awalan = null, tungguUtuh = true, waktu = 0;
const statistik = { frame: 0, byte: 0, buang: 0 };

function konfig(d) {
  awalan = d.slice(4);
  /* Profil dan level diambil dari SPS (NAL jenis 7). */
  let codec = 'avc1.42e028';
  for (let i = 0; i + 7 < awalan.length; i++)
    if (!awalan[i] && !awalan[i + 1] && awalan[i + 2] === 1 && (awalan[i + 3] & 31) === 7) {
      codec = `avc1.${Array.from(awalan.subarray(i + 4, i + 7), (x) => x.toString(16).padStart(2, '0')).join('')}`;
      break;
    }
  setelan = { codec, codedWidth: d[0] | d[1] << 8, codedHeight: d[2] | d[3] << 8, optimizeForLatency: true };
  bukaDekoder();
}

function bukaDekoder() {
  if (typeof VideoDecoder === 'undefined') {
    tulis(KATA.tua);
    return;
  }
  if (dekoder && dekoder.state !== 'closed') dekoder.close();
  const d = new VideoDecoder({
    output: (f) => {
      if (kanvas.width !== f.displayWidth || kanvas.height !== f.displayHeight) {
        kanvas.width = f.displayWidth;
        kanvas.height = f.displayHeight;
      }
      gambar.drawImage(f, 0, 0);
      f.close();
      if (!pesan.hidden) tulis('');
      statistik.frame++;
    },
    error: (e) => {
      console.warn('dekoder:', e.message);
      if (dekoder === d) mintaUtuh(true);
    },
  });
  d.configure(setelan);
  dekoder = d;
  tungguUtuh = true;
}

let mintaTerakhir = 0;

function mintaUtuh(paksa) {
  tungguUtuh = true;
  const kini = performance.now();
  if (!paksa && kini - mintaTerakhir < 500) return;
  mintaTerakhir = kini;
  kirim('R');
}

function bingkai(d) {
  if (!setelan) return;
  const utuh = (d[0] & 1) === 1;
  statistik.byte += d.length;
  if (dekoder?.state !== 'configured') {
    if (!utuh) { mintaUtuh(false); return; }
    bukaDekoder();
    if (dekoder?.state !== 'configured') return;
  }
  /* Lebih baik melompat ke gambar terbaru daripada tertinggal di belakang. */
  if (!utuh && (tungguUtuh || dekoder.decodeQueueSize > 8)) {
    statistik.buang++;
    mintaUtuh(false);
    return;
  }
  let data = d.subarray(5);
  if (utuh) {
    const g = new Uint8Array(awalan.length + data.length);
    g.set(awalan);
    g.set(data, awalan.length);
    data = g;
    tungguUtuh = false;
  }
  dekoder.decode(new EncodedVideoChunk({ type: utuh ? 'key' : 'delta', timestamp: waktu += 1000, data }));
}

/* ---------- mouse dan layar sentuh ---------- */

const JARI_RODA = 4;
const jari = new Map();     // pointerId -> { id, x, y }

/* Titik di layar HP (0..65535), atau null bila di luar gambar. */
function titik(x, y, jepit) {
  const r = kanvas.getBoundingClientRect(), w = kanvas.width || 1, h = kanvas.height || 1;
  const s = Math.min(r.width / w, r.height / h);
  const u = (x - r.left - (r.width - w * s) / 2) / (w * s), v = (y - r.top - (r.height - h * s) / 2) / (h * s);
  if (!jepit && (u < 0 || u > 1 || v < 0 || v > 1)) return null;
  const k = (t) => Math.round(Math.min(1, Math.max(0, t)) * 65535);
  return [k(u), k(v)];
}

function sentuh(aksi, id, [u, v]) {
  kirim('T', [aksi, id, u & 255, u >> 8, v & 255, v >> 8]);
}

const aksi = (n) => { if (keadaan.kontrol) kirim('G', [n]); };

bidang.addEventListener('pointerdown', (e) => {
  bidang.focus();
  if (!keadaan.kontrol) return;
  if (e.button === 2) { aksi(1); return; }
  if (e.button === 1) { e.preventDefault(); aksi(2); return; }
  const p = titik(e.clientX, e.clientY, false);
  if (!p || e.button !== 0) return;
  let id = 0;
  while (id < JARI_RODA && [...jari.values()].some((j) => j.id === id)) id++;
  if (id === JARI_RODA) return;
  lepasRoda();
  jari.set(e.pointerId, { id, p });
  bidang.setPointerCapture(e.pointerId);
  sentuh(0, id, p);
});

bidang.addEventListener('pointermove', (e) => {
  const j = jari.get(e.pointerId);
  if (!j) return;
  j.p = titik(e.clientX, e.clientY, true);
  sentuh(1, j.id, j.p);
});

function angkat(e) {
  const j = jari.get(e.pointerId);
  if (!j || (e.type === 'pointerup' && e.button !== 0)) return;
  jari.delete(e.pointerId);
  sentuh(e.type === 'pointerup' ? 2 : 3, j.id, titik(e.clientX, e.clientY, true));
}
bidang.addEventListener('pointerup', angkat);
bidang.addEventListener('pointercancel', angkat);
bidang.addEventListener('contextmenu', (e) => e.preventDefault());
bidang.addEventListener('auxclick', (e) => e.preventDefault());

/* Roda dan geseran dua jari di touchpad menjadi satu jari yang menggeser layar. */
let roda = null;

function lepasRoda() {
  if (!roda) return;
  clearTimeout(roda.timer);
  sentuh(2, JARI_RODA, titik(roda.x, roda.y, true));
  roda = null;
}

bidang.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (!keadaan.kontrol || jari.size || e.ctrlKey) return;
  const satu = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1;
  const r = kanvas.getBoundingClientRect();
  const tepi = roda && (roda.y < r.top + 24 || roda.y > r.bottom - 24 || roda.x < r.left + 12 || roda.x > r.right - 12);
  if (tepi) lepasRoda();
  if (!roda) {
    const p = titik(e.clientX, e.clientY, false);
    if (!p) return;
    roda = { x: e.clientX, y: e.clientY, timer: 0 };
    sentuh(0, JARI_RODA, p);
  }
  roda.x -= e.deltaX * satu * 0.8;
  roda.y -= e.deltaY * satu * 0.8;
  sentuh(1, JARI_RODA, titik(roda.x, roda.y, true));
  clearTimeout(roda.timer);
  roda.timer = setTimeout(lepasRoda, 90);
}, { passive: false });

/* ---------- keyboard ---------- */

/* event.code -> usage HID; HP memperlakukan laptop sebagai keyboard USB. */
const USAGE = {
  Enter: 0x28, Escape: 0x29, Backspace: 0x2a, Tab: 0x2b, Space: 0x2c, Minus: 0x2d, Equal: 0x2e, BracketLeft: 0x2f,
  BracketRight: 0x30, Backslash: 0x31, Semicolon: 0x33, Quote: 0x34, Backquote: 0x35, Comma: 0x36, Period: 0x37,
  Slash: 0x38, CapsLock: 0x39, Insert: 0x49, Home: 0x4a, PageUp: 0x4b, Delete: 0x4c, End: 0x4d, PageDown: 0x4e,
  ArrowRight: 0x4f, ArrowLeft: 0x50, ArrowDown: 0x51, ArrowUp: 0x52, NumpadDivide: 0x54, NumpadMultiply: 0x55,
  NumpadSubtract: 0x56, NumpadAdd: 0x57, NumpadEnter: 0x58, Numpad0: 0x62, NumpadDecimal: 0x63, IntlBackslash: 0x64,
  ControlLeft: 0xe0, ShiftLeft: 0xe1, AltLeft: 0xe2, MetaLeft: 0xe3, ControlRight: 0xe4, ShiftRight: 0xe5,
  AltRight: 0xe6, MetaRight: 0xe7,
};
for (let i = 0; i < 26; i++) USAGE[`Key${String.fromCharCode(65 + i)}`] = 4 + i;
for (let i = 1; i <= 9; i++) { USAGE[`Digit${i}`] = 0x1d + i; USAGE[`Numpad${i}`] = 0x58 + i; }
USAGE.Digit0 = 0x27;
for (let i = 1; i <= 10; i++) USAGE[`F${i}`] = 0x39 + i;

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
  lepasRoda();
  for (const j of jari.values()) sentuh(3, j.id, j.p);
  jari.clear();
}

addEventListener('blur', lepasSemua);
document.addEventListener('paste', (e) => {
  const t = e.clipboardData?.getData('text');
  if (e.clipboardData?.files.length) berkas.tambah(e.clipboardData.files);
  else if (t) kirim(keadaan.kontrol ? 'X' : 'C', enc.encode(t));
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
  TsunaguBerkas.daftar($('daftar'), () => KATA));
$('kirim').addEventListener('click', () => $('pilih').click());
$('pilih').addEventListener('change', (e) => { berkas.tambah(e.target.files); e.target.value = ''; bidang.focus(); });
addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('tarik'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('tarik'); });
addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('tarik');
  berkas.tambah(e.dataTransfer.files);
});

sambung();
bidang.focus();
