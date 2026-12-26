#!/usr/bin/env node
/* Uji berkas: LocalSend dua arah, dan program yang tetap jalan walau disk atau layanan
 * desktop macet (gambar layar lewat di thread yang sama, jadi tidak boleh ikut menunggu).
 *
 *   node tool/uji_berkas.mjs PROGRAM
 *
 * Di Linux jalankan di dalam dbus-run-session. Disk yang lambat dan layanan yang tidak
 * pernah menjawab hanya ditiru di Linux. SPDX-License-Identifier: MIT
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { bersihkan, izinkan, jalankan, rumah } from './daemon.mjs';
import { hex, hpJaringan, kirimBerkas, kirimSebagian, rahasia, sidik, terimaBerkas } from './hp_tiruan.mjs';
import { harap, lulus, portBebas, tunggu } from './peramban.mjs';

const program = process.argv[2], linux = process.platform === 'linux', sini = path.dirname(fileURLToPath(import.meta.url));
const TERIMA = ['receive', '--no-airplay', '--no-cable', '--no-window'];
const LAMBAT = 1000;                        // ms untuk setiap baca atau tulis berkas
const sha = (b) => createHash('sha256').update(b).digest('hex');
const setelanDisk = path.join(rumah, 'disk_lambat');
const disk = (ms) => fs.writeFileSync(setelanDisk, String(ms));
const buat = (nama, isi) => { const p = path.join(rumah, nama); fs.writeFileSync(p, isi); return p; };
let unduhan = path.join(rumah, 'unduhan', 'Tsunagu-Pad');     // di Windows: folder Unduhan yang sesungguhnya
const potongan = () => (fs.existsSync(unduhan) ? fs.readdirSync(unduhan).filter((n) => n.endsWith('.part')) : []);
const sampai = async (cek, ms) => { for (const batas = Date.now() + ms; !cek() && Date.now() < batas;) await tunggu(50); return cek(); };

/* Permintaan uji tidak boleh sampai ke Tsunagu-Pad atau LocalSend yang sedang dipakai. */
const portKosong = await new Promise((ok) => {
  const s = net.createServer().once('error', () => ok(false)).listen(53317, () => s.close(() => ok(true)));
});
if (!portKosong) {
  console.error('Port 53317 sedang dipakai. Tutup dulu Tsunagu-Pad dan LocalSend.');
  process.exit(2);
}

/* Sambungan putus selagi halaman masih membaca berkasnya: kiriman yang lama tidak boleh ikut mengisi
 * kiriman ulangnya. Pembacaan yang lambat ditiru, karena di peramban waktunya tidak bisa diatur. */
async function unggahUlang() {
  const kotak = vm.createContext({ TextEncoder, TextDecoder, Uint8Array, DataView, Blob, document: { documentElement: { lang: 'id' } } });
  vm.runInContext(`${fs.readFileSync(path.join(sini, '..', 'web', 'berkas.js'), 'utf8')}\nthis.T = TsunaguBerkas;`, kotak);
  const isi = randomBytes(1500000), sampaiDi = { 1: [], 2: [] }, habis = [];
  const terima = (id) => {
    const b = Buffer.alloc(13);
    b[0] = 4;
    b.writeUInt32LE(id, 1);
    b.writeUInt32LE(sampaiDi[id].reduce((n, x) => n + x.length, 0), 5);
    berkas.pesan(new Uint8Array(b));
  };
  const berkas = new kotak.T.Berkas((p) => {
    const id = Buffer.from(p).readUInt32LE(2);
    if (p[1] === 2) { sampaiDi[id].push(Buffer.from(p.subarray(6))); setImmediate(terima, id); }
    if (p[1] === 3) habis.push(id);
  }, () => {});
  berkas.tambah([{ name: 'a.bin', size: isi.length, slice: (a, b) => ({
    arrayBuffer: () => tunggu(100).then(() => new Uint8Array(isi.subarray(a, b)).buffer) }) }]);
  berkas.tersambung();
  terima(1);
  await tunggu(30);
  berkas.putus();
  berkas.tersambung();
  terima(2);
  await tunggu(800);
  harap('berkas yang dikirim ulang tidak tercampur kiriman yang terputus', habis.join() === '2' && Buffer.concat(sampaiDi[2]).equals(isi),
    [habis, sampaiDi[1].length, sampaiDi[2].length, Buffer.concat(sampaiDi[2]).length]);
}

