#!/usr/bin/env node
/* Uji layar HP di laptop dan pemindahan berkas, ujung ke ujung: daemon dan halaman
 * sungguhan, HP-nya ditirukan di sini (bentuk pesannya di src/hp.h dan src/berkas.c).
 *
 *   node tool/uji_hp.mjs PROGRAM
 *
 * Di Linux jalankan di dalam dbus-run-session supaya tidak menyentuh panel yang
 * sedang dipakai.
 * SPDX-License-Identifier: MIT
 */
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bersihkan, jalankan, kode, port, portJendela, rumah, web } from './daemon.mjs';
import { hpJaringan, kirimBerkas, kirimGambar, perangkatBaru, png, rahasia, sidik, tampil, terimaBerkas } from './hp_tiruan.mjs';
import { bukaPeramban, halamanTerbuka, harap, lulus, pilihBerkas, setujuiKirim, tunggu } from './peramban.mjs';

const program = process.argv[2];
const sha = (b) => createHash('sha256').update(b).digest('hex');
const FOTO = png(64, 48, [32, 192, 96]);

/* Blob yang ditawarkan untuk disimpan dicatat supaya isinya bisa diperiksa. */
const AWAL = `localStorage.setItem('tsunagupad.perangkat', '${Buffer.from(rahasia).toString('base64')}');
  const asli = URL.createObjectURL; URL.createObjectURL = (b) => { window.blobTerakhir = b; return asli.call(URL, b); };`;
const SIDIK_BLOB = `blobTerakhir.arrayBuffer().then((b) => crypto.subtle.digest('SHA-256', b))
  .then((h) => Array.from(new Uint8Array(h), (x) => x.toString(16).padStart(2, '0')).join(''))`;

