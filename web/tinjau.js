/* Tsunagu-Pad, meninjau berkas yang datang sebelum disimpan. Dibuka program ini sendiri di
 * 127.0.0.1 (src/tinjau.c); isinya diambil sepotong demi sepotong dan hanya ditampilkan
 * sebagai gambar, video, PDF, atau teks. HTML, SVG, dan program tidak pernah dijalankan.
 * SPDX-License-Identifier: MIT
 */
'use strict';

const $ = (id) => document.getElementById(id);
const elemen = (nama, sifat = {}, ...isi) => { const e = Object.assign(document.createElement(nama), sifat); e.append(...isi); return e; };

const ID = (navigator.language || '').toLowerCase().startsWith('id');
const KATA = ID ? {
  judul: 'Tinjau berkas',
  simpan: 'Simpan', tetap: 'Tetap simpan', yakinSimpan: 'Yakin simpan?', buang: 'Buang', yakinBuang: 'Yakin buang?',
  simpanSemua: (n) => `Simpan ${n}`, buangSemua: 'Buang semua',
  dari: (d) => `dari ${d}`, memindai: 'Memeriksa virus…', memeriksa: 'Memeriksa isinya…',
  habis: 'Semua sudah ditinjau', tersimpan: (n) => (n ? `${n} berkas ada di Unduhan/Tsunagu-Pad.` : 'Tidak ada berkas yang disimpan.'),
  folder: 'Buka folder', tutup: 'Tutup', gagal: 'Tidak bisa disimpan', putus: 'Tsunagu-Pad berhenti. Berkasnya tetap ditahan.',
  pindai: { bersih: 'ClamAV tidak menemukan virus', besar: 'terlalu besar untuk dipindai ClamAV', gagal: 'ClamAV gagal memindainya',
    windows: 'antivirus Windows memeriksanya saat disimpan', '': 'belum dipindai antivirus (ClamAV tidak terpasang)' },
  virus: (v) => `Mengandung virus: ${v}. Berkas ini hanya bisa dibuang.`,
  jenis: { gambar: 'Gambar', video: 'Video', suara: 'Audio', pdf: 'PDF', teks: 'Teks', arsip: 'Arsip', dokumen: 'Dokumen', program: 'Program', lain: 'Berkas' },
  program: (x) => `Program ${x}`,
  kosong: 'Berkas ini kosong.', tanpa: 'Isinya tidak bisa ditampilkan di sini.', putar: 'Browser ini tidak bisa menampilkannya.',
  sebagian: (n) => `\n\n… ${n} berikutnya tidak ditampilkan`,
  tanda: {
    program: () => 'Ini program. Bila dibuka, ia bisa mengubah atau mencuri isi komputer. Simpan hanya bila Anda yang memintanya.',
    samar: (x) => `Nama berkas ini dibuat mirip .${x}, padahal isinya program. Ini cara umum menyebarkan virus.`,
    makro: () => 'Dokumen ini membawa makro, yaitu program kecil yang bisa disalahgunakan. Jangan aktifkan makronya bila ragu.',
    'arsip-program': (x) => `Di dalamnya ada program: ${x}.`,
    'arsip-luar': () => 'Arsip ini mencoba menaruh berkas di luar foldernya sendiri.',
    'arsip-sandi': () => 'Isinya terkunci sandi, jadi tidak bisa diperiksa.',
    'arsip-tutup': () => 'Isi arsip ini tidak bisa dilihat dari sini. Periksa lagi sesudah dibuka.',
    'dokumen-lama': () => 'Format Office lama. Bisa membawa makro yang tidak terlihat dari sini.',
    'pdf-skrip': () => 'PDF ini membawa skrip. Buka dengan browser, bukan aplikasi lain.',
    web: () => 'Ini halaman web; di sini hanya tampil sebagai teks. Bila dibuka, ia bisa meniru halaman login.',
    beda: (x) => `Isinya tidak seperti berkas .${x} pada umumnya.`,
    gagal: () => 'Isinya tidak bisa diperiksa. Simpan hanya bila Anda mengenal berkas ini.',
  },
} : {
  judul: 'Review files',
  simpan: 'Save', tetap: 'Save anyway', yakinSimpan: 'Really save?', buang: 'Discard', yakinBuang: 'Really discard?',
  simpanSemua: (n) => `Save ${n}`, buangSemua: 'Discard all',
  dari: (d) => `from ${d}`, memindai: 'Scanning for viruses…', memeriksa: 'Checking the contents…',
  habis: 'All reviewed', tersimpan: (n) => (n ? `${n} file${n > 1 ? 's' : ''} saved in Downloads/Tsunagu-Pad.` : 'No files were saved.'),
  folder: 'Open folder', tutup: 'Close', gagal: 'Could not save', putus: 'Tsunagu-Pad stopped. The files are still held.',
  pindai: { bersih: 'ClamAV found no virus', besar: 'too large for ClamAV', gagal: 'ClamAV could not scan it',
    windows: 'Windows antivirus checks it when saved', '': 'not scanned (ClamAV is not installed)' },
  virus: (v) => `Contains a virus: ${v}. This file can only be discarded.`,
  jenis: { gambar: 'Image', video: 'Video', suara: 'Audio', pdf: 'PDF', teks: 'Text', arsip: 'Archive', dokumen: 'Document', program: 'Program', lain: 'File' },
  program: (x) => `${x} program`,
  kosong: 'This file is empty.', tanpa: 'Its contents can’t be shown here.', putar: 'This browser can’t show it.',
  sebagian: (n) => `\n\n… ${n} more not shown`,
  tanda: {
    program: () => 'This is a program. If opened, it can change or steal what is on this computer. Save it only if you asked for it.',
    samar: (x) => `The name is made to look like .${x}, but it is a program. This is a common way to spread viruses.`,
    makro: () => 'This document carries macros, small programs that can be abused. Don’t enable them if unsure.',
    'arsip-program': (x) => `There is a program inside: ${x}.`,
    'arsip-luar': () => 'This archive tries to put files outside its own folder.',
    'arsip-sandi': () => 'Its contents are locked with a password, so they can’t be checked.',
    'arsip-tutup': () => 'The contents of this archive can’t be seen from here. Check again after opening it.',
    'dokumen-lama': () => 'Old Office format. It may carry macros that can’t be seen from here.',
    'pdf-skrip': () => 'This PDF carries a script. Open it with a browser, not another app.',
    web: () => 'This is a web page, shown here as text only. If opened, it could imitate a login page.',
    beda: (x) => `Its contents don’t look like a usual .${x} file.`,
    gagal: () => 'Its contents could not be checked. Save it only if you know this file.',
  },
};
document.documentElement.lang = ID ? 'id' : 'en';
document.title = KATA.judul;
$('buang-semua').textContent = KATA.buangSemua;
$('folder').textContent = KATA.folder;
$('tutup').textContent = KATA.tutup;
$('habis-judul').textContent = KATA.habis;

