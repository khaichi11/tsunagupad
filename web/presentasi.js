/* Tsunagu-Pad, mode presentasi untuk HP.
 * Tombol Next/Prev mengirim panah kanan/kiri ke laptop (PowerPoint, LibreOffice Impress,
 * Canva, Google Slides, PDF), dan contekan slide yang sedang tampil ada di layar yang sama.
 * Tanpa video, jadi ringan. Contekan disimpan di HP (localStorage) dan dicadangkan di laptop.
 * SPDX-License-Identifier: MIT
 */
'use strict';

const $ = (id) => document.getElementById(id);

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* mode privat */ } },
};

/* Kode akses dari fragmen (#k=…, tidak pernah dikirim browser ke server), alamat lama
 * ?k=…, atau yang tersimpan dari halaman mirror. */
const query = new URLSearchParams(location.search);
const fragment = new URLSearchParams(location.hash.slice(1));
const token = fragment.get('k') || query.get('k') || store.get('tsunagupad.token') || '';
if (fragment.get('k') || query.get('k')) store.set('tsunagupad.token', token);
if (query.get('k')) {
  try { history.replaceState(null, '', `${location.pathname}#k=${encodeURIComponent(token)}`); } catch { /* biarkan */ }
}
if (token) $('ke-layar').href = `index.html#k=${encodeURIComponent(token)}`;

/* Teksnya ditulis dalam bahasa Indonesia; di perangkat berbahasa lain diganti dari tabel ini.
 * Pilihan bahasa di halaman layar penuh ikut berlaku di sini. */
const EN = {
  'komentar. Tersimpan di perangkat ini dan dicadangkan di laptop.': 'comment. Saved on this device and backed up on the computer.',
  'jawaban bila ditanya,': 'answer to a likely question,',
  'Utama': 'Main',
  'Sambungan': 'Connection',
  'Ketuk: mulai/jeda. Tahan: ulang': 'Tap: start or pause. Hold: reset',
  'Lompat ke slide': 'Go to slide',
  'Kunci layar': 'Lock the screen',
  'Coret di slide': 'Draw on the slide',
  'Huruf lebih kecil': 'Smaller text',
  'Huruf lebih besar': 'Larger text',
  'Mode papan': 'Board mode',
  'Lihat saja': 'View only',
  'Lihat': 'View',
  'Sentuh': 'Touch',
  'Coret': 'Draw',
  'Merah': 'Red',
  'Kuning': 'Yellow',
  'Hijau': 'Green',
  'Biru': 'Blue',
  'Putih': 'White',
  'Ketebalan': 'Thickness',
  'Urungkan': 'Undo',
  'Hapus semua coretan': 'Clear all drawings',
  'Slide sebelumnya': 'Previous slide',
  'Slide berikutnya': 'Next slide',
  'Tutup papan': 'Close the board',
  'Pindah slide di laptop saja, contekan tetap': 'Move only the slide on the computer, keep the notes',
  'Slide saja mundur': 'Slide only, back',
  'Slide saja maju': 'Slide only, forward',
  'Pindah contekan saja, slide tidak berubah': 'Move only the notes, keep the slide',
  'Contekan saja mundur': 'Notes only, back',
  'Contekan saja maju': 'Notes only, forward',
  'Contekan': 'Notes',
  'Versi contekan': 'Versions of the notes',
  'Isi atau ganti seluruh contekan': 'Write or replace all notes',
  'Kosongkan versi ini': 'Empty this version',
  'Pratinjau layar laptop': 'Preview of the computer screen',
  'Hapus coretan saat ganti slide': 'Clear drawings when the slide changes',
  'Presentasi': 'Presentation',
  'Aplikasi': 'App',
  'Mulai presentasi (layar penuh)': 'Start the presentation (full screen)',
  'Mulai dari slide ini': 'Start from this slide',
  'Keluar presentasi': 'Leave the presentation',
  'Layar hitam': 'Black screen',
  'Contekan kembali ke slide pertama': 'Notes back to the first slide',
  'Jendela tujuan tombol': 'Window that gets the keys',
  'kosong = jendela yang aktif': 'empty = the active window',
  'Sebelum tombol dikirim, laptop mengaktifkan jendela yang judulnya memuat salah satu kata ini (pisah dengan koma).': 'Before a key is sent, the computer activates the window whose title has one of these words (separate them with commas).',
  'Mode layar penuh (mirror)': 'Full screen mode (mirror)',
  'Selesai': 'Done',
  'Ketuk untuk memakai versi itu. Semua versi tetap tersimpan di perangkat ini dan di laptop.': 'Tap a version to use it. All versions stay saved on this device and on the computer.',
  'Salin jadi versi baru': 'Copy to a new version',
  'Versi baru kosong': 'New empty version',
  'Ganti nama': 'Rename',
  'Hapus versi ini': 'Delete this version',
  'Tutup': 'Close',
  'Slide dipisah dengan': 'Separate slides with',
  'atau baris': 'or a line',
  'kalimat utama,': 'main sentence,',
  'cara baca,': 'how to say it,',
  'catatan,': 'note,',
  'apa yang dilingkari,': 'what to circle,',
  'cara membaca gambar,': 'how to read a figure,',
  'Gambar': 'Picture',
  'Kosongkan': 'Empty',
  'Contoh': 'Example',
  'Batal': 'Cancel',
  'Simpan': 'Save',
  'Ganti gambar': 'Change picture',
  'Lingkari / tunjuk': 'Circle / point',
  'Cara membaca gambar': 'How to read the figure',
  'Kalau ditanya': 'If asked',
  'Belum ada contekan. Buka menu (titik tiga di kanan atas) lalu “Isi atau ganti seluruh contekan”, tempel teksnya, lalu Simpan. Tombol Next tetap bisa dipakai tanpa contekan.': 'No notes yet. Open the menu (three dots, top right), choose “Write or replace all notes”, paste the text, and save. The Next button also works without notes.',
  'Ubah teks slide ini': 'Edit this slide\'s text',
  'BERIKUTNYA': 'NEXT',
  'tanpa judul': 'untitled',
  'Tanpa judul': 'Untitled',
  'Memori peramban penuh; gambar hanya tersimpan sampai halaman ditutup.': 'The browser storage is full; pictures are kept only until this page closes.',
  'Gambar itu tidak bisa dibuka di sini.': 'That picture cannot be opened here.',
  'Kode akses belum ada. Pindai QR dari panel Tsunagu-Pad di laptop, lalu pilih Mode Presentasi.': 'There is no access code yet. Scan the QR code in the Tsunagu-Pad panel on the computer, then choose Presentation mode.',
  'Menunggu izin di laptop. Izinkan perangkat ini di jendela yang muncul di layar laptop.': 'Waiting for permission. Allow this device in the window that opened on the computer.',
  'Laptop tidak mengizinkan kendali keyboard. Nyalakan “Allow Remote Interaction” saat GNOME meminta izin.': 'The computer does not allow keyboard control. Turn on “Allow Remote Interaction” when GNOME asks.',
  'Kode akses salah. Pindai ulang QR dari panel Tsunagu-Pad.': 'Wrong access code. Scan the QR code in the Tsunagu-Pad panel again.',
  'Perangkat ini tidak diizinkan di laptop. Ketuk Next untuk mencoba lagi.': 'This device was not allowed on the computer. Tap Next to try again.',
  'Alamat ini tidak diizinkan menyambung. Pakai jaringan lokal, hotspot Tsunagu-Pad, atau Tailscale.': 'This address may not connect. Use the local network, the Tsunagu-Pad hotspot, or Tailscale.',
  'Terlalu banyak kode akses salah. Tunggu satu menit, lalu coba lagi.': 'Too many wrong access codes. Wait a minute, then try again.',
  'Diambil alih perangkat lain. Ketuk Next untuk menyambung lagi.': 'Another device took over. Tap Next to connect again.',
  'Belum tersambung ke laptop. Menyambung ulang, lalu ketuk lagi.': 'Not connected to the computer. Reconnecting; then tap again.',
  'Tombol tidak sampai ke laptop. Menyambung ulang, lalu ketuk lagi.': 'The key did not reach the computer. Reconnecting; then tap again.',
  'Tombol tadi tertahan terlalu lama dan dibuang. Ketuk lagi.': 'That key was held up too long and dropped. Tap again.',
  'Ditekan terlalu cepat, sebagian diabaikan supaya slide tidak melompat.': 'Pressed too fast; some presses were ignored so the slides do not jump.',
  'Laptop tidak mengizinkan kendali keyboard. Nyalakan “Allow Remote Interaction”.': 'The computer does not allow keyboard control. Turn on “Allow Remote Interaction”.',
  'Terkunci. Tahan ikon gembok sekitar satu detik untuk membuka.': 'Locked. Hold the padlock for about a second to unlock.',
  'Ini satu-satunya versi; tidak bisa dihapus.': 'This is the only version, so it cannot be deleted.',
  'Belum ada slide terbaca.': 'No slides found yet.',
  '{} slide terbaca.': '{} slides found.',
  'Contekan (semua slide)': 'Notes (all slides)',
  'Ubah: {}': 'Edit: {}',
  'slide ini': 'this slide',
  'Hanya slide ini yang diubah. Baris \\slide{..} di atas boleh diganti judulnya.': 'Only this slide changes. You may edit the title in the \\slide{..} line above.',
  'Slide ini baru saja diubah dari perangkat lain. Salin teks di atas, tekan Batal, lalu buka lagi.': 'Another device just changed this slide. Copy the text above, press Cancel, and open it again.',
  'Kosongkan isi versi contekan yang sedang dipakai? Versi lain tetap ada.': 'Empty the version in use? Other versions stay.',
  'Ganti isi kotak dengan contoh format?': 'Replace the text with the example?',
  'Gambar "{}" belum ada. Ketuk untuk memilih dari galeri.': 'Picture "{}" is missing. Tap to choose one from the gallery.',
  'Nama versi baru (salinan dari versi yang aktif):': 'Name of the new version (a copy of the active one):',
  'Nama versi baru (kosong, lalu tempel skripnya):': 'Name of the new version (empty; then paste your script):',
  'Versi baru': 'New version',
  'Nama baru untuk versi ini:': 'New name for this version:',
  'Hapus versi "{}"? Versi lain tetap ada.': 'Delete version "{}"? Other versions stay.',
  'Papan luas tanpa contekan': 'Large board without notes',
  'Gulir': 'Scroll',
  'Gulir ke atas': 'Scroll up',
  'Gulir ke bawah': 'Scroll down',
  'Laju gulir': 'Scroll speed',
  'Pelan': 'Slow',
  'Sedang': 'Medium',
  'Cepat': 'Fast',
  'Jendela': 'Windows',
  'Pilih jendela': 'Choose a window',
  'Jendela yang dipilih tampil di laptop, lalu bisa digulir dari sini. Next tetap kembali ke presentasi.': 'The window you choose comes to the front on the computer, and you can scroll it from here. Next still goes back to the presentation.',
  'Mencari jendela di laptop…': 'Looking for windows on the computer…',
  'Tidak ada jendela yang bisa dipilih.': 'There is no window to choose.',
  'Laptop belum menjawab. Pastikan panel Tsunagu-Pad di laptop sudah versi terbaru.': 'The computer has not answered. Make sure its Tsunagu-Pad panel is up to date.',
  'di layar lain': 'on another screen',
  'Bawa ke sini': 'Bring here',
};
const INGGRIS = (store.get('tsunagupad.lang') || (/^id\b/i.test(navigator.language || '') ? 'id' : 'en')) !== 'id';
const T = (teks, isi) => ((INGGRIS && EN[teks]) || teks).replace('{}', () => isi);
if (INGGRIS) {
  document.documentElement.lang = 'en';
  document.title = 'Tsunagu-Pad Presentation';
  const semua = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (semua.nextNode()) {
    const teks = semua.currentNode.data.trim().replace(/\s+/g, ' ');
    if (EN[teks]) semua.currentNode.data = semua.currentNode.data.replace(/\S[\s\S]*\S|\S/, () => EN[teks]);
  }
  for (const a of ['title', 'aria-label', 'placeholder']) {
    for (const e of document.querySelectorAll(`[${a}]`)) e.setAttribute(a, T(e.getAttribute(a)));
  }
}

