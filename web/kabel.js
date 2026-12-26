/* Penerima jalur kabel USB-C (pasangannya src/kabel.c).
 *
 * Komputer hanya mengirim bagian layar yang berubah sebagai potongan JPEG.
 * Potongan itu digambar ke kanvas, lalu frame-nya dijawab supaya komputer tahu
 * kapan boleh mengirim lagi. Kursor digambar di sini, jadi tidak ikut
 * menunggu frame.
 * SPDX-License-Identifier: MIT
 */
'use strict';

/* eslint-disable-next-line no-unused-vars */
class TsunaguKabel {
  /* tempat: { kanvas, kursor, bidang }; saat: { mulai(), putus() } */
  constructor(alamat, tempat, saat) {
    this.kanvas = tempat.kanvas;
    this.kursor = tempat.kursor;
    this.bidang = tempat.bidang;
    this.ctx = this.kanvas.getContext('2d', { alpha: false });
    this.saat = saat;
    this.antre = Promise.resolve();
    this.frame = 0;
    this.byte = 0;
    this.jeda = 0;          // ms dari tangkap layar sampai tergambar (tanpa waktu kabel)
    this.lebar = 0;
    this.tinggi = 0;
    this.adaKursor = false; // bentuk kursor sudah diterima
    this.titik = null;      // letak kursor di komputer
    this.pakaiMouse = false;
    this.tutup = false;

    const ws = new WebSocket(alamat);
    ws.binaryType = 'arraybuffer';
    ws.onmessage = (ev) => this.terima(ev.data);
    ws.onclose = () => { if (!this.tutup) this.saat.putus?.(); };
    this.ws = ws;

    /* Mouse di atas gambar: cukup kursor sistem, tanpa jeda sama sekali. */
    this.lihatMouse = (e) => {
      const pakai = e.pointerType === 'mouse' && e.type !== 'pointerleave';
      if (pakai !== this.pakaiMouse) { this.pakaiMouse = pakai; this.taruhKursor(); }
    };
    for (const n of ['pointermove', 'pointerdown', 'pointerleave']) this.bidang.addEventListener(n, this.lihatMouse);
    this.ubahUkuran = () => this.taruhKursor();
    addEventListener('resize', this.ubahUkuran);
  }

  get hidup() { return this.ws.readyState === WebSocket.OPEN; }

  terima(buf) {
    const d = new DataView(buf);
    const id = d.getUint32(0, true);
    if (id === 0) {
      this.antre = this.antre.then(() => this.bentukKursor(d, buf)).catch((err) => console.error(err));
      return;
    }
    const w = d.getUint16(4, true), h = d.getUint16(6, true), n = d.getUint16(8, true);
    const ms = d.getUint16(10, true), kx = d.getInt16(12, true), ky = d.getInt16(14, true);
    const datang = performance.now();
    const potong = [];
    let p = 16;
    for (let i = 0; i < n; i++) {
      const x = d.getUint16(p, true), y = d.getUint16(p + 2, true), len = d.getUint32(p + 8, true);
      p += 12;
      const blob = new Blob([new Uint8Array(buf, p, len)], { type: 'image/jpeg' });
      potong.push({ x, y, gambar: createImageBitmap(blob).catch(() => null) });
      p += len;
    }
    this.byte += buf.byteLength;
    /* Didekode bersamaan, digambar menurut urutan datangnya. */
    this.antre = this.antre.then(async () => {
      if (this.tutup) return;
      const siap = await Promise.all(potong.map((q) => q.gambar));
      if (this.tutup) return;
      if (this.kanvas.width !== w || this.kanvas.height !== h) {
        this.kanvas.width = w;
        this.kanvas.height = h;
      }
      this.lebar = w;
      this.tinggi = h;
      siap.forEach((g, i) => {
        if (!g) return;
        this.ctx.drawImage(g, potong[i].x, potong[i].y);
        g.close();
      });
      this.titik = kx >= 0 ? [kx, ky] : null;
      this.taruhKursor();
      if (this.hidup) this.ws.send(`a${id}`);
      if (n) {
        this.frame++;
        this.jeda += (ms + performance.now() - datang - this.jeda) * 0.1;
        this.saat.mulai?.();
      }
    }).catch((err) => console.error(err));
  }

  bentukKursor(d, buf) {
    const w = d.getUint16(4, true), h = d.getUint16(6, true);
    this.hx = d.getUint16(8, true);
    this.hy = d.getUint16(10, true);
    const k = this.kursor;
    k.width = w;
    k.height = h;
    k.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(buf.slice(12, 12 + w * h * 4)), w, h), 0, 0);
    this.adaKursor = true;
    this.bidang.style.cursor = w <= 128 && h <= 128 ? `url(${k.toDataURL()}) ${this.hx} ${this.hy}, default` : 'default';
    this.taruhKursor();
  }

  /* Kotak gambar di halaman, tanpa bingkai hitamnya. */
  kotak() {
    const r = this.kanvas.getBoundingClientRect();
    const s = Math.min(r.width / (this.lebar || 1), r.height / (this.tinggi || 1));
    const w = this.lebar * s, h = this.tinggi * s;
    return { x: r.left + (r.width - w) / 2, y: r.top + (r.height - h) / 2, w, h, s };
  }

  taruhKursor() {
    const tampil = this.adaKursor && this.titik && !this.pakaiMouse;
    this.kursor.hidden = !tampil;
    if (!tampil) return;
    const q = this.kotak();
    this.kursor.style.transform = `translate(${q.x + (this.titik[0] - this.hx) * q.s}px, ${q.y + (this.titik[1] - this.hy) * q.s}px) scale(${q.s})`;
  }

  berhenti() {
    this.tutup = true;
    this.ws.close();
    this.kursor.hidden = true;
    this.bidang.style.cursor = '';
    for (const n of ['pointermove', 'pointerdown', 'pointerleave']) this.bidang.removeEventListener(n, this.lihatMouse);
    removeEventListener('resize', this.ubahUkuran);
  }
}
