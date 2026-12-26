/* Tsunagu-Pad, halaman untuk Safari di iPad.
 * Menampilkan layar komputer (Ubuntu atau Windows) lewat WebRTC dan mengirim
 * sentuhan, Apple Pencil, mouse/trackpad, dan keyboard kembali ke komputer itu.
 * Tanpa library, tanpa build step.
 * SPDX-License-Identifier: MIT
 */
'use strict';

const $ = (id) => document.getElementById(id);
const video = $('video');
const surface = $('surface');
const overlay = $('overlay');
const hud = $('hud');
const kbd = $('kbd');
const toolbar = $('toolbar');

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* mode privat */ } },
};

/* Kode akses dibawa QR di fragmen (#k=…), yang tidak pernah dikirim browser
   ke server. Alamat lama dengan ?k=… tetap diterima, lalu kodenya dipindah ke
   fragmen supaya muat ulang berikutnya tidak lagi mengirimnya lewat jaringan. */
const query = new URLSearchParams(location.search);
const fragment = new URLSearchParams(location.hash.slice(1));
let token = fragment.get('k') || query.get('k') || store.get('tsunagupad.token') || '';
if (fragment.get('k') || query.get('k')) store.set('tsunagupad.token', token);
if (query.get('k')) {
  try { history.replaceState(null, '', `${location.pathname}#k=${encodeURIComponent(token)}`); } catch { /* biarkan */ }
}

/* Mode presentasi: halaman terpisah tanpa video (presentasi.html). */
function bukaPresentasi() {
  location.href = token ? `presentasi.html#k=${encodeURIComponent(token)}` : 'presentasi.html';
}
document.getElementById('ke-presentasi').addEventListener('click', (e) => { e.preventDefault(); bukaPresentasi(); });
document.getElementById('btn-presentasi').addEventListener('click', bukaPresentasi);

/* ---------- bahasa ---------- */

const STRINGS = {
  en: {
    menu: 'Open the Tsunagu-Pad menu',
    typing: 'Type into {host}',
    keyboard: 'Keyboard',
    fullscreen: 'Full screen',
    info: 'Info',
    reconnect: 'Reconnect',
    shortcuts: 'Shortcuts',
    files: 'Send files',
    slide: 'Slides',
    tagline: 'REMOTE DISPLAY',
    presentasi: 'Presentation mode (slide buttons and notes)',
    touch_mouse: 'Touch: Mouse',
    touch_scroll: 'Touch: Scroll',
    touch_off: 'Touch: Off',
    hint: 'Tip: use Share, then Add to Home Screen, so Tsunagu-Pad opens full screen like an app.',
    no_token: 'No access key yet. Scan the QR code from the Tsunagu-Pad panel on {host}.',
    connecting: 'Connecting to {host}...',
    bad_token: 'Wrong access key. Scan the QR code from the Tsunagu-Pad panel again.',
    taken: 'The screen is in use by another device.',
    dropped: 'Disconnected from {host}. Reconnecting...',
    preparing: 'Preparing the video...',
    ice_failed: 'The video could not connect. Make sure the iPad is on the same network as {host} and that the firewall is open {fw}.',
    no_webrtc: 'This browser has no WebRTC, so the video cannot be shown. Update the browser, or connect with the USB-C cable.',
    tap_to_play: 'Tap to show the {host} screen.',
    locked: 'Too many wrong access keys from this iPad. Wait a minute, then try again.',
    waiting_approval: 'Waiting for approval on {host}. Allow this device in the window that appears there.',
    denied: 'This device was not allowed on {host}.',
    forbidden: 'This address is not allowed to connect. Use the local network, the Tsunagu-Pad hotspot, or Tailscale.',
    retry: 'Try again',
    takeover: 'Take over',
    play: 'Start',
    lewat_usb: 'USB-C cable',
    lewat_wifi: 'Wi-Fi',
    lewat_hotspot: '{host} hotspot',
    lewat_tailscale: 'Tailscale',
    lewat_komputer: 'This computer',
  },
  id: {
    menu: 'Buka menu Tsunagu-Pad',
    typing: 'Ketik ke {host}',
    keyboard: 'Keyboard',
    fullscreen: 'Layar penuh',
    info: 'Info',
    reconnect: 'Sambung ulang',
    shortcuts: 'Pintasan',
    files: 'Kirim berkas',
    slide: 'Presentasi',
    tagline: 'LAYAR JARAK JAUH',
    presentasi: 'Mode Presentasi (tombol slide + contekan)',
    touch_mouse: 'Sentuh: Mouse',
    touch_scroll: 'Sentuh: Gulir',
    touch_off: 'Sentuh: Mati',
    hint: 'Tips: ketuk Bagikan, lalu Tambahkan ke Layar Utama, supaya Tsunagu-Pad terbuka layar penuh seperti aplikasi.',
    no_token: 'Kode akses belum ada. Pindai QR dari panel Tsunagu-Pad di {host}.',
    connecting: 'Menyambung ke {host}...',
    bad_token: 'Kode akses salah. Pindai ulang QR dari panel Tsunagu-Pad.',
    taken: 'Layar sedang dipakai perangkat lain.',
    dropped: 'Terputus dari {host}. Menyambung ulang...',
    preparing: 'Menyiapkan video...',
    ice_failed: 'Video tidak tersambung. Pastikan iPad satu jaringan dengan {host} dan firewall sudah dibuka {fw}.',
    no_webrtc: 'Browser ini tidak punya WebRTC, jadi videonya tidak bisa tampil. Perbarui browsernya, atau sambungkan lewat kabel USB-C.',
    tap_to_play: 'Ketuk untuk menampilkan layar {host}.',
    locked: 'Terlalu banyak kode akses yang salah dari iPad ini. Tunggu satu menit, lalu coba lagi.',
    waiting_approval: 'Menunggu izin di {host}. Izinkan perangkat ini di jendela yang muncul di sana.',
    denied: 'Perangkat ini tidak diizinkan di {host}.',
    forbidden: 'Alamat ini tidak diizinkan menyambung. Pakai jaringan lokal, hotspot Tsunagu-Pad, atau Tailscale.',
    retry: 'Coba lagi',
    takeover: 'Ambil alih',
    play: 'Mulai',
    lewat_usb: 'Kabel USB-C',
    lewat_wifi: 'Wi-Fi',
    lewat_hotspot: 'Hotspot {host}',
    lewat_tailscale: 'Tailscale',
    lewat_komputer: 'Komputer ini',
  },
};

