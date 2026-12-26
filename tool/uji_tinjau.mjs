#!/usr/bin/env node
/* Uji peninjauan berkas: yang datang ditahan di tempat terpisah, isinya dilihat di jendela
 * tanpa jaringan, dan baru masuk Unduhan sesudah disimpan pengguna.
 *
 *   dbus-run-session -- node tool/uji_tinjau.mjs PROGRAM
 *
 * SPDX-License-Identifier: MIT
 */
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { bersihkan, izinkan, jalankan, kode, port, portJendela, rumah } from './daemon.mjs';
import { crc, hex, hpJaringan, kirimBerkas, png, rahasia, sidik, u32 } from './hp_tiruan.mjs';
import { bukaPeramban, halamanTerbuka, harap, lulus, pilihBerkas, setujuiKirim, tunggu } from './peramban.mjs';

const program = process.argv[2], linux = process.platform === 'linux';
const sha = (b) => createHash('sha256').update(b).digest('hex');
const karantina = path.join(rumah, 'data', 'tsunagupad', 'karantina');
const isiKarantina = () => (fs.existsSync(karantina) ? fs.readdirSync(karantina) : []);
const alamat = Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address;

/* ---------- berkas contoh ---------- */

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
function zip(isi, sandi = false) {
  const badan = [], pusat = [];
  let letak = 0;
  for (const [nama, data] of Object.entries(isi)) {
    const n = Buffer.from(nama), d = Buffer.from(data);
    const kepala = Buffer.concat([u16(20), u16(0x800 | (sandi ? 1 : 0)), u16(0), u32(0), u32(crc(d)), u32(d.length), u32(d.length), u16(n.length), u16(0)]);
    badan.push(u32(0x04034b50), kepala, n, d);
    pusat.push(Buffer.concat([u32(0x02014b50), u16(20), kepala, u16(0), u16(0), u16(0), u32(0), u32(letak), n]));
    letak += 30 + n.length + d.length;
  }
  const p = Buffer.concat(pusat), n = pusat.length;
  return Buffer.concat([...badan, p, u32(0x06054b50), u32(0), u16(n), u16(n), u32(p.length), u32(letak), u16(0)]);
}
const PDF = Buffer.from(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 44>>stream
BT /F1 24 Tf 40 100 Td (Halo tinjau) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF
`);
const EXE = Buffer.concat([Buffer.from('MZ'), randomBytes(3000)]);
const JAHAT = '<!doctype html><script>top.jahat = parent.jahat = window.jahat = 1</script><img src=x onerror="top.jahat=1">Halo';
const contoh = {
  'foto.png': png(640, 480, [32, 160, 96]),
  'catatan.txt': Buffer.from('Halo dari HP\nbaris kedua <b>bukan tebal</b>\n'),
  'laporan.pdf': PDF,
  'halaman.html': Buffer.from(JAHAT),
  'gambar.svg': Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>top.jahat = 1</script></svg>'),
  'faktur.pdf.exe': EXE,
  'liburan.jpg': EXE,
  'arsip.zip': zip({ 'baca.txt': 'halo', 'folder/pasang.exe': 'MZ' }),
  'polos.zip': zip({ 'satu.txt': 'satu', 'dua/gambar.png': 'png' }),
  'surat.docx': zip({ '[Content_Types].xml': '<x/>', 'word/document.xml': '<x/>', 'word/vbaProject.bin': 'x' }),
  'kunci.zip': zip({ 'rahasia.txt': 'x' }, true),
  'kosong.txt': Buffer.alloc(0),
  /* Pernah menggantung pemeriksanya: tiap komentar melipatduakan waktunya. */
  'komentar.txt': Buffer.from('<!---->'.repeat(585) + 'x'),
  'menyamar.pdf': Buffer.concat([Buffer.from('MZ\0\0%PDF-1.4'), randomBytes(500)]),
  'notepad.txt': Buffer.from('\ufeffHalo dari Notepad é', 'utf16le'),
  'lama.csv': Buffer.from('nama;kota\r\nAndré;Málaga\r\n', 'latin1'),
  'lenyap.txt': Buffer.from('dihapus sebelum sempat diperiksa'),
};
/* Lebih besar dari satu potongan, supaya pemutarnya harus meminta bagian berikutnya. */
const gst = linux && spawnSync('gst-launch-1.0', ['-q', 'videotestsrc', 'num-buffers=240', 'pattern=snow', '!', 'video/x-raw,width=640,height=360,framerate=30/1', '!',
  'x264enc', 'bitrate=6000', 'speed-preset=ultrafast', 'key-int-max=30', '!', 'h264parse', '!', 'mp4mux', '!', 'filesink', `location=${rumah}/film.mp4`], { encoding: 'utf8' });
if (gst && gst.status === 0) contoh['film.mp4'] = fs.readFileSync(path.join(rumah, 'film.mp4'));

/* ClamAV tiruan: keluaran dan kode keluarnya sama dengan yang asli. */
const alat = path.join(rumah, 'alat');
if (linux) {
  fs.mkdirSync(alat);
  fs.writeFileSync(path.join(alat, 'clamscan'), `#!/bin/sh
sleep 0.3; ada=0
while [ -e "${alat}/tahan" ]; do sleep 0.05; done
for f in "$@"; do case "$f" in --*) ;; *) if [ ! -e "$f" ]; then [ $ada = 1 ] || ada=2; elif grep -q RUSAK-TIRUAN "$f"; then exit 1
  elif grep -q EICAR-TIRUAN "$f"; then echo "$f: Win.Test.EICAR_HDB-1 FOUND"; ada=1; fi;; esac; done