const IKON = {
  gambar: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><circle cx="8.5" cy="10" r="1.6"/><path d="m4 17 5-4.5 3.5 3 3-2.5L20 17"/>',
  video: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m10 9 5 3-5 3z"/>',
  suara: '<path d="M9 17.5V6l10-2v11.5"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>',
  arsip: '<path d="M4 8h16v11H4zM3 4.5h18V8H3zM10 12h4"/>',
  program: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="m7 10 2.5 2L7 14M12 14.5h4"/>',
  lain: '<path d="M6 3h8l4 4v14H6zM14 3v4h4"/>',
};

/* ---------- sambungan ke program ---------- */

let ws = null, kunci = '', kunciIsi = '', pemindai = '', putusSejak = 0, tersimpan = 0;
let berkas = [], pilihan = null, tampil = '';

try { kunci = sessionStorage.getItem('kunci') || ''; } catch { /* penyimpanan dimatikan */ }
const karcis = location.hash.slice(1);
if (karcis) history.replaceState(null, '', location.pathname);

const kirim = (o) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(o)); };
const milik = (id) => berkas.find((b) => b.id === id);
const alamat = (b, jenis = '') => `/tinjau/${b.id}?k=${kunciIsi}&t=${jenis}`;

async function ambil(b, awal, panjang) {
  const potong = [];
  let n = 0;
  while (n < panjang) {
    const r = await fetch(alamat(b), { headers: { Range: `bytes=${awal + n}-${awal + panjang - 1}` } });
    if (r.status !== 206) throw new Error(`HTTP ${r.status}`);
    const isi = new Uint8Array(await r.arrayBuffer());
    if (!isi.length) break;
    potong.push(isi);
    n += isi.length;
  }
  if (potong.length === 1) return potong[0];
  const semua = new Uint8Array(n);
  let i = 0;
  for (const p of potong) { semua.set(p, i); i += p.length; }
  return semua;
}