const LANGS = ['en', 'id'];
let lang = store.get('tsunagupad.lang');
if (!LANGS.includes(lang)) {
  lang = (navigator.language || '').toLowerCase().startsWith('id') ? 'id' : 'en';
}

/* Server menuliskan nama sistemnya di <html data-host>, jadi halaman yang sama
   menyebut Ubuntu atau Windows sesuai komputer yang dibagikan. */
const HOST = document.documentElement.dataset.host || 'Ubuntu';
const FIREWALL_HINT = HOST === 'Windows'
  ? '(Windows Firewall: install Tsunagu-Pad again or allow tsunagupad.exe)'
  : '(install.sh)';
const FIREWALL_HINT_ID = HOST === 'Windows'
  ? '(Windows Firewall: pasang ulang Tsunagu-Pad atau izinkan tsunagupad.exe)'
  : '(install.sh)';

const t = (key) => (STRINGS[lang][key] ?? STRINGS.en[key] ?? key)
  .replaceAll('{host}', HOST)
  .replaceAll('{fw}', lang === 'id' ? FIREWALL_HINT_ID : FIREWALL_HINT);

function applyLanguage() {
  document.documentElement.lang = lang;
  $('lang-label').textContent = lang.toUpperCase();
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-aria]')) {
    el.setAttribute('aria-label', t(el.dataset.i18nAria));
  }
  updateTouchLabel();
  renderOverlay();
  tulisJalur();
}

let ws = null;
let channel = null;   // kanal terenkripsi; ada setelah tantangan server dijawab
let ready = false;    // server sudah menerima jawaban (pesan "welcome" datang)
let pc = null;
let kabel = null;     // penerima jalur kabel USB-C (web/kabel.js); pengganti pc
let info = null;
let reconnectTimer = 0;
let rtt = 0;

/* ---------- tampilan status ---------- */

let overlayMode = 'wait';   // wait | action | hidden
let overlayState = null;    // { key | text, button }

function renderOverlay() {
  if (!overlayState) return;
  $('status').textContent = overlayState.key ? t(overlayState.key) : overlayState.text;
  $('spinner').hidden = !overlayState.spinner;
  $('btn-action').hidden = !overlayState.button;
  $('btn-action').textContent = overlayState.button ? t(overlayState.button) : '';
  overlay.hidden = false;
  overlayMode = overlayState.button ? 'action' : 'wait';
}

function showKey(key, opts = {}) {
  overlayState = { key, ...opts };
  renderOverlay();
}

function showText(text, opts = {}) {
  overlayState = { text, ...opts };
  renderOverlay();
}

/* Penanda jalur: lewat kabel USB-C atau tanpa kabel. */
const jalur = () => t(`lewat_${info?.lewat ?? 'wifi'}`);
let jalurTimer = null;

function tulisJalur() {
  $('jalur').classList.toggle('ada', !!info?.lewat);
  $('jalur').classList.toggle('kabel', info?.lewat === 'usb');
  $('jalur').querySelector('span').textContent = jalur();
}

function tampilJalur() {
  clearTimeout(jalurTimer);
  $('jalur').classList.add('sebentar');
  jalurTimer = setTimeout(() => $('jalur').classList.remove('sebentar'), 4000);
}

function hideOverlay() {
  if (overlayMode !== 'hidden') tampilJalur();
  overlay.hidden = true;
  overlayMode = 'hidden';
  overlayState = null;        // mengganti bahasa tidak memunculkannya lagi
}

/* Tertutup hanya karena gambarnya belum berjalan, termasuk yang menunggu diketuk. */
const menungguGambar = () => overlayMode === 'wait' || overlayState?.button === 'play';

const standalone = navigator.standalone ||
  matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
$('hint').hidden = standalone;

/* ---------- sambungan ---------- */

/* Semua pesan setelah login dienkripsi dan diautentikasi (web/secure.js). */
function send(msg) {
  if (ws && ws.readyState === WebSocket.OPEN && channel && ready) ws.send(channel.seal(msg));
}

/* Foto dan berkas lewat sambungan yang sama; isinya di web/berkas.js. */
const berkas = new TsunaguBerkas.Berkas((p) => { if (ready && ws?.readyState === WebSocket.OPEN) ws.send(channel.sealBytes(p)); },
  TsunaguBerkas.daftar($('kiriman')));

/* Lewat kabel USB-C, komputernya sendiri yang memberi kode akses: tidak perlu QR. */
async function kodeDariKabel() {
  try {
    const r = await fetch('kabel.json', { cache: 'no-store' });
    const k = r.ok ? (await r.json()).k : '';
    if (!k || k === token) return false;
    token = k;
    return true;
  } catch {
    return false;
  }
}