const K_TEKS = 'tsunagupad.contekan';
const K_WAKTU = 'tsunagupad.contekan.t';
const K_POSISI = 'tsunagupad.contekan.slide';
const K_UKURAN = 'tsunagupad.contekan.ukuran';
const K_PRATINJAU = 'tsunagupad.presentasi.pratinjau';
const K_SASARAN = 'tsunagupad.presentasi.sasaran';
/* Kata kunci jendela presentasi; kosong = jendela yang sedang aktif. */
function sasaran() { return ($('sasaran').value || '').trim(); }
const VERSI = 'presentasi-26';   // sama dengan VERSI_WEB_PRESENTASI di src/server.c
const K_CARA = 'tsunagupad.presentasi.cara2';   // kunci baru: pilihan 'nomor' lama tidak terbawa (angka menyalakan timer di Canva)   // nomor | panah

/* Beberapa versi contekan (mis. Singkat dan Lengkap). Semua versi disimpan; yang
 * tampil hanya versi aktif. Versi lama tidak pernah dihapus kecuali diminta. */
const K_VERSI = 'tsunagupad.contekan.versi';
let vs = null;   // { aktif, daftar: [{ id, nama, teks }] }
try { vs = JSON.parse(store.get(K_VERSI) || 'null'); } catch { vs = null; }
if (!vs || !Array.isArray(vs.daftar) || !vs.daftar.length) {
  vs = { aktif: 'v1', daftar: [{ id: 'v1', nama: T('Utama'), teks: store.get(K_TEKS) || '' }] };
}
if (!vs.daftar.some((v) => v.id === vs.aktif)) vs.aktif = vs.daftar[0].id;
const versiAktif = () => vs.daftar.find((v) => v.id === vs.aktif);
let teks = versiAktif().teks || '';
let waktuTeks = Number(store.get(K_WAKTU) || 0);
let slides = [];
let posisi = Number(store.get(K_POSISI) || 0);
let ukuran = Number(store.get(K_UKURAN) || 21);
const cara = 'panah';   // nomor slide + Enter dihapus: di Canva angka menyalakan timer

/* ---------- pengurai contekan (gaya LaTeX sederhana) ---------- */

function esc(s) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/* Isi kurung kurawal yang seimbang mulai dari s[i] === '{'. */
function ambilKurung(s, i) {
  let d = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '\\') { j++; continue; }
    if (s[j] === '{') d++;
    else if (s[j] === '}' && --d === 0) return [s.slice(i + 1, j), j + 1];
  }
  return [s.slice(i + 1), s.length];
}

const PERINTAH = {
  textbf: (x) => `<b>${x}</b>`, textit: (x) => `<i>${x}</i>`, emph: (x) => `<i>${x}</i>`,
  underline: (x) => `<u>${x}</u>`, texttt: (x) => `<code>${x}</code>`,
};

/* Ubah satu potong teks ber-perintah LaTeX menjadi HTML sebaris. */
function sebaris(s) {
  let out = '';
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === '\\') {
      const m = /^\\([a-zA-Z]+)\s*/.exec(s.slice(i));
      if (m && s[i + m[0].length] === '{' && PERINTAH[m[1]]) {
        const [isi, akhir] = ambilKurung(s, i + m[0].length);
        out += PERINTAH[m[1]](sebaris(isi));
        i = akhir;
        continue;
      }
      if (m && m[1] === 'ldots') { out += '…'; i += m[0].length; continue; }
      if (s[i + 1] === '\\') { out += '<br>'; i += 2; continue; }
      if (s[i + 1] && '%&$#_{}'.includes(s[i + 1])) { out += esc(s[i + 1]); i += 2; continue; }
      if (m) { i += m[0].length; continue; }   /* perintah lain diabaikan */
      i++;
      continue;
    }
    if (c === '{' || c === '}') { i++; continue; }
    if (c === '~') { out += '&nbsp;'; i++; continue; }
    if (s.startsWith('``', i)) { out += '“'; i += 2; continue; }
    if (s.startsWith("''", i)) { out += '”'; i += 2; continue; }
    if (s.startsWith('---', i)) { out += '—'; i += 3; continue; }
    if (s.startsWith('--', i)) { out += '–'; i += 2; continue; }
    out += esc(c);
    i++;
  }
  return out;
}

/* Buang komentar %, kecuali \%. */
function tanpaKomentar(baris) {
  return baris.replace(/(^|[^\\])%.*$/, '$1');
}

/* Blok khusus yang mengisi satu paragraf penuh. */
const BLOK = { utama: 'utama', key: 'utama', baca: 'baca', ringkasan: 'ringkasan', id: 'ringkasan', catatan: 'ringkasan',
  coret: 'coret', panduan: 'panduan', tanya: 'tanya' };
/* Label kecil di atas blok yang tidak dibacakan. */
const LABEL_BLOK = { coret: 'Lingkari / tunjuk', panduan: 'Cara membaca gambar', tanya: 'Kalau ditanya' };

function blokHtml(par) {
  const s = par.trim();
  const m = /^\\([a-zA-Z]+)\s*\{/.exec(s);
  if (m && m[1] === 'gambar') {
    const [isi, akhir] = ambilKurung(s, m[0].length - 1);
    const nama = isi.trim().replace(/[^A-Za-z0-9_-]/g, '');
    const sisa = s.slice(akhir).trim();
    return `<figure class="gambar" data-gambar="${nama}"></figure>` + (sisa ? blokHtml(sisa) : '');
  }
  if (m && BLOK[m[1]]) {
    const [isi, akhir] = ambilKurung(s, m[0].length - 1);
    const sisa = s.slice(akhir).trim();
    const kelas = BLOK[m[1]];
    const label = LABEL_BLOK[kelas] ? `<span class="label-blok">${T(LABEL_BLOK[kelas])}</span>` : '';
    return `<p class="${kelas}">${label}${sebaris(isi).replace(/\n/g, '<br>')}</p>` + (sisa ? blokHtml(sisa) : '');
  }
  /* Paragraf yang seluruhnya \textbf{..} dianggap kalimat utama. */
  if (/^\\textbf\s*\{/.test(s)) {
    const [, akhir] = ambilKurung(s, s.indexOf('{'));
    if (akhir === s.length) return `<p class="utama">${sebaris(s.slice(s.indexOf('{') + 1, -1))}</p>`;
  }
  if (/^\*\*[^*]+\*\*$/.test(s)) return `<p class="utama">${esc(s.slice(2, -2))}</p>`;
  if (/^(Ringkasan|Summary)\s*:/i.test(s)) return `<p class="ringkasan">${sebaris(s)}</p>`;
  if (/^\*\(.*\)\*$/s.test(s)) return `<p class="ringkasan">${esc(s.slice(2, -2))}</p>`;
  if (/^\\begin\{itemize\}/.test(s) || /^\\item\b/m.test(s)) {
    const item = s.replace(/\\(begin|end)\{itemize\}/g, '').split(/\\item\b/).map((x) => x.trim()).filter(Boolean);
    return `<ul>${item.map((x) => `<li>${sebaris(x)}</li>`).join('')}</ul>`;
  }
  return `<p>${sebaris(s).replace(/\n/g, ' ')}</p>`;
}

const POLA_SLIDE_LATEX = /^\s*\\(slide|section|subsection|frametitle)\*?\s*\{(.*)\}\s*$/;
const POLA_SLIDE_TEKS = /^\s*(?:\*\*|#+\s*)?(?:Slide|Slaid)\s+(\d+)\s*[:.·–—-]\s*(.+?)(?:\*\*)?\s*$/i;

/* Sumber mentah per bagian, untuk mengubah satu slide tanpa menempel ulang semuanya. */
let sumberAwal = [];      // baris sebelum slide pertama (komentar, preambul)
let sumberBagian = [];    // [[baris mentah ...], ...] berurutan

function urai(sumber, simpanMentah) {
  const baris = sumber.replace(/\r\n?/g, '\n').split('\n');
  const pakaiLatex = baris.some((b) => POLA_SLIDE_LATEX.test(b));
  const hasil = [];
  const awal = [];
  let cur = null;
  for (const b0 of baris) {
    const b = tanpaKomentar(b0);
    const m = pakaiLatex ? POLA_SLIDE_LATEX.exec(b) : POLA_SLIDE_TEKS.exec(b);
    if (m) {
      cur = { judul: pakaiLatex ? m[2] : `Slide ${m[1]}: ${m[2]}`, baris: [], mentah: [b0] };
      hasil.push(cur);
    } else if (cur) {
      cur.baris.push(b);
      cur.mentah.push(b0);
    } else if (b.trim() && !/^\s*\\(documentclass|usepackage|begin\{document\}|end\{document\}|title|author)/.test(b)) {
      cur = { judul: '', baris: [b], mentah: [b0] };
      hasil.push(cur);
    } else {
      awal.push(b0);
    }
  }
  if (simpanMentah) {
    sumberAwal = awal;
    sumberBagian = hasil.map((s) => s.mentah);
  }
  /* Baris yang diawali perintah blok selalu jadi paragraf sendiri. */
  const AWAL_BLOK = /^\s*\\(utama|key|baca|ringkasan|id|catatan|coret|panduan|tanya|gambar|textbf|begin\{itemize\})(?![a-zA-Z])/;
  const AKHIR_BLOK = /\\end\{itemize\}\s*$/;
  return hasil.map((s) => {
    const rapi = [];
    for (const b of s.baris) {
      if (AWAL_BLOK.test(b)) rapi.push('');
      rapi.push(b);
      if (AKHIR_BLOK.test(b) || /^\s*\\(baca|ringkasan|utama|key|id|catatan|coret|panduan|tanya|gambar)\b.*\}\s*$/.test(b)) rapi.push('');
    }
    const par = rapi.join('\n').split(/\n\s*\n/).filter((p) => p.trim());
    /* Teks biasa tanpa baris kosong: tiap baris jadi paragraf sendiri. */
    const potong = (!pakaiLatex && par.length === 1) ? par[0].split('\n').filter((x) => x.trim()) : par;
    return { judul: s.judul, html: potong.map(blokHtml).join(''), bagian: hasil.indexOf(s) };
  }).filter((s) => s.judul || s.html);
}

/* ---------- tampilan ---------- */

function judulHtml(s) {
  if (!s.judul) return '';
  const m = /^\s*slide\s+(\d+)\s*[:.]\s*(.*)$/i.exec(s.judul);
  return m ? `<p class="alis">Slide ${m[1]}</p><h1>${sebaris(m[2])}</h1>` : `<h1>${sebaris(s.judul)}</h1>`;
}

function tampil() {
  const el = $('contekan');
  document.documentElement.style.setProperty('--ukuran', `${ukuran}px`);
  if (!slides.length) {
    $('posisi').textContent = '–';
    el.innerHTML = `<p class="kosong">${T('Belum ada contekan. Buka menu (titik tiga di kanan atas) lalu “Isi atau ganti seluruh contekan”, tempel teksnya, lalu Simpan. Tombol Next tetap bisa dipakai tanpa contekan.')}</p>`;
    return;
  }
  posisi = Math.max(0, Math.min(posisi, slides.length - 1));
  store.set(K_POSISI, String(posisi));
  $('posisi').textContent = `${posisi + 1} / ${slides.length}`;
  const s = slides[posisi];
  const nanti = slides[posisi + 1];
  el.innerHTML = judulHtml(s) + s.html +
    `<button class="ubah-slide" data-ubah="${posisi}"><svg class="i"><use href="#i-ubah"/></svg>${T('Ubah teks slide ini')}</button>` +
    (nanti ? `<div class="berikut">${T('BERIKUTNYA')}&nbsp;&nbsp;<b>${nanti.judul ? sebaris(nanti.judul) : T('tanpa judul')}</b></div>` : '');
  el.scrollTop = 0;
  isiGambar(el);
}

/* ---------- gambar contekan ----------
 * Disimpan di perangkat ini (localStorage) dan dicadangkan di laptop lewat kanal
 * terenkripsi. Ketuk gambar untuk memperbesar; gambar yang belum ada bisa
 * ditambahkan dari galeri. */
const K_GAMBAR = 'tsunagupad.gambar.';
const gambar = new Map();   // nama -> { t, data }
try {
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(K_GAMBAR)) {
      const v = JSON.parse(localStorage.getItem(k));
      if (v && v.data) gambar.set(k.slice(K_GAMBAR.length), v);
    }
  }
} catch { /* mode privat */ }

