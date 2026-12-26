#!/usr/bin/env node
/* Uji HP menemukan lagi laptop yang alamatnya sudah berubah: jawaban program atas siaran
 * UDP (src/cari.c), dan kode aplikasi Android yang sama persis (android/…/Hubung.java)
 * dijalankan di komputer ini.
 *
 *   dbus-run-session -- node tool/uji_cari.mjs PROGRAM
 * SPDX-License-Identifier: MIT
 */
import { spawnSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bersihkan, jalankan, kode, port, rumah } from './daemon.mjs';
import { harap, lulus, tunggu } from './peramban.mjs';

const sini = path.dirname(fileURLToPath(import.meta.url));
const d = jalankan(process.argv[2], ['receive', '--no-airplay', '--no-cable', '--no-localsend', '--no-window']);
const bukti = (k, arah, nonce) => createHmac('sha256', k).update('tsunagupad cari\0').update(arah).update(nonce).digest();

/* Jawaban atas satu paket, atau null. */
async function tanya(paket) {
  const s = dgram.createSocket('udp4');
  const jawab = new Promise((ok) => { s.once('message', ok); });
  s.send(paket, port, '127.0.0.1');
  const r = await Promise.race([jawab, tunggu(600)]);
  s.close();
  return r ?? null;
}

try {
  harap('receive siap', await d.sampai((k) => k.event === 'ready'));
  const nonce = randomBytes(16);
  const benar = Buffer.concat([Buffer.from('TSUNAGU?'), nonce, bukti(kode(), '?', nonce)]);
  const r = await tanya(benar);
  harap('pertanyaan yang benar dijawab dengan bukti', r && r.equals(Buffer.concat([Buffer.from('TSUNAGU!'), bukti(kode(), '!', nonce)])), r?.toString('hex'));
  harap('kode salah tidak dijawab', !await tanya(Buffer.concat([Buffer.from('TSUNAGU?'), nonce, bukti('salah', '?', nonce)])));
  harap('paket terpotong tidak dijawab', !await tanya(benar.subarray(0, 40)) && !await tanya(Buffer.alloc(0)));
  harap('jawaban tidak dijawab lagi', !await tanya(r));

  const kelas = path.join(rumah, 'kelas');
  fs.mkdirSync(kelas);        // javac 8 tidak membuatnya sendiri
  const java = path.join(sini, '..', 'android', 'src', 'io', 'github', 'khaichi11', 'tsunagupad');
  const bangun = spawnSync('javac', ['-encoding', 'UTF-8', '-d', kelas, path.join(java, 'Hubung.java'), path.join(java, 'Kanal.java'), path.join(sini, 'UjiHubung.java')], { encoding: 'utf8' });
  if (bangun.error) {
    console.log('lewati: javac tidak ada, bagian HP tidak diuji');
  } else {
    harap('kode HP dibangun', bangun.status === 0, bangun.stderr);
    const hp = (...a) => {
      const [hasil, ms] = spawnSync('java', ['-cp', kelas, 'io.github.khaichi11.tsunagupad.UjiHubung', ...a.map(String)], { encoding: 'utf8' }).stdout.trim().split('|');
      return { hasil, ms: Number(ms) };
    };
    const lokal = Object.values(os.networkInterfaces()).flat().filter((x) => x.family === 'IPv4' && !x.internal).map((x) => x.address);
    const jauh = '192.0.2.1,192.0.2.2,192.0.2.3';      // alamat contoh, tidak pernah ada
    let u = hp(kode(), port, `${jauh},127.0.0.1`);
    harap('alamat mati tidak memperlambat', u.hasil === '127.0.0.1' || lokal.includes(u.hasil), u);
    harap('  waktunya', u.ms < 1500, u);
    u = hp(kode(), port, jauh);
    /* Laptopnya mesin ini sendiri, jadi siarannya bisa juga dijawab lewat loopback. */
    harap('laptop ditemukan walau semua alamat lama salah', [...lokal, '127.0.0.1'].includes(u.hasil), [u, lokal]);
    harap('  waktunya', u.ms < 3000, u);
    u = hp('kodeyangsalah', port, jauh);
    harap('kode lain tidak menemukannya', u.hasil === 'tidak terjangkau' && u.ms < 8000, u);
    u = hp('kodeyangsalah', port, jauh, 400);
    harap('dibatalkan seketika', u.ms < 900, u);
  }
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  harap('receive berhenti rapi', await d.berhenti() === 0);
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