exit $ada
`, { mode: 0o755 });
}

let d = null, h = null, peramban = null;
try {
  izinkan(sidik, hex(rahasia));
  const nyala = async (tambahan = {}) => {
    d = jalankan(program, ['receive', '--no-airplay', '--no-cable', '--no-localsend', '--review'], tambahan);
    await d.sampai((k) => k.event === 'ready');
    const hp = await hpJaringan();
    hp.info(false);
    return hp;
  };
  let hp = await nyala(), id = 10;
  const kirim = async (nama, isi) => {
    const awal = d.kejadian.length, pesan = hp.pesan.length, nomor = id++;
    await kirimBerkas(hp, nomor, nama, isi);
    for (let i = 0; i < 200; i++, await tunggu(25)) {
      const k = d.kejadian.slice(awal).find((x) => x.event === 'berkas');
      const j = hp.pesan.slice(pesan).find((m) => m.jenis === 'F' && m.isi[0] >= 5 && m.isi.readUInt32LE(1) === nomor);
      if (k && j) return { k, jawab: j.isi[0] === 5 ? JSON.parse(j.isi.subarray(5).toString()) : j.isi.subarray(5).toString() };
    }
    return {};
  };

  /* ---------- ditahan ---------- */
  const { k: pertama, jawab } = await kirim('foto.png', contoh['foto.png']);
  harap('berkas ditahan, belum disimpan', pertama?.state === 'ditahan' && pertama.nama === 'foto.png' && pertama.dari === 'HP Uji' && pertama.jumlah === '1' && !pertama.path, pertama);
  harap('pengirimnya diberi tahu berkasnya akan ditinjau', jawab?.nama === 'foto.png' && jawab.ditinjau === true, jawab);
  for (const [nama, isi] of Object.entries(contoh)) if (nama !== 'foto.png') await kirim(nama, isi);
  const { k: terbalik } = await kirim('foto\u202egpj.exe', EXE);
  harap('pembalik arah tulisan dibuang dari nama', terbalik?.nama === 'foto_gpj.exe', terbalik);
  const semua = Object.keys(contoh).length + 1;
  harap('jumlah yang menunggu ikut dikabarkan', terbalik?.jumlah === String(semua), terbalik?.jumlah);
  const ada = isiKarantina();
  harap('disimpan dengan nama acak tanpa akhiran', ada.length === 2 * semua && ada.every((n) => /^[0-9a-f]{32}(\.json)?$/.test(n)), ada.slice(0, 4));
  harap('tidak ada yang masuk Unduhan', !fs.existsSync(path.join(rumah, 'unduhan', 'Tsunagu-Pad')) || !linux);
  if (linux) harap('hanya bisa dibaca pemiliknya', (fs.statSync(karantina).mode & 0o777) === 0o700
    && ada.every((n) => (fs.statSync(path.join(karantina, n)).mode & 0o777) === 0o600));

  /* ---------- jendela ---------- */
  fs.unlinkSync(path.join(karantina, ada.find((n) => !n.includes('.') && fs.readFileSync(path.join(karantina, n)).equals(contoh['lenyap.txt']))));
  d.panel('Tinjau');
  h = await halamanTerbuka(portJendela, '/tinjau.html');
  harap('jendelanya terbuka', Boolean(h));
  harap('semua berkas terdaftar dan diperiksa', await h.sampai(`berkas.length === ${semua} && berkas.every((b) => b.hasil)`, 30000), await h.nilai('berkas.map((b) => [b.nama, !!b.hasil])'));
  harap('karcisnya tidak tertinggal di alamat', await h.nilai('location.href.endsWith("/tinjau.html")'));
  const pilih = (nama) => h.nilai(`pilih(berkas.find((b) => b.nama === ${JSON.stringify(nama)})); true`);
  const tanda = async (nama) => { await pilih(nama); await tunggu(60); return h.nilai(`[pilihan.hasil.kelas, pilihan.hasil.jenis, pilihan.hasil.tanda.map((t) => t.kode).join(), document.querySelectorAll('#tanda .bahaya').length, $('simpan').textContent]`); };

  await pilih('foto.png');
  harap('gambar tampil', await h.sampai(`document.querySelector('#pratinjau img')?.naturalWidth === 640`), await h.nilai('$("pratinjau").innerHTML'));
  await pilih('catatan.txt');
  harap('teks tampil apa adanya', await h.sampai(`document.querySelector('#pratinjau pre')?.textContent.includes('<b>bukan tebal</b>')`));
  await pilih('laporan.pdf');
  harap('PDF tampil', await h.sampai(`document.querySelector('#pratinjau iframe')?.src.startsWith('blob:')`));
  await tunggu(1200);
  const pdf = (await fetch(`http://127.0.0.1:${portJendela}/json`).then((r) => r.json())).map((t) => t.url).filter((u) => /^blob:|mhjfbmdgcfjbbpaeojofohoefgiehjai/.test(u));
  harap('PDF dibuka penampil bawaan peramban', pdf.length > 0 && !h.catatan.some((x) => /frame|object|blocked/i.test(x)), [pdf, h.catatan]);
  await pilih('halaman.html');
  harap('HTML hanya tampil sebagai teks', await h.sampai(`document.querySelector('#pratinjau pre')?.textContent.includes('onerror')`));
  await pilih('gambar.svg');
  await h.sampai(`document.querySelector('#pratinjau pre')?.textContent.includes('<svg')`);
  harap('skrip di dalamnya tidak pernah jalan', await h.nilai('window.jahat === undefined'));
  if (contoh['film.mp4']) {
    await pilih('film.mp4');
    harap(`video diputar (${Math.round(contoh['film.mp4'].length / 1e5) / 10} MB)`, await h.sampai(`document.querySelector('#pratinjau video')?.readyState >= 2 && Math.abs(document.querySelector('#pratinjau video').duration - 8) < .2`));
    harap('dan bisa dilompati sampai ujung', await h.nilai(`(async () => { const v = document.querySelector('#pratinjau video'); v.muted = true;
      v.currentTime = 7; await new Promise((ok) => { v.onseeked = ok; setTimeout(ok, 8000); }); await v.play(); await new Promise((ok) => { v.onended = ok; setTimeout(ok, 8000); }); return v.ended; })()`));
  }
  await pilih('polos.zip');
  harap('isi arsip terlihat tanpa dibuka', await h.sampai(`[...document.querySelectorAll('#pratinjau ol li')].map((x) => x.firstChild.data).join() === 'satu.txt,dua/gambar.png'`), await h.nilai('$("pratinjau").innerText'));

  /* ---------- tanda bahaya ---------- */
  for (const [nama, harapan] of [['faktur.pdf.exe', 'program,windows,samar,1'], ['liburan.jpg', 'program,windows,samar,1'], ['foto_gpj.exe', 'program,windows,program,1'],
    ['arsip.zip', 'arsip,zip,arsip-program,1'], ['surat.docx', 'dokumen,docx,makro,1'], ['halaman.html', 'teks,html,web,0'], ['gambar.svg', 'teks,svg,web,0'],
    ['polos.zip', 'arsip,zip,,0'], ['foto.png', 'gambar,png,,0'], ['laporan.pdf', 'pdf,pdf,,0'], ['kosong.txt', 'lain,kosong,,0'],
    ['komentar.txt', 'teks,teks,,0'], ['menyamar.pdf', 'program,windows,samar,1'], ['notepad.txt', 'teks,teks,,0'], ['lama.csv', 'teks,teks,,0'], ['lenyap.txt', 'lain,,gagal,1']]) {
    const t = await tanda(nama);
    harap(`tanda ${nama}`, t.slice(0, 4).join() === harapan && /anyway|Tetap/.test(t[4]) === harapan.endsWith('1'), t);
  }
  await pilih('notepad.txt');
  harap('teks UTF-16 terbaca', await h.sampai(`document.querySelector('#pratinjau pre')?.textContent === 'Halo dari Notepad é'`), await h.nilai('$("pratinjau").innerText'));
  await pilih('lama.csv');
  harap('teks lama dari Windows terbaca', await h.sampai(`document.querySelector('#pratinjau pre')?.textContent.includes('André;Málaga')`), await h.nilai('$("pratinjau").innerText'));
  harap('arsip bersandi dikenali', (await tanda('kunci.zip'))[2] === 'arsip-sandi', await tanda('kunci.zip'));

  /* ---------- terkurung ---------- */
  const luar = http.createServer((q, j) => { luar.kena = q.url; j.end('x'); }).listen(0);
  await new Promise((ok) => { luar.once('listening', ok); });
  const pintu = luar.address().port;
  harap('halamannya tidak bisa menghubungi alamat lain', await h.nilai(`(async () => { for (const u of ['http://${alamat}:${pintu}/a', 'http://127.0.0.1:${pintu}/b']) {
    await fetch(u, { mode: 'no-cors' }).catch(() => {}); const i = new Image(); i.src = u; await new Promise((ok) => { i.onerror = i.onload = ok; setTimeout(ok, 1500); }); } return true; })()`) && !luar.kena, luar.kena);
  luar.close();
  const [satu, kunciIsi, kunci] = await h.nilai('[berkas[0].id, kunciIsi, kunci]');
  const ambil = (url, kepala = {}) => fetch(url, { headers: { Range: 'bytes=0-3', ...kepala } }).then(async (r) => ({ kode: r.status, isi: await r.text(), csp: r.headers.get('content-security-policy'), jenis: r.headers.get('content-type') }));
  const benar = await ambil(`http://127.0.0.1:${port}/tinjau/${satu}?k=${kunciIsi}&t=html`);
  harap('isinya dikirim sebagai byte biasa, terkurung', benar.kode === 206 && benar.jenis === 'application/octet-stream' && /sandbox/.test(benar.csp), benar);
  harap('tanpa kunci ditolak', (await ambil(`http://127.0.0.1:${port}/tinjau/${satu}`)).kode === 404 && (await ambil(`http://127.0.0.1:${port}/tinjau/${satu}?k=${kunci}`)).kode === 404);
  harap('dari jaringan ditolak walau kuncinya benar', (await ambil(`http://${alamat}:${port}/tinjau/${satu}?k=${kunciIsi}`)).kode === 404);
  harap('jalur lain tidak bisa dibaca', (await ambil(`http://127.0.0.1:${port}/tinjau/${satu}.json?k=${kunciIsi}`)).kode === 404
    && [400, 403, 404].includes((await ambil(`http://127.0.0.1:${port}/tinjau/..%2F..%2Ftsunagupad%2Ftoken?k=${kunciIsi}`)).kode));
  harap('tanpa Range tidak dilayani', (await fetch(`http://127.0.0.1:${port}/tinjau/${satu}?k=${kunciIsi}`)).status === 416);
  const ketuk = (host, kode) => new Promise((ok) => { const w = new WebSocket(`ws://${host}:${port}/tahanan?${kode}`); w.onclose = (e) => ok(e.code); w.onmessage = () => { ok('masuk'); w.close(); }; w.onerror = () => {}; });
  harap('perintah hanya dari jendelanya sendiri', await ketuk('127.0.0.1', '0'.repeat(32)) === 4003 && await ketuk(alamat, kunci) === 4003);

  /* ---------- menyimpan dan membuang ---------- */
  const klik = (tombol) => h.nilai(`$('${tombol}').click(); true`);
  const kejadian = (state, nama) => d.sampai((k) => k.event === 'berkas' && k.state === state && k.nama === nama, 8000);
  await pilih('foto.png');
  await klik('simpan');
  const foto = await kejadian('disimpan', 'foto.png');
  harap('disimpan utuh di Unduhan', foto && sha(fs.readFileSync(foto.path)) === sha(contoh['foto.png']) && path.basename(path.dirname(foto.path)) === 'Tsunagu-Pad' && foto.jumlah === String(semua - 1), foto);
  if (linux) harap('tidak bisa dijalankan', (fs.statSync(foto.path).mode & 0o111) === 0);
  harap('berkas berikutnya terpilih sendiri', await h.sampai(`berkas.length === ${semua - 1} && pilihan && pilihan.nama !== 'foto.png'`));
  await pilih('faktur.pdf.exe');
  await klik('simpan');
  await tunggu(400);
  harap('program tidak tersimpan dengan satu klik', await h.nilai(`pilihan.nama === 'faktur.pdf.exe' && $('simpan').classList.contains('awas')`) && !d.kejadian.some((k) => k.state === 'disimpan' && k.nama === 'faktur.pdf.exe'));
  await klik('simpan');
  harap('tersimpan sesudah ditegaskan', await kejadian('disimpan', 'faktur.pdf.exe'));
  await pilih('liburan.jpg');
  await klik('buang');
  await tunggu(200);
  const sebelum = isiKarantina().length;
  await klik('buang');
  harap('dibuang sesudah ditegaskan', await kejadian('dibuang', 'liburan.jpg') && isiKarantina().length === sebelum - 2, isiKarantina().length);
  /* Berkas yang hilang saat akan disimpan, mis. dihapus antivirus: hitungan di panel ikut turun,
   * kalau tidak peninjauannya tidak pernah bisa dimatikan. */
  await pilih('kosong.txt');
  const sisaSebelum = await h.nilai('berkas.length');
  fs.unlinkSync(path.join(karantina, await h.nilai('pilihan.id')));
  await klik('simpan');
  const hilang = await kejadian('menunggu', 'kosong.txt');
  harap('berkas yang hilang tidak lagi dihitung menunggu', hilang?.jumlah === String(sisaSebelum - 1) && await h.sampai(`berkas.length === ${sisaSebelum - 1}`), hilang);
  await klik('simpan-semua');
  const sisa = ['foto_gpj.exe', 'arsip.zip', 'surat.docx', 'menyamar.pdf', 'lenyap.txt'];
  harap('simpan semua melewatkan yang berbahaya', await h.sampai(`berkas.map((b) => b.nama).sort().join() === '${[...sisa].sort().join()}'`), await h.nilai('berkas.map((b) => b.nama)'));
  harap('tidak ada galat di halaman', h.catatan.filter((x) => !/Refused|violates|ERR_|Failed to load/.test(x)).length === 0, h.catatan);
  await h.tutup();
  /* Browser yang lama masih menutup; di Windows sampai dua detik. */
  h = null;
  for (let i = 0; i < 20 && !h; i++) {
    d.panel('Tinjau');
    h = await halamanTerbuka(portJendela, '/tinjau.html', 1000);
  }
  await tunggu(2600);
  harap('ditutup lalu seketika dibuka lagi: tetap tampil', await h?.nilai('berkas.length').catch(() => 0) === sisa.length);
  await h?.tutup();
  h = null;

  /* ---------- menyala ulang, dengan pemindai virus ---------- */
  harap('berhenti rapi', await d.berhenti() === 0, d.p.exitCode);
  hp = await nyala(linux ? { PATH: `${alat}:${process.env.PATH}` } : {});
  /* lenyap.txt tinggal catatannya, jadi tidak ikut dihitung lagi. */
  harap('yang belum ditinjau tidak hilang', (await d.sampai((k) => k.event === 'berkas' && k.state === 'menunggu'))?.jumlah === String(sisa.length - 1), d.kejadian.slice(-2));
  if (linux) {
    const { k: virus } = await kirim('gratis.txt', Buffer.from('EICAR-TIRUAN'));
    d.panel('Tinjau');
    h = await halamanTerbuka(portJendela, '/tinjau.html');
    await h.sampai(`berkas.some((b) => b.nama === 'gratis.txt' && b.hasil)`);
    await pilih('gratis.txt');
    harap('virus yang ditemukan ClamAV ditampilkan', await h.sampai(`document.querySelector('#tanda .bahaya')?.textContent.includes('Win.Test.EICAR_HDB-1')`), await h.nilai('[pilihan?.pindai, $("tanda").innerText]'));
    harap('berkasnya tidak bisa disimpan', await h.nilai(`$('simpan').disabled`));
    await h.nilai(`kirim({ t: 'simpan', id: pilihan.id }); true`);
    await tunggu(500);
    harap('juga bila halamannya memaksa', virus && !d.kejadian.some((k) => k.state === 'disimpan'));
    harap('yang lain dinyatakan bersih', await h.sampai(`berkas.filter((b) => b.pindai === 'bersih').length === ${sisa.length - 1}`), await h.nilai('berkas.map((b) => [b.nama, b.pindai])'));
    await klik('buang-semua');
    await klik('buang-semua');
    harap('semua bisa dibuang sekaligus', await h.sampai(`berkas.length === 0 && !$('habis').hidden`) && isiKarantina().length === 0, isiKarantina());
    await h.tutup();
    h = null;
    await tunggu(500);
    await kirim('lagi.txt', Buffer.from('lagi'));
    d.panel('Tinjau');
    h = await halamanTerbuka(portJendela, '/tinjau.html');
    harap('jendelanya bisa dibuka lagi', await h?.sampai(`berkas.length === 1 && berkas[0].nama === 'lagi.txt'`));

    /* Pemindaian berjalan sekali untuk banyak berkas; yang datang di tengahnya menunggu giliran. */
    await h.sampai(`berkas[0]?.pindai === 'bersih'`);
    const hasilPindai = (nama) => h.nilai(`berkas.find((b) => b.nama === '${nama}')?.pindai`);
    fs.writeFileSync(path.join(alat, 'tahan'), '');
    await kirim('satu.txt', Buffer.from('satu'));
    await kirim('dua.txt', Buffer.from('dua'));
    await h.sampai(`berkas.length === 3 && berkas.every((b) => b.hasil)`);
    harap('yang menunggu giliran dipindai tidak disebut tanpa ClamAV', await hasilPindai('dua.txt') === 'jalan', await hasilPindai('dua.txt'));
    await h.nilai(`kirim({ t: 'simpan', id: berkas.find((b) => b.nama === 'dua.txt').id }); true`);
    await tunggu(300);
    harap('dan belum bisa disimpan', !d.kejadian.some((k) => k.state === 'disimpan'));
    await h.nilai(`kirim({ t: 'buang', id: berkas.find((b) => b.nama === 'satu.txt').id }); true`);
    await kejadian('dibuang', 'satu.txt');
    fs.unlinkSync(path.join(alat, 'tahan'));
    harap('membuang satu berkas tidak menggagalkan pemindaian yang lain', await h.sampai(`berkas.find((b) => b.nama === 'dua.txt').pindai === 'bersih'`, 5000), await hasilPindai('dua.txt'));
    await kirim('aneh.txt', Buffer.from('RUSAK-TIRUAN'));
    harap('hasil pemindai yang tidak jelas tidak disebut bersih', await h.sampai(`berkas.find((b) => b.nama === 'aneh.txt')?.pindai === 'gagal'`, 5000), await hasilPindai('aneh.txt'));
  }

  /* ---------- pengirim tanpa aplikasi ---------- */
  peramban = await bukaPeramban();
  const p = await peramban.halaman(`http://127.0.0.1:${port}/#k=${kode()}`, `localStorage.setItem('tsunagupad.perangkat', '${Buffer.from(rahasia).toString('base64')}')`);
  await p.sampai('siap');
  const titipan = path.join(rumah, 'titipan.txt');
  fs.writeFileSync(titipan, 'titip');
  await pilihBerkas(p, '#pilih', [titipan]);
  await setujuiKirim(p);
  harap('pengirimnya membaca bahwa berkasnya menunggu ditinjau', await p.sampai(`document.querySelector('#daftar .berkas-ket')?.textContent === 'Sent, waiting for review'`, 8000), await p.nilai(`$('daftar').innerText`));
  harap('berhenti rapi lagi', await d.berhenti() === 0, d.p.exitCode);
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  await peramban?.tutup();
  await d?.berhenti();
  await bersihkan();
}
process.exit(lulus() ? 0 : 1);