function simpanGambar(nama, data, t) {
  gambar.set(nama, { t, data });
  try { localStorage.setItem(K_GAMBAR + nama, JSON.stringify({ t, data })); } catch {
    pesan(T('Memori peramban penuh; gambar hanya tersimpan sampai halaman ditutup.'));
  }
}

function isiGambar(el) {
  el.querySelectorAll('figure[data-gambar]').forEach((f) => {
    const g = gambar.get(f.dataset.gambar);
    f.textContent = '';
    if (g) {
      const img = document.createElement('img');
      img.src = g.data;
      img.alt = f.dataset.gambar;
      f.appendChild(img);
      f.classList.remove('kosong');
    } else {
      f.classList.add('kosong');
      f.textContent = T('Gambar "{}" belum ada. Ketuk untuk memilih dari galeri.', f.dataset.gambar);
    }
  });
}

/* Perkecil gambar dari galeri: sisi terpanjang 1400 px, JPEG, kurang dari ~190 KB. */
function bacaFile(file) {
  return new Promise((ok, gagal) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = gagal;
    r.readAsDataURL(file);
  });
}
async function kecilkan(file) {
  const img = new Image();
  img.src = await bacaFile(file);
  await img.decode();
  const s = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * s);
  c.height = Math.round(img.naturalHeight * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  let q = 0.86, data = c.toDataURL('image/jpeg', q);
  while (data.length > 255000 && q > 0.4) { q -= 0.08; data = c.toDataURL('image/jpeg', q); }
  return data;
}
function pilihGambar() {
  return new Promise((ok) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.hidden = true;
    inp.onchange = async () => {
      inp.remove();
      ok(inp.files[0] ? await kecilkan(inp.files[0]).catch(() => { pesan(T('Gambar itu tidak bisa dibuka di sini.')); return null; }) : null);
    };
    inp.oncancel = () => { inp.remove(); ok(null); };
    /* Yang tidak ada di halaman bisa dibuang browser sebelum fotonya selesai dipilih. */
    document.body.append(inp);
    inp.click();
  });
}
async function gantiGambar(nama) {
  const data = await pilihGambar();
  if (!data) return;
  const t = Date.now();
  simpanGambar(nama, data, t);
  send({ type: 'gambar_simpan', nama, data, t });
  tampil();
}

function sinkronGambar(daftar) {
  for (const [nama, t] of Object.entries(daftar || {})) {
    const lokal = gambar.get(nama);
    if (!lokal || lokal.t < t) send({ type: 'gambar_minta', nama });
  }
  for (const [nama, g] of gambar) {
    if (!(nama in (daftar || {})) || g.t > daftar[nama]) send({ type: 'gambar_simpan', nama, data: g.data, t: g.t });
  }
}

/* Penampil gambar layar penuh: dua jari untuk zoom, satu jari untuk geser. */
const lihatG = { s: 1, x: 0, y: 0, jari: new Map(), awal: null };
function lihatTerapkan() {
  $('lihat-gambar-img').style.transform = `translate(${lihatG.x}px, ${lihatG.y}px) scale(${lihatG.s})`;
}
function bukaGambar(nama) {
  const g = gambar.get(nama);
  if (!g) return;
  $('lihat-gambar-img').src = g.data;
  $('lihat-gambar-img').alt = nama;
  Object.assign(lihatG, { s: 1, x: 0, y: 0, awal: null });
  lihatG.jari.clear();
  lihatTerapkan();
  $('lihat-gambar').hidden = false;
}
$('lihat-gambar-tutup').onclick = () => { $('lihat-gambar').hidden = true; };
const LG = $('lihat-gambar-papan');
LG.addEventListener('pointerdown', (e) => {
  LG.setPointerCapture(e.pointerId);
  lihatG.jari.set(e.pointerId, { x: e.clientX, y: e.clientY });
  lihatG.awal = null;
});
LG.addEventListener('pointermove', (e) => {
  if (!lihatG.jari.has(e.pointerId)) return;
  const lama = lihatG.jari.get(e.pointerId);
  lihatG.jari.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const p = [...lihatG.jari.values()];
  if (p.length >= 2) {
    const d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1;
    const cx = (p[0].x + p[1].x) / 2, cy = (p[0].y + p[1].y) / 2;
    if (!lihatG.awal) { lihatG.awal = { d, cx, cy, s: lihatG.s, x: lihatG.x, y: lihatG.y }; return; }
    const a = lihatG.awal;
    const s = Math.min(8, Math.max(1, a.s * d / a.d));
    lihatG.x = cx - (a.cx - a.x) / a.s * s;
    lihatG.y = cy - (a.cy - a.y) / a.s * s;
    lihatG.s = s;
  } else {
    lihatG.x += e.clientX - lama.x;
    lihatG.y += e.clientY - lama.y;
  }
  lihatTerapkan();
});
['pointerup', 'pointercancel'].forEach((n) => LG.addEventListener(n, (e) => {
  lihatG.jari.delete(e.pointerId);
  lihatG.awal = null;
}));

$('contekan').addEventListener('click', (e) => {
  const f = e.target.closest('figure[data-gambar]');
  if (!f || document.body.classList.contains('terkunci')) return;
  if (f.classList.contains('kosong')) gantiGambar(f.dataset.gambar);
  else bukaGambar(f.dataset.gambar);
});
$('lihat-gambar-ganti').onclick = () => {
  const nama = $('lihat-gambar-img').alt;
  $('lihat-gambar').hidden = true;
  gantiGambar(nama);
};

function simpanVersi(waktu, cadangkan) {
  waktuTeks = waktu;
  store.set(K_VERSI, JSON.stringify(vs));
  store.set(K_TEKS, teks);
  store.set(K_WAKTU, String(waktuTeks));
  if (cadangkan) kirimVersi();
}
function kirimVersi() {
  send({ type: 'contekan_versi', data: JSON.stringify(vs), t: waktuTeks });
}
function pakaiTeks(t, waktu, cadangkan) {
  teks = t;
  versiAktif().teks = t;
  simpanVersi(waktu, cadangkan);
  slides = urai(teks, true);
  tampil();
  tampilVersi();
}
/* Ganti versi yang tampil (posisi slide tetap). */
function pilihVersi(id, cadangkan = true) {
  if (!vs.daftar.some((v) => v.id === id)) return;
  vs.aktif = id;
  teks = versiAktif().teks || '';
  simpanVersi(Date.now(), cadangkan);
  slides = urai(teks, true);
  tampil();
  tampilVersi();
}
function terimaVersi(data, waktu) {
  let baru;
  try { baru = JSON.parse(data); } catch { return; }
  if (!baru || !Array.isArray(baru.daftar) || !baru.daftar.length) return;
  vs = baru;
  if (!vs.daftar.some((v) => v.id === vs.aktif)) vs.aktif = vs.daftar[0].id;
  teks = versiAktif().teks || '';
  simpanVersi(waktu, false);
  slides = urai(teks, true);
  tampil();
  tampilVersi();
}

/* ---------- sambungan ke laptop ---------- */

let ws = null;
let ulangTimer = 0;
let siap = false;

