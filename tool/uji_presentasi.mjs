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