let d = null, bisu = null, perangkat = null;
try {
  await unggahUlang();
  let tambahan = {};
  if (linux) {
    const so = path.join(rumah, 'disk_lambat.so');
    const cc = spawnSync('cc', ['-O1', '-shared', '-fPIC', '-o', so, path.join(sini, 'disk_lambat.c'), '-ldl'], { encoding: 'utf8' });
    if (cc.status !== 0) throw new Error(`disk_lambat.c: ${cc.stderr ?? cc.error}`);
    disk(LAMBAT);
    tambahan = { LD_PRELOAD: so, DISK_LAMBAT: setelanDisk };
    bisu = spawn('python3', [path.join(sini, 'layanan_diam.py'), 'org.gtk.vfs.Daemon', 'org.gtk.vfs.Metadata'], { stdio: ['ignore', 'pipe', 'inherit'] });
    await Promise.race([new Promise((ok) => { bisu.stdout.once('data', ok); }), tunggu(10000)]);
  }

  /* Sertifikat untuk iPad tiruan, dibuat oleh program yang sama untuk rumah yang lain. */
  const lain = path.join(rumah, 'lain');
  d = jalankan(program, TERIMA, { XDG_CONFIG_HOME: lain, LOCALAPPDATA: lain });
  await d.sampai((k) => k.event === 'ready');
  harap('receive berhenti rapi', await d.berhenti() === 0, d.p.exitCode);
  const pem = fs.readFileSync(path.join(lain, 'tsunagupad', 'localsend.pem'), 'utf8');
  const jari = createHash('sha256').update(new X509Certificate(pem).raw).digest('hex');

  /* iPad tiruan: penerima LocalSend. */
  const sampaiSini = [];
  const portPerangkat = await portBebas();
  perangkat = https.createServer({ key: pem, cert: pem, requestCert: true, rejectUnauthorized: false }, (q, j) => {
    const bagian = [];
    q.on('data', (b) => bagian.push(b)).on('end', () => {
      const u = new URL(q.url, 'https://x'), isi = Buffer.concat(bagian);
      sampaiSini.push({ jalur: path.posix.basename(u.pathname), isi, token: u.searchParams.get('token') });
      j.end(u.pathname.endsWith('prepare-upload') ? JSON.stringify({ sessionId: 's1', files: { 0: 'token0' } }) : '');
    });
  }).listen(portPerangkat);
  const saya = (fingerprint) => ({
    alias: 'iPad Uji', version: '2.1', deviceModel: 'iPad', deviceType: 'mobile', fingerprint, port: portPerangkat, protocol: 'https', download: false });

  /* Permintaan ke laptop; tubuh boleh lebih pendek dari ukuran untuk kiriman yang ditinggalkan. */
  const buka = (jalur, tubuh, ukuran = tubuh.length) => {
    const r = https.request({ host: '127.0.0.1', port: 53317, path: `/api/localsend/v2/${jalur}`, method: 'POST', key: pem, cert: pem,
      rejectUnauthorized: false, headers: { 'Content-Length': ukuran } });
    r.jawaban = new Promise((ok) => {
      r.on('error', (e) => ok({ kode: 0, isi: e.message })).on('response', (j) => {
        const bagian = [];
        j.on('data', (b) => bagian.push(b)).on('end', () => ok({ kode: j.statusCode, isi: Buffer.concat(bagian).toString(), sambungan: j.headers.connection }));
      });
    });
    if (ukuran === tubuh.length) r.end(tubuh); else r.write(tubuh);
    return r;
  };
  const minta = (...isi) => buka(...isi).jawaban;
  const tawaran = (berkas) => ['prepare-upload', Buffer.from(JSON.stringify({ info: saya(jari),
    files: Object.fromEntries(berkas.map((b, i) => [`f${i}`, { id: `f${i}`, fileName: b.nama, size: b.isi.length, fileType: 'image/jpeg', sha256: b.sha }])) }))];
  const tawarkan = (berkas) => minta(...tawaran(berkas));
  const alamat = (sesi, i = 0) => `upload?sessionId=${sesi.sessionId}&fileId=f${i}&token=${sesi.files[`f${i}`]}`;
  const masuk = (nama) => d.sampai((k) => k.event === 'berkas' && k.state === 'diterima' && k.nama === nama, 30000);
  const utuh = (k, isi) => Boolean(k) && sha(fs.readFileSync(k.path)) === sha(isi);

  izinkan(sidik, hex(rahasia));
  d = jalankan(program, TERIMA, tambahan);
  harap('siap walau layanan desktop tidak menjawab', await d.sampai((k) => k.event === 'ready', 10000), d.kejadian.slice(-3));

  /* Bisa dikirim siapa pun di jaringan sebelum ada izin; lihat src/json.c. */
  const dalam = await Promise.all([minta('register', Buffer.from('['.repeat(1 << 20))), minta('prepare-upload', Buffer.from('{"info":'.repeat(100000)))]);
  harap('kurung bersarang sejuta tingkat ditolak tanpa mematikan program', dalam.every((x) => x.kode === 400), dalam);

  /* ---------- tawaran LocalSend ---------- */
  const foto = { nama: 'foto.jpg', isi: randomBytes(20000) };
  foto.sha = sha(foto.isi);
  let tawar = tawarkan([foto]), tanya = await d.sampai((k) => k.event === 'kiriman');
  harap('perangkat LocalSend baru ditanyakan dulu', tanya?.dari === 'iPad Uji' && tanya.isi.includes('foto.jpg'), tanya);
  d.panel('JawabKiriman', tanya.id, false);
  harap('yang ditolak dijawab 403', (await tawar).kode === 403, await tawar);
  d.kejadian.length = 0;
  const urung = buka(...tawaran([foto]));
  tanya = await d.sampai((k) => k.event === 'kiriman');
  urung.destroy();
  harap('pertanyaannya ditutup saat pengirimnya batal', await d.sampai((k) => k.event === 'tanya' && k.state === 'selesai' && k.id === tanya?.id, 5000), d.kejadian);
  d.kejadian.length = 0;
  tawar = tawarkan([foto]);
  tanya = await d.sampai((k) => k.event === 'kiriman');
  d.panel('JawabKiriman', tanya.id, true);
  let sesi = JSON.parse((await tawar).isi);
  const salah = await minta(alamat({ ...sesi, files: { f0: '0'.repeat(32) } }), foto.isi);
  harap('token yang salah ditolak', salah.kode === 403, salah);

  /* ---------- tiga jalur sekaligus, disk tersendat ---------- */
  const hp = await hpJaringan();
  hp.info(false);
  let akhir = Date.now(), diam = 0, detak = true;
  const asli = hp.masuk;
  hp.masuk = (x) => { diam = Math.max(diam, Date.now() - akhir); akhir = Date.now(); asli(x); };
  (async () => { while (detak) { hp.kirim('', JSON.stringify({ type: 'ping', t: Date.now() })); await tunggu(50); } })();
  const dariHp = randomBytes(130000), keHp = randomBytes(130000);
  const diterimaHp = terimaBerkas(hp);
  d.panel('KirimBerkas', buat('lambat-keluar.bin', keHp));
  const mulai = Date.now();
  const [, unggah, sampaiHp] = await Promise.race([
    Promise.all([kirimBerkas(hp, 5, 'dari hp.bin', dariHp), minta(alamat(sesi), foto.isi), diterimaHp, masuk('foto.jpg'), masuk('dari hp.bin')]),
    tunggu(40000).then(() => [])]);
  const lama = Date.now() - mulai;
  const fotoMasuk = await masuk('foto.jpg');
  harap('foto dari LocalSend sampai utuh', unggah?.kode === 200 && utuh(fotoMasuk, foto.isi), unggah);
  unduhan = path.dirname(fotoMasuk.path);
  harap('berkas dari HP sampai utuh', utuh(await masuk('dari hp.bin'), dariHp), d.kejadian.slice(-3));
  harap('berkas dari laptop sampai utuh di HP', sampaiHp && sha(sampaiHp.isi) === sha(keHp), sampaiHp?.nama);
  harap('lamanya hanya sebanyak disknya tertahan', lama < 15 * LAMBAT && (!linux || lama > 2 * LAMBAT), `${lama} ms`);
  diam = Math.max(diam, Date.now() - akhir);
  harap('program tidak ikut menunggu disk', diam < 0.8 * LAMBAT, `berhenti ${diam} ms`);

  /* ---------- kiriman yang rusak, terlalu cepat, dan ditinggalkan ---------- */
  d.kejadian.length = 0;
  const rusak = { nama: 'rusak.jpg', isi: randomBytes(9000), sha: '0'.repeat(64) };
  const besar = { nama: 'besar.bin', isi: { length: 200e6 } };
  const kosong = { nama: 'kosong.txt', isi: Buffer.alloc(0) };
  const j = await tawarkan([rusak, besar, kosong]);
  harap('perangkat yang sudah diterima tidak ditanya lagi', j.kode === 200 && !d.kejadian.some((k) => k.event === 'kiriman'), j);
  sesi = JSON.parse(j.isi);
  const memori = () => (linux ? Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${d.p.pid}/status`, 'utf8'))[1]) / 1024 : 0);
  const sebelum = memori();
  const deras = buka(alamat(sesi, 1), randomBytes(60e6), 200e6);
  const [r1, r2] = await Promise.all([minta(alamat(sesi, 0), rusak.isi), minta(alamat(sesi, 2), kosong.isi), tunggu(2500)]);
  harap('isi yang rusak di jalan ditolak dan tidak disimpan', r1.kode === 422 && !fs.existsSync(path.join(unduhan, 'rusak.jpg')), r1);
  harap('berkas kosong tersimpan', r2.kode === 200 && utuh(await masuk('kosong.txt'), kosong.isi), r2);
  harap('pengirim yang lebih cepat dari disk ditahan', memori() - sebelum < 25, `memori bertambah ${(memori() - sebelum).toFixed(0)} MB`);
  harap('potongan ditulis selagi diterima', potongan().length === 1, potongan());
  deras.destroy();
  disk(0);
  harap('potongan dari kiriman yang ditinggalkan dibuang', await sampai(() => !potongan().length, 5000), potongan());

  const catatan = await minta('prepare-upload', Buffer.from(JSON.stringify({ info: saya(jari),
    files: { t: { id: 't', fileName: 'x.txt', size: 4, fileType: 'text/plain', preview: 'halo' } } })));
  harap('pesan teks diterima, dan sambungan yang ditutup sesudahnya diberitahukan', catatan.kode === 204 && catatan.sambungan === 'close', catatan);

  /* Antivirus di Windows bisa masih membuka berkas yang baru ditulis, dan selama itu namanya
   * tidak bisa diganti. */
  if (!linux) {
    const dibuka = { nama: 'dibuka.jpg', isi: randomBytes(50000) };
    sesi = JSON.parse((await tawarkan([dibuka])).isi);
    const r = buka(alamat(sesi), dibuka.isi.subarray(0, 20000), dibuka.isi.length);
    await sampai(() => potongan().length === 1, 5000);
    const lainnya = spawn('powershell', ['-NoProfile', '-Command',
      `$f = [IO.File]::Open('${path.join(unduhan, potongan()[0])}', 'Open', 'Read', 'ReadWrite'); 'dibuka'; Start-Sleep -Milliseconds 800; $f.Close()`],
    { stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise((ok) => { lainnya.stdout.once('data', ok); lainnya.once('exit', ok); });
    const t = Date.now();
    r.end(dibuka.isi.subarray(20000));
    const k = await r.jawaban, ms = Date.now() - t;
    harap('berkas yang masih dibuka program lain tetap tersimpan', k.kode === 200 && ms > 300 && utuh(await masuk('dibuka.jpg'), dibuka.isi), `${k.kode} sesudah ${ms} ms ${k.isi}`);
  }

  /* ---------- banyak berkas sekaligus, namanya sama semua ---------- */
  disk(20);
  const album = Array.from({ length: 60 }, () => ({ nama: 'IMG_0001.jpg', isi: randomBytes(30000) }));
  sesi = JSON.parse((await tawarkan(album)).isi);
  const kodeAlbum = await Promise.all(album.map((b, i) => minta(alamat(sesi, i), b.isi)));
  const tersimpan = new Set(fs.readdirSync(unduhan).filter((n) => n.startsWith('IMG_0001')).map((n) => sha(fs.readFileSync(path.join(unduhan, n)))));
  harap('60 foto bernama sama tersimpan semua', kodeAlbum.every((k) => k.kode === 200) && album.every((b) => tersimpan.has(sha(b.isi))),
    `${tersimpan.size} tersimpan, gagal: ${JSON.stringify(kodeAlbum.filter((k) => k.kode !== 200).map((k) => `${k.kode} ${k.isi}`).slice(0, 3))}`);

  disk(0);

  /* ---------- ke perangkat LocalSend ---------- */
  detak = false;
  hp.tutup();
  await d.sampai((k) => k.event === 'hp' && k.state === 'putus', 5000);
  await minta('register', Buffer.from(JSON.stringify(saya(jari))));
  /* Sidik yang sama diakui perangkat tanpa enkripsi: tidak terbukti, jadi berkasnya tidak boleh ke sana. */
  let kePalsu = 0;
  const palsu = http.createServer((q, j) => { kePalsu++; q.resume(); j.end('{"sessionId":"p","files":{"0":"p"}}'); });
  await new Promise((ok) => { palsu.listen(0, ok); });
  await minta('register', Buffer.from(JSON.stringify({ ...saya(jari), port: palsu.address().port, protocol: 'http' })));
  sampaiSini.length = 0;
  const kiriman = randomBytes(130000);
  d.panel('KirimBerkas', buat('ke ipad é.bin', kiriman));
  harap('terkirim ke perangkat LocalSend', await d.sampai((k) => k.event === 'berkas' && k.state === 'terkirim' && k.nama === 'ke ipad é.bin'), d.kejadian.slice(-3));
  const [t, u] = ['prepare-upload', 'upload'].map((n) => sampaiSini.find((x) => x.jalur === n));
  harap('namanya benar dan isinya utuh', t && JSON.parse(t.isi).files[0].fileName === 'ke ipad é.bin' && u?.token === 'token0' && sha(u.isi) === sha(kiriman),
    sampaiSini.map((x) => [x.jalur, x.isi.length]));
  palsu.close();
  harap('perangkat palsu tanpa enkripsi tidak dikirimi apa pun', kePalsu === 0, kePalsu);

  /* Satu-satunya yang terlihat bisa saja milik orang lain di Wi-Fi yang sama. */
  d.panel('LupakanSemua');
  await d.sampai((k) => k.event === 'izin' && k.state === 'forgotten', 5000);
  izinkan(sidik, hex(rahasia));
  const rahasiaku = buat('rahasia.txt', 'isi');
  const kirimBaru = async (jawab) => {
    d.kejadian.length = sampaiSini.length = 0;
    d.panel('KirimBerkas', rahasiaku);
    d.panel('KirimBerkas', rahasiaku);
    const x = await d.sampai((k) => k.event === 'tujuan');
    const sebelum = sampaiSini.length;
    if (x) d.panel('JawabKiriman', x.id, jawab);
    const akhirnya = await d.sampai((k) => k.event === 'berkas' && ['gagal', 'terkirim'].includes(k.state));
    return [x?.ke, x?.isi, sebelum, akhirnya?.state, akhirnya?.message, sampaiSini.length > 0];
  };
  const ditolak = await kirimBaru(false), disetujui = await kirimBaru(true);
  harap('perangkat yang belum dikenal ditanyakan dulu sebelum dikirimi',
    ditolak.join('|') === 'iPad Uji|rahasia.txt dan 1 lainnya|0|gagal|Dibatalkan|false', ditolak);
  harap('sesudah disetujui berkasnya terkirim', disetujui.join('|') === 'iPad Uji|rahasia.txt dan 1 lainnya|0|terkirim||true', disetujui);

  /* ---------- berhenti di tengah kiriman ---------- */
  disk(500);
  const lagi = await hpJaringan();
  lagi.info(false);
  await kirimSebagian(lagi, 6, 'separuh.bin', randomBytes(60000));
  harap('kiriman terakhir sudah mulai ditulis', await sampai(() => potongan().length === 1, 5000), potongan());
  const henti = Date.now(), kode = await d.berhenti();
  harap('berhenti rapi di tengah kiriman', kode === 0 && Date.now() - henti < 5000, `${kode}, ${Date.now() - henti} ms`);
  harap('tidak ada potongan yang tertinggal', !linux || potongan().length === 0, potongan());
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  await d?.berhenti();
  bisu?.kill();
  perangkat?.closeAllConnections();
  perangkat?.close();
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