/* Semua pesan setelah login dienkripsi dan diautentikasi (web/secure.js). */
let kanal = null;
function send(msg) {
  if (ws && ws.readyState === WebSocket.OPEN && kanal && siap) ws.send(kanal.seal(msg));
}

/* Kilatan hijau singkat di titik sambungan: tombol sampai ke laptop. */
function kilat() {
  const el = $('titik');
  el.classList.remove('kilat');
  void el.offsetWidth;
  el.classList.add('kilat');
}

function pesan(t) {
  $('pesan').textContent = t || '';
  $('pesan').hidden = !t;
}

function connect() {
  clearTimeout(ulangTimer);
  if (!token) {
    pesan(T('Kode akses belum ada. Pindai QR dari panel Tsunagu-Pad di laptop, lalu pilih Mode Presentasi.'));
    return;
  }
  if (ws) { ws.onclose = null; ws.close(); }
  batalSemua();
  tutupPeer();
  siap = false;
  mulaiSambung = Date.now();
  $('titik').classList.remove('ok');
  const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  sock.binaryType = 'arraybuffer';
  ws = sock;
  kanal = null;
  let galat = null;
  sock.onmessage = (ev) => {
    if (ws !== sock) return;
    if (typeof ev.data === 'string') {
      /* Sebelum login hanya ada tantangan dan pesan galat (teks biasa). */
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.type === 'challenge' && !kanal) {
        try { kanal = new TsunaguSecure.Channel(token, m.nonce); } catch { sock.close(); return; }
        sock.send(JSON.stringify(TsunaguSecure.helloLengkap(kanal, { mode: 'presentasi', jam: Date.now(), pratinjau })));
      } else if (m.type === 'error') {
        galat = m.message;
      }
      return;
    }
    const msg = kanal ? kanal.open(ev.data) : null;
    if (!msg) { sock.close(4002, 'integrity'); return; }
    if (msg.type === 'menunggu_izin') {
      sock.send(kanal.seal(TsunaguSecure.pesanDaftar()));
      pesan(T('Menunggu izin di laptop. Izinkan perangkat ini di jendela yang muncul di layar laptop.'));
      return;
    }
    if (msg.type === 'welcome') siap = true;
    if (msg.type === 'welcome' && msg.versi_web && msg.versi_web !== VERSI) {
      location.reload();
      return;
    }
    if (msg.type === 'welcome') {
      pongTerakhir = Date.now();
      $('titik').classList.add('ok');
      pesan(msg.input ? '' : T('Laptop tidak mengizinkan kendali keyboard. Nyalakan “Allow Remote Interaction” saat GNOME meminta izin.'));
      /* Laptop belum punya cadangan: kirim punya HP. */
      setTimeout(() => { if (!terimaCadangan && teks) kirimVersi(); }, 400);
      terimaCadangan = false;
      kirimCoretan();
    } else if (msg.type === 'offer') {
      terimaOffer(msg.sdp, msg.n).catch((e) => console.error(e));
    } else if (msg.type === 'ice') {
      if (pc && msg.candidate) pc.addIceCandidate({ candidate: msg.candidate, sdpMLineIndex: msg.sdpMLineIndex }).catch(() => {});
    } else if (msg.type === 'tombol') {
      selesai(msg.seq, msg.hasil);
    } else if (msg.type === 'jendela') {
      terimaJendela(msg.daftar);
    } else if (msg.type === 'pong') {
      pongTerakhir = Date.now();
    } else if (msg.type === 'gambar_indeks') {
      sinkronGambar(msg.daftar);
    } else if (msg.type === 'gambar_data') {
      const lokal = gambar.get(msg.nama);
      if (msg.data && (!lokal || lokal.t <= msg.t)) { simpanGambar(msg.nama, msg.data, msg.t); tampil(); }
    } else if (msg.type === 'contekan') {
      /* Cadangan lama (satu teks, sebelum ada versi): masuk ke versi aktif. */
      terimaCadangan = true;
      if (msg.t > waktuTeks) pakaiTeks(msg.text, msg.t, false);
      else if (msg.t < waktuTeks && teks) kirimVersi();
    } else if (msg.type === 'contekan_versi') {
      terimaCadangan = true;
      if (msg.t > waktuTeks) terimaVersi(msg.data, msg.t);
      else if (msg.t < waktuTeks) kirimVersi();
    } else if (msg.type === 'error') {
      pesan(msg.message);
    }
  };
  sock.onclose = (ev) => {
    if (ws !== sock) return;
    ws = null;
    kanal = null;
    siap = false;
    batalSemua();
    tutupPeer();
    $('titik').classList.remove('ok');
    if (ev.code === 4001) pesan(galat && !/kode akses/i.test(galat) ? galat : T('Kode akses salah. Pindai ulang QR dari panel Tsunagu-Pad.'));
    else if (ev.code === 4005) pesan(galat || T('Perangkat ini tidak diizinkan di laptop. Ketuk Next untuk mencoba lagi.'));
    else if (ev.code === 4003) pesan(T('Alamat ini tidak diizinkan menyambung. Pakai jaringan lokal, hotspot Tsunagu-Pad, atau Tailscale.'));
    else if (ev.code === 4004) pesan(T('Terlalu banyak kode akses salah. Tunggu satu menit, lalu coba lagi.'));
    else if (ev.code === 4000) pesan(T('Diambil alih perangkat lain. Ketuk Next untuk menyambung lagi.'));
    else ulangTimer = setTimeout(connect, 1200);
  };
}
let terimaCadangan = false;

/* Kirim satu kombinasi tombol. Laptop menjawab per tombol: "ok" (slide pindah),
 * "basi" (tertahan terlalu lama, misalnya saat layar HP mati, lalu dibuang supaya
 * slide tidak melompat), atau "gagal". Contekan hanya pindah setelah "ok". */
let seq = 0;
const menunggu = new Map();   // seq -> { selesai, timer }

function selesai(n, hasil) {
  const m = menunggu.get(n);
  if (!m) return;
  clearTimeout(m.timer);
  menunggu.delete(n);
  m.selesai(hasil);
}

function batalSemua() {
  for (const n of [...menunggu.keys()]) selesai(n, 'putus');
}

/* Pengaman tekanan beruntun: tombol pindah slide hanya diterima satu per satu
 * (menunggu jawaban laptop) dan paling cepat tiap JEDA_SLIDE_MS. Ketukan ganda,
 * telapak tangan, atau benda yang menindih layar tidak bisa melompati banyak slide. */
const JEDA_SLIDE_MS = 350;
let slideSibuk = false;
let slideTerakhir = 0;
function bolehPindah() {
  const kini = Date.now();
  if (slideSibuk || kini - slideTerakhir < JEDA_SLIDE_MS) return false;
  slideTerakhir = kini;
  return true;
}
async function pindahSatu(fn) {
  if (!bolehPindah()) return;
  slideSibuk = true;
  try { await fn(); } finally { slideSibuk = false; slideTerakhir = Date.now(); }
}

function tekan(...kode) { return kirimTombol(kode, false); }

function kirimTombol(kode, urut) {
  return new Promise((selesaiKirim) => {
    if (!siap || !ws || ws.readyState !== WebSocket.OPEN || Date.now() - pongTerakhir > 4000) {
      pesan(T('Belum tersambung ke laptop. Menyambung ulang, lalu ketuk lagi.'));
      connect();
      selesaiKirim('putus');
      return;
    }
    const n = ++seq;
    const timer = setTimeout(() => {
      selesai(n, 'putus');
      pesan(T('Tombol tidak sampai ke laptop. Menyambung ulang, lalu ketuk lagi.'));
      connect();
    }, 2000);
    menunggu.set(n, { selesai: selesaiKirim, timer });
    send({ type: 'tombol', kode, seq: n, t: Date.now(), target: sasaran() });
    if (navigator.vibrate) navigator.vibrate(15);
  }).then((hasil) => {
    if (hasil === 'ok') {
      pesan('');
      kilat();
      if (kode.some((k) => k === 'ArrowRight' || k === 'ArrowLeft') && $('cek-hapus-otomatis').checked) hapusCoretan();
    }
    else if (hasil === 'usang') { location.reload(); }
    else if (hasil === 'basi') pesan(T('Tombol tadi tertahan terlalu lama dan dibuang. Ketuk lagi.'));
    else if (hasil === 'terlalu_cepat') pesan(T('Ditekan terlalu cepat, sebagian diabaikan supaya slide tidak melompat.'));
    else if (hasil === 'gagal') pesan(T('Laptop tidak mengizinkan kendali keyboard. Nyalakan “Allow Remote Interaction”.'));
    return hasil === 'ok';
  });
}

/* Detak: bila laptop tidak menjawab beberapa detik, sambungan dianggap putus. */
let pongTerakhir = 0;
let mulaiSambung = 0;
setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  if (!siap) {
    /* Percobaan yang menggantung karena Wi-Fi belum kembali. Izin ditunggu laptop paling lama 120 detik. */
    if (ws && Date.now() - mulaiSambung > (kanal ? 130000 : 6000)) connect();
    return;
  }
  if (Date.now() - pongTerakhir > 5000) { connect(); return; }
  send({ type: 'ping', t: performance.now() });
}, 1500);

/* ---------- tombol ---------- */

/* Nomor slide di presentasi untuk contekan ke-i: dari judul "Slide N: ..." bila ada. */
function nomorSlide(i) {
  const s = slides[i];
  const m = s && /\bslide\s+(\d+)/i.exec(s.judul);
  return m ? Number(m[1]) : null;
}

/* Pindah ke contekan ke-i. Cara "nomor": ketik nomor slide + Enter, sehingga
 * presentasi selalu mengikuti HP walau slide sempat pindah karena klik di laptop
 * (PowerPoint, LibreOffice Impress, Google Slides). Cara "panah": panah kanan/kiri
 * (semua aplikasi, termasuk Canva), tetapi bisa tidak sejajar bila slide digeser
 * dari laptop. */
async function keSlide(i, arahPanah) {
  if (slides.length) i = Math.max(0, Math.min(i, slides.length - 1));
  const no = slides.length ? nomorSlide(i) : null;
  let ok;
  if (cara === 'nomor' && no) {
    ok = await kirimTombol([...String(no)].map((d) => `Digit${d}`).concat('Enter'), true);
  } else {
    ok = await tekan(arahPanah || (i >= posisi ? 'ArrowRight' : 'ArrowLeft'));
  }
  if (ok) { posisi = i; tampil(); }
  return ok;
}

$('btn-maju').onclick = () => pindahSatu(() => (
  (!slides.length || posisi >= slides.length - 1) ? tekan('ArrowRight') : keSlide(posisi + 1, 'ArrowRight')));
