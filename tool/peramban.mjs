/* Peramban tanpa jendela untuk pengujian, dikendalikan lewat DevTools Protocol.
 * Tanpa paket npm. Chrome/Chromium/Edge dicari sendiri; bisa ditunjuk lewat PERAMBAN.
 * SPDX-License-Identifier: MIT
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export const tunggu = (ms) => new Promise((r) => { setTimeout(r, ms); });

/* Port bebas dari sistem, supaya beberapa uji bisa jalan bersamaan. */
export const portBebas = () => new Promise((ok) => {
  const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => ok(p)); });
});

export function cariPeramban(wajib = true) {
  const calon = process.env.PERAMBAN ? [process.env.PERAMBAN] : process.platform === 'win32' ? [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ] : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const ada = calon.find((p) => fs.existsSync(p));
  if (!ada && wajib) throw new Error('Chrome, Chromium, atau Edge tidak ditemukan');
  return ada;
}

/* Proses anak browser kadang masih menulis sesudah induknya berhenti. */
export async function hapus(folder) {
  for (let i = 0, hilang = 0; i < 25 && hilang < 2; i++) {
    hilang = fs.existsSync(folder) ? 0 : hilang + 1;
    try { fs.rmSync(folder, { recursive: true, force: true }); } catch { /* dicoba lagi */ }
    await tunggu(150);
  }
}

/* Kendali atas satu halaman yang sudah terbuka di peramban dengan port DevTools itu. */
async function kendali(port, t) {
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((ok, gagal) => { ws.onopen = ok; ws.onerror = gagal; });
  let id = 0;
  const menunggu = new Map();
  const catatan = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { menunggu.get(m.id)?.(m); menunggu.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') catatan.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') catatan.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') catatan.push(m.params.entry.text);
  };
  /* Halaman yang sudah ditutup tidak pernah menjawab. */
  const HILANG = { error: { message: 'halamannya sudah tidak ada' } };
  ws.onclose = () => { for (const ok of menunggu.values()) ok(HILANG); menunggu.clear(); };
  const kirim = (method, params = {}) => new Promise((ok) => {
    if (ws.readyState !== WebSocket.OPEN) { ok(HILANG); return; }
    menunggu.set(++id, ok);
    ws.send(JSON.stringify({ id, method, params }));
  });
  await kirim('Runtime.enable');
  await kirim('Log.enable');
  await kirim('Page.enable');
  const nilai = async (expression) => {
    const r = await kirim('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'evaluasi gagal');
    return r.result?.result?.value;
  };
  const sampai = async (expression, ms = 15000) => {
    const batas = Date.now() + ms;
    let v;
    do {
      v = await nilai(expression).catch(() => undefined);
      if (v) return v;
      await tunggu(100);
    } while (Date.now() < batas);
    return v;
  };
  return { kirim, nilai, sampai, catatan, ada: () => ws.readyState === WebSocket.OPEN, tutup: () => { ws.close(); return fetch(`http://127.0.0.1:${port}/json/close/${t.id}`).catch(() => {}); } };
}

/* Halaman di peramban yang dibuka program lain, begitu alamatnya memuat teks itu. */
export async function halamanTerbuka(port, teks, ms = 20000) {
  for (const batas = Date.now() + ms; Date.now() < batas; await tunggu(150)) {
    const daftar = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => []);
    const t = daftar.find((x) => x.type === 'page' && x.url.includes(teks));
    if (!t) continue;
    /* Jendela yang sedang menutup masih ada di daftar itu sebentar, dan alamatnya sudah terlihat
     * sebelum skrip halamannya dijalankan. */
    const h = await kendali(port, t).catch(() => null);
    while (h?.ada() && Date.now() < batas) {
      if (await h.nilai(`document.readyState === 'complete' && location.href.includes(${JSON.stringify(teks)})`).catch(() => false)) return h;
      await tunggu(100);
    }
  }
  return null;
}

/* Seperti pengguna yang memilih berkas: tinjauannya muncul dulu, dan baru dikirim sesudah disetujui. */
export async function pilihBerkas(h, pemilih, files) {
  await h.kirim('DOM.enable');
  const { result: akar } = await h.kirim('DOM.getDocument');
  const { result: e } = await h.kirim('DOM.querySelector', { nodeId: akar.root.nodeId, selector: pemilih });
  await h.kirim('DOM.setFileInputFiles', { nodeId: e.nodeId, files });
  return await h.sampai('!!document.querySelector("dialog.kirim-dulu[open]")', 5000);
}
export const setujuiKirim = (h) => h.nilai(`document.querySelector('dialog.kirim-dulu .utama').click(); true`);

export async function bukaPeramban(argumen = []) {
  const profil = fs.mkdtempSync(path.join(os.tmpdir(), 'tsunagu-uji-'));
  const proses = spawn(cariPeramban(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profil}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1280,800', '--mute-audio',
    ...(process.env.CI && process.platform === 'linux' ? ['--no-sandbox'] : []), ...argumen, 'about:blank'],
  { stdio: 'ignore', env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: 'disabled:', TMPDIR: profil } });
  const berkas = path.join(profil, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !(fs.existsSync(berkas) && fs.readFileSync(berkas, 'utf8').includes('\n')); i++) await tunggu(200);
  const port = fs.readFileSync(berkas, 'utf8').split('\n')[0];

  /* awal: skrip yang dijalankan sebelum halamannya sendiri. */
  async function halaman(alamat, awal) {
    const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    const h = await kendali(port, t);
    if (awal) await h.kirim('Page.addScriptToEvaluateOnNewDocument', { source: awal });
    await h.kirim('Page.navigate', { url: alamat });
    return h;
  }

  async function tutup() {
    const selesai = new Promise((r) => { proses.once('exit', r); });
    proses.kill();
    await Promise.race([selesai, tunggu(5000)]);
    await hapus(profil);
  }
  return { halaman, tutup };
}

const hasil = [];
export function harap(nama, ok, rincian) {
  hasil.push(Boolean(ok));
const teks = rincian === undefined ? '' : typeof rincian === 'string' ? rincian : JSON.stringify(rincian);
  console.log(`${ok ? 'OK  ' : 'GAGAL'} ${nama}${teks ? `: ${ok && teks.length > 160 ? `${teks.slice(0, 160)}…` : teks}` : ''}`);
}
export const lulus = () => hasil.length > 0 && hasil.every(Boolean);
