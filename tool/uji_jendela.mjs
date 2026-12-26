#!/usr/bin/env node
/* Uji jendela aplikasi dengan browser yang bermasalah: berhenti sebelum halamannya tampil,
 * lama terbuka, lama menutup, tidak mau berhenti, tetap berjalan sesudah jendelanya ditutup,
 * atau tidak bisa jalan sama sekali.
 *
 *   dbus-run-session -- node tool/uji_jendela.mjs PROGRAM
 *
 * SPDX-License-Identifier: MIT
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { bersihkan, izinkan, jalankan, lingkungan, portJendela, rumah } from './daemon.mjs';
import { hex, hpJaringan, rahasia, sidik } from './hp_tiruan.mjs';
import { halamanTerbuka, harap, lulus, portBebas, tunggu } from './peramban.mjs';

const ulah = path.join(rumah, 'ulah'), catatan = path.join(rumah, 'dibuka'), browser = path.join(rumah, 'browser');
fs.writeFileSync(browser, `#!/bin/bash
date +%s%3N >>'${catatan}'
case "$(cat '${ulah}')" in
hilang) [ "$(wc -l <'${catatan}')" = 1 ] && exit 0 ;;
rusak) exit 1 ;;
bandel) trap '' TERM ;;
lambat) trap 'sleep 0.9; kill $anak; wait $anak; exit 0' TERM ;;
*) trap 'kill $anak; wait $anak; exit 0' TERM ;;
esac
[ "$(cat '${ulah}')" = telat ] && { sleep 2 & anak=$!; wait $anak; }
setpriv --pdeathsig KILL '${lingkungan.TSUNAGUPAD_BROWSER}' "$@" & anak=$!
while kill -0 $anak 2>/dev/null; do wait $anak; done
[ "$(cat '${ulah}')" = tinggal ] && { sleep 60 & anak=$!; wait $anak; }
`, { mode: 0o755 });
const dibuka = () => (fs.existsSync(catatan) ? fs.readFileSync(catatan, 'utf8').trim().split('\n').map(Number) : []);
const mulai = (cara) => { fs.writeFileSync(ulah, cara); fs.rmSync(catatan, { force: true }); };

let d = null, h = null;
try {
  d = jalankan(process.argv[2], ['receive', '--no-airplay', '--no-cable', '--no-localsend', '--review'], { TSUNAGUPAD_BROWSER: browser });
  await d.sampai((k) => k.event === 'ready');
  /* Diminta berulang, sebab program baru membukanya sesudah tahu yang lama ditutup. */
  const buka = async (ms = 20000) => {
    h = null;
    for (const batas = Date.now() + ms; !h && Date.now() < batas;) { d.panel('Tinjau'); h = await halamanTerbuka(portJendela, '/tinjau.html', 700); }
    return h;
  };
  /* Masih ada sesudah browser yang lama pasti sudah dihentikan. */
  const bertahan = async () => { await tunggu(2600); return (await fetch(`http://127.0.0.1:${portJendela}/json`).then((r) => r.json()).catch(() => [])).some((t) => t.url.includes('/tinjau.html')); };
  const tutup = async () => { await h?.tutup(); };

  mulai('hilang');
  harap('browser yang berhenti sebelum tampil dibuka lagi', await buka(8000) && dibuka().length === 2, dibuka());
  harap('dan jendelanya bertahan', await bertahan());

  fs.writeFileSync(ulah, '');
  await tutup();
  await tunggu(2000);
  mulai('lambat');
  await buka();
  await tutup();
  harap('ditutup lalu seketika dibuka lagi: tampil', await buka(8000) && dibuka().length === 2, dibuka());
  harap('sesudah yang lama selesai menutup', await bertahan() && dibuka()[1] - dibuka()[0] > 900, dibuka());

  await tutup();
  await tunggu(3000);
  mulai('bandel');
  await buka();
  await tutup();
  harap('browser yang tidak mau berhenti dihentikan, dan yang baru tampil', await buka(8000) && await bertahan() && dibuka().length === 2, dibuka());

  await tutup();
  await tunggu(4000);
  mulai('rusak');
  d.panel('Tinjau');
  await tunggu(2500);
  harap('browser yang tidak bisa jalan hanya dicoba dua kali', dibuka().length === 2, dibuka());
  mulai('');
  harap('sesudah browsernya beres, jendelanya bisa dibuka', await buka(8000) && dibuka().length === 1, dibuka());

  /* Halamannya sudah tampil, jadi yang berikut ini ditutup pengguna: tidak boleh muncul lagi. */
  await tunggu(300);
  await tutup();
  await tunggu(3500);
  harap('jendela yang ditutup pengguna tidak muncul lagi', dibuka().length === 1, dibuka());
  harap('berhenti rapi', await d.berhenti() === 0, d.p.exitCode);

  /* ---------- browser yang tetap berjalan di latar ---------- */
  const kabel = path.join(rumah, 'kabel'), portJetson = await portBebas();
  const jetson = http.createServer((q, r) => { r.setHeader('Content-Type', 'text/html'); r.end('<title>Jetson</title><script>var ws = new WebSocket("ws://" + location.host)</script>'); });
  jetson.on('upgrade', (q, s) => {
    s.on('error', () => {});
    s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${
      createHash('sha1').update(`${q.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')}\r\n\r\n`);
  });
  jetson.listen(portJetson, '127.0.0.1');
  mulai('tinggal');
  d = jalankan(process.argv[2], ['receive', '--no-airplay', '--no-localsend'],
    { TSUNAGUPAD_BROWSER: browser, TSUNAGUPAD_UJI_JETSON: `127.0.0.1:${portJetson}`, TSUNAGUPAD_UJI_JETSON_KABEL: kabel });
  await d.sampai((k) => k.event === 'ready');
  izinkan(sidik, hex(rahasia));
  /* Ditutup, lalu diminta lagi dari panel sesudah sekian ms. */
  const lagi = async (alamat, ms) => {
    h = await halamanTerbuka(portJendela, alamat);
    await tunggu(300);
    const sebelum = dibuka().length;
    await tutup();
    await tunggu(ms);
    const sendiri = dibuka().length;
    d.panel('Jendela');
    const ada = await halamanTerbuka(portJendela, alamat, 9000);
    return Boolean(ada) && sendiri === sebelum && dibuka().length === sebelum + 1;
  };
  fs.writeFileSync(kabel, '');
  const asal = new URL((await d.sampai((k) => k.event === 'jetson' && k.state === 'tampil')).url);
  /* Sambungan bekas mengambil berkas dibiarkan terbuka oleh browser yang masih berjalan. */
  const bekas = net.connect(Number(asal.port), '127.0.0.1');
  bekas.on('error', () => {});
  bekas.write(`GET / HTTP/1.1\r\nHost: ${asal.host}\r\n\r\n`);
  h = await halamanTerbuka(portJendela, asal.origin);
  await h.sampai('ws.readyState === 1');
  d.panel('Jendela');
  await tunggu(1500);
  harap('jendela Jetson yang masih terbuka tidak dibuka dua kali', dibuka().length === 1 && h.ada(), dibuka());
  harap('sesudah ditutup bisa dibuka lagi walau browsernya masih berjalan', await lagi(asal.origin, 1500), dibuka());
  fs.rmSync(kabel);
  await d.sampai((k) => k.event === 'jetson' && k.state === 'dicabut');
  jetson.close();
  const hp = await hpJaringan();
  hp.info(true);
  harap('jendela HP juga, seketika sesudah ditutup', await lagi('/hp.html', 300), dibuka());
  harap('maupun beberapa saat kemudian', await lagi('/hp.html', 3000), dibuka());

  /* Layar HP berhenti lalu tampil lagi selagi jendela yang lama masih menutup. */
  const sampaiHp = (state) => d.sampai((k) => k.event === 'hp' && k.state === state, 8000);
  const tampilLagi = async () => {
    const n = dibuka().length;
    h = await halamanTerbuka(portJendela, '/hp.html', 9000);
    await tunggu(2500);
    return Boolean(h?.ada()) && dibuka().length === n;
  };
  h = await halamanTerbuka(portJendela, '/hp.html');
  mulai('lambat');
  hp.info(false);
  hp.info(true);
  await tunggu(1500);
  harap('layar HP berhenti lalu seketika tampil lagi: jendelanya kembali', dibuka().length === 1 && await tampilLagi(), dibuka());
  mulai('telat');
  harap('browser yang lama terbuka tidak ikut ditutup', await lagi('/hp.html', 300) && await tampilLagi(), dibuka());

  /* Tanpa jendela sama sekali HP tidak perlu terus mengirim gambar, dan panel tahu keadaannya. */
  mulai('rusak');
  d.kejadian.length = hp.pesan.length = 0;
  hp.info(false);
  await sampaiHp('tersambung');
  await tunggu(3000);
  hp.info(true);
  harap('browser yang tidak bisa jalan: HP diminta berhenti', await sampaiHp('ditutup') && await hp.sampai((m) => m.jenis === 'P', 1000), d.kejadian);
  hp.tutup();
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  await d?.berhenti();
  await bersihkan();
}
process.exit(lulus() ? 0 : 1);