$('btn-mundur').onclick = () => pindahSatu(() => (
  (!slides.length || posisi <= 0) ? tekan('ArrowLeft') : keSlide(posisi - 1, 'ArrowLeft')));

/* Daftar slide: ketuk "3 / 17" untuk lompat ke slide mana pun. */
function bukaDaftar() {
  if (!slides.length) return;
  const el = $('daftar-isi');
  el.innerHTML = '';
  slides.forEach((s, i) => {
    const b = document.createElement('button');
    b.className = i === posisi ? 'aktif' : '';
    b.innerHTML = `<span class="no">${String(i + 1).padStart(2, '0')}</span><span>${s.judul ? sebaris(s.judul.replace(/^\s*slide\s+\d+\s*[:.]\s*/i, '')) : T('Tanpa judul')}</span>`;
    b.onclick = async () => {
      $('daftar').hidden = true;
      if (cara === 'nomor' && nomorSlide(i)) await keSlide(i);
      else { posisi = i; tampil(); }
    };
    el.appendChild(b);
  });
  $('daftar').hidden = false;
  const aktif = el.querySelector('.aktif');
  if (aktif) aktif.scrollIntoView({ block: 'center' });
}
$('posisi').onclick = bukaDaftar;
$('btn-daftar-tutup').onclick = () => { $('daftar').hidden = true; };
$('btn-catatan-maju').onclick = () => { posisi++; tampil(); };
$('btn-slide-maju').onclick = () => pindahSatu(() => tekan('ArrowRight'));
$('btn-slide-mundur').onclick = () => pindahSatu(() => tekan('ArrowLeft'));

/* ---------- pratinjau layar laptop ---------- */

let pratinjau = store.get(K_PRATINJAU) !== '0';
let pc = null;

async function terimaOffer(sdp, n) {
  tutupPeer();
  const peer = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' });
  pc = peer;
  peer.ontrack = (ev) => {
    const v = $('layar');
    v.srcObject = ev.streams[0] || new MediaStream([ev.track]);
    v.play().catch(() => {});
  };
  peer.onicecandidate = (ev) => {
    if (ev.candidate && ev.candidate.candidate) {
      send({ type: 'ice', n, candidate: ev.candidate.candidate, sdpMLineIndex: ev.candidate.sdpMLineIndex ?? 0 });
    }
  };
  await peer.setRemoteDescription({ type: 'offer', sdp });
  await peer.setLocalDescription(await peer.createAnswer());
  if (pc === peer) send({ type: 'answer', n, sdp: peer.localDescription.sdp });
}

/* Dalam mode hemat daya, Safari baru memutar pratinjaunya sesudah layar diketuk. */
document.addEventListener('click', () => {
  const v = $('layar');
  if (v.srcObject && v.paused) v.play().catch(() => {});
}, true);

function tutupPeer() {
  if (pc) { pc.ontrack = pc.onicecandidate = null; pc.close(); pc = null; }
  $('layar').srcObject = null;
}

/* Papan luas: contekan disembunyikan sehingga papan memakai seluruh layar (iPad mendatar). */
const K_LUAS = 'tsunagupad.presentasi.luas';
let luas = store.get(K_LUAS) === '1';
function tampilPratinjau() {
  $('kiri').hidden = !pratinjau;
  document.body.classList.toggle('luas', luas && pratinjau);
  $('btn-luas').classList.toggle('aktif', luas && pratinjau);
  requestAnimationFrame(aturKanvas);
  $('cek-pratinjau').checked = pratinjau;
}
$('cek-pratinjau').onchange = () => {
  pratinjau = $('cek-pratinjau').checked;
  store.set(K_PRATINJAU, pratinjau ? '1' : '0');
  tampilPratinjau();
  connect();
};
tampilPratinjau();
$('btn-catatan-mundur').onclick = () => { posisi--; tampil(); };
$('btn-kecil').onclick = () => { ukuran = Math.max(13, ukuran - 2); store.set(K_UKURAN, String(ukuran)); tampil(); };
$('btn-besar').onclick = () => { ukuran = Math.min(36, ukuran + 2); store.set(K_UKURAN, String(ukuran)); tampil(); };

/* Pintasan memulai dan mengakhiri presentasi berbeda per aplikasi. Di Canva, F5
 * memuat ulang halaman peramban dan B memburamkan layar, jadi tidak dipakai. */
const K_APLIKASI = 'tsunagupad.presentasi.aplikasi';
const APLIKASI = {
  canva: { mulai: [['ControlLeft', 'AltLeft', 'KeyP'], 'Ctrl Alt P'], mulaiIni: [['ControlLeft', 'AltLeft', 'KeyP'], 'Ctrl Alt P'],
    keluar: [['Escape'], 'Esc'], hitam: null },
  powerpoint: { mulai: [['F5'], 'F5'], mulaiIni: [['ShiftLeft', 'F5'], '⇧F5'], keluar: [['Escape'], 'Esc'], hitam: [['KeyB'], 'B'] },
  impress: { mulai: [['F5'], 'F5'], mulaiIni: [['ShiftLeft', 'F5'], '⇧F5'], keluar: [['Escape'], 'Esc'], hitam: [['KeyB'], 'B'] },
  gslides: { mulai: [['ControlLeft', 'ShiftLeft', 'F5'], 'Ctrl ⇧F5'], mulaiIni: [['ControlLeft', 'F5'], 'Ctrl F5'],
    keluar: [['Escape'], 'Esc'], hitam: [['KeyB'], 'B'] },
};
let aplikasi = store.get(K_APLIKASI) || 'canva';
function tampilAplikasi() {
  const a = APLIKASI[aplikasi] || APLIKASI.canva;
  $('pilih-aplikasi').value = aplikasi;
  document.querySelectorAll('[data-aksi]').forEach((b) => {
    const p = a[b.dataset.aksi];
    b.hidden = !p;
    if (p) b.querySelector('kbd').textContent = p[1];
  });
}
document.querySelectorAll('[data-aksi]').forEach((b) => {
  b.onclick = () => {
    const p = (APLIKASI[aplikasi] || APLIKASI.canva)[b.dataset.aksi];
    if (p) tekan(...p[0]);
    $('menu').hidden = true;
  };
});
$('pilih-aplikasi').onchange = () => {
  aplikasi = $('pilih-aplikasi').value;
  store.set(K_APLIKASI, aplikasi);
  tampilAplikasi();
};
tampilAplikasi();

$('btn-menu').onclick = () => { $('menu').hidden = false; };
$('btn-tutup').onclick = () => { $('menu').hidden = true; };
$('menu').onclick = (e) => { if (e.target === $('menu')) $('menu').hidden = true; };
$('btn-ulang-posisi').onclick = () => { posisi = 0; tampil(); $('menu').hidden = true; };

function hitung() {
  const n = urai($('teks').value).length;
  $('hitung').textContent = n ? T('{} slide terbaca.', n) : T('Belum ada slide terbaca.');
}
let editBagian = null;   // null = seluruh contekan, angka = satu bagian
let editAsal = '';       // teks bagian itu saat dibuka
const teksBagian = (x) => x.join('\n').replace(/\s+$/, '');

$('btn-edit').onclick = () => {
  $('menu').hidden = true;
  editBagian = null;
  $('judul-editor').textContent = T('Contekan (semua slide)');
  $('teks').value = teks;
  hitung();
  $('editor').hidden = false;
};

/* Ubah satu slide saja: hanya teks slide ini yang dibuka, sisanya tidak tersentuh. */
$('contekan').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ubah]');
  if (!b || document.body.classList.contains('terkunci')) return;
  const s = slides[Number(b.dataset.ubah)];
  if (!s || !sumberBagian[s.bagian]) return;
  editBagian = s.bagian;
  $('judul-editor').textContent = T('Ubah: {}', s.judul || T('slide ini'));
  $('teks').value = editAsal = teksBagian(sumberBagian[s.bagian]);
  $('hitung').textContent = T('Hanya slide ini yang diubah. Baris \\slide{..} di atas boleh diganti judulnya.');
  $('editor').hidden = false;
  $('teks').focus();
});
$('teks').oninput = () => { if (editBagian === null) hitung(); };
$('btn-batal').onclick = () => { $('editor').hidden = true; };
$('btn-simpan').onclick = () => {
  let baru = $('teks').value;
  if (editBagian !== null) {
    const bagian = sumberBagian.map(teksBagian);
    /* Selama kotaknya terbuka, contekannya bisa berganti dari perangkat lain. */
    const ke = bagian[editBagian] === editAsal ? editBagian : bagian.indexOf(editAsal);
    if (ke < 0) {
      $('hitung').textContent = T('Slide ini baru saja diubah dari perangkat lain. Salin teks di atas, tekan Batal, lalu buka lagi.');
      return;
    }
    bagian[ke] = baru.replace(/\s+$/, '');
    baru = [...sumberAwal, ...bagian.map((x) => `${x}\n`)].join('\n');
  }
  pakaiTeks(baru, Date.now(), true);
  editBagian = null;
  $('editor').hidden = true;
};
/* Sisipkan gambar dari galeri di posisi kursor editor: \gambar{nama}. */
$('btn-sisip-gambar').onclick = async () => {
  const ta = $('teks');
  const awal = ta.selectionStart ?? ta.value.length, akhir = ta.selectionEnd ?? awal;
  const data = await pilihGambar();
  if (!data) return;
  let nama = (prompt('Nama gambar (huruf, angka, _ atau -):', `gambar_${gambar.size + 1}`) || '').trim()
    .replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40);
  if (!nama) return;
  const t = Date.now();
  simpanGambar(nama, data, t);
  send({ type: 'gambar_simpan', nama, data, t });
  ta.setRangeText(`\n\\gambar{${nama}}\n`, awal, akhir, 'end');
  ta.focus();
};

/* Kosongkan kotak editor, supaya skrip baru tinggal ditempel. */
$('btn-kosongkan').onclick = () => {
  $('teks').value = '';
  if (editBagian === null) hitung();
  $('teks').focus();
};

/* Hapus seluruh contekan (di perangkat ini dan cadangan di laptop), lalu buka editor kosong. */
$('btn-hapus-contekan').onclick = () => {
  if (!confirm(T('Kosongkan isi versi contekan yang sedang dipakai? Versi lain tetap ada.'))) return;
  posisi = 0;
  pakaiTeks('', Date.now(), true);
  $('menu').hidden = true;
  editBagian = null;
  $('judul-editor').textContent = T('Contekan (semua slide)');
  $('teks').value = '';
  hitung();
  $('editor').hidden = false;
  $('teks').focus();
};

