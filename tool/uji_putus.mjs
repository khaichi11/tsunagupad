#!/usr/bin/env node
/* Uji sambungan yang hilang tanpa kabar: Wi-Fi mati, laptop tidur, HP dibawa pergi.
 * Kedua sisi harus sadar sendiri, lalu halamannya tersambung lagi tanpa disentuh.
 *
 *   node tool/uji_putus.mjs PROGRAM [libgstrapuh.so]
 *
 * Di Linux jalankan di dalam dbus-run-session. Dengan berkas kedua (tool/encoder_rapuh.c)
 * encoder yang rusak sesudah programnya jalan ikut diuji.
 * SPDX-License-Identifier: MIT
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { bersihkan, izinkan, jalankan, kode, perantara, port, rumah } from './daemon.mjs';
import { hex, hpJaringan, kirimSebagian, rahasia, sidik } from './hp_tiruan.mjs';
import { bukaPeramban, harap, lulus, pilihBerkas, setujuiKirim, tunggu } from './peramban.mjs';

const [program, rapuh] = process.argv.slice(2);
const AWAL = `localStorage.setItem('tsunagupad.perangkat', '${Buffer.from(rahasia).toString('base64')}')`;
const sha = (b) => createHash('sha256').update(b).digest('hex');

const peramban = await bukaPeramban();
const jalur = [];
const perantaraBaru = async () => { const p = await perantara(); jalur.push(p); return p; };
let d = null;
try {
  d = jalankan(program, ['receive', '--no-airplay', '--no-cable', '--no-localsend', '--no-window']);
  await d.sampai((k) => k.event === 'ready');
  izinkan(sidik, hex(rahasia));

  /* HP dibawa pergi di tengah kiriman: sambungannya tidak pernah ditutup dari sana. */
  const hpHilang = async () => {
    const lewat = await perantaraBaru();
    const hp = await hpJaringan(lewat.port);
    hp.info(false);
    await kirimSebagian(hp, 9, 'separuh.bin', randomBytes(60000));
    await tunggu(500);
    lewat.bekukan();
    const mulai = Date.now();
    const putus = await d.sampai((k) => k.event === 'hp' && k.state === 'putus', 30000);
    const ms = Date.now() - mulai;
    harap('HP yang hilang diketahui dalam 10 sampai 25 detik', putus && ms > 10000 && ms < 25000, ms);
  };

  /* Wi-Fi hilang 12 detik di tengah unggahan: sambungan baru pun belum dijawab. */
  const unggahan = async () => {
    const lewat = await perantaraBaru();
    const p = await peramban.halaman(`http://127.0.0.1:${lewat.port}/#k=${kode()}`, AWAL);
    harap('halaman berkas tersambung', await p.sampai('siap'), await p.nilai('$("status").textContent'));
    const isi = randomBytes(6 * 1024 * 1024 + 5);
    const asal = path.join(rumah, 'liburan.bin');
    fs.writeFileSync(asal, isi);
    let beku = 0;
    lewat.sesudah(2 * 1024 * 1024, () => {
      beku = Date.now();
      lewat.bekukan(true);
      setTimeout(() => lewat.pulih(), 12000);
    });
    await pilihBerkas(p, '#pilih', [asal]);
    await setujuiKirim(p);
    const masuk = await d.sampai((k) => k.event === 'berkas' && k.state === 'diterima', 40000);
    harap('unggahan yang terputus dilanjutkan sendiri dan sampai utuh', beku && masuk && sha(fs.readFileSync(masuk.path)) === sha(isi),
      `${Date.now() - beku} ms, ${await p.nilai('$("status").textContent')}`);
    harap('tidak ada galat di halaman berkas', p.catatan.length === 0, p.catatan);
    return { p, folder: path.dirname(masuk.path) };
  };

  const [{ p, folder }] = await Promise.all([unggahan(), hpHilang()]);
  const sebagian = () => fs.readdirSync(folder).filter((n) => n.endsWith('.part'));
  for (let i = 0; i < 100 && sebagian().length; i++) await tunggu(100);
  harap('potongan berkas yang tidak selesai dibuang', sebagian().length === 0, sebagian());
  await p.tutup();
  harap('receive berhenti rapi', await d.berhenti() === 0, d.p.exitCode);

  d = jalankan(program, ['share', '--test-source', '--encoder', 'cpu', '--no-input', '--no-localsend']);
  await d.sampai((k) => k.event === 'ready');
  const kembali = async (nama, alamat, tampil, awalnya = async () => {}, akhirnya = async () => {}) => {
    const lewat = await perantaraBaru();
    const h = await peramban.halaman(`http://127.0.0.1:${lewat.port}/${alamat}#k=${kode()}`, AWAL);
    harap(`${nama} tersambung`, await h.sampai(tampil, 20000), await h.nilai('document.body.innerText.slice(0, 200)'));
    await awalnya(h);
    d.kejadian.length = 0;
    const mulai = Date.now();
    lewat.bekukan();
    const lagi = await d.sampai((k) => k.event === 'client' && k.state === 'connected', 20000);
    harap(`${nama} tersambung lagi sendiri`, lagi && await h.sampai(tampil, 10000), `${Date.now() - mulai} ms`);
    harap(`tidak ada galat di ${nama}`, h.catatan.length === 0, h.catatan);
    await akhirnya(h);
    await h.tutup();
  };

  /* Coretan HP tampil di atas semua jendela laptop: harus sama dengan yang di HP, dan hilang bersamanya. */
  const coretan = () => d.kejadian.filter((k) => k.event === 'gambar').map((k) => k.aksi).join(' ');
  const mencoret = async (h) => {
    await h.nilai(`goresan = [{ warna: '#112233', tebal: 6, titik: [[.1, .1], [.2, .2], [.3, .3]] },
      { warna: '#ff3b30', tebal: 14, titik: [[.5, .5]] }]; kirimCoretan()`);
    harap('coretan dari HP sampai', await d.sampai((k) => k.aksi === 'mulai' && k.tebal === '14'), coretan());

    /* Keyboard luar: spasi di kolom isian tetap spasi, di luar kolom memajukan slide sekali saja. */
    const tombol = async (type, key, lain = {}) => h.kirim('Input.dispatchKeyEvent', { type, key, code: key === ' ' ? 'Space' : key,
      windowsVirtualKeyCode: key === ' ' ? 32 : 39, ...(type === 'keyDown' && key === ' ' ? { text: ' ' } : {}), ...lain });
    await h.nilai(`{ window.maju = 0; $('btn-maju').addEventListener('click', () => { maju++; }); $('menu').hidden = false;
      $('sasaran').value = 'google'; $('sasaran').focus(); $('sasaran').setSelectionRange(6, 6); }`);
    await tombol('keyDown', ' ');
    await tombol('keyUp', ' ');
    harap('spasi di kolom jendela sasaran tidak memajukan slide', await h.nilai('maju === 0 && $("sasaran").value === "google "'),
      await h.nilai('[maju, $("sasaran").value, document.activeElement.id]'));
    await h.nilai('$("sasaran").blur(); $("menu").hidden = true');
    await tombol('keyDown', 'ArrowRight');
    for (let i = 0; i < 5; i++) { await tombol('keyDown', 'ArrowRight', { autoRepeat: true }); await tunggu(100); }
    await tombol('keyUp', 'ArrowRight');
    harap('panah kanan yang ditahan memajukan slide sekali', await h.nilai('maju') === 1, await h.nilai('maju'));
  };
  const coretanIkut = async (h) => {
    await tunggu(6000);
    harap('coretan yang sama tampil lagi sesudah tersambung', coretan() === 'hapus mulai titik titik mulai', coretan());
    d.kejadian.length = 0;
    await h.nilai('document.location = "about:blank"');
    harap('coretan hilang dari layar laptop bila HP-nya pergi', await d.sampai((k) => k.event === 'gambar' && k.aksi === 'hapus', 9000), d.kejadian);
  };
  await kembali('layar iPad', '', 'ready && kabel && kabel.hidup && kabel.frame > 3 && overlay.hidden');

  /* Sambungan hilang tepat saat halaman sedang menjawab tawaran video. Browser tidak pernah
   * menyelesaikan jawaban dari sambungan video yang sudah ditutup, dan pesan sesudahnya tidak
   * boleh ikut menunggu. */
  const tengah = await peramban.halaman(`http://127.0.0.1:${port}/#k=${kode()}`, `${AWAL};
    window.createImageBitmap = undefined;
    { const asli = RTCPeerConnection.prototype.setRemoteDescription;
      window.dijawab = 0;
      RTCPeerConnection.prototype.setRemoteDescription = function (t) {
        const janji = asli.call(this, t);
        if (!window.dijawab++) ws.onclose({ code: 1006 });
        return janji;
      }; }`);
  const gambarnya = 'dijawab > 1 && pc && pc.connectionState === "connected" && overlay.hidden';
  harap('gambar tetap datang walau putus saat tawarannya sedang dijawab', await tengah.sampai(gambarnya, 15000),
    await tengah.nilai('[dijawab, pc && pc.connectionState, $("status") && $("status").textContent, document.body.innerText.slice(0, 80)]'));
  await tengah.tutup();

  await kembali('mode presentasi', 'presentasi.html', 'siap && $("titik").classList.contains("ok")', mencoret, coretanIkut);
  harap('share berhenti rapi', await d.berhenti() === 0, d.p.exitCode);

  if (rapuh) {
    /* Encoder milik GPU sungguhan disisihkan: yang tiruan memakai namanya. */
    const asal = execFileSync('pkg-config', ['--variable=pluginsdir', 'gstreamer-1.0'], { encoding: 'utf8' }).trim();
    const plugin = path.join(rumah, 'plugin'), tanda = path.join(rumah, 'encoder-rusak');
    fs.mkdirSync(plugin);
    for (const n of fs.readdirSync(asal)) if (n.endsWith('.so') && n !== 'libgstnvcodec.so') fs.symlinkSync(path.join(asal, n), path.join(plugin, n));
    fs.symlinkSync(path.resolve(rapuh), path.join(plugin, 'libgstrapuh.so'));
    d = jalankan(program, ['share', '--test-source', '--encoder', 'nvidia', '--no-input', '--no-localsend', '--no-cable'],
      { GST_PLUGIN_SYSTEM_PATH_1_0: plugin, GST_REGISTRY: path.join(rumah, 'registry.bin'), RAPUH: tanda });
    const siap = await d.sampai((k) => k.event === 'ready' || k.event === 'error', 30000);
    harap('encoder tiruan terpakai', siap?.encoder === 'nvidia', siap);
    fs.writeFileSync(tanda, '');
    const h = await peramban.halaman(`http://127.0.0.1:${port}/#k=${kode()}`, AWAL);
    harap('encoder yang tidak bisa dibuka lagi diganti sendiri',
      await h.sampai('pc && pc.connectionState === "connected" && video.videoWidth > 0 && overlay.hidden', 20000),
      [await h.nilai('document.body.innerText.slice(0, 120)'), d.kejadian.slice(-3)]);
    await h.tutup();
  }
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  await peramban.tutup();
  for (const x of jalur) x.tutup();
  await d?.berhenti();
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