function sambung() {
  const s = ws = new WebSocket(`ws://${location.host}/tahanan?${karcis && !kunci ? karcis : kunci}`);
  s.onmessage = (e) => {
    const k = JSON.parse(e.data);
    if (k.t === 'hasil') return hasil(k);
    putusSejak = 0;
    kunci = k.kunci;
    kunciIsi = k.isi;
    pemindai = k.pemindai;
    try { sessionStorage.setItem('kunci', kunci); } catch { /* hanya untuk muat ulang */ }
    const lama = berkas, letak = lama.indexOf(pilihan);
    berkas = k.berkas.map((b) => Object.assign(milik(b.id) ?? {}, b));
    for (const b of lama) if (!berkas.includes(b)) b.li?.remove();
    if (!berkas.includes(pilihan)) pilih(berkas[Math.min(Math.max(letak, 0), berkas.length - 1)] ?? null);
    gambar();
    periksaSemua();
  };
  s.onclose = () => {
    if (ws !== s) return;
    ws = null;
    putusSejak ||= Date.now();
    if (Date.now() - putusSejak > 4000) { kabar(KATA.putus, 0); setTimeout(() => window.close(), 3000); return; }
    setTimeout(sambung, 1000);
  };
}

let kabarTimer = 0;
function kabar(teks, lama = 5000) {
  $('kabar').textContent = teks;
  $('kabar').hidden = false;
  clearTimeout(kabarTimer);
  if (lama) kabarTimer = setTimeout(() => { $('kabar').hidden = true; }, lama);
}

function hasil(k) {
  if (k.galat) kabar(`${KATA.gagal}: ${k.galat}`, 9000);
  else if (k.simpan) tersimpan++;
}

/* ---------- memeriksa ---------- */

let sedangPeriksa = false;
async function periksaSemua() {
  if (sedangPeriksa) return;
  sedangPeriksa = true;
  for (let b; (b = pilihan && !pilihan.hasil ? pilihan : berkas.find((x) => !x.hasil));) {
    try {
      b.hasil = await TsunaguPeriksa.periksa(b.nama, b.ukuran, (awal, n) => ambil(b, awal, n));
    } catch {
      if (ws?.readyState !== WebSocket.OPEN) break;         // diperiksa lagi sesudah tersambung
      b.hasil = { kelas: 'lain', jenis: '', tanda: [{ kode: 'gagal', bahaya: true }] };
    }
    gambar();
  }
  sedangPeriksa = false;
  gambarKecil();
}

/* Gambar mini untuk daftar, satu per satu supaya memori tidak menumpuk. */
let sedangKecil = false;
async function gambarKecil() {
  if (sedangKecil || berkas.length < 2) return;
  sedangKecil = true;
  for (let b; (b = berkas.find((x) => x.hasil?.kelas === 'gambar' && !x.kecil && x.ukuran < 30e6));) {
    b.kecil = 'gagal';
    try {
      const g = await createImageBitmap(new Blob([await ambil(b, 0, b.ukuran)]), { resizeWidth: 96, resizeQuality: 'low' });
      const c = elemen('canvas', { width: 80, height: 80 }), s = Math.min(g.width, g.height);
      c.getContext('2d').drawImage(g, (g.width - s) / 2, (g.height - s) / 2, s, s, 0, 0, 80, 80);
      g.close();
      b.kecil = c;
    } catch { /* format yang tidak dikenal browser; ikonnya cukup */ }
    gambar();
  }
  sedangKecil = false;
}

const virus = (b) => (b.pindai.startsWith('virus ') ? b.pindai.slice(6) : '');
const bahaya = (b) => !!virus(b) || !!b.hasil?.tanda.some((t) => t.bahaya);
const siap = (b) => b.hasil && !b.sibuk && b.pindai !== 'jalan';

/* ---------- tampilan ---------- */

function ukuran(n) {
  const s = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1000 && i < s.length - 1) { n /= 1000; i++; }
  return `${i && n < 10 ? n.toFixed(1) : Math.round(n)} ${s[i]}`;
}

function gambarIkon(kelas) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.innerHTML = IKON[kelas] ?? IKON.lain;
  return svg;
}