const peramban = await bukaPeramban();
let d = null;
try {
  /* ---------- layar HP di laptop ---------- */
  d = jalankan(program, ['receive', '--no-airplay', '--no-cable', '--no-localsend']);
  const siap = await d.sampai((k) => k.event === 'ready');
  harap('receive siap', siap?.mode === 'terima' && siap.urls?.length > 0, siap?.mode);

  /* ---------- izin di jaringan yang lambat ---------- */
  const baru = await hpJaringan(port, 600);
  harap('belum ditanyakan sebelum kunci HP datang', baru.pesan.some((m) => m.isi.type === 'menunggu_izin') &&
    !d.kejadian.some((k) => k.event === 'izin'), d.kejadian);
  const tanya = await d.sampai((k) => k.event === 'izin');
  d.panel('Jawab', tanya?.id, true);
  harap('diizinkan seketika: masuk', tanya?.id === sidik && await baru.sampai((m) => m.isi.type === 'welcome', 5000), baru.kodeTutup);
  baru.tutup();
  await d.sampai((k) => k.event === 'hp' && k.state === 'putus');
  d.kejadian.length = 0;
  /* Menyambung ulang selagi ditanyakan: pertanyaannya tetap yang itu, dan baru ditutup saat ia pergi. */
  const asing = perangkatBaru(), pertama = await hpJaringan(port, 0, asing);
  await d.sampai((k) => k.event === 'izin' && k.id === asing.sidik);
  const lagi = await hpJaringan(port, 0, asing);
  for (let i = 0; i < 40 && !pertama.kodeTutup; i++) await tunggu(50);
  await tunggu(200);
  const selesai = (k) => k.event === 'tanya' && k.state === 'selesai' && k.id === asing.sidik;
  const terlaluCepat = d.kejadian.some(selesai);
  lagi.tutup();
  harap('pertanyaan izin ditutup saat HP-nya pergi', !terlaluCepat && await d.sampai(selesai, 5000), d.kejadian);
  d.kejadian.length = 0;

  const halaman = await (await fetch(`http://127.0.0.1:${port}/`)).text();
  harap('halaman pemasangan menyebut nama laptop', halaman.toLowerCase().includes(`data-laptop="${os.hostname().toLowerCase()}"`) && !halaman.includes('@'), halaman.slice(0, 160));

  const hp = await hpJaringan();
  harap('HP masuk', hp.pesan.some((m) => m.isi.type === 'welcome'), hp.kodeTutup);
  hp.info(false);
  const minta = await hp.sampai((m) => m.jenis === 'M');
  harap('laptop memberi tahu ukuran layarnya', minta && JSON.parse(minta.isi).lw > 0);
  harap('kejadian tersambung', await d.sampai((k) => k.event === 'hp' && k.state === 'tersambung' && k.nama === 'HP Uji'));
  hp.info(true);
  await kirimGambar(hp);
  const j = await halamanTerbuka(portJendela, '/hp.html');
  harap('jendela HP terbuka sendiri', j);
  harap('halaman meminta gambar utuh', await hp.sampai((m) => m.jenis === 'R'));
  harap('gambar tampil', await tampil(hp, j), await j.nilai('JSON.stringify([statistik, pesan.textContent])'));
  const warna = JSON.parse(await j.nilai('JSON.stringify([...kanvas.getContext("2d").getImageData(136, 300, 1, 1).data])'));
  harap('warna gambar benar', [0x33, 0x66, 0xcc].every((v, i) => Math.abs(v - warna[i]) <= 14), warna);
  harap('judul jendela nama HP', await j.nilai('document.title') === 'HP Uji');

  /* ---------- kendali ---------- */
  const kotak = JSON.parse(await j.nilai(`(() => { const r = kanvas.getBoundingClientRect(), s = Math.min(r.width / 272, r.height / 608);
    return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2, w: 272 * s, h: 608 * s }); })()`));
  const mouse = (type, x, y, lain = {}) => j.kirim('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...lain });
  hp.pesan.length = 0;
  await mouse('mousePressed', kotak.x, kotak.y);
  await mouse('mouseMoved', kotak.x, kotak.y + kotak.h / 4, { buttons: 1 });
  await mouse('mouseReleased', kotak.x, kotak.y + kotak.h / 4);
  await hp.sampai((m) => m.jenis === 'T' && m.isi[0] === 2);
  const sentuh = hp.pesan.filter((m) => m.jenis === 'T').map((m) => [m.isi[0], m.isi[1], m.isi.readUInt16LE(2), m.isi.readUInt16LE(4)]);
  const dekat = (a, b) => Math.abs(a - b) < 700;
  harap('klik dan geser sampai ke titik yang sama di HP', sentuh.length >= 3 && sentuh[0][0] === 0 && dekat(sentuh[0][2], 32767) &&
    dekat(sentuh[0][3], 32767) && sentuh.at(-1)[0] === 2 && dekat(sentuh.at(-1)[3], 49151), sentuh);
  await mouse('mousePressed', kotak.x, kotak.y, { button: 'right' });
  await mouse('mouseReleased', kotak.x, kotak.y, { button: 'right' });
  harap('klik kanan = Kembali', await hp.sampai((m) => m.jenis === 'G' && m.isi[0] === 1));
  hp.pesan.length = 0;
  await mouse('mouseWheel', kotak.x, kotak.y, { button: 'none', deltaX: 0, deltaY: 120 });
  await hp.sampai((m) => m.jenis === 'T' && m.isi[0] === 2);
  const roda = hp.pesan.filter((m) => m.jenis === 'T').map((m) => [m.isi[0], m.isi[1], m.isi.readUInt16LE(4)]);
  harap('roda mouse menggeser layar', roda.length >= 3 && roda[0][0] === 0 && roda.at(-1)[0] === 2 && roda.at(-1)[2] < roda[0][2], roda);
  const tekan = async (key, code, text) => {
    await j.kirim('Input.dispatchKeyEvent', { type: 'keyDown', key, code, ...(text ? { text } : {}) });
    await j.kirim('Input.dispatchKeyEvent', { type: 'keyUp', key, code });
  };
  await tekan('é', 'KeyE', 'é');
  await tekan('Enter', 'Enter');
  await tekan('Escape', 'Escape');
  harap('huruf diketik di HP', (await hp.sampai((m) => m.jenis === 'X'))?.isi.toString() === 'é');
  harap('Enter sampai', (await hp.sampai((m) => m.jenis === 'B'))?.isi[0] === 66);
  harap('Escape = Kembali', await hp.sampai((m) => m.jenis === 'G' && m.isi[0] === 1));
  await j.nilai(`(() => { const dt = new DataTransfer(); dt.setData('text', 'tempelan ✓');
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true })); })()`);
  harap('tempel teks', await hp.sampai((m) => m.jenis === 'X' && m.isi.toString() === 'tempelan ✓'));

  /* ---------- berkas lewat jendela HP ---------- */
  const isi = randomBytes(3 * 1024 * 1024 + 123);
  const terima = terimaBerkas(hp);
  /* Diseret ke jendelanya: ditinjau dulu, yang salah pilih dikeluarkan, sisanya dikirim. */
  await j.nilai(`(() => { const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob('${isi.toString('base64')}'), (c) => c.charCodeAt(0))], 'dari laptop.bin'));
    dt.items.add(new File(['x'], 'salah pilih.txt')); dispatchEvent(new DragEvent('drop', { dataTransfer: dt, cancelable: true })); })()`);
  harap('berkas yang diseret ditinjau dulu', await j.sampai('document.querySelectorAll("dialog.kirim-dulu li").length === 2') && await j.nilai('document.querySelector("dialog h2").textContent') === 'Send 2 files?',
    await j.nilai('document.querySelector("dialog")?.innerText'));
  await j.nilai(`document.querySelectorAll('dialog li button')[1].click(); true`);
  harap('yang salah pilih bisa dikeluarkan', await j.nilai('document.querySelector("dialog h2").textContent') === 'Send 1 file?');
  await tunggu(300);
  harap('belum ada yang terkirim', !hp.pesan.some((m) => m.jenis === 'F'));
  await setujuiKirim(j);
  const sampai = await Promise.race([terima, tunggu(15000)]);
  harap('berkas dari jendela sampai utuh di HP', sampai?.nama === 'dari laptop.bin' && sha(sampai.isi) === sha(isi), sampai?.isi.length);
  harap('halaman menandai selesai', await j.sampai('document.querySelector("#daftar li")?.dataset.keadaan === "selesai"'));
  await kirimBerkas(hp, 7, '../foto liburan.jpg', isi);
  const masuk = await d.sampai((k) => k.event === 'berkas' && k.state === 'diterima');
  harap('foto dari HP tersimpan utuh di laptop', masuk && sha(fs.readFileSync(masuk.path)) === sha(isi) && path.basename(masuk.path).includes('foto liburan'), masuk?.nama);
  const kecil = path.join(rumah, 'catatan ✓.txt');
  fs.writeFileSync(kecil, 'halo HP');
  const terima2 = terimaBerkas(hp);
  d.panel('KirimBerkas', kecil);
  const dua = await Promise.race([terima2, tunggu(8000)]);
  harap('berkas dari panel sampai di HP', dua?.nama === 'catatan ✓.txt' && dua.isi.toString() === 'halo HP', dua?.nama);
  hp.kirim('C', 'salinan dari HP');
  harap('teks dari HP masuk papan klip', (await d.sampai((k) => k.event === 'klip'))?.teks === 'salinan dari HP');

  /* ---------- muat ulang, berhenti, putus ---------- */
  await j.kirim('Page.reload');
  await tunggu(500);
  hp.pesan.length = 0;
  await hp.sampai((m) => m.jenis === 'R');
  harap('gambar kembali sesudah halaman dimuat ulang', await tampil(hp, j));
  harap('tidak ada galat di jendela HP', j.catatan.length === 0, j.catatan);
  hp.info(false);
  let hidup = true;
  for (let i = 0; i < 40 && hidup; i++) { await tunggu(150); hidup = await fetch(`http://127.0.0.1:${portJendela}/json`).then(() => true, () => false); }
  harap('jendela menutup sendiri saat HP berhenti berbagi', !hidup);

  /* ---------- jendela yang membeku ----------
   * Gambar yang tidak dibaca halamannya tidak boleh menumpuk di memori program ini. */
  const banyak = Buffer.concat([Buffer.alloc(5), Buffer.alloc(1 << 20, 7)]);
  const memori = () => (process.platform === 'linux' ? Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${d.p.pid}/status`, 'utf8'))[1]) / 1024 : 0);
  hp.info(true);
  await kirimGambar(hp);
  const beku = await halamanTerbuka(portJendela, '/hp.html');
  await beku.sampai('gambar.setelan !== null');
  await beku.nilai('gambar.setelan = null; window.awalByte = statistik.byte; window.dibaca = 0; gambar.saat.terima = ((asli) => () => { dibaca++; asli(); })(gambar.saat.terima); true');
  /* Paling banyak 30 MB belum terbaca: lebih dari itu bisa sampai ke batasnya di komputer yang lambat. */
  for (let i = 0; i < 100; i++) { hp.kirim('V', banyak); if (i % 20 === 19) await beku.sampai(`dibaca >= ${i - 10}`); }
  harap('jendela yang membaca terus tidak diputus', await beku.sampai('dibaca >= 99', 15000) && await beku.nilai('ws?.readyState === 1'), [await beku.nilai('[dibaca, ws?.readyState]'), d.kejadian.slice(-3)]);
  const sebelumBeku = memori();
  hp.pesan.length = 0;
  await beku.nilai('setTimeout(() => { for (const t = Date.now(); Date.now() - t < 5000;); }, 0); true');
  await tunggu(200);
  let paling = 0;
  for (let i = 0; i < 100; i++) { hp.kirim('V', banyak); if (i % 5 === 4) { await tunggu(40); paling = Math.max(paling, memori() - sebelumBeku); } }
  harap('jendela yang membeku dilepas, HP disuruh berhenti mengirim', await hp.sampai((m) => m.jenis === 'P', 8000), d.kejadian.slice(-3));
  harap('gambar untuknya tidak menumpuk', paling < 90 && memori() - sebelumBeku < 40, `paling banyak ${paling.toFixed(0)} MB, sesudahnya ${(memori() - sebelumBeku).toFixed(0)} MB`);
  d.kejadian.length = 0;
  hp.tutup();
  harap('kejadian putus', await d.sampai((k) => k.event === 'hp' && k.state === 'putus'));

  /* ---------- foto dan berkas tanpa aplikasi ---------- */
  const p = await peramban.halaman(`http://127.0.0.1:${port}/#k=${kode()}`, AWAL);
  harap('halaman pemasangan tersambung', await p.sampai('siap'), await p.nilai('$("status").textContent'));
  const besar = randomBytes(24 * 1024 * 1024);
  fs.writeFileSync(path.join(web, '..', 'build', 'uji.bin'), besar);
  d.kejadian.length = 0;
  harap('yang dipilih ditinjau dulu', await pilihBerkas(p, '#pilih', [path.join(web, '..', 'build', 'uji.bin'), kecil]));
  await tunggu(300);
  harap('belum terkirim sebelum disetujui', !d.kejadian.some((k) => k.event === 'berkas'), d.kejadian);
  const t0 = Date.now();
  await setujuiKirim(p);
  const satu = await d.sampai((k) => k.event === 'berkas' && k.state === 'diterima' && k.nama === 'uji.bin', 30000);
  const ms = Date.now() - t0;
  harap('24 MB dari halaman sampai utuh', satu && sha(fs.readFileSync(satu.path)) === sha(besar), `${(besar.length / 1e6 / (ms / 1000)).toFixed(0)} MB/s`);
  harap('berkas kedua menyusul', await d.sampai((k) => k.event === 'berkas' && k.state === 'diterima' && k.nama.startsWith('catatan')));
  fs.rmSync(path.join(web, '..', 'build', 'uji.bin'));
  d.panel('KirimBerkas', satu.path);
  harap('berkas dari laptop muncul dengan tautan simpan', await p.sampai('document.querySelector("#daftar a")?.download === "uji.bin"', 20000));
  harap('isinya utuh', await p.nilai(SIDIK_BLOB) === sha(besar));
  harap('tidak ada galat di halaman pemasangan', p.catatan.length === 0, p.catatan);
  await p.tutup();
  harap('receive berhenti rapi', await d.berhenti() === 0, d.p.exitCode);

  /* ---------- berkas di halaman iPad selama layarnya dibagikan ---------- */
  d = jalankan(program, ['share', '--test-source', '--encoder', 'cpu', '--no-input', '--no-localsend']);
  await d.sampai((k) => k.event === 'ready');
  const i = await peramban.halaman(`http://127.0.0.1:${port}/#k=${kode()}`, AWAL);
  harap('halaman iPad tersambung', await i.sampai('ready && overlay.hidden', 20000), await i.nilai('$("status").textContent'));
  const foto = path.join(rumah, 'coretan.png');
  fs.writeFileSync(foto, FOTO);
  harap('foto yang dipilih di iPad ditinjau dulu', await pilihBerkas(i, '#pilih-berkas', [foto]));
  harap('dengan gambar kecilnya', await i.sampai(`!!document.querySelector('dialog .berkas-kecil canvas')`, 5000)
    && await i.nilai(`[...document.querySelector('dialog canvas').getContext('2d').getImageData(44, 44, 1, 1).data].join()`) === '32,192,96,255',
    await i.nilai(`document.querySelector('dialog')?.innerHTML`));
  await i.nilai(`document.querySelector('dialog .berkas-tombol button').click(); true`);
  await tunggu(400);
  harap('batal berarti tidak dikirim', !d.kejadian.some((k) => k.event === 'berkas') && await i.nilai('!document.querySelector("dialog") && !berkas.antre.length'));
  await pilihBerkas(i, '#pilih-berkas', [foto]);
  await setujuiKirim(i);
  const c = await d.sampai((k) => k.event === 'berkas' && k.state === 'diterima');
  harap('berkas dari iPad tersimpan', c && fs.readFileSync(c.path).equals(FOTO), c?.nama);
  d.panel('KirimBerkas', kecil);
  harap('berkas dari laptop sampai di iPad', await i.sampai('document.querySelector("#kiriman a")?.download.startsWith("catatan")'));
  harap('isinya juga utuh di iPad', await i.nilai(SIDIK_BLOB) === sha(Buffer.from('halo HP')));
  await i.nilai(`document.querySelector('#kiriman .berkas-ket button').click(); true`);
  harap('bisa dibaca dulu sebelum disimpan', await i.sampai(`document.querySelector('dialog.berkas-lihat pre')?.textContent === 'halo HP'`, 5000));
  await i.nilai(`document.querySelector('dialog .berkas-tombol button').click(); true`);
  harap('lalu dibuang', await i.sampai(`!document.querySelector('dialog') && !document.querySelector('#kiriman a')`, 5000));
  d.panel('KirimBerkas', foto);
  await i.sampai('document.querySelector("#kiriman a")?.download === "coretan.png"');
  await i.nilai(`document.querySelector('#kiriman .berkas-ket button').click(); true`);
  harap('fotonya tampil sebelum disimpan', await i.sampai(`document.querySelector('dialog.berkas-lihat img')?.naturalWidth === 64`, 5000), await i.nilai(`document.querySelector('dialog')?.innerText`));
  harap('tombol simpannya menunjuk berkas itu', await i.nilai(`document.querySelector('dialog a.utama').download`) === 'coretan.png');
  await i.nilai(`document.querySelector('dialog .tutup').click(); true`);
  await i.nilai(`$('btn-lang').click(); true`);
  harap('mengganti bahasa tidak menutupi layarnya', await i.nilai('overlay.hidden && document.documentElement.lang') === 'id', await i.nilai('$("status").textContent'));
  harap('tidak ada galat di halaman iPad', i.catatan.length === 0, i.catatan);
  await i.tutup();
  harap('share berhenti rapi', await d.berhenti() === 0, d.p.exitCode);

  /* ---------- iPad dalam mode hemat daya ---------- */
  /* Safari baru memutar videonya sesudah layarnya diketuk. */
  d = jalankan(program, ['share', '--test-source', '--encoder', 'cpu', '--no-input', '--no-localsend', '--no-cable']);
  await d.sampai((k) => k.event === 'ready');
  const hemat = await peramban.halaman(`http://127.0.0.1:${port}/#k=${kode()}`, `${AWAL}
    const putar = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { return window.diketuk ? putar.call(this) : Promise.reject(new DOMException('hemat daya', 'NotAllowedError')); };
    document.addEventListener('DOMContentLoaded', () => { document.getElementById('video').autoplay = false; });`);
  const diminta = await hemat.sampai(`!overlay.hidden && !$('btn-action').hidden && video.srcObject && $('status').textContent`, 20000);
  await hemat.nilai(`window.diketuk = true; $('btn-action').click(); true`);
  harap('layarnya tampil sesudah diketuk', diminta && await hemat.sampai('overlay.hidden && !video.paused', 10000), [diminta, await hemat.nilai('[overlay.hidden, video.paused]')]);
  await hemat.tutup();
  await d.berhenti();
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  await peramban.tutup();
  await d?.berhenti();
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
