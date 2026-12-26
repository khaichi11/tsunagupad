/* Tsunagu-Pad, halaman yang dibuka QR saat laptop menampilkan layar HP atau iPad:
 * memasang aplikasi Android, menyambungkannya, dan memindahkan foto atau berkas dari
 * perangkat apa pun tanpa aplikasi.
 * SPDX-License-Identifier: MIT
 */
'use strict';

const $ = (id) => document.getElementById(id);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* mode privat */ } },
};

const { host: HOST, laptop: LAPTOP, airplay: AIRPLAY } = document.documentElement.dataset;
const kode = new URLSearchParams(location.hash.slice(1)).get('k') || store.get('tsunagupad.token') || '';
if (kode) store.set('tsunagupad.token', kode);

const STRINGS = {
  en: {
    unduh: 'Download the app', buka: 'Already installed: connect',
    cara: 'After installing, plug the USB cable into {laptop} and tap Open, or tap the button above to use Wi-Fi.',
    kontrol: 'Version that can also be controlled over Wi-Fi', ditolak: 'Android refuses to install it?',
    kirim: 'Send photos or files', sambung: 'Connecting to {laptop}...', siap: 'Connected to {laptop}.',
    izin: 'Waiting for approval on {laptop}. Allow this device in the window that appears there.',
    kode: 'Wrong access key. Scan the QR code from the Tsunagu-Pad panel again.', putus: 'Disconnected. Reconnecting...',
    ditolak_laptop: 'This device was not allowed on {laptop}. Tap the button to try again.',
    terkunci: 'Too many wrong access keys. Wait a minute, then try again.',
    alamat: 'This address is not allowed to connect. Use the local network, the Tsunagu-Pad hotspot, or Tailscale.',
    android: 'Install Tsunagu-Pad on this phone once, and its screen appears on {laptop}.',
    cermin: 'To show the iPad screen on {laptop}: open Control Center, tap Screen Mirroring, then choose “{airplay}”.',
  },
  id: {
    unduh: 'Unduh aplikasi', buka: 'Sudah terpasang: sambungkan',
    cara: 'Sesudah terpasang, colokkan kabel USB ke {laptop} lalu ketuk Buka, atau ketuk tombol di atas untuk lewat Wi-Fi.',
    kontrol: 'Versi yang juga bisa dikendalikan lewat Wi-Fi', ditolak: 'Android menolak memasangnya?',
    kirim: 'Kirim foto atau berkas', sambung: 'Menyambung ke {laptop}...', siap: 'Tersambung ke {laptop}.',
    izin: 'Menunggu izin di {laptop}. Izinkan perangkat ini di jendela yang muncul di sana.',
    kode: 'Kode akses salah. Pindai ulang QR dari panel Tsunagu-Pad.', putus: 'Terputus. Menyambung ulang...',
    ditolak_laptop: 'Perangkat ini tidak diizinkan di {laptop}. Ketuk tombolnya untuk mencoba lagi.',
    terkunci: 'Terlalu banyak kode akses yang salah. Tunggu satu menit, lalu coba lagi.',
    alamat: 'Alamat ini tidak diizinkan menyambung. Pakai jaringan lokal, hotspot Tsunagu-Pad, atau Tailscale.',
    android: 'Pasang Tsunagu-Pad di HP ini sekali saja, lalu layarnya tampil di {laptop}.',
    cermin: 'Untuk menampilkan layar iPad di {laptop}: buka Pusat Kontrol, ketuk Screen Mirroring, lalu pilih “{airplay}”.',
  },
};
const LANGS = ['en', 'id'];
let lang = store.get('tsunagupad.lang');
if (!LANGS.includes(lang)) lang = (navigator.language || '').toLowerCase().startsWith('id') ? 'id' : 'en';
const t = (k) => STRINGS[lang][k].replaceAll('{laptop}', LAPTOP || HOST).replaceAll('{airplay}', AIRPLAY);

const ua = navigator.userAgent;
const ANDROID = /Android/.test(ua);
const APPLE = /iPad|iPhone/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);

let keadaan = ANDROID ? 'android' : 'sambung';

function gambar() {
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  $('btn-lang').textContent = lang.toUpperCase();
  $('laptop').textContent = LAPTOP || HOST;
  $('status').textContent = t(keadaan);
}