function gambarBaris(b) {
  if (!b.li) {
    b.li = elemen('li', { role: 'option' }, elemen('b', { textContent: b.nama, title: b.nama }), elemen('span'), elemen('i'));
    b.li.addEventListener('click', () => pilih(b));
  }
  const kelas = b.hasil?.kelas ?? 'lain';
  if (b.ikon !== (b.kecil instanceof Element ? 'kecil' : kelas)) {
    b.ikon = b.kecil instanceof Element ? 'kecil' : kelas;
    b.li.querySelector('svg, canvas')?.remove();
    b.li.prepend(b.ikon === 'kecil' ? b.kecil : gambarIkon(kelas));
  }
  b.li.children[2].textContent = b.dari ? `${ukuran(b.ukuran)} · ${b.dari}` : ukuran(b.ukuran);
  b.li.className = [b.sibuk && 'sibuk', bahaya(b) ? 'bahaya' : b.hasil?.tanda.length && 'hati'].filter(Boolean).join(' ');
  b.li.setAttribute('aria-selected', b === pilihan);
}

function gambar() {
  berkas.forEach((b, i) => {
    gambarBaris(b);
    if ($('daftar').children[i] !== b.li) $('daftar').insertBefore(b.li, $('daftar').children[i] ?? null);
  });
  document.body.classList.toggle('satu', berkas.length < 2);
  $('habis').hidden = berkas.length > 0;
  $('habis-isi').textContent = KATA.tersimpan(tersimpan);
  $('folder').hidden = !tersimpan;
  const aman = berkas.filter((b) => siap(b) && !bahaya(b));
  $('simpan-semua').textContent = KATA.simpanSemua(aman.length);
  $('simpan-semua').disabled = !aman.length;

  const b = pilihan;
  if (!b) return;
  $('nama').textContent = $('nama').title = b.nama;
  const h = b.hasil, rinci = h && h.kelas !== 'pdf' && h.jenis && !['teks', 'kosong', 'skrip', 'pintasan', 'pemasang'].includes(h.jenis)
    ? { windows: 'Windows', linux: 'Linux', mac: 'macOS' }[h.jenis] ?? h.jenis.toUpperCase() : '';
  const jenis = !h ? '' : rinci && h.kelas === 'program' ? KATA.program(rinci) : `${KATA.jenis[h.kelas]} ${rinci}`.trim();
  const pindai = b.pindai === 'jalan' ? KATA.memindai : virus(b) ? '' : KATA.pindai[b.pindai || (pemindai === 'windows' ? 'windows' : '')];
  $('ket').textContent = [jenis, ukuran(b.ukuran), b.dari && KATA.dari(b.dari), pindai].filter(Boolean).join(' · ');
  const tanda = [...virus(b) ? [{ bahaya: true, teks: KATA.virus(virus(b)) }] : [],
    ...(b.hasil?.tanda ?? []).map((t) => ({ bahaya: t.bahaya, teks: KATA.tanda[t.kode](t.isi) }))];
  $('tanda').replaceChildren(...tanda.map((t) => elemen('li', { className: t.bahaya ? 'bahaya' : '', textContent: t.teks })));
  if (!$('simpan').classList.contains('awas')) $('simpan').textContent = bahaya(b) ? KATA.tetap : KATA.simpan;
  if (!$('buang').classList.contains('awas')) $('buang').textContent = KATA.buang;
  $('simpan').disabled = !siap(b) || !!virus(b);
  $('simpan').classList.toggle('utama', !bahaya(b));
  $('buang').classList.toggle('utama', bahaya(b));
  $('buang').disabled = b.sibuk;
  if (b.hasil && tampil !== b.id) { tampil = b.id; tampilkan(b); }
}

function pilih(b) {
  if (b === pilihan) return;
  pilihan = b;
  tampil = '';
  batalYakin();
  bersihkan(b ? elemen('p', { textContent: KATA.memeriksa }) : undefined);
  b?.li?.scrollIntoView({ block: 'nearest' });
  gambar();
  if (b && !b.hasil) periksaSemua();
}

let urlBlob = '';
function bersihkan(...isi) {
  $('pratinjau').querySelector('video, audio')?.pause();
  $('pratinjau').replaceChildren(...isi);
  if (urlBlob) URL.revokeObjectURL(urlBlob);
  urlBlob = '';
}

const MIME = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', heic: 'image/heic' };
const PUTAR = { mp4: 'mp4', mov: 'mp4', webm: 'webm', mkv: 'webm', mp3: 'mp3', m4a: 'm4a', wav: 'wav', ogg: 'ogg', flac: 'flac' };
const TEKS_MAKS = 256 * 1024;

