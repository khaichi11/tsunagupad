/* Tsunagu-Pad, kanal aman untuk halaman iPad.
 *
 * Pasangan dari src/crypto.c. Halaman ini dibuka lewat http biasa, dan di
 * situ Safari tidak menyediakan crypto.subtle, jadi SHA-256, HMAC, dan
 * ChaCha20 ditulis sendiri di sini. Yang dipakai dari browser hanya
 * crypto.getRandomValues, yang tersedia juga tanpa https.
 *
 * Alurnya: server mengirim nonce, halaman menjawab dengan nonce sendiri dan
 * HMAC-SHA256(kode akses, nonce server, nonce iPad). Kode aksesnya tidak
 * pernah dikirim. Dari situ diturunkan kunci per arah; setiap pesan
 * dienkripsi ChaCha20 dan diberi HMAC atas nomor urut dan isinya.
 * SPDX-License-Identifier: MIT
 */
'use strict';

const TsunaguSecure = (() => {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const W = new Uint32Array(64);

  function concat(parts) {
    let n = 0;
    for (const p of parts) n += p.length;
    const out = new Uint8Array(n);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }

  function sha256(data) {
    const bits = data.length * 8;
    const padded = new Uint8Array(((data.length + 9 + 63) >> 6) << 6);
    padded.set(data);
    padded[data.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, Math.floor(bits / 0x100000000));
    view.setUint32(padded.length - 4, bits >>> 0);

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = view.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const a = W[i - 15], b = W[i - 2];
        const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
        const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K[i] + W[i]) | 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0;
        d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
      h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
    }
    const out = new Uint8Array(32);
    const ov = new DataView(out.buffer);
    [h0, h1, h2, h3, h4, h5, h6, h7].forEach((v, i) => ov.setUint32(i * 4, v));
    return out;
  }

  function hmac(key, ...parts) {
    let k = key.length > 64 ? sha256(key) : key;
    const block = new Uint8Array(64);
    block.set(k);
    const ipad = block.map((b) => b ^ 0x36);
    const opad = block.map((b) => b ^ 0x5c);
    return sha256(concat([opad, sha256(concat([ipad, ...parts]))]));
  }

  /* ChaCha20 RFC 8439; data diubah di tempat. Dibuka tanpa fungsi kecil dan bekerja per
   * kata 32 bit supaya berkas besar tidak menunggu enkripsi. */
  function chacha20(key, nonce, counter, data) {
    const kv = new DataView(key.buffer, key.byteOffset, 32);
    const nv = new DataView(nonce.buffer, nonce.byteOffset, 12);
    const k0 = kv.getInt32(0, true), k1 = kv.getInt32(4, true), k2 = kv.getInt32(8, true), k3 = kv.getInt32(12, true);
    const k4 = kv.getInt32(16, true), k5 = kv.getInt32(20, true), k6 = kv.getInt32(24, true), k7 = kv.getInt32(28, true);
    const n0 = nv.getInt32(0, true), n1 = nv.getInt32(4, true), n2 = nv.getInt32(8, true);
    /* Semua perangkat yang didukung little-endian, sama dengan urutan byte ChaCha20. */
    const kata = data.byteOffset % 4 === 0 ? new Int32Array(data.buffer, data.byteOffset, data.length >> 2) : null;
    const block = new Int32Array(16);
    const byte = new Uint8Array(block.buffer);
    let c = counter | 0;
    for (let off = 0; off < data.length; off += 64, c = (c + 1) | 0) {
      let x0 = 0x61707865, x1 = 0x3320646e, x2 = 0x79622d32, x3 = 0x6b206574;
      let x4 = k0, x5 = k1, x6 = k2, x7 = k3, x8 = k4, x9 = k5, x10 = k6, x11 = k7;
      let x12 = c, x13 = n0, x14 = n1, x15 = n2;
      for (let i = 0; i < 10; i++) {
        x0 = (x0 + x4) | 0; x12 ^= x0; x12 = (x12 << 16) | (x12 >>> 16); x8 = (x8 + x12) | 0; x4 ^= x8; x4 = (x4 << 12) | (x4 >>> 20);
        x0 = (x0 + x4) | 0; x12 ^= x0; x12 = (x12 << 8) | (x12 >>> 24); x8 = (x8 + x12) | 0; x4 ^= x8; x4 = (x4 << 7) | (x4 >>> 25);
        x1 = (x1 + x5) | 0; x13 ^= x1; x13 = (x13 << 16) | (x13 >>> 16); x9 = (x9 + x13) | 0; x5 ^= x9; x5 = (x5 << 12) | (x5 >>> 20);
        x1 = (x1 + x5) | 0; x13 ^= x1; x13 = (x13 << 8) | (x13 >>> 24); x9 = (x9 + x13) | 0; x5 ^= x9; x5 = (x5 << 7) | (x5 >>> 25);
        x2 = (x2 + x6) | 0; x14 ^= x2; x14 = (x14 << 16) | (x14 >>> 16); x10 = (x10 + x14) | 0; x6 ^= x10; x6 = (x6 << 12) | (x6 >>> 20);
        x2 = (x2 + x6) | 0; x14 ^= x2; x14 = (x14 << 8) | (x14 >>> 24); x10 = (x10 + x14) | 0; x6 ^= x10; x6 = (x6 << 7) | (x6 >>> 25);
        x3 = (x3 + x7) | 0; x15 ^= x3; x15 = (x15 << 16) | (x15 >>> 16); x11 = (x11 + x15) | 0; x7 ^= x11; x7 = (x7 << 12) | (x7 >>> 20);
        x3 = (x3 + x7) | 0; x15 ^= x3; x15 = (x15 << 8) | (x15 >>> 24); x11 = (x11 + x15) | 0; x7 ^= x11; x7 = (x7 << 7) | (x7 >>> 25);
        x0 = (x0 + x5) | 0; x15 ^= x0; x15 = (x15 << 16) | (x15 >>> 16); x10 = (x10 + x15) | 0; x5 ^= x10; x5 = (x5 << 12) | (x5 >>> 20);
        x0 = (x0 + x5) | 0; x15 ^= x0; x15 = (x15 << 8) | (x15 >>> 24); x10 = (x10 + x15) | 0; x5 ^= x10; x5 = (x5 << 7) | (x5 >>> 25);
        x1 = (x1 + x6) | 0; x12 ^= x1; x12 = (x12 << 16) | (x12 >>> 16); x11 = (x11 + x12) | 0; x6 ^= x11; x6 = (x6 << 12) | (x6 >>> 20);
        x1 = (x1 + x6) | 0; x12 ^= x1; x12 = (x12 << 8) | (x12 >>> 24); x11 = (x11 + x12) | 0; x6 ^= x11; x6 = (x6 << 7) | (x6 >>> 25);
        x2 = (x2 + x7) | 0; x13 ^= x2; x13 = (x13 << 16) | (x13 >>> 16); x8 = (x8 + x13) | 0; x7 ^= x8; x7 = (x7 << 12) | (x7 >>> 20);
        x2 = (x2 + x7) | 0; x13 ^= x2; x13 = (x13 << 8) | (x13 >>> 24); x8 = (x8 + x13) | 0; x7 ^= x8; x7 = (x7 << 7) | (x7 >>> 25);
        x3 = (x3 + x4) | 0; x14 ^= x3; x14 = (x14 << 16) | (x14 >>> 16); x9 = (x9 + x14) | 0; x4 ^= x9; x4 = (x4 << 12) | (x4 >>> 20);
        x3 = (x3 + x4) | 0; x14 ^= x3; x14 = (x14 << 8) | (x14 >>> 24); x9 = (x9 + x14) | 0; x4 ^= x9; x4 = (x4 << 7) | (x4 >>> 25);
      }
      x0 = (x0 + 0x61707865) | 0; x1 = (x1 + 0x3320646e) | 0; x2 = (x2 + 0x79622d32) | 0; x3 = (x3 + 0x6b206574) | 0;
      x4 = (x4 + k0) | 0; x5 = (x5 + k1) | 0; x6 = (x6 + k2) | 0; x7 = (x7 + k3) | 0;
      x8 = (x8 + k4) | 0; x9 = (x9 + k5) | 0; x10 = (x10 + k6) | 0; x11 = (x11 + k7) | 0;
      x12 = (x12 + c) | 0; x13 = (x13 + n0) | 0; x14 = (x14 + n1) | 0; x15 = (x15 + n2) | 0;
      if (kata && data.length - off >= 64) {
        const o = off >> 2;
        kata[o] ^= x0; kata[o + 1] ^= x1; kata[o + 2] ^= x2; kata[o + 3] ^= x3;
        kata[o + 4] ^= x4; kata[o + 5] ^= x5; kata[o + 6] ^= x6; kata[o + 7] ^= x7;
        kata[o + 8] ^= x8; kata[o + 9] ^= x9; kata[o + 10] ^= x10; kata[o + 11] ^= x11;
        kata[o + 12] ^= x12; kata[o + 13] ^= x13; kata[o + 14] ^= x14; kata[o + 15] ^= x15;
      } else {
        block[0] = x0; block[1] = x1; block[2] = x2; block[3] = x3; block[4] = x4; block[5] = x5; block[6] = x6; block[7] = x7;
        block[8] = x8; block[9] = x9; block[10] = x10; block[11] = x11; block[12] = x12; block[13] = x13; block[14] = x14; block[15] = x15;
        const n = Math.min(64, data.length - off);
        for (let i = 0; i < n; i++) data[off + i] ^= byte[i];
      }
    }
    return data;
  }

  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function b64(bytes) {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }

  function unb64(text) {
    const s = atob(text);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function random(n) {
    const out = new Uint8Array(n);
    crypto.getRandomValues(out);
    return out;
  }

  function seqBytes(seq) {
    const out = new Uint8Array(8);
    const v = new DataView(out.buffer);
    v.setUint32(0, Math.floor(seq / 0x100000000));
    v.setUint32(4, seq >>> 0);
    return out;
  }

  function equal(a, b) {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
  }

  /* Satu sambungan WebSocket = satu kanal. */
  class Channel {
    constructor(token, serverNonce) {
      const key = enc.encode(token);
      const sn = unb64(serverNonce);
      if (sn.length !== 32) throw new Error('nonce');
      const cn = random(32);
      const derive = (label) => hmac(key, enc.encode(label), new Uint8Array([0]), sn, cn);
      this.hello = { type: 'hello', v: 2, nonce: b64(cn), proof: b64(derive('tsunagupad auth')) };
      this.sn = sn;
      this.cn = cn;
      this.txEnc = derive('tsunagupad c2s enc');
      this.txMac = derive('tsunagupad c2s mac');
      this.rxEnc = derive('tsunagupad s2c enc');
      this.rxMac = derive('tsunagupad s2c mac');
      this.txSeq = 0;
      this.rxSeq = 0;
    }

    /* Bukti bahwa perangkat ini memegang rahasianya, tanpa mengirim rahasia itu. */
    buktiPerangkat(rahasia) {
      return b64(hmac(rahasia, enc.encode('tsunagupad device'), new Uint8Array([0]), this.sn, this.cn));
    }

    seal(msg) {
      return this.sealBytes(enc.encode(JSON.stringify(msg)));
    }

    /* Pesan biner (berkas, teks untuk papan klip); isi body ditimpa. */
    sealBytes(body) {
      const seq = seqBytes(++this.txSeq);
      const nonce = new Uint8Array(12);
      nonce.set(seq, 4);
      chacha20(this.txEnc, nonce, 0, body);
      const frame = new Uint8Array(40 + body.length);
      frame.set(seq, 0);
      frame.set(hmac(this.txMac, seq, body), 8);
      frame.set(body, 40);
      return frame.buffer;
    }

    /* Mengembalikan pesan, atau null bila bingkainya palsu atau tidak berurutan. */
    open(buffer) {
      const body = this.openBytes(buffer);
      if (!body) return null;
      try { return JSON.parse(dec.decode(body)); } catch { return null; }
    }

    /* Isi mentahnya. Pesan JSON selalu diawali '{'; selain itu pesan biner. */
    openBytes(buffer) {
      const frame = new Uint8Array(buffer);
      if (frame.length < 40) return null;
      const seq = frame.subarray(0, 8);
      if (!equal(seq, seqBytes(this.rxSeq + 1))) return null;
      const body = frame.slice(40);
      if (!equal(hmac(this.rxMac, seq, body), frame.subarray(8, 40))) return null;
      this.rxSeq++;
      const nonce = new Uint8Array(12);
      nonce.set(seq, 4);
      return chacha20(this.rxEnc, nonce, 0, body);
    }
  }

  /* Identitas perangkat: rahasia acak 32 byte yang dibuat sekali dan disimpan di
   * perangkat ini. Komputer hanya mengenal perangkat yang pernah diizinkan di
   * layarnya; orang lain yang ikut memindai QR tetap harus diizinkan dulu. Bila penyimpanan
   * browsernya dimatikan, rahasianya tetap satu selama halamannya terbuka. */
  let ini = null;
  function perangkat() {
    if (ini) return ini;
    let rahasia = null;
    try {
      const s = localStorage.getItem('tsunagupad.perangkat');
      if (s) rahasia = unb64(s);
    } catch { /* mode privat */ }
    if (!rahasia || rahasia.length !== 32) {
      rahasia = random(32);
      try { localStorage.setItem('tsunagupad.perangkat', b64(rahasia)); } catch { /* mode privat */ }
    }
    const sidik = Array.from(sha256(rahasia), (x) => x.toString(16).padStart(2, '0')).join('');
    const ua = navigator.userAgent || '';
    const jenis = /iPad|Macintosh.*Mobile|Macintosh/.test(ua) && navigator.maxTouchPoints > 1 ? 'iPad'
      : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows'
        : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Perangkat';
    const peramban = /CriOS|Chrome/.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : '';
    ini = { rahasia, sidik, nama: `${jenis}${peramban ? ` (${peramban})` : ''}` };
    return ini;
  }

  /* Pesan hello lengkap: bukti kode akses + bukti perangkat. */
  function helloLengkap(channel, tambahan = {}) {
    const p = perangkat();
    return { ...channel.hello, pid: p.sidik, pproof: channel.buktiPerangkat(p.rahasia), nama: p.nama, ...tambahan };
  }

  /* Dikirim (terenkripsi) saat komputer meminta izin, supaya setelah diizinkan
   * komputer bisa mengenali perangkat ini lain kali. */
  function pesanDaftar() {
    return { type: 'daftar', secret: b64(perangkat().rahasia) };
  }

  return { Channel, sha256, hmac, chacha20, b64, unb64, perangkat, helloLengkap, pesanDaftar };
})();