$('btn-contoh').onclick = () => {
  if ($('teks').value.trim() && !confirm(T('Ganti isi kotak dengan contoh format?'))) return;
  $('teks').value = String.raw`% Contoh contekan. Baris diawali % tidak ditampilkan.
\slide{Slide 1: Title}
Good morning, everyone. My name is ...

\textbf{My thesis helps a prosthetic leg see stairs before the foot reaches them.}
\baca{mai THII-sis helps e pros-THE-tik LEG sii STÈRS bi-FOR de FUT RII-chis dem.}

I use one camera at the waist.

\ringkasan{Selamat pagi. Skripsi saya membantu kaki prostetis melihat tangga.}

\slide{Slide 2: Background}
Let me start with the users.`;
  hitung();
};

/* Pewaktu presentasi: ketuk untuk mulai/jeda, tahan untuk ulang. */
let mulai = 0, lewat = 0, jalan = false, tahan = 0, diulang = false;
function waktuTampil() {
  const d = Math.floor((lewat + (jalan ? Date.now() - mulai : 0)) / 1000);
  $('btn-waktu').textContent = `${Math.floor(d / 60)}:${String(d % 60).padStart(2, '0')}`;
}
setInterval(waktuTampil, 500);
$('btn-waktu').onclick = () => {
  if (diulang) return;       // ketukan penutup dari menahan tombolnya
  if (jalan) { lewat += Date.now() - mulai; jalan = false; } else { mulai = Date.now(); jalan = true; }
  $('btn-waktu').classList.toggle('jalan', jalan);
  waktuTampil();
};
$('btn-waktu').addEventListener('pointerdown', () => {
  diulang = false;
  tahan = setTimeout(() => { diulang = true; lewat = 0; mulai = Date.now(); waktuTampil(); }, 800);
});
['pointerup', 'pointercancel', 'pointerleave'].forEach((e) => $('btn-waktu').addEventListener(e, () => clearTimeout(tahan)));

/* ---------- mode gambar ----------
 * Coretan di HP dikirim sebagai titik 0..1 pada layar laptop; panel GNOME di laptop
 * menggambarnya di atas presentasi (termasuk Canva layar penuh). */

const KANVAS = $('gambar-kanvas');
const ctx = KANVAS.getContext('2d');
let warna = '#ff453a';
let tebal = 6;
let goresan = [];      // [{ warna, tebal, titik: [[x, y], ...] }] dalam 0..1
let sedangGores = null;

/* Kotak tempat gambar video benar-benar tampil (object-fit: contain). */
function kotakVideo() {
  const papan = $('papan').getBoundingClientRect();
  const v = $('layar');
  let w = papan.width, h = papan.height;
  const rasio = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 16 / 9;
  if (w / h > rasio) w = h * rasio; else h = w / rasio;
  return { x: (papan.width - w) / 2, y: (papan.height - h) / 2, w, h };
}

function aturKanvas() {
  const k = kotakVideo();
  const dpr = window.devicePixelRatio || 1;
  KANVAS.style.left = `${k.x}px`;
  KANVAS.style.top = `${k.y}px`;
  KANVAS.style.width = `${k.w}px`;
  KANVAS.style.height = `${k.h}px`;
  KANVAS.width = Math.round(k.w * dpr);
  KANVAS.height = Math.round(k.h * dpr);
  gambarUlang();
}

function gambarUlang() {
  ctx.clearRect(0, 0, KANVAS.width, KANVAS.height);
  ctx.lineCap = ctx.lineJoin = 'round';
  /* Tebal di laptop dalam piksel layar laptop; di HP diperkecil sebanding. */
  const skala = KANVAS.width / 1920;
  for (const g of goresan) {
    ctx.strokeStyle = g.warna;
    ctx.lineWidth = Math.max(1.5, g.tebal * skala * 1.4);
    ctx.beginPath();
    g.titik.forEach(([x, y], i) => {
      const px = x * KANVAS.width, py = y * KANVAS.height;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    if (g.titik.length === 1) ctx.lineTo(g.titik[0][0] * KANVAS.width + 0.1, g.titik[0][1] * KANVAS.height);
    ctx.stroke();
  }
}

function titikDari(ev) {
  const r = KANVAS.getBoundingClientRect();
  return [Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)),
    Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height))];
}

/* Papan punya dua mode:
 *  - Coret (✏️): Pencil/jari menggambar di atas slide.
 *  - Sentuh (bawaan): Pencil/jari menjadi mouse laptop; ketuk = klik, seret = seret.
 *    Berguna misalnya bila Canva keluar dari layar penuh dan tombolnya perlu diklik.
 * Dua jari selalu untuk zoom dan geser pratinjau (tidak dikirim ke laptop). */
/* Mode papan: 'lihat' (bawaan: sentuhan tidak dikirim ke laptop, hanya zoom dan geser),
 * 'sentuh' (Pencil/jari jadi mouse), 'gulir' (geser = menggulir jendela di bawahnya, ketuk =
 * klik), 'coret' (menggambar). Mode sentuh kembali sendiri
 * ke lihat setelah tidak dipakai, supaya ketukan tak sengaja (telapak tangan, ingin
 * menggulir) tidak menjadi klik yang memajukan slide di Canva. */
let modePapan = 'lihat';
let modeCoret = false;
let geser = null;          // geser satu jari saat mode lihat dan sedang di-zoom
let sentuhTimer = 0;
const SENTUH_BATAS_MS = 15000;
function jagaSentuh() {
  clearTimeout(sentuhTimer);
  if (modePapan === 'sentuh') sentuhTimer = setTimeout(() => aturMode('lihat'), SENTUH_BATAS_MS);
}
let sentuhAktif = null;   // pointerId yang sedang menjadi mouse (sedang menyeret)
let calon = null;         // ketukan jari yang belum jelas: klik, seret, atau awal cubit
const jari = new Map();   // pointerId -> { x, y } untuk sentuhan jari
let cubit = null;
let abaikan = new Set();  // jari sisa cubitan, diabaikan sampai diangkat
let zoom = { s: 1, x: 0, y: 0 };
const PAPAN = $('papan');
const ISI = $('papan-isi');

/* Klik dari mode sentuh juga dibatasi: paling banyak satu klik tiap 400 ms. */
let klikTerakhir = 0;
function kirimMouse(e, ev) {
  const [x, y] = titikDari(ev);
  if (e === 'down') {
    const kini = Date.now();
    if (kini - klikTerakhir < 400) return;
    klikTerakhir = kini;
  }
  send({ type: 'mouse', e, x, y, b: 1 });
}

/* Mode gulir. Satu langkah = satu klik roda mouse, sekitar tiga baris di VSCode; laju menentukan
 * sejauh apa jari harus bergeser untuk satu langkah, supaya halamannya tidak melompat jauh. */
const K_LAJU = 'tsunagupad.presentasi.laju';
const LAJU = { pelan: ['Pelan', 70, 1], sedang: ['Sedang', 36, 2], cepat: ['Cepat', 16, 5] };   // nama, px per langkah, langkah per ketukan
let laju = LAJU[store.get(K_LAJU)] ? store.get(K_LAJU) : 'pelan';
let gulir = null;                  // { id, x0, y0, y, jalan, titik }
let titikGulir = [0.5, 0.5];       // tempat terakhir disentuh; tombol naik dan turun menggulir di sana
function kirimGulir(langkah) {
  send({ type: 'scroll', dx: 0, dy: langkah, x: titikGulir[0], y: titikGulir[1] });
}
function tampilLaju() { $('btn-laju').textContent = T(LAJU[laju][0]); }
$('btn-laju').onclick = () => {
  const semua = Object.keys(LAJU);
  laju = semua[(semua.indexOf(laju) + 1) % semua.length];
  store.set(K_LAJU, laju);
  tampilLaju();
};
tampilLaju();
for (const [id, arah] of [['btn-gulir-naik', -1], ['btn-gulir-turun', 1]]) {
  let ulang = 0;
  const lepas = () => { clearInterval(ulang); ulang = 0; };
  $(id).addEventListener('pointerdown', () => {
    lepas();
    kirimGulir(arah * LAJU[laju][2]);
    ulang = setInterval(() => {                       // ditahan: terus menggulir
      if (!siap || modePapan !== 'gulir') lepas(); else kirimGulir(arah * LAJU[laju][2]);
    }, 280);
  });
  for (const n of ['pointerup', 'pointercancel', 'pointerleave']) $(id).addEventListener(n, lepas);
  window.addEventListener('blur', lepas);
  document.addEventListener('visibilitychange', lepas);
}

function terapkanZoom() {
  const r = PAPAN.getBoundingClientRect();
  zoom.s = Math.min(6, Math.max(1, zoom.s));
  zoom.x = Math.min(0, Math.max(r.width - r.width * zoom.s, zoom.x));
  zoom.y = Math.min(0, Math.max(r.height - r.height * zoom.s, zoom.y));
  ISI.style.transform = `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})`;
  $('btn-zoom-reset').hidden = zoom.s <= 1.01;
}
$('btn-zoom-reset').onclick = () => { zoom = { s: 1, x: 0, y: 0 }; terapkanZoom(); };

function mulaiGores(ev) {
  const [x, y] = titikDari(ev);
  sedangGores = { warna, tebal, titik: [[x, y]], id: ev.pointerId };
  goresan.push(sedangGores);
  send({ type: 'gambar', aksi: 'mulai', x, y, warna, tebal });
  gambarUlang();
}

function batalkanSatuJari() {
  /* Jari pertama ternyata awal cubitan: batalkan apa pun yang sudah dimulainya. */
  if (sedangGores && jari.has(sedangGores.id)) {
    goresan.pop();
    sedangGores = null;
    gambarUlang();
    send({ type: 'gambar', aksi: 'undo' });
  }
  if (sentuhAktif !== null && jari.has(sentuhAktif)) {
    send({ type: 'mouse', e: 'up', b: 1 });
    sentuhAktif = null;
  }
  calon = gulir = null;
}

function jarakTengah() {
  const [p, q] = [...jari.values()];
  return { d: Math.hypot(p.x - q.x, p.y - q.y) || 1, cx: (p.x + q.x) / 2, cy: (p.y + q.y) / 2 };
}

/* ---------- penolakan telapak tangan ----------
 * Seperti aplikasi catatan iPad: begitu Apple Pencil terdeteksi, jari tidak lagi
 * mencoret atau mengklik di papan (dua jari tetap untuk zoom). Selama Pencil
 * menempel dan sesaat sesudahnya, sentuhan jari di mana pun diabaikan, supaya
 * telapak tangan yang menempel tidak menekan Next atau memilih teks. */