async function tampilkan(b) {
  const { kelas, jenis, arsip } = b.hasil, masih = () => pilihan === b;
  const tulis = (teks) => bersihkan(elemen('p', { className: bahaya(b) ? 'bahaya' : '' }, gambarIkon(kelas), teks));
  const gagal = () => { if (masih()) tulis(KATA.putar); };
  try {
    if (!b.ukuran) return tulis(KATA.kosong);
    if (kelas === 'gambar' || kelas === 'pdf') {
      if (b.ukuran > 300e6) return tulis(KATA.tanpa);
      const isi = await ambil(b, 0, b.ukuran);
      if (!masih()) return;
      const url = URL.createObjectURL(new Blob([isi], { type: MIME[jenis] ?? 'application/pdf' }));
      const e = kelas === 'gambar' ? elemen('img', { alt: b.nama, onerror: gagal }) : elemen('iframe', { title: b.nama });
      bersihkan(e);
      urlBlob = url;
      e.src = kelas === 'gambar' ? url : `${url}#toolbar=0&navpanes=0`;
    } else if (kelas === 'video' || kelas === 'suara') {
      bersihkan(elemen(kelas === 'video' ? 'video' : 'audio', { controls: true, preload: 'metadata', src: alamat(b, PUTAR[jenis]), onerror: gagal }));
    } else if (kelas === 'teks' || jenis === 'skrip' || jenis === 'pintasan') {
      const isi = await ambil(b, 0, Math.min(b.ukuran, TEKS_MAKS));
      if (!masih()) return;
      const sisa = b.ukuran - isi.length;
      bersihkan(elemen('pre', { textContent: new TextDecoder(TsunaguPeriksa.sandiTeks(isi.subarray(0, 4096)) || 'utf-8').decode(isi) + (sisa > 0 ? KATA.sebagian(ukuran(sisa)) : '') }));
    } else if (kelas === 'arsip' && arsip?.isi.length) {
      const program = new Set((b.hasil.tanda.find((t) => t.kode === 'arsip-program')?.isi ?? '').split(', '));
      bersihkan(elemen('ol', {}, ...arsip.isi.slice(0, 1000).map((x) => elemen('li', { className: program.has(x.nama) ? 'bahaya' : '' },
        x.nama, elemen('span', { textContent: x.nama.endsWith('/') ? '' : ukuran(x.ukuran) })))));
    } else {
      tulis(KATA.tanpa);
    }
  } catch {
    gagal();
  }
}

/* ---------- tindakan ---------- */

let yakin = null, yakinTimer = 0;
function batalYakin() {
  clearTimeout(yakinTimer);
  yakin?.classList.remove('awas');
  yakin = null;
  $('buang-semua').textContent = KATA.buangSemua;
}
/* Yang tidak bisa dibatalkan butuh dua klik di tombol yang sama. */
function pastikan(tombol, tanya, kerja) {
  if (yakin === tombol) { batalYakin(); kerja(); return; }
  batalYakin();
  yakin = tombol;
  tombol.classList.add('awas');
  tombol.textContent = tanya;
  yakinTimer = setTimeout(() => { batalYakin(); gambar(); }, 4000);
}

function lakukan(t, daftar) {
  for (const b of daftar) {
    b.sibuk = true;
    kirim({ t, id: b.id });
  }
  gambar();
}

$('simpan').addEventListener('click', () => {
  const b = pilihan;
  if (!b || !siap(b) || virus(b)) return;
  if (bahaya(b)) pastikan($('simpan'), KATA.yakinSimpan, () => lakukan('simpan', [b]));
  else lakukan('simpan', [b]);
});
$('buang').addEventListener('click', () => { const b = pilihan; if (b && !b.sibuk) pastikan($('buang'), KATA.yakinBuang, () => lakukan('buang', [b])); });
$('simpan-semua').addEventListener('click', () => lakukan('simpan', berkas.filter((b) => siap(b) && !bahaya(b))));
$('buang-semua').addEventListener('click', () => pastikan($('buang-semua'), KATA.yakinBuang, () => lakukan('buang', berkas.filter((b) => !b.sibuk))));
$('folder').addEventListener('click', () => { kirim({ t: 'folder' }); window.close(); });
$('tutup').addEventListener('click', () => window.close());
addEventListener('keydown', (e) => {
  const geser = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (geser && berkas.length > 1 && !e.target.closest('video, audio, pre')) {
    e.preventDefault();
    pilih(berkas[Math.min(Math.max(berkas.indexOf(pilihan) + geser, 0), berkas.length - 1)]);
  }
});

sambung();
