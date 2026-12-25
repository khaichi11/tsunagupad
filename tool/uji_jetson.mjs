#!/usr/bin/env node
/* Uji "Jetson tertancap ke USB-C" dengan Jetson tiruan di 127.0.0.1. Kabelnya satu
 * berkas: ada berarti tertancap, dihapus berarti dicabut.
 *
 *   node tool/uji_jetson.mjs PROGRAM
 *
 * Tanpa browser (runner arm64) jendelanya tidak ikut diuji. Di Linux jalankan di dalam
 * dbus-run-session.
 * SPDX-License-Identifier: MIT
 */
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { bersihkan, jalankan, portJendela, rumah } from './daemon.mjs';
import { cariPeramban, halamanTerbuka, harap, lulus, portBebas, tunggu } from './peramban.mjs';

const jendela = Boolean(cariPeramban(false));
const kabel = path.join(rumah, 'kabel-tertancap');
const portJetson = await portBebas();
const besar = randomBytes(48 * 1024 * 1024);
const sha = (b) => createHash('sha256').update(b).digest('hex');
const sampai = async (f, ms = 15000) => {
  for (const batas = Date.now() + ms; Date.now() < batas; await tunggu(100)) { const v = await f(); if (v) return v; }
  return null;
};

/* Jetson tiruan: halaman, unduhan besar, dan gema setelah Upgrade (jalurnya WebSocket). */
let soket = new Set();
let server = null;
async function jetsonNyala() {
  server = http.createServer((q, r) => {
    if (q.url === '/besar') { r.end(besar); return; }
    r.setHeader('Content-Type', 'text/html');
    r.end('<!doctype html><title>Jetson tiruan</title><p>layar');
  });
  server.on('upgrade', (q, s) => {
    s.setNoDelay(true);
    s.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
    s.on('data', (d) => s.write(d));
    s.on('end', () => s.end());
    s.on('error', () => {});
  });
  server.on('connection', (s) => { soket.add(s); s.on('close', () => soket.delete(s)); });
  await new Promise((ok) => { server.listen(portJetson, '127.0.0.1', ok); });
}
async function jetsonMati() {
  const habis = new Promise((ok) => { server.close(ok); });
  for (const s of soket) s.destroy();
  await habis;
}
const gema = (alamat) => new Promise((ok, gagal) => {
  const s = net.connect(Number(alamat.port), alamat.hostname, () => {
    s.setNoDelay(true);
    s.write('GET /gema HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
  });
  s.once('data', () => ok(s));
  s.once('error', gagal);
});

await jetsonNyala();
const d = jalankan(program(), ['receive', '--no-airplay', '--no-localsend', ...(jendela ? [] : ['--no-window'])],
  { TSUNAGUPAD_UJI_JETSON: `127.0.0.1:${portJetson}`, TSUNAGUPAD_UJI_JETSON_KABEL: kabel });
function program() { return process.argv[2]; }
const jetson = (state, ms) => d.sampai((k) => k.event === 'jetson' && k.state === state, ms);
const halaman = () => halamanTerbuka(portJendela, alamat.origin, 20000);
const jendelaMati = () => sampai(async () => !(await fetch(`http://127.0.0.1:${portJendela}/json`).catch(() => null)), 10000);
let alamat = null;

try {
  harap('receive siap', await d.sampai((k) => k.event === 'ready'));
  await tunggu(2500);
  harap('diam selama kabel belum tertancap', !d.kejadian.some((k) => k.event === 'jetson'));

  const mulai = Date.now();
  fs.writeFileSync(kabel, '');
  harap('kabel tertancap dikenali', await jetson('tertancap', 5000));
  const tampil = await jetson('tampil', 5000);
  harap('layarnya langsung tampil', tampil, `${Date.now() - mulai} ms`);
  alamat = new URL(tampil.url);
  harap('lewat 127.0.0.1, bukan alamat luar', alamat.hostname === '127.0.0.1', tampil.url);
  if (jendela) {
    const j = await halaman();
    harap('jendela berisi halaman Jetson', j && await j.sampai('document.title === "Jetson tiruan"'));
  }

  /* ---------- penerusnya ---------- */
  const t0 = performance.now();
  const isi = Buffer.from(await (await fetch(`${alamat.origin}/besar`)).arrayBuffer());
  const lama = performance.now() - t0;
  harap('48 MB sampai utuh', sha(isi) === sha(besar), `${Math.round(48 / lama * 1000)} MB/s`);
  const s = await gema(alamat);
  const jeda = [];
  for (let i = 0; i < 200; i++) {
    const m = randomBytes(64), t = performance.now();
    s.write(m);
    const b = await new Promise((ok) => { s.once('data', ok); });
    if (!m.equals(b)) { jeda.length = 0; break; }
    jeda.push(performance.now() - t);
  }
  jeda.sort((a, b) => a - b);
  harap('penerusnya tidak menambah jeda yang terasa', jeda.length === 200 && jeda[100] < 5, `tengah ${jeda[100]?.toFixed(2)} ms, terlama ${jeda[199]?.toFixed(2)} ms`);
  const sebelum = soket.size;
  s.destroy();
  harap('ditutup browser, ikut tertutup di Jetson', await sampai(() => soket.size < sebelum, 3000), [sebelum, soket.size]);
  const s2 = await gema(alamat);
  const putus = new Promise((ok) => { s2.once('close', () => ok(true)); s2.on('error', () => {}); });
  for (const x of soket) x.destroy();
  harap('ditutup Jetson, ikut tertutup di browser', await Promise.race([putus, tunggu(3000)]));

  /* ---------- jendela ditutup dan dibuka lagi dari panel ---------- */
  if (jendela) {
    const j = await halaman();
    j.kirim('Browser.close');
    harap('jendela ditutup pengguna', await jetson('ditutup'));
    await tunggu(4500);
    harap('tidak dibuka lagi sendiri', d.kejadian.filter((k) => k.event === 'jetson' && k.state === 'tampil').length === 1);
    d.kejadian.length = 0;
    d.panel('Jendela');
    harap('dibuka lagi dari panel', await jetson('tampil') && await halaman());
  }

  /* ---------- Tsunagu-Pad di Jetson dimulai ulang, lalu mati lama ---------- */
  d.kejadian.length = 0;
  await jetsonMati();
  await tunggu(2500);
  await jetsonNyala();
  await tunggu(4500);
  harap('mati sebentar tidak menutup layarnya', d.kejadian.length === 0, d.kejadian);
  await jetsonMati();
  harap('mati lama: menunggu', await jetson('menunggu', 15000));
  if (jendela) harap('jendelanya ditutup', await jendelaMati());
  d.kejadian.length = 0;
  await jetsonNyala();
  harap('hidup lagi: tampil lagi', await jetson('tampil', 10000));

  /* ---------- dicabut dan ditancapkan lagi ---------- */
  if (jendela) await halaman();
  d.kejadian.length = 0;
  fs.rmSync(kabel);
  harap('kabel dicabut', await jetson('dicabut', 5000));
  if (jendela) harap('jendelanya ikut hilang', await jendelaMati());
  harap('penerusnya berhenti', await fetch(alamat.origin).then(() => false, () => true));
  d.kejadian.length = 0;
  fs.writeFileSync(kabel, '');
  harap('ditancapkan lagi: tampil lagi', await jetson('tampil', 8000));
  if (jendela) harap('jendela muncul lagi', await halaman());
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  harap('receive berhenti rapi', await d.berhenti() === 0);
  if (jendela) harap('jendelanya ikut tertutup', await jendelaMati());
  await jetsonMati();
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