function tampil(k) {
  keadaan = k;
  $('status').textContent = t(k);
}

$('btn-lang').addEventListener('click', () => {
  lang = LANGS[(LANGS.indexOf(lang) + 1) % LANGS.length];
  store.set('tsunagupad.lang', lang);
  gambar();
});

/* ---------- aplikasi Android ---------- */

if (ANDROID) {
  $('android').hidden = false;
  $('kirim').classList.add('kedua');
  const q = new URLSearchParams({ h: location.hostname, p: location.port || '80', n: LAPTOP || HOST, k: kode });
  $('buka').href = `intent://sambung?${q}#Intent;scheme=tsunagupad;package=io.github.khaichi11.tsunagupad;end`;
  /* Laptop ini biasanya membawa sendiri aplikasinya; bila tidak, tautannya ke rilis di GitHub. */
  for (const [id, nama] of [['unduh', 'tsunagupad.apk'], ['unduh-kontrol', 'tsunagupad-kontrol.apk']])
    fetch(nama, { method: 'HEAD' }).then((r) => { if (r.ok) { $(id).href = nama; $(id).hidden = false; } }).catch(() => {});
}
$('cermin').hidden = !APPLE;

/* ---------- berkas ---------- */

let ws = null, kanal = null, siap = false, ulang = 0;
const gambarKiriman = TsunaguBerkas.daftar($('daftar'));
const berkas = new TsunaguBerkas.Berkas((p) => { if (siap) ws.send(kanal.sealBytes(p)); }, (it) => {
  gambarKiriman(it);
  /* Layar yang mati menghentikan halaman, dan kirimannya mulai dari awal lagi. */
  TsunaguNyala.perlu('berkas', siap && Boolean(berkas.keluar || berkas.masuk.size));
});
TsunaguNyala.siapkan();

const denyut = new TsunaguDenyut((t) => { if (siap) ws.send(kanal.seal({ type: 'ping', t })); },
  () => { const s = ws; s.close(); s.onclose({ code: 0 }); });

function sambung() {
  clearTimeout(ulang);
  ulang = 0;
  if (ws) return;
  if (!kode) { tampil('kode'); return; }
  tampil('sambung');
  denyut.kabar();
  const s = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  s.binaryType = 'arraybuffer';
  ws = s;
  s.onmessage = (e) => {
    if (ws !== s) return;
    denyut.kabar();
    if (typeof e.data === 'string') {
      const m = JSON.parse(e.data);
      if (m.type === 'challenge' && !kanal) {
        kanal = new TsunaguSecure.Channel(kode, m.nonce);
        s.send(JSON.stringify(TsunaguSecure.helloLengkap(kanal, { mode: 'berkas' })));
      }
      return;
    }
    const d = kanal?.openBytes(e.data);
    if (!d) { s.close(4002, 'integrity'); return; }
    if (d[0] === 70) { berkas.pesan(d.subarray(1)); return; }       // F
    if (d[0] !== 123) return;                                       // {
    const m = JSON.parse(new TextDecoder().decode(d));
    if (m.type === 'menunggu_izin') {
      s.send(kanal.seal(TsunaguSecure.pesanDaftar()));
      denyut.sabar(130000);         // laptop menunggu jawabannya paling lama 120 detik
      tampil('izin');
    } else if (m.type === 'welcome') {
      siap = true;
      tampil('siap');
      berkas.tersambung();
    }
  };
  s.onclose = (e) => {
    if (ws !== s) return;
    ws = kanal = null;
    siap = false;
    denyut.henti();
    berkas.putus();
    const berhenti = { 4001: 'kode', 4003: 'alamat', 4004: 'terkunci', 4005: 'ditolak_laptop' }[e.code];
    tampil(berhenti || 'putus');
    if (!berhenti) ulang = setTimeout(sambung, 1500);
  };
}

const kirim = async (files) => { sambung(); berkas.tambah(await TsunaguBerkas.pilihDulu(files)); };
$('kirim').addEventListener('click', () => { sambung(); $('pilih').click(); });
$('pilih').addEventListener('change', (e) => { kirim(e.target.files); e.target.value = ''; });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); kirim(e.dataTransfer.files); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && ulang) sambung(); });

gambar();
if (!ANDROID) sambung();
