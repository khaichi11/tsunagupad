#!/usr/bin/env node
/* Uji ujung ke ujung kanal aman iPad <-> komputer terhadap daemon yang
 * sedang berjalan (biasanya `tsunagupad share --test-source --encoder cpu`).
 *
 *   node tool/test_channel.mjs PORT FILE_KODE_AKSES
 *
 * Memakai web/secure.js yang sama persis dengan halaman iPad, lalu memeriksa:
 * kode benar diterima dan offer WebRTC datang terenkripsi, kode salah dan
 * login gaya lama ditolak, pesan yang diputar ulang atau diubah ditolak, pesan
 * yang dirancang untuk mematikan program tidak berpengaruh, dan alamat dikunci
 * setelah terlalu banyak percobaan.
 * SPDX-License-Identifier: MIT
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const [, , port, tokenFile] = process.argv;
const token = fs.readFileSync(tokenFile, 'utf8').trim();

const sandbox = { TextEncoder, TextDecoder, btoa, atob, crypto, Uint8Array, Uint32Array, DataView, Math, JSON, Error };
vm.createContext(sandbox);
vm.runInContext(`${fs.readFileSync(path.join(here, '..', 'web', 'secure.js'), 'utf8')}\nthis.T = TsunaguSecure;`, sandbox);
const T = sandbox.T;

/* Perangkat uji yang sudah "diizinkan": rahasianya ditulis ke perangkat.json di
 * folder yang sama dengan kode akses (daemon membacanya ulang setiap sambung). */
import { webcrypto } from 'node:crypto';
const rahasia = webcrypto.getRandomValues(new Uint8Array(32));
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const sidik = hex(T.sha256(rahasia));
const daftarPath = path.join(path.dirname(tokenFile), 'perangkat.json');
let daftar = {};
try { daftar = JSON.parse(fs.readFileSync(daftarPath, 'utf8')); } catch { /* belum ada */ }
daftar[sidik] = hex(rahasia);
fs.writeFileSync(daftarPath, JSON.stringify(daftar), { mode: 0o600 });
const helloPerangkat = (ch, asing) => {
  const r = asing ? webcrypto.getRandomValues(new Uint8Array(32)) : rahasia;
  return { ...ch.hello, pid: hex(T.sha256(r)), pproof: ch.buktiPerangkat(r), nama: 'uji' };
};

/* putus: tutup sekian milidetik sesudah "welcome". */
function session(mode, putus = 0) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.binaryType = 'arraybuffer';
    const seen = [];
    let ch = null;
    const finish = () => { try { ws.close(); } catch { /* sudah tertutup */ } resolve(seen); };
    const timer = setTimeout(finish, 20000);
    ws.onmessage = (ev) => {
      if (typeof ev.data === 'string') {
        const m = JSON.parse(ev.data);
        seen.push(`text:${m.type}`);
        if (m.type === 'challenge') {
          ch = new T.Channel(mode === 'bad' ? `${token}x` : token, m.nonce);
          if (mode === 'tebak')
            for (let i = 0; i < 20; i++) ws.send(JSON.stringify(helloPerangkat(new T.Channel(token + i, m.nonce))));
          ws.send(JSON.stringify(mode === 'legacy' ? { type: 'hello', token } : helloPerangkat(ch, mode === 'asing')));
        }
        return;
      }
      if (mode === 'tamper') {
        const b = new Uint8Array(ev.data.slice(0));
        b[b.length - 1] ^= 1;
        seen.push(ch.open(b.buffer) === null ? 'tamper-rejected' : 'TAMPER-ACCEPTED');
        clearTimeout(timer);
        finish();
        return;
      }
      const m = ch.open(ev.data);
      seen.push(`bin:${m ? m.type : 'BAD'}`);
      if (m && m.type === 'menunggu_izin' && mode === 'asing') {
        clearTimeout(timer);
        finish();
        return;
      }
      if (m && m.type === 'welcome') {
        if (putus) setTimeout(() => { clearTimeout(timer); finish(); }, putus);
        ws.send(ch.seal({ type: 'ping', t: 1 }));
        if (mode === 'replay') {
          const frame = ch.seal({ type: 'ping', t: 2 });
          ws.send(frame);
          ws.send(frame);
        }
      }
      if (m && m.type === 'offer' && mode === 'good' && !putus) {
        clearTimeout(timer);
        finish();
      }
    };
    ws.onclose = (ev) => { seen.push(`close:${ev.code}`); clearTimeout(timer); finish(); };
    ws.onerror = () => {};
  });
}

const checks = [];
function expect(name, ok, detail) {
  checks.push(ok);
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : `: ${JSON.stringify(detail)}`}`);
}

const good = await session('good');
expect('kode benar: welcome dan offer WebRTC terenkripsi', good.includes('bin:welcome') && good.includes('bin:offer'), good);
/* Memutus tepat saat videonya disiapkan pernah mematikan programnya. */
for (let i = 0; i < 12; i++) await session('good', 5 + i * 9);
const lagi = await session('good');
expect('diputus berkali-kali saat video disiapkan: tetap melayani', lagi.includes('bin:welcome') && lagi.includes('bin:offer'), lagi);
const bad = await session('bad');
expect('kode salah ditolak', bad.includes('close:4001') && !bad.some((s) => s.startsWith('bin:')), bad);
/* Sambungan yang sudah ditolak masih bisa mengirim: penguncian alamat tidak boleh bisa dilewati. */
const tebak = await session('tebak');
expect('tebakan beruntun di satu sambungan berhenti di yang pertama', tebak.includes('close:4001') && !tebak.some((s) => s.startsWith('bin:')), tebak);
const legacy = await session('legacy');
expect('login lama (kode terkirim apa adanya) ditolak', legacy.includes('close:4001'), legacy);
if (process.platform !== 'win32') {
  const asing = await session('asing');
  expect('perangkat asing dengan kode benar harus menunggu izin', asing.includes('bin:menunggu_izin') &&
    !asing.includes('bin:welcome'), asing);
}
const replay = await session('replay');
expect('pesan yang diputar ulang memutus sambungan', replay.includes('close:4002'), replay);
const tamper = await session('tamper');
expect('pesan dari server yang diubah ditolak halaman', tamper.includes('tamper-rejected'), tamper);
/* json-glib di Ubuntu 24.04 menghabiskan tumpukan pada kurung yang bersarang dalam; siapa
 * pun di jaringan bisa mengirimnya, karena kodenya belum diperiksa. */
for (const isi of ['['.repeat(250000), '{"a":'.repeat(50000), `{"a'":'"',"b":${'['.repeat(200000)}`]) {
  await new Promise((selesai) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.onmessage = () => ws.send(isi);
    ws.onclose = selesai;
    ws.onerror = () => {};
  });
}
const dalam = await session('good');
expect('kurung bersarang ratusan ribu tingkat tidak mematikan program', dalam.includes('bin:welcome'), dalam);
for (let i = 0; i < 5; i++) await session('bad');
const locked = await session('good');
expect('alamat dikunci setelah lima kode salah', locked.includes('close:4004'), locked);

const res = await fetch(`http://127.0.0.1:${port}/`);
const csp = res.headers.get('content-security-policy') || '';
expect('header keamanan HTTP', csp.includes("frame-ancestors 'none'") &&
  res.headers.get('x-content-type-options') === 'nosniff' && res.headers.get('referrer-policy') === 'no-referrer',
  Object.fromEntries(res.headers));
const page = await res.text();
expect('halaman memuat secure.js', page.includes('secure.js'), page.slice(0, 200));

process.exit(checks.every(Boolean) ? 0 : 1);