let pakaiPensil = false;
let pensilTurun = false;
let pensilTerakhir = 0;
/* Pencil yang hanya melayang (hover di iPad Pro) tidak dihitung, dan keadaan "menempel"
 * yang tidak pernah ditutup (pointerup hilang) kedaluwarsa sendiri, supaya contekan
 * tetap bisa digulir dengan jari. */
const telapak = () => {
  const lewat = Date.now() - pensilTerakhir;
  return (pensilTurun && lewat < 4000) || lewat < 600;
};
document.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'pen') { pakaiPensil = true; pensilTurun = true; pensilTerakhir = Date.now(); }
}, true);
document.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'pen' && (e.buttons || pensilTurun)) pensilTerakhir = Date.now();
}, true);
['pointerup', 'pointercancel'].forEach((n) => document.addEventListener(n, (e) => {
  if (e.pointerType === 'pen') { pensilTurun = false; pensilTerakhir = Date.now(); }
}, true));
document.addEventListener('touchstart', (e) => {
  const semuaPensil = [...e.changedTouches].every((x) => x.touchType === 'stylus');
  if (!semuaPensil && telapak() && !e.target.closest('textarea, input')) {
    e.preventDefault();
    e.stopPropagation();
  }
}, { capture: true, passive: false });
/* Tahan lama atau pilih teks tidak memunculkan sorotan biru atau menu iOS. */
['selectstart', 'contextmenu'].forEach((n) => document.addEventListener(n, (e) => {
  if (!e.target.closest('textarea, input')) e.preventDefault();
}));

PAPAN.addEventListener('pointerdown', (ev) => {
  if (document.body.classList.contains('terkunci')) return;
  if (ev.pointerType === 'touch' && telapak()) return;
  ev.preventDefault();
  PAPAN.setPointerCapture(ev.pointerId);
  const r = PAPAN.getBoundingClientRect();
  if (ev.pointerType === 'touch') {
    jari.set(ev.pointerId, { x: ev.clientX - r.left, y: ev.clientY - r.top });
    if (jari.size === 2) {
      batalkanSatuJari();
      const m = jarakTengah();
      cubit = { ...m, s0: zoom.s, x0: zoom.x, y0: zoom.y };
      return;
    }
    if (jari.size > 2 || cubit) return;
    /* Pencil sudah dipakai: satu jari di papan hanya untuk geser saat di-zoom. */
    if (pakaiPensil && modePapan !== 'lihat' && modePapan !== 'gulir') {
      if (zoom.s > 1.01) geser = { id: ev.pointerId, x0: ev.clientX, y0: ev.clientY, zx: zoom.x, zy: zoom.y };
      return;
    }
  }
  if (modePapan === 'lihat') {
    if (zoom.s > 1.01) geser = { id: ev.pointerId, x0: ev.clientX, y0: ev.clientY, zx: zoom.x, zy: zoom.y };
    return;
  }
  if (modeCoret) { mulaiGores(ev); return; }
  if (modePapan === 'gulir') {
    if (!gulir) gulir = { id: ev.pointerId, x0: ev.clientX, y0: ev.clientY, y: ev.clientY, jalan: false };
    return;
  }
  jagaSentuh();
  if (ev.pointerType === 'touch') {
    calon = { id: ev.pointerId, x0: ev.clientX, y0: ev.clientY, ev };
    return;
  }
  /* Pencil/mouse di mode sentuh: langsung jadi mouse, supaya seret terasa tepat. */
  if (sentuhAktif !== null) return;
  sentuhAktif = ev.pointerId;
  kirimMouse('move', ev);
  kirimMouse('down', ev);
  kilat();
});

PAPAN.addEventListener('pointermove', (ev) => {
  const r = PAPAN.getBoundingClientRect();
  if (ev.pointerType === 'touch' && jari.has(ev.pointerId)) {
    jari.set(ev.pointerId, { x: ev.clientX - r.left, y: ev.clientY - r.top });
    if (cubit && jari.size >= 2) {
      ev.preventDefault();
      const m = jarakTengah();
      const s = Math.min(6, Math.max(1, cubit.s0 * m.d / cubit.d));
      /* Titik konten di bawah tengah awal tetap di bawah jari. */
      const px = (cubit.cx - cubit.x0) / cubit.s0, py = (cubit.cy - cubit.y0) / cubit.s0;
      zoom = { s, x: m.cx - px * s, y: m.cy - py * s };
      terapkanZoom();
      return;
    }
  }
  if (abaikan.has(ev.pointerId)) return;
  if (geser && geser.id === ev.pointerId) {
    ev.preventDefault();
    zoom.x = geser.zx + ev.clientX - geser.x0;
    zoom.y = geser.zy + ev.clientY - geser.y0;
    terapkanZoom();
    return;
  }
  if (modePapan === 'lihat') return;
  if (modePapan === 'gulir') {
    if (!gulir || gulir.id !== ev.pointerId) return;
    ev.preventDefault();
    if (!gulir.jalan) {
      if (Math.hypot(ev.clientX - gulir.x0, ev.clientY - gulir.y0) <= 10) return;
      gulir.jalan = true;
      gulir.y = ev.clientY;
      titikGulir = titikDari({ clientX: gulir.x0, clientY: gulir.y0 });
      return;
    }
    if (ev.clientY !== gulir.y) kirimGulir((gulir.y - ev.clientY) / LAJU[laju][1]);
    gulir.y = ev.clientY;
    return;
  }
  if (modeCoret) {
    if (!sedangGores || sedangGores.id !== ev.pointerId) return;
    ev.preventDefault();
    const [x, y] = titikDari(ev);
    const [lx, ly] = sedangGores.titik[sedangGores.titik.length - 1];
    if (Math.abs(x - lx) + Math.abs(y - ly) < 0.002 / zoom.s) return;
    sedangGores.titik.push([x, y]);
    send({ type: 'gambar', aksi: 'titik', x, y });
    gambarUlang();
    return;
  }
  if (calon && calon.id === ev.pointerId &&
      Math.hypot(ev.clientX - calon.x0, ev.clientY - calon.y0) > 10) {
    /* Jari bergeser: jadi seret mouse dari titik awal. */
    sentuhAktif = calon.id;
    kirimMouse('move', calon.ev);
    kirimMouse('down', calon.ev);
    calon = null;
  }
  if (ev.pointerId === sentuhAktif) { ev.preventDefault(); kirimMouse('move', ev); }
});

['pointerup', 'pointercancel'].forEach((n) => PAPAN.addEventListener(n, (ev) => {
  const dariCubit = cubit !== null;
  if (ev.pointerType === 'touch') {
    jari.delete(ev.pointerId);
    if (cubit && jari.size < 2) {
      cubit = null;
      for (const id of jari.keys()) abaikan.add(id);
    }
  }
  if (geser && geser.id === ev.pointerId) geser = null;
  if (abaikan.delete(ev.pointerId) || dariCubit) return;
  if (sedangGores && sedangGores.id === ev.pointerId) sedangGores = null;
  if (gulir && gulir.id === ev.pointerId) {
    if (!gulir.jalan && n === 'pointerup') {
      titikGulir = titikDari(ev);
      kirimMouse('move', ev);
      kirimMouse('down', ev);
      kirimMouse('up', ev);
      kilat();
    }
    gulir = null;
  }
  if (calon && calon.id === ev.pointerId) {
    if (n === 'pointerup') {
      kirimMouse('move', ev);
      kirimMouse('down', ev);
      kirimMouse('up', ev);
      kilat();
    }
    calon = null;
  }
  if (ev.pointerId === sentuhAktif) {
    kirimMouse('up', ev);
    sentuhAktif = null;
  }
}));

function aturMode(m) {
  modePapan = m;
  modeCoret = m === 'coret';
  sedangGores = null;
  calon = gulir = null;
  document.body.classList.toggle('mode-gulir', m === 'gulir');
  document.body.classList.toggle('mode-coret', modeCoret);
  $('btn-gambar').classList.toggle('aktif', modeCoret);
  for (const n of ['lihat', 'sentuh', 'gulir', 'coret']) $(`btn-mode-${n}`).classList.toggle('aktif', m === n);
  KANVAS.classList.toggle('coret', modeCoret);
  KANVAS.classList.toggle('sentuh', m === 'sentuh' || m === 'gulir');
  jagaSentuh();
}
const aturModeCoret = (nyala) => aturMode(nyala ? 'coret' : 'lihat');
$('btn-mode-lihat').onclick = () => aturMode('lihat');
$('btn-mode-coret').onclick = () => aturMode('coret');
$('btn-mode-sentuh').onclick = () => aturMode('sentuh');
$('btn-mode-gulir').onclick = () => aturMode('gulir');

/* ---------- pilih jendela ----------
 * Selain presentasi, mis. notebook di VSCode: laptop mengabarkan jendela yang terbuka, yang
 * dipilih diangkat ke depan, dan papannya langsung siap menggulir. */
let tungguJendela = 0;
const bukaJendela = () => {
  $('jendela-isi').textContent = '';
  $('jendela-isi').append(barisKosong(T('Mencari jendela di laptop…')));
  $('jendela').hidden = false;
  clearTimeout(tungguJendela);
  tungguJendela = setTimeout(() => {
    $('jendela-isi').textContent = '';
    $('jendela-isi').append(barisKosong(T('Laptop belum menjawab. Pastikan panel Tsunagu-Pad di laptop sudah versi terbaru.')));
  }, 3000);
  send({ type: 'jendela' });
};
function barisKosong(teks) {
  const p = document.createElement('p');
  p.className = 'kecil baris-kosong';
  p.textContent = teks;
  return p;
}
/* Jendela presentasi dikenali dari kata kunci yang sama dengan tombol Next. */
const jendelaSlide = (w) => sasaran().toLowerCase().split(',').map((k) => k.trim()).filter(Boolean)
  .some((k) => w.judul.toLowerCase().includes(k) || w.aplikasi.toLowerCase().includes(k));