function connect() {
  clearTimeout(reconnectTimer);
  if (!token) {
    showKey('connecting', { spinner: true });
    kodeDariKabel().then((ada) => { if (ada) connect(); else showKey('no_token'); });
    return;
  }
  if (ws) {
    ws.onclose = null;
    ws.close();
    berkas.putus();
  }
  closePeer();
  showKey('connecting', { spinner: true });
  denyut.kabar();

  const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  sock.binaryType = 'arraybuffer';
  ws = sock;
  channel = null;
  ready = false;
  let lastError = null;
  /* Pesan diproses berurutan, dan urutannya milik sambungan ini saja: menutup sambungan video di
     tengah jalan bisa membuat pesan yang sedang diproses tidak pernah selesai. */
  let urutan = Promise.resolve();
  sock.onmessage = (ev) => {
    if (ws !== sock) return;
    denyut.kabar();
    if (typeof ev.data === 'string') {
      /* Sebelum login hanya ada dua pesan teks: tantangan dan pesan galat. */
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === 'challenge' && !channel) {
        try {
          channel = new TsunaguSecure.Channel(token, msg.nonce);
        } catch {
          sock.close();
          return;
        }
        const tambahan = msg.kabel && window.createImageBitmap ? { kabel: true } : {};
        sock.send(JSON.stringify(TsunaguSecure.helloLengkap(channel, tambahan)));
      } else if (msg.type === 'error') {
        lastError = msg.message;
      }
      return;
    }
    const isi = channel ? channel.openBytes(ev.data) : null;
    if (!isi) {
      // Pesan yang tidak lolos verifikasi: sambungan ini tidak bisa dipercaya lagi.
      sock.close(4002, 'integrity');
      return;
    }
    if (isi[0] === 70) berkas.pesan(isi.subarray(1));   // "F": bagian berkas
    if (isi[0] !== 123) return;                         // selain "{" bukan pesan JSON
    const msg = JSON.parse(new TextDecoder().decode(isi));
    if (msg.type === 'menunggu_izin') {
      /* Perangkat baru: kirim kuncinya, lalu tunggu izin di layar komputer. */
      sock.send(channel.seal(TsunaguSecure.pesanDaftar()));
      denyut.sabar(130000);         // komputer menunggu jawabannya paling lama 120 detik
      showKey('waiting_approval', { spinner: true });
      return;
    }
    if (msg.type === 'welcome') {
      ready = true;
      berkas.tersambung();
    }
    urutan = urutan.then(() => (ws === sock ? onSignal(msg) : null)).catch((err) => console.error(err));
  };
  sock.onclose = (ev) => {
    if (ws !== sock) return;
    ws = null;
    channel = null;
    ready = false;
    denyut.henti();
    berkas.putus();
    closePeer();
    if (ev.code === 4001) {
      if (lastError && !/kode akses|access key/i.test(lastError)) showText(lastError, { button: 'retry' });
      else kodeDariKabel().then((ada) => { if (ada) connect(); else showKey('bad_token', { button: 'retry' }); });
    } else if (ev.code === 4000) {
      showKey('taken', { button: 'takeover' });
    } else if (ev.code === 4005) {
      showKey('denied', { button: 'retry' });
    } else if (ev.code === 4003) {
      showKey('forbidden', { button: 'retry' });
    } else if (ev.code === 4004) {
      showKey('locked', { button: 'retry' });
    } else {
      showKey('dropped', { spinner: true });
      reconnectTimer = setTimeout(connect, ev.code === 4006 ? 300 : 1500);
    }
  };
}

async function onSignal(msg) {
  switch (msg.type) {
    case 'welcome':
      info = msg;
      tulisJalur();
      showKey('preparing', { spinner: true });
      break;
    case 'offer':
      if (overlayMode === 'action') showKey('preparing', { spinner: true });
      await acceptOffer(msg.sdp, msg.n);
      break;
    case 'ice':
      if (pc && msg.candidate) {
        await pc.addIceCandidate({ candidate: msg.candidate, sdpMLineIndex: msg.sdpMLineIndex })
          .catch(() => { /* kandidat yang tidak cocok diabaikan */ });
      }
      break;
    case 'kabel':
      if (overlayMode === 'action') showKey('preparing', { spinner: true });
      mulaiKabel(msg.tiket);
      break;
    case 'pong':
      rtt = performance.now() - msg.t;
      break;
    case 'error':
      /* lanjut: gambarnya akan datang lagi sendiri, mis. sesudah kunci layar dibuka. */
      showText(msg.message, msg.lanjut ? { spinner: true } : { button: 'retry' });
      break;
  }
}

