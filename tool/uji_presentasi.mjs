#!/usr/bin/env node
/* Uji halaman presentasi di HP dan iPad: contekan yang berganti dari perangkat lain, foto dari
 * galeri, pewaktu, Safari dalam mode hemat daya, dan browser yang penyimpanannya dimatikan.
 *
 *   node tool/uji_presentasi.mjs PROGRAM
 *
 * Di Linux jalankan di dalam dbus-run-session.
 * SPDX-License-Identifier: MIT
 */
import fs from 'node:fs';
import path from 'node:path';
import { bersihkan, izinkan, jalankan, kode, port, rumah } from './daemon.mjs';
import { hex, rahasia, sidik } from './hp_tiruan.mjs';
import { bukaPeramban, harap, lulus, tunggu } from './peramban.mjs';

const AWAL = `localStorage.setItem('tsunagupad.perangkat', '${Buffer.from(rahasia).toString('base64')}'); localStorage.setItem('tsunagupad.lang', 'id')`;
const alamat = () => `http://127.0.0.1:${port}/presentasi.html#k=${kode()}`;
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const peramban = await bukaPeramban();
let d = null;
try {
  d = jalankan(process.argv[2], ['share', '--test-source', '--encoder', 'cpu', '--no-input', '--no-localsend', '--no-cable']);
  await d.sampai((k) => k.event === 'ready');
  izinkan(sidik, hex(rahasia));

  /* ---------- contekan ---------- */
  const h = await peramban.halaman(alamat(), AWAL);
  harap('halaman presentasi tersambung', await h.sampai('siap'), await h.nilai('$("pesan").textContent'));
  const isi = (...slide) => slide.map((x) => `\\slide{${x}}\nIsi ${x}.\n`).join('\n');
  const dariLain = (t) => h.nilai(`terimaVersi(JSON.stringify({ aktif: 'v1', daftar: [{ id: 'v1', nama: 'Utama', teks: ${JSON.stringify(t)} }] }), Date.now()); true`);
  const ubahSlide = async (n) => { await h.nilai(`posisi = ${n}; tampil(); document.querySelector('[data-ubah]').click(); true`); };
  const simpan = (t) => h.nilai(`$('teks').value = ${JSON.stringify(t)}; $('btn-simpan').click(); [teks, $('editor').hidden]`);
  await h.nilai(`pakaiTeks(${JSON.stringify(isi('Satu', 'Dua'))}, Date.now(), true); true`);
  await ubahSlide(1);
  await dariLain(isi('Nol', 'Satu', 'Dua'));
  let [teks, tutup] = await simpan('\\slide{Dua}\nIsi yang baru.');
  harap('yang diubah tetap slide yang dibuka', tutup && teks.includes('Isi Nol.') && teks.includes('Isi Satu.') && teks.includes('Isi yang baru.') && !teks.includes('Isi Dua.'), teks);
  await ubahSlide(2);
  await dariLain(isi('Lain', 'Sekali'));
  [teks, tutup] = await simpan('\\slide{Dua}\nJangan menimpa.');
  harap('slide yang sudah tidak ada tidak menimpa yang lain', !tutup && teks === isi('Lain', 'Sekali') && await h.nilai(`$('hitung').textContent.includes('perangkat lain')`), teks);
  await h.nilai(`$('btn-batal').click(); true`);

  /* ---------- foto dari galeri ---------- */
  const foto = path.join(rumah, 'grafik.png'), rusak = path.join(rumah, 'rusak.png');
  fs.writeFileSync(foto, Buffer.from(PNG, 'base64'));
  fs.writeFileSync(rusak, 'bukan gambar');
  await h.kirim('DOM.enable');
  await h.kirim('Page.setInterceptFileChooserDialog', { enabled: true });      // jendela pemilihnya sendiri dianggap dibatalkan
  const pilih = async (berkas) => {
    await h.nilai(`gantiGambar('grafik'); true`);
    const { result: akar } = await h.kirim('DOM.getDocument');
    const { result: e } = await h.kirim('DOM.querySelector', { nodeId: akar.root.nodeId, selector: 'input[type=file]' });
    await h.kirim('DOM.setFileInputFiles', { nodeId: e?.nodeId, files: [berkas] });
  };
  await pilih(rusak);
  harap('gambar yang tidak bisa dibuka dikabarkan', await h.sampai(`$('pesan').textContent.includes('tidak bisa dibuka') && !document.querySelector('input[type=file]')`, 5000), await h.nilai(`$('pesan').textContent`));
  await pilih(foto);
  harap('foto dari galeri tersimpan', await h.sampai(`gambar.get('grafik')?.data.startsWith('data:image/jpeg')`, 5000));

  /* ---------- pewaktu ---------- */
  await h.nilai(`$('btn-waktu').click(); lewat = 65000; $('btn-waktu').dispatchEvent(new PointerEvent('pointerdown')); true`);
  await tunggu(1000);
  harap('menahan pewaktu mengulangnya tanpa menjedanya', await h.nilai(`$('btn-waktu').dispatchEvent(new PointerEvent('pointerup')); $('btn-waktu').click(); jalan && lewat === 0`), await h.nilai('[jalan, lewat]'));

  /* ---------- jari yang tidak pernah dikabarkan terangkat ---------- */
  const satuJari = (id) => h.nilai(`PAPAN.setPointerCapture = () => {}; PAPAN.dispatchEvent(new PointerEvent('pointerdown', { pointerId: ${id}, pointerType: 'touch', clientX: 80, clientY: 80 })); [jari.size, !!cubit]`);
  await satuJari(11);
  await h.nilai('putuskan(); connect(); true');
  const [n, dicubit] = await satuJari(12);
  harap('satu sentuhan sesudah layar mati tetap satu jari', n === 1 && !dicubit, [n, dicubit]);

  /* ---------- papan luas, gulir, dan pilih jendela ---------- */
  const ukuranLayar = (width, height) => h.kirim('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await ukuranLayar(1180, 820);
  await h.nilai(`if (!pratinjau) $('cek-pratinjau').click(); true`);
  await h.sampai('siap');
  const lebarPapan = () => h.nilai(`Math.round(PAPAN.getBoundingClientRect().width)`);
  const berdampingan = await lebarPapan();
  await h.nilai(`$('btn-luas').click(); true`);
  harap('papan luas memakai seluruh lebar layar', berdampingan < 900 && await lebarPapan() === 1180 && await h.nilai(`$('kanan').offsetWidth === 0 && $('btn-gambar-maju').offsetWidth > 0`), [berdampingan, await lebarPapan(), await h.nilai('[innerWidth, innerHeight, document.documentElement.scrollHeight, [...document.body.children].map((e) => [e.id || e.tagName, Math.round(e.getBoundingClientRect().bottom)])]')]);
  harap('dan diingat', await h.nilai(`localStorage.getItem(K_LUAS)`) === '1');
  await h.nilai(`pesan('uji'); true`);
  harap('pesan tetap terlihat tanpa contekan', await h.nilai(`$('pesan').getBoundingClientRect().height > 10`));
  await h.nilai(`pesan(''); true`);
  harap('semua alatnya muat', await h.nilai(`document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('#alat button')].every((b) => !b.offsetWidth || b.getBoundingClientRect().right <= innerWidth)`));

  /* Yang dikirim ke laptop dicatat; satu jari digeser naik 140 px lalu diketuk. */
  await h.nilai(`globalThis.terkirim = []; const asliSeal = kanal.seal.bind(kanal); kanal.seal = (m) => { terkirim.push(m); return asliSeal(m); }; true`);
  const jariKe = (jenis, y, id = 31) => h.nilai(`PAPAN.dispatchEvent(new PointerEvent('${jenis}', { pointerId: ${id}, pointerType: 'touch', isPrimary: true, clientX: 500, clientY: ${y} })); true`);
  const geser = async () => {
    await h.nilai('terkirim.length = 0; lupakanJari(); true');
    await jariKe('pointerdown', 500);
    for (const y of [489, 450, 400, 349]) await jariKe('pointermove', y);
    await jariKe('pointerup', 349);
    return h.nilai(`terkirim.filter((m) => m.type !== 'ping')`);
  };
  await h.nilai(`$('btn-mode-gulir').click(); true`);
  let kiriman = await geser();
  const jumlah = kiriman.reduce((n, m) => n + (m.dy ?? 0), 0);
  harap('menggeser jari hanya menggulir, sedikit demi sedikit', kiriman.every((m) => m.type === 'scroll' && Math.abs(m.dy) < 1) && Math.abs(jumlah - 2) < 0.01, kiriman);
  await h.nilai(`$('btn-laju').click(); $('btn-laju').click(); true`);
  kiriman = await geser();
  harap('laju Cepat menggulir lebih jauh', kiriman.reduce((n, m) => n + m.dy, 0) > 8 && await h.nilai('localStorage.getItem(K_LAJU)') === 'cepat', kiriman);
  await h.nilai(`$('btn-laju').click(); terkirim.length = 0; klikTerakhir = 0; true`);
  await jariKe('pointerdown', 300);
  await jariKe('pointerup', 300);
  harap('ketukan menjadi satu klik', JSON.stringify(await h.nilai(`terkirim.filter((m) => m.type !== 'ping').map((m) => m.e)`)) === '["move","down","up"]', await h.nilai('terkirim'));
  await h.nilai(`terkirim.length = 0; $('btn-gulir-turun').dispatchEvent(new PointerEvent('pointerdown')); $('btn-gulir-turun').dispatchEvent(new PointerEvent('pointerup')); true`);
  harap('tombol turun menggulir satu langkah', JSON.stringify(await h.nilai(`terkirim.filter((m) => m.type === 'scroll').map((m) => m.dy)`)) === '[1]', await h.nilai('terkirim'));

  if (process.platform !== 'win32') {
    d.kejadian.length = 0;
    await h.nilai(`$('btn-jendela').click(); true`);
    harap('panel diminta menyebutkan jendelanya', await d.sampai((k) => k.event === 'jendela_daftar' && k.x && k.y, 4000), d.kejadian);
    d.panel('DaftarJendela', JSON.stringify([
      { id: 7, judul: 'Bab <b>5</b>.ipynb', aplikasi: 'Visual Studio Code', aktif: false, sini: false }, { id: 9, judul: 'Slide - Canva', aplikasi: 'Firefox', aktif: true, sini: true }]));
    harap('jendela tampil di HP', await h.sampai(`document.querySelectorAll('.baris-jendela').length === 2`, 4000) && await h.nilai(`document.querySelector('.baris-jendela small').textContent.startsWith('Bab <b>5</b>.ipynb')`),
      await h.nilai(`$('jendela-isi').innerHTML`));
    await h.nilai(`terkirim.length = 0; document.querySelector('.bawa').click(); true`);
    harap('yang dipilih dikirim, lalu papannya siap menggulir', await h.nilai(`terkirim[0].type === 'jendela_pilih' && terkirim[0].id === 7 && terkirim[0].bawa === true && modePapan === 'gulir' && $('jendela').hidden`), await h.nilai('terkirim'));
    harap('tanpa izin kendali, jendela tidak dipindah', !await d.sampai((k) => k.event === 'jendela_pilih', 600));
  } else {
    await h.nilai(`$('btn-jendela').click(); true`);
    harap('jendela Windows terdaftar atau kosong, tetapi selalu dijawab', await h.sampai(`document.querySelector('.baris-jendela') || $('jendela-isi').textContent.includes('Tidak ada jendela')`, 2500), await h.nilai(`$('jendela-isi').textContent`));
    await h.nilai(`$('btn-jendela-tutup').click(); true`);
  }
  await ukuranLayar(390, 844);
  harap('di HP tegak contekannya tetap ada', await h.nilai(`$('kanan').offsetHeight > 200 && document.documentElement.scrollWidth <= innerWidth && $('btn-luas').offsetWidth === 0`));
  harap('tidak ada galat di halaman presentasi', h.catatan.length === 0, h.catatan);
  await h.tutup();

  /* ---------- bahasa Inggris ---------- */
  const inggris = await peramban.halaman(alamat(), `${AWAL}; localStorage.setItem('tsunagupad.lang', 'en')`);
  await inggris.sampai('siap');
  const tersisa = await inggris.nilai(`(() => { const p = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), semua = [];
    while (p.nextNode()) semua.push(p.currentNode.data);
    for (const e of document.querySelectorAll('[title], [aria-label], [placeholder]')) semua.push(e.title, e.getAttribute('aria-label') ?? '', e.placeholder ?? '');
    return semua.filter((x) => /\\b(yang|dan|atau|untuk|dengan|layar|contekan|ini|tidak|belum|ketuk|ubah|buka|tutup|slide saja|berikutnya)\\b/i.test(x)); })()`);
  harap('halamannya berbahasa Inggris di perangkat lain', !tersisa.length && await inggris.nilai(`$('btn-simpan').textContent`) === 'Save', tersisa);
  await inggris.tutup();

  /* ---------- mode hemat daya ---------- */
  const hemat = await peramban.halaman(alamat(), `${AWAL};
    const putar = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { return window.diketuk ? putar.call(this) : Promise.reject(new DOMException('hemat daya', 'NotAllowedError')); };
    document.addEventListener('DOMContentLoaded', () => { document.getElementById('layar').autoplay = false; });`);
  const datang = await hemat.sampai(`$('layar').srcObject && $('layar').paused`, 15000);
  await hemat.nilai(`window.diketuk = true; PAPAN.click(); true`);
  harap('pratinjaunya berjalan sesudah layar diketuk', datang && await hemat.sampai(`!$('layar').paused && $('layar').videoWidth > 0`, 8000), await hemat.nilai(`[!!$('layar').srcObject, $('layar').paused]`));
  await hemat.tutup();

  /* ---------- browser yang penyimpanannya dimatikan ---------- */
  d.kejadian.length = 0;
  const polos = await peramban.halaman(alamat(), `Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('dimatikan', 'SecurityError'); } });`);
  const tanya = await d.sampai((k) => k.event === 'izin' && k.id, 8000);
  harap('perangkat tanpa penyimpanan tetap ditanyakan', tanya, await polos.nilai(`$('pesan').textContent`));
  if (tanya) d.panel('Jawab', tanya.id, true);
  harap('lalu masuk sesudah diizinkan', await polos.sampai('siap', 8000));
  d.kejadian.length = 0;
  await polos.nilai('connect(); true');
  harap('dan tidak ditanyakan lagi saat menyambung ulang', await polos.sampai('siap', 8000) && !d.kejadian.some((k) => k.event === 'izin'), d.kejadian);
  await polos.tutup();
  harap('share berhenti rapi', await d.berhenti() === 0, d.p.exitCode);
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  await peramban.tutup();
  await d?.berhenti();
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