function terimaJendela(isi) {
  let daftar;
  try { daftar = JSON.parse(isi); } catch { return; }
  if (!Array.isArray(daftar) || $('jendela').hidden) return;
  clearTimeout(tungguJendela);
  const el = $('jendela-isi');
  el.textContent = '';
  for (const x of daftar) {
    const w = { id: Number(x.id), judul: String(x.judul ?? ''), aplikasi: String(x.aplikasi ?? '') };
    const pilih = (bawa) => {
      send({ type: 'jendela_pilih', id: w.id, bawa });
      $('jendela').hidden = true;
      aturMode(jendelaSlide(w) ? 'lihat' : 'gulir');
      titikGulir = [0.5, 0.5];
      kilat();
    };
    const baris = document.createElement('div');
    const b = document.createElement('button');
    const nama = document.createElement('b'), judul = document.createElement('small');
    baris.className = `baris-jendela${x.aktif ? ' aktif' : ''}`;
    nama.textContent = w.aplikasi || w.judul || T('Tanpa judul');
    judul.textContent = x.sini ? w.judul : `${w.judul} · ${T('di layar lain')}`;
    b.append(nama, judul);
    b.onclick = () => pilih(false);
    baris.append(b);
    if (!x.sini) {
      const c = document.createElement('button');
      c.className = 'bawa';
      c.textContent = T('Bawa ke sini');
      c.onclick = () => pilih(true);
      baris.append(c);
    }
    el.append(baris);
  }
  if (!daftar.length) el.append(barisKosong(T('Tidak ada jendela yang bisa dipilih.')));
}
$('btn-jendela').onclick = bukaJendela;
$('btn-jendela-tutup').onclick = () => { $('jendela').hidden = true; };
$('jendela').onclick = (e) => { if (e.target === $('jendela')) $('jendela').hidden = true; };

/* Laptop menghapus coretan HP yang putus. Begitu tersambung lagi dikirim ulang, supaya
 * layar laptop sama dengan yang tampil di sini; coretan yang sangat panjang dijarangkan. */
function kirimCoretan() {
  if (!goresan.length) return;
  const jarang = Math.ceil(goresan.reduce((n, g) => n + g.titik.length, 0) / 3000);
  send({ type: 'gambar', aksi: 'hapus' });
  for (const g of goresan) {
    g.titik.forEach(([x, y], i) => {
      if (i === 0) send({ type: 'gambar', aksi: 'mulai', x, y, warna: g.warna, tebal: g.tebal });
      else if (i % jarang === 0 || i === g.titik.length - 1) send({ type: 'gambar', aksi: 'titik', x, y });
    });
  }
}

function hapusCoretan() {
  goresan = [];
  sedangGores = null;
  gambarUlang();
  send({ type: 'gambar', aksi: 'hapus' });
}

$('btn-hapus').onclick = hapusCoretan;
$('btn-undo').onclick = () => {
  goresan.pop();
  gambarUlang();
  send({ type: 'gambar', aksi: 'undo' });
};
/* Warna tombol diatur lewat CSSOM: CSP halaman (style-src 'self') menolak atribut style. */
document.querySelectorAll('[data-warna]').forEach((b) => b.style.setProperty('--w', b.dataset.warna));
document.querySelectorAll('[data-warna]').forEach((b) => {
  b.onclick = () => {
    warna = b.dataset.warna;
    document.querySelectorAll('[data-warna]').forEach((x) => x.classList.toggle('dipilih', x === b));
  };
});
$('btn-tebal').onclick = () => {
  tebal = tebal === 6 ? 14 : 6;
  $('btn-tebal').classList.toggle('aktif', tebal !== 6);
};
const layarLebar = () => matchMedia('(min-width: 820px) and (orientation: landscape)').matches;
function nyalakanPratinjau() {
  if (pratinjau) return;
  pratinjau = true;
  store.set(K_PRATINJAU, '1');
  tampilPratinjau();
  connect();
}
$('btn-luas').onclick = () => {
  if (layarLebar()) {
    luas = !(luas && pratinjau);
    store.set(K_LUAS, luas ? '1' : '0');
    nyalakanPratinjau();
    tampilPratinjau();
  } else {
    /* HP dan iPad tegak: papan memenuhi layar, modenya tidak diganti. */
    nyalakanPratinjau();
    document.body.classList.toggle('menggambar');
    requestAnimationFrame(aturKanvas);
  }
};
$('btn-gambar').onclick = () => {
  nyalakanPratinjau();
  if (layarLebar()) {
    aturModeCoret(!modeCoret);
  } else {
    /* HP: papan layar penuh, mulai di mode coret. */
    const buka = !document.body.classList.contains('menggambar');
    document.body.classList.toggle('menggambar', buka);
    aturModeCoret(buka);
  }
  requestAnimationFrame(aturKanvas);
};
$('btn-gambar-selesai').onclick = () => {
  document.body.classList.remove('menggambar');
  aturModeCoret(false);
  requestAnimationFrame(aturKanvas);
};
$('btn-gambar-maju').onclick = () => $('btn-maju').click();
$('btn-gambar-mundur').onclick = () => $('btn-mundur').click();
$('layar').addEventListener('loadedmetadata', aturKanvas);
$('layar').addEventListener('resize', aturKanvas);
window.addEventListener('resize', () => requestAnimationFrame(aturKanvas));

TsunaguNyala.perlu('presentasi', true);

/* Jari yang sedang menempel saat halamannya disembunyikan tidak pernah dikabarkan terangkat;
 * tanpa ini sentuhan berikutnya dianggap jari kedua. */
function lupakanJari() {
  jari.clear();
  abaikan.clear();
  cubit = geser = calon = gulir = sedangGores = sentuhAktif = null;
  pensilTurun = false;
}

/* Layar mati atau pindah aplikasi: tutup sambungan sekarang juga, jangan biarkan
 * iOS menahan pesan lalu mengirimnya sekaligus. Saat kembali, sambung dari awal. */
function putuskan() {
  clearTimeout(ulangTimer);
  lupakanJari();
  tutupPeer();
  if (ws) { ws.onclose = null; ws.close(); ws = null; }
  siap = false;
  batalSemua();
  $('titik').classList.remove('ok');
}
window.addEventListener('pagehide', putuskan);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { putuskan(); return; }
  if (document.visibilityState === 'visible') connect();
});

/* Keyboard eksternal di HP/iPad juga bisa dipakai. */
document.addEventListener('keydown', (e) => {
  /* Yang sedang diketik di kolom isian bukan perintah slide; tombol yang tertahan cukup sekali. */
  if (!$('editor').hidden || e.repeat || e.target.closest?.('input, textarea, select')) return;
  if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); $('btn-maju').click(); }
  if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); $('btn-mundur').click(); }
});

slides = urai(teks, true);
tampil();
connect();
aturModeCoret(false);

/* ---------- cegah zoom tak sengaja ---------- */
['gesturestart', 'gesturechange', 'gestureend'].forEach((n) =>
  document.addEventListener(n, (e) => e.preventDefault(), { passive: false }));
document.addEventListener('touchmove', (e) => { if (e.scale !== undefined && e.scale !== 1) e.preventDefault(); }, { passive: false });

/* ---------- kunci layar ----------
 * Ketuk gembok untuk mengunci: papan dan tombol kecil tidak bereaksi, hanya Next dan ◀
 * besar. Buka kunci dengan menahan gembok sekitar satu detik, supaya tidak terbuka sendiri. */
const K_KUNCI = 'tsunagupad.presentasi.kunci';
function aturKunci(kunci) {
  document.body.classList.toggle('terkunci', kunci);
  $('btn-kunci').innerHTML = `<svg class="i"><use href="#${kunci ? 'i-kunci' : 'i-buka'}"/></svg>`;
  store.set(K_KUNCI, kunci ? '1' : '0');
  if (kunci) { $('menu').hidden = true; $('daftar').hidden = true; }
}
let tahanKunci = 0;
$('btn-kunci').addEventListener('pointerdown', () => {
  if (!document.body.classList.contains('terkunci')) return;
  tahanKunci = setTimeout(() => { aturKunci(false); if (navigator.vibrate) navigator.vibrate(40); }, 900);
});
['pointerup', 'pointercancel', 'pointerleave'].forEach((n) => $('btn-kunci').addEventListener(n, () => clearTimeout(tahanKunci)));
$('btn-kunci').addEventListener('click', () => {
  if (document.body.classList.contains('terkunci')) pesan(T('Terkunci. Tahan ikon gembok sekitar satu detik untuk membuka.'));
  else aturKunci(true);
});
aturKunci(store.get(K_KUNCI) === '1');

/* ---------- jendela sasaran ---------- */
$('sasaran').value = store.get(K_SASARAN) ?? 'canva, presentation, powerpoint, impress, slides';
$('sasaran').addEventListener('change', () => store.set(K_SASARAN, $('sasaran').value.trim()));

/* ---------- daftar versi contekan ---------- */
function tampilVersi() {
  const v = versiAktif();
  if ($('versi-nama')) $('versi-nama').textContent = v ? v.nama : '';
  const el = $('versi-isi');
  if (!el) return;
  el.innerHTML = '';
  vs.daftar.forEach((x) => {
    const b = document.createElement('button');
    b.className = x.id === vs.aktif ? 'aktif' : '';
    const jumlah = urai(x.teks || '', false).length;
    b.innerHTML = `<span class="no">${x.id === vs.aktif ? '●' : ''}</span><span>${esc(String(x.nama ?? ''))}</span><span class="jumlah">${jumlah} slide</span>`;
    b.onclick = () => { pilihVersi(x.id); $('versi').hidden = true; };
    el.appendChild(b);
  });
}
function idBaru() { return `v${Date.now().toString(36)}`; }
$('btn-versi').onclick = () => { $('menu').hidden = true; tampilVersi(); $('versi').hidden = false; };
$('btn-versi-tutup').onclick = () => { $('versi').hidden = true; };
$('btn-versi-salin').onclick = () => {
  const nama = (prompt(T('Nama versi baru (salinan dari versi yang aktif):'), `${versiAktif().nama} 2`) || '').trim();
  if (!nama) return;
  const id = idBaru();
  vs.daftar.push({ id, nama: nama.slice(0, 40), teks });
  pilihVersi(id);
};
$('btn-versi-kosong').onclick = () => {
  const nama = (prompt(T('Nama versi baru (kosong, lalu tempel skripnya):'), T('Versi baru')) || '').trim();
  if (!nama) return;
  const id = idBaru();
  vs.daftar.push({ id, nama: nama.slice(0, 40), teks: '' });
  pilihVersi(id);
  $('versi').hidden = true;
  $('btn-edit').click();
};
$('btn-versi-nama').onclick = () => {
  const v = versiAktif();
  const nama = (prompt(T('Nama baru untuk versi ini:'), v.nama) || '').trim();
  if (!nama) return;
  v.nama = nama.slice(0, 40);
  simpanVersi(Date.now(), true);
  tampilVersi();
};
$('btn-versi-hapus').onclick = () => {
  if (vs.daftar.length < 2) { pesan(T('Ini satu-satunya versi; tidak bisa dihapus.')); return; }
  const v = versiAktif();
  if (!confirm(T('Hapus versi "{}"? Versi lain tetap ada.', v.nama))) return;
  vs.daftar = vs.daftar.filter((x) => x.id !== v.id);
  pilihVersi(vs.daftar[0].id);
};
tampilVersi();