function mulaiKabel(tiket) {
  closePeer();
  $('kabel').hidden = false;
  kabel = new TsunaguKabel(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/aliran?${tiket}`,
    { kanvas: $('kabel'), kursor: $('kursor'), bidang: surface },
    { mulai: () => { if (overlayMode === 'wait') hideOverlay(); } });
  /* Gambarnya digambar di kanvas. Lewat Wi-Fi gambarnya video, yang menahan layar sendiri. */
  TsunaguNyala.perlu('kabel', true);
}

async function acceptOffer(sdp, n) {
  closePeer();
  if (!window.RTCPeerConnection) {
    showKey('no_webrtc', { button: 'retry' });
    return;
  }
  const peer = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' });
  pc = peer;

  peer.ontrack = (ev) => {
    // Minta browser menampilkan frame secepatnya, tanpa buffer tambahan.
    for (const key of ['jitterBufferTarget', 'playoutDelayHint']) {
      try { ev.receiver[key] = 0; } catch { /* tidak didukung */ }
    }
    video.srcObject = ev.streams[0] || new MediaStream([ev.track]);
    playVideo();
  };
  peer.onicecandidate = (ev) => {
    if (ev.candidate && ev.candidate.candidate) {
      send({ type: 'ice', n, candidate: ev.candidate.candidate, sdpMLineIndex: ev.candidate.sdpMLineIndex ?? 0 });
    }
  };
  let pernah = false;
  peer.onconnectionstatechange = () => {
    if (pc !== peer) return;
    if (peer.connectionState === 'connected') pernah = true;
    if (peer.connectionState !== 'failed') return;
    /* Tadinya bisa, jadi jaringannya yang sempat hilang: cukup diulang. */
    if (pernah) connect();
    else showKey('ice_failed', { button: 'retry' });
  };

  await peer.setRemoteDescription({ type: 'offer', sdp });
  await peer.setLocalDescription(await peer.createAnswer());
  if (pc === peer) send({ type: 'answer', n, sdp: peer.localDescription.sdp });
}

function closePeer() {
  if (pc) {
    pc.ontrack = pc.onicecandidate = pc.onconnectionstatechange = null;
    pc.close();
    pc = null;
  }
  video.srcObject = null;
  lastStats = null;
  if (kabel) {
    kabel.berhenti();
    kabel = null;
    TsunaguNyala.perlu('kabel', false);
  }
  $('kabel').hidden = true;
}

/* Dalam mode hemat daya, Safari baru memutar video sesudah layarnya diketuk. */
function playVideo() {
  const sumber = video.srcObject;
  video.play().catch(() => { if (sumber && video.srcObject === sumber && video.paused) showKey('tap_to_play', { button: 'play' }); });
}

video.addEventListener('playing', () => {
  if (menungguGambar()) hideOverlay();
});

$('btn-action').addEventListener('click', () => {
  if (overlayState?.button === 'play' && ws?.readyState === WebSocket.OPEN && video.srcObject) playVideo();
  else connect();
});

/* ---------- statistik & deteksi macet ---------- */

let lastStats = null;
let frozenTicks = 0;
let statsTick = 0;

let kabelLalu = null;

function statistikKabel() {
  const kini = performance.now();
  if (kabelLalu && kabelLalu.dari === kabel) {
    const dt = (kini - kabelLalu.t) / 1000;
    const fps = (kabel.frame - kabelLalu.frame) / dt;
    const mbps = (kabel.byte - kabelLalu.byte) * 8 / 1e6 / dt;
    const delay = kabel.jeda + rtt / 2;
    hud.textContent = `${jalur()} · ${fps.toFixed(0)} fps · ±${delay.toFixed(0)} ms · ${mbps.toFixed(1)} Mbps`;
    if (++statsTick % 2 === 0) send({ type: 'stats', fps, delay });
  }
  kabelLalu = { dari: kabel, t: kini, frame: kabel.frame, byte: kabel.byte };
}

async function pollStats() {
  if (kabel) statistikKabel();
  if (!pc) return;
  let inbound = null;
  (await pc.getStats()).forEach((s) => {
    if (s.type === 'inbound-rtp' && s.kind === 'video') inbound = s;
  });
  if (!inbound) return;

  if (lastStats) {
    const dt = (inbound.timestamp - lastStats.timestamp) / 1000 || 1;
    const frames = (inbound.framesDecoded || 0) - (lastStats.framesDecoded || 0);
    const emitted = (inbound.jitterBufferEmittedCount || 0) - (lastStats.jitterBufferEmittedCount || 0);
    const fps = frames / dt;
    const mbps = ((inbound.bytesReceived || 0) - (lastStats.bytesReceived || 0)) * 8 / 1e6 / dt;
    const buffer = emitted > 0
      ? ((inbound.jitterBufferDelay || 0) - (lastStats.jitterBufferDelay || 0)) / emitted * 1000 : 0;
    const decode = frames > 0
      ? ((inbound.totalDecodeTime || 0) - (lastStats.totalDecodeTime || 0)) / frames * 1000 : 0;
    const delay = buffer + decode + rtt;

    hud.textContent = `${jalur()} · ${fps.toFixed(0)} fps · ±${delay.toFixed(0)} ms · ${mbps.toFixed(1)} Mbps · ${info?.encoder ?? ''}`;

    if (frames > 0) {
      frozenTicks = 0;
      if (menungguGambar() && !video.paused) hideOverlay();
    } else if (pc.connectionState === 'connected' && ++frozenTicks === 2) {
      send({ type: 'keyframe' });
    }
    if (++statsTick % 2 === 0) send({ type: 'stats', fps, delay });
  }
  lastStats = inbound;
}

setInterval(() => { pollStats().catch(() => {}); }, 1000);
const denyut = new TsunaguDenyut((t) => send({ type: 'ping', t }), connect);

/* ---------- koordinat ---------- */

const round = (v) => Math.round(v * 10000) / 10000;
const clamp01 = (v) => Math.min(1, Math.max(0, v));

// Posisi layar iPad ke 0..1 di dalam gambar video (memperhitungkan bingkai hitam).
function norm(clientX, clientY) {
  const r = (kabel ? kabel.kanvas : video).getBoundingClientRect();
  const vw = kabel?.lebar || video.videoWidth || info?.width || r.width;
  const vh = kabel?.tinggi || video.videoHeight || info?.height || r.height;
  const scale = Math.min(r.width / vw, r.height / vh);
  const w = vw * scale;
  const h = vh * scale;
  return [
    round(clamp01((clientX - r.left - (r.width - w) / 2) / w)),
    round(clamp01((clientY - r.top - (r.height - h) / 2) / h)),
  ];
}

const canControl = () => info?.input && ready && ws && ws.readyState === WebSocket.OPEN;

/* ---------- Apple Pencil ---------- */

let penDown = false;
let penLastUse = 0;

const penDot = $('pen-dot');
let lastPointer = null;   // posisi layar terakhir, dipakai tombol klik di bar

/* Saat berbagi layar, penunjuk digambar di iPad supaya terasa langsung.
   Di mode layar kedua tidak perlu: kursor sungguhan dari laptop sudah ikut
   di dalam video, jadi menggambarnya lagi hanya membuat kursor dobel. */
let dotTimer = 0;

function showDot(x, y, hold) {
  lastPointer = { x, y };
  if (info?.second || kabel?.adaKursor) {
    penDot.hidden = true;
    return;
  }
  penDot.style.transform = `translate(${x}px, ${y}px)`;
  penDot.hidden = false;
  clearTimeout(dotTimer);
  if (hold)
    dotTimer = setTimeout(() => { penDot.hidden = true; }, hold);
}

function movePenDot(e) {
  showDot(e.clientX, e.clientY, 0);
}

function sendPen(kind, events) {
  const pts = events.map((e) => {
    const [x, y] = norm(e.clientX, e.clientY);
    return [x, y, round(e.pressure || 0), Math.round(e.tiltX || 0), Math.round(e.tiltY || 0)];
  });
  send({ type: 'pen', e: kind, pts });
  penLastUse = performance.now();
  if (kind === 'leave') penDot.hidden = true;
  else if (events.length) movePenDot(events[events.length - 1]);
}

/* ---------- mouse & trackpad ---------- */

/* Bit di e.buttons -> nomor tombol di laptop. Tombol kedua yang ditekan selagi yang pertama
   masih ditahan datang sebagai pointermove, jadi yang dicocokkan keadaannya, bukan e.button. */
const TOMBOL = [[1, 1], [4, 2], [2, 3]];
let mouseDitekan = 0;

function aturMouse(e, kini) {
  for (const [bit, nomor] of TOMBOL) {
    if ((kini ^ mouseDitekan) & bit) sendMouseAt(kini & bit ? 'down' : 'up', e.clientX, e.clientY, nomor);
  }
  mouseDitekan = kini;
}

function sendMouseAt(kind, clientX, clientY, button) {
  showDot(clientX, clientY, kind === 'up' || kind === 'click' ? 1200 : 0);
  const [x, y] = norm(clientX, clientY);
  const msg = { type: 'mouse', e: kind, x, y };
  if (button) msg.b = button;
  send(msg);
}

surface.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (!canControl()) return;
  const unit = e.deltaMode === 1 ? 1 / 3 : e.deltaMode === 2 ? 3 : 1 / 60;
  const [x, y] = norm(e.clientX, e.clientY);
  send({ type: 'scroll', dx: e.deltaX * unit, dy: e.deltaY * unit, x, y });
}, { passive: false });

/* ---------- sentuhan jari ---------- */

const TOUCH_MODES = ['mouse', 'scroll', 'off'];
const TAP_SLOP = 10;
const LONG_PRESS_MS = 550;
const SCROLL_STEP = 40;   // piksel jari per satu klik roda
const PINCH_SLOP = 12;    // perubahan jarak dua jari sebelum dianggap cubit
const PINCH_STEP = 45;    // piksel cubitan per satu langkah zoom

let touchMode = TOUCH_MODES.includes(store.get('tsunagupad.touch'))
  ? store.get('tsunagupad.touch') : 'mouse';
const touches = new Map();
let gesture = null;

function centroid() {
  let x = 0;
  let y = 0;
  for (const t of touches.values()) { x += t.x; y += t.y; }
  return { x: x / touches.size, y: y / touches.size };
}

function cancelTouches() {
  if (gesture) {
    clearTimeout(gesture.timer);
    if (gesture.kind === 'drag') sendMouseAt('up', gesture.lastX, gesture.lastY, 1);
  }
  touches.clear();
  gesture = null;
}

function longPress() {
  if (gesture?.kind === 'pending' && touchMode === 'mouse') {
    gesture.kind = 'long';
    sendMouseAt('click', gesture.x0, gesture.y0, 3);
  }
}

function touchDown(e) {
  // Tolak telapak tangan saat sedang menulis dengan Pencil.
  if (touchMode === 'off' || penDown || performance.now() - penLastUse < 500) return;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (touches.size === 1) {
    gesture = {
      kind: 'pending', x0: e.clientX, y0: e.clientY, lastX: e.clientX, lastY: e.clientY,
      timer: setTimeout(longPress, LONG_PRESS_MS),
    };
  } else if (touches.size === 2) {
    if (gesture?.kind === 'drag') sendMouseAt('up', gesture.lastX, gesture.lastY, 1);
    clearTimeout(gesture?.timer);
    const c = centroid();
    gesture = {
      kind: 'two', sx: c.x, sy: c.y, cx: c.x, cy: c.y, moved: false, t0: performance.now(),
      dist: touchSpread(), zoomAcc: 0,
    };
  }
}

function touchSpread() {
  const list = [...touches.values()];
  if (list.length < 2) return 0;
  return Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y);
}

/* Satu langkah zoom: Ctrl ditekan, roda digerakkan, lalu Ctrl dilepas. */
function zoomWheel(dy, at) {
  const [x, y] = norm(at.x, at.y);
  sendKey('down', 'ControlLeft', 'ControlLeft');
  send({ type: 'scroll', dx: 0, dy, x, y });
  sendKey('up', 'ControlLeft', 'ControlLeft');
}

function scrollBy(dx, dy, at) {
  const [x, y] = norm(at.x, at.y);
  send({ type: 'scroll', dx: -dx / SCROLL_STEP, dy: -dy / SCROLL_STEP, x, y });
}

function touchMove(e) {
  const t = touches.get(e.pointerId);
  if (!t || !gesture) return;
  t.x = e.clientX;
  t.y = e.clientY;

  if (gesture.kind === 'two') {
    const c = centroid();
    const spread = touchSpread();
    const pinch = spread - gesture.dist;
    if (Math.abs(pinch) > PINCH_SLOP) {
      // Cubit untuk zoom: aplikasi di Ubuntu memakai Ctrl dan roda untuk zoom.
      gesture.moved = true;
      gesture.zoomAcc += pinch;
      gesture.dist = spread;
      while (Math.abs(gesture.zoomAcc) >= PINCH_STEP) {
        zoomWheel(gesture.zoomAcc > 0 ? -1 : 1, c);
        gesture.zoomAcc += gesture.zoomAcc > 0 ? -PINCH_STEP : PINCH_STEP;
      }
      gesture.cx = c.x;
      gesture.cy = c.y;
      return;
    }
    if (Math.hypot(c.x - gesture.sx, c.y - gesture.sy) > TAP_SLOP) gesture.moved = true;
    if (gesture.moved) {
      scrollBy(c.x - gesture.cx, c.y - gesture.cy, c);
      gesture.cx = c.x;
      gesture.cy = c.y;
    }
    return;
  }

  if (gesture.kind === 'pending' && Math.hypot(e.clientX - gesture.x0, e.clientY - gesture.y0) > TAP_SLOP) {
    clearTimeout(gesture.timer);
    if (touchMode === 'mouse') {
      gesture.kind = 'drag';
      sendMouseAt('down', gesture.x0, gesture.y0, 1);
    } else {
      gesture.kind = 'scroll';
    }
  }
  if (gesture.kind === 'drag') {
    sendMouseAt('move', e.clientX, e.clientY);
  } else if (gesture.kind === 'scroll') {
    scrollBy(e.clientX - gesture.lastX, e.clientY - gesture.lastY, { x: e.clientX, y: e.clientY });
  }
  gesture.lastX = e.clientX;
  gesture.lastY = e.clientY;
}

function touchUp(e) {
  if (!touches.delete(e.pointerId) || !gesture) return;
  const g = gesture;

  if (g.kind === 'two') {
    if (touches.size === 0) {
      // Ketuk dua jari = klik kanan.
      if (!g.moved && performance.now() - g.t0 < 350 && touchMode === 'mouse') sendMouseAt('click', g.cx, g.cy, 3);
      gesture = null;
    }
    return;
  }
  clearTimeout(g.timer);
  if (g.kind === 'pending' && touchMode === 'mouse' && e.type === 'pointerup') sendMouseAt('click', g.x0, g.y0, 1);
  else if (g.kind === 'drag') sendMouseAt('up', e.clientX, e.clientY, 1);
  gesture = null;
}

/* ---------- pointer events (Pencil, mouse, jari) ---------- */

surface.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  collapseToolbar();
  if (!canControl()) return;
  pressStickyMods();

  if (e.pointerType === 'pen') {
    cancelTouches();
    penDown = true;
    surface.setPointerCapture(e.pointerId);
    sendPen('down', [e]);
  } else if (e.pointerType === 'mouse') {
    surface.setPointerCapture(e.pointerId);
    aturMouse(e, 0);        // sisa yang kabar lepasnya tidak pernah datang
    aturMouse(e, e.buttons & 7);
  } else {
    touchDown(e);
  }
});

surface.addEventListener('pointermove', (e) => {
  if (!canControl()) return;
  if (e.pointerType === 'pen') {
    // Pencil mengirim sekitar 240 titik per detik; ambil semuanya agar tulisan halus.
    if (penDown) sendPen('move', e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]);
    else sendPen('hover', [e]);   // iPad dengan fitur hover Pencil
  } else if (e.pointerType === 'mouse') {
    if (mouseDitekan && e.buttons && (e.buttons & 7) !== mouseDitekan) aturMouse(e, e.buttons & 7);
    else sendMouseAt('move', e.clientX, e.clientY);
  } else {
    touchMove(e);
  }
});

/* Yang dibatalkan sistem tidak selalu membawa letaknya: yang dipakai letak terakhir. */
const diTempat = (pointerType = '', pointerId = 0) => ({
  type: 'pointercancel', pointerType, pointerId, buttons: 0, clientX: lastPointer?.x ?? 0, clientY: lastPointer?.y ?? 0,
});

function endPointer(e) {
  if (e.type === 'pointercancel') e = diTempat(e.pointerType, e.pointerId);
  if (e.pointerType === 'pen') {
    if (penDown) {
      penDown = false;
      sendPen('up', [e]);
    }
  } else if (e.pointerType === 'mouse') {
    aturMouse(e, e.buttons & 7);
  } else {
    touchUp(e);
  }
  releaseStickyMods();
}

surface.addEventListener('pointerup', endPointer);
surface.addEventListener('pointercancel', endPointer);
surface.addEventListener('pointerleave', (e) => {
  if (e.pointerType === 'pen' && !penDown) sendPen('leave', []);
});

document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());

/* ---------- keyboard ---------- */

const sentKeys = new Map();     // yang sedang ditahan: tombol -> yang dikirim
const KBD_SENTINEL = ' ';   // agar tombol hapus tetap memicu event walau kolom "kosong"

function sendKey(kind, code, key) {
  send({ type: 'key', e: kind, code, key });
}

function lepasTombol(id) {
  sendKey('up', ...sentKeys.get(id));
  sentKeys.delete(id);
}

document.addEventListener('keydown', (e) => {
  if (!canControl()) return;
  const typing = document.activeElement === kbd;
  const named = e.key && e.key.length > 1 && !['Unidentified', 'Process', 'Dead'].includes(e.key);
  const combo = e.ctrlKey || e.metaKey || e.altKey;

  // Huruf biasa dari keyboard layar diketik lewat event "input" di bawah.
  if (typing && !named && !combo) return;
  if (!e.code && !named) return;

  e.preventDefault();
  const id = e.code || e.key;
  if (sentKeys.has(id) && !e.repeat) lepasTombol(id);     // ditekan lagi, lepasnya tidak dikabarkan
  sentKeys.set(id, [e.code || '', e.key || '']);
  sendKey('down', e.code || '', e.key || '');
});

document.addEventListener('keyup', (e) => {
  const id = e.code || e.key;
  if (!sentKeys.has(id)) return;
  e.preventDefault();
  lepasTombol(id);
  /* Selama Cmd ditahan, Safari tidak mengabari tombol lain yang dilepas. */
  if (e.key === 'Meta') {
    for (const lain of [...sentKeys.keys()]) if (!/^(Shift|Control|Alt|Meta)/.test(lain)) lepasTombol(lain);
  }
});

/* Sesudah fokusnya pindah (Cmd+Tab, tombol Home, pemberitahuan yang diketuk) tidak ada lagi
   kabar tombol dilepas; tanpa ini tombolnya tetap tertekan di laptop. */
function lepasSemua() {
  for (const id of [...sentKeys.keys()]) lepasTombol(id);
  if (penDown) endPointer(diTempat('pen'));
  if (mouseDitekan) endPointer(diTempat('mouse'));
  cancelTouches();
  releaseStickyMods();
}
window.addEventListener('blur', lepasSemua);

let composing = false;

function resetKbd() {
  kbd.value = KBD_SENTINEL;
  kbd.setSelectionRange(kbd.value.length, kbd.value.length);
}

function tapKey(code) {
  sendKey('down', code, code);
  sendKey('up', code, code);
}

/* Tempelan panjang dipotong-potong, supaya laptop sempat mengurus yang lain di antaranya. */
function ketikkan(teks) {
  const huruf = [...teks.replace(/\r\n?/g, '\n')].slice(0, 20000);
  for (let i = 0; i < huruf.length; i += 200) send({ type: 'text', s: huruf.slice(i, i + 200).join('') });
}

kbd.addEventListener('compositionstart', () => { composing = true; });
kbd.addEventListener('compositionend', (e) => {
  composing = false;
  if (e.data) ketikkan(e.data);
  resetKbd();
});
kbd.addEventListener('input', (e) => {
  if (composing || e.isComposing) return;
  if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') {
    tapKey('Enter');
  } else if (e.inputType === 'deleteContentBackward') {
    tapKey('Backspace');
  } else if (e.inputType?.startsWith('insert') && !e.inputType.includes('Composition')) {
    ketikkan(e.data || kbd.value.slice(KBD_SENTINEL.length));       // juga tempelan dan dikte
  }
  resetKbd();
});

/* ---------- toolbar ---------- */

let toolbarTimer = 0;

function collapseToolbar() {
  clearTimeout(toolbarTimer);
  toolbar.classList.remove('open');
}

function keepToolbarOpen() {
  clearTimeout(toolbarTimer);
  toolbarTimer = setTimeout(collapseToolbar, 5000);
}

$('handle').addEventListener('click', () => {
  toolbar.classList.toggle('open');
  if (toolbar.classList.contains('open')) keepToolbarOpen();
});

$('btn-kbd').addEventListener('click', () => {
  if (document.activeElement === kbd) {
    kbd.blur();
  } else {
    resetKbd();
    kbd.focus();
  }
  keepToolbarOpen();
});

function updateTouchLabel() {
  $('touch-label').textContent = t(`touch_${touchMode}`);
}

$('btn-touch').addEventListener('click', () => {
  touchMode = TOUCH_MODES[(TOUCH_MODES.indexOf(touchMode) + 1) % TOUCH_MODES.length];
  store.set('tsunagupad.touch', touchMode);
  cancelTouches();
  updateTouchLabel();
  keepToolbarOpen();
});

$('btn-lang').addEventListener('click', () => {
  lang = LANGS[(LANGS.indexOf(lang) + 1) % LANGS.length];
  store.set('tsunagupad.lang', lang);
  applyLanguage();
  keepToolbarOpen();
});

const root = document.documentElement;
const requestFs = root.requestFullscreen || root.webkitRequestFullscreen;
const exitFs = document.exitFullscreen || document.webkitExitFullscreen;
$('btn-full').hidden = standalone || !requestFs;
$('btn-full').addEventListener('click', () => {
  if (document.fullscreenElement || document.webkitFullscreenElement) exitFs.call(document);
  else requestFs.call(root);
  collapseToolbar();
});

hud.hidden = store.get('tsunagupad.hud') !== '1';
$('btn-info').addEventListener('click', () => {
  hud.hidden = !hud.hidden;
  store.set('tsunagupad.hud', hud.hidden ? '0' : '1');
  keepToolbarOpen();
});

$('btn-berkas').addEventListener('click', () => {
  collapseToolbar();
  $('pilih-berkas').click();
});
$('pilih-berkas').addEventListener('change', async (e) => {
  const dipilih = TsunaguBerkas.pilihDulu(e.target.files);
  e.target.value = '';
  berkas.tambah(await dipilih);
});

$('btn-reconnect').addEventListener('click', () => {
  collapseToolbar();
  connect();
});

/* ---------- bar pintasan (tambahan, bawaannya tersembunyi) ---------- */

const keybar = $('keybar');

const KEY_CODES = {
  escape: 'Escape', enter: 'Enter', space: 'Space', tab: 'Tab', equal: 'Equal', minus: 'Minus',
  bracketleft: 'BracketLeft', bracketright: 'BracketRight', left: 'ArrowLeft', right: 'ArrowRight',
  up: 'ArrowUp', down: 'ArrowDown', pageup: 'PageUp', pagedown: 'PageDown',
  delete: 'Delete', backspace: 'Backspace', home: 'Home', end: 'End',
};
const MOD_CODES = { shift: 'ShiftLeft', ctrl: 'ControlLeft', alt: 'AltLeft' };
const MOD_LABELS = { shift: 'Shift', ctrl: 'Ctrl', alt: 'Alt' };

function keyCode(name) {
  if (KEY_CODES[name]) return KEY_CODES[name];
  if (/^[a-z]$/.test(name)) return `Key${name.toUpperCase()}`;
  if (/^[0-9]$/.test(name)) return `Digit${name}`;
  return null;
}

function pressCombo(spec) {
  const parts = String(spec).toLowerCase().split('+').filter(Boolean);
  const base = keyCode(parts.pop());
  if (!base) return;
  const mods = parts.map((m) => MOD_CODES[m]).filter(Boolean);
  for (const m of mods) sendKey('down', m, m);
  sendKey('down', base, base);
  sendKey('up', base, base);
  for (const m of mods.reverse()) sendKey('up', m, m);
}

/* Modifier yang menempel: ditekan untuk sentuhan berikutnya, lalu dilepas.
   Berguna untuk Shift+klik, Ctrl+tarik, dan Alt+tarik tanpa keyboard. */
const stickyMods = new Set();

function renderSticky() {
  for (const btn of keybar.querySelectorAll('[data-mod]')) {
    btn.style.background = stickyMods.has(btn.dataset.mod) ? 'var(--accent)' : '';
    btn.style.color = stickyMods.has(btn.dataset.mod) ? 'var(--ink)' : '';
  }
}

function pressStickyMods() {
  for (const m of stickyMods) sendKey('down', MOD_CODES[m], MOD_CODES[m]);
}

function releaseStickyMods() {
  if (!stickyMods.size) return;
  for (const m of stickyMods) sendKey('up', MOD_CODES[m], MOD_CODES[m]);
  stickyMods.clear();
  renderSticky();
}

function buildKeybar(buttons) {
  keybar.textContent = '';
  for (const item of buttons) {
    if (item.sep) {
      const sep = document.createElement('div');
      sep.className = 'keybar-sep';
      keybar.appendChild(sep);
      continue;
    }
    const btn = document.createElement('button');
    if (item.mod && MOD_CODES[item.mod]) {
      btn.dataset.mod = item.mod;
      btn.textContent = MOD_LABELS[item.mod];
      btn.addEventListener('click', () => {
        if (stickyMods.has(item.mod)) stickyMods.delete(item.mod);
        else stickyMods.add(item.mod);
        renderSticky();
      });
    } else if (item.keys) {
      btn.textContent = item.label || item.keys;
      btn.addEventListener('click', () => {
        if (canControl()) pressCombo(item.keys);
      });
    } else if (item.click) {
      /* Klik di posisi Pencil terakhir, untuk aksi yang butuh klik kanan
         atau tengah tanpa gestur dua jari. */
      const button = { left: 1, middle: 2, right: 3 }[item.click] ?? 3;
      btn.textContent = item.label || item.click;
      btn.addEventListener('click', () => {
        if (canControl() && lastPointer) sendMouseAt('click', lastPointer.x, lastPointer.y, button);
      });
    } else {
      continue;
    }
    keybar.appendChild(btn);
  }
  renderSticky();
}

fetch('shortcuts.json')
  .then((r) => r.json())
  .then((cfg) => buildKeybar(Array.isArray(cfg) ? cfg : cfg.buttons || []))
  .catch(() => { $('btn-keys').hidden = true; });

keybar.hidden = store.get('tsunagupad.keybar') !== '1';
$('btn-keys').addEventListener('click', () => {
  keybar.hidden = !keybar.hidden;
  store.set('tsunagupad.keybar', keybar.hidden ? '0' : '1');
  keepToolbarOpen();
});

/* ---------- mulai ---------- */

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    lepasSemua();
    return;
  }
  const healthy = ws && ws.readyState === WebSocket.OPEN && (kabel ? kabel.hidup : pc && pc.connectionState === 'connected');
  if (!healthy) connect();
  else if (pc && video.paused) playVideo();
});

applyLanguage();
connect();
