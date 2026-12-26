/* Tsunagu-Pad, layar perangkat lain di kanvas, dan tangan yang menyentuhnya dari laptop.
 * Dipakai jendela layar HP (web/hp.js) dan iPad (web/ipad.js). Gambarnya H.264, dibuka
 * WebCodecs tanpa penyangga; bentuk pesannya di src/hp.h.
 * SPDX-License-Identifier: MIT
 */
'use strict';

/* Gerakan mouse dikabarkan begitu datang; pointermove menunggu layar laptop digambar dulu. */
/* eslint-disable-next-line no-unused-vars */
const TSUNAGU_GERAK = 'onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove';

/* Tiap sekian byte gambar yang diterima, programnya dikabari (KABAR_TERIMA di src/hp.h). */
const TSUNAGU_KABAR = 1024 * 1024;

/* eslint-disable-next-line no-unused-vars */
class TsunaguGambar {
  /* saat: { tampil(): gambar baru tergambar, minta(): perlu gambar utuh,
   *         terima(): sudah menerima TSUNAGU_KABAR byte lagi,
   *         tidakBisa(): browser ini tidak bisa menampilkannya }
   * sabar: pengirimnya jarang mengirim gambar utuh (iPad), jadi tidak ada gambar yang boleh
   *        dilompati; bila tertinggal, yang di antaranya hanya tidak digambar. */
  constructor(kanvas, saat, { sabar = false } = {}) {
    this.kanvas = kanvas;
    this.ctx = kanvas.getContext('2d', { alpha: false, desynchronized: true });
    this.saat = saat;
    this.sabar = sabar;
    this.dekoder = null;
    this.setelan = null;
    this.awalan = null;
    this.tunggu = true;         // sampai gambar utuh berikutnya
    this.waktu = 0;
    this.galat = [];
    this.tergambar = 0;
    this.diminta = 0;
    this.belum = 0;             // byte yang belum dikabarkan
    this.statistik = { frame: 0, byte: 0, buang: 0 };
  }

  /* Pesan K: lebar dan tinggi, lalu SPS dan PPS. */
  konfig(d) {
    const nal = TsunaguGambar.pecah(d.subarray(4)).map((n) => ((n[0] & 31) === 7 ? TsunaguGambar.tanpaTahan(n) : n));
    this.awalan = Uint8Array.from(nal.flatMap((n) => [0, 0, 0, 1, ...n]));
    const sps = nal.find((n) => (n[0] & 31) === 7);
    const codec = sps ? `avc1.${Array.from(sps.subarray(1, 4), (x) => x.toString(16).padStart(2, '0')).join('')}` : 'avc1.42e028';
    this.setelan = { codec, codedWidth: d[0] | d[1] << 8, codedHeight: d[2] | d[3] << 8, optimizeForLatency: true };
    this.#buka();
  }

  /* Pesan V: tanda gambar utuh, 4 byte waktu, lalu gambarnya. */
  bingkai(d) {
    this.belum += d.length;
    while (this.belum >= TSUNAGU_KABAR) { this.belum -= TSUNAGU_KABAR; this.saat.terima(); }
    if (!this.setelan) return;
    const utuh = (d[0] & 1) === 1;
    this.statistik.byte += d.length;
    if (this.dekoder?.state !== 'configured') {
      if (utuh) this.#buka();
      if (this.dekoder?.state !== 'configured') { this.#lewat(); return; }
    }
    /* Lebih baik melompat ke gambar terbaru daripada tertinggal di belakang. */
    if (!utuh && (this.tunggu || (!this.sabar && this.dekoder.decodeQueueSize > 8))) { this.#lewat(); return; }
    let data = d.subarray(5);
    if (utuh) {
      const g = new Uint8Array(this.awalan.length + data.length);
      g.set(this.awalan);
      g.set(data, this.awalan.length);
      data = g;
      this.tunggu = false;
    }
    this.dekoder.decode(new EncodedVideoChunk({ type: utuh ? 'key' : 'delta', timestamp: this.waktu += 1000, data }));
  }

  /* Sumbernya berhenti; gambar berikutnya dimulai dengan setelan baru. */
  habis() {
    if (this.dekoder && this.dekoder.state !== 'closed') this.dekoder.close();
    this.dekoder = null;
    this.setelan = null;
  }

  #buka() {
    if (typeof VideoDecoder === 'undefined') { this.saat.tidakBisa(); return; }
    if (this.dekoder && this.dekoder.state !== 'closed') this.dekoder.close();
    const d = new VideoDecoder({
      output: (f) => {
        const kini = performance.now();
        /* Mengejar ketinggalan: yang di antaranya tidak perlu digambar. */
        if (d.decodeQueueSize > 3 && kini - this.tergambar < 100) { f.close(); return; }
        this.tergambar = kini;
        if (this.kanvas.width !== f.displayWidth || this.kanvas.height !== f.displayHeight) {
          this.kanvas.width = f.displayWidth;
          this.kanvas.height = f.displayHeight;
        }
        this.ctx.drawImage(f, 0, 0);
        f.close();
        this.statistik.frame++;
        this.saat.tampil();
      },
      error: (e) => {
        console.warn('dekoder:', e.message);
        if (this.dekoder !== d) return;
        this.tunggu = true;
        const kini = performance.now();
        this.galat = [...this.galat.filter((t) => kini - t < 10000), kini];
        if (e.name === 'NotSupportedError' || this.galat.length > 4) this.saat.tidakBisa();
        else this.#minta(true);
      },
    });
    this.dekoder = d;
    this.tunggu = true;
    d.configure(this.setelan);
  }

  #lewat() {
    this.statistik.buang++;
    this.tunggu = true;
    if (!this.sabar) this.#minta(false);
  }

  #minta(paksa) {
    const kini = performance.now();
    if (!paksa && kini - this.diminta < 500) return;
    this.diminta = kini;
    this.saat.minta();
  }

  /* Letak gambarnya di dalam kanvas, dalam piksel halaman. */
  kotak() {
    const r = this.kanvas.getBoundingClientRect(), w = this.kanvas.width || 1, h = this.kanvas.height || 1;
    const s = Math.min(r.width / w, r.height / h);
    return { x: r.left + (r.width - w * s) / 2, y: r.top + (r.height - h * s) / 2, w: w * s, h: h * s };
  }

  /* Titik di halaman -> letaknya di layar perangkat (0..1), atau null bila di luarnya. */
  titik(x, y, jepit) {
    const k = this.kotak(), u = (x - k.x) / k.w, v = (y - k.y) / k.h;
    if (!jepit && (u < 0 || u > 1 || v < 0 || v > 1)) return null;
    return [Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, v))];
  }

  /* Jendela tanpa bilah alamat mengikuti bentuk layar perangkatnya, juga saat diputar. */
  static pasJendela(w, h, maks, bilah) {
    if (!w || !h || document.fullscreenElement || !matchMedia('(display-mode: standalone)').matches) return;
    const bx = outerWidth - innerWidth, by = outerHeight - innerHeight;
    const s = Math.min((screen.availWidth * 0.9 - bx) / w, (screen.availHeight * 0.9 - by - bilah) / h, maks / Math.max(w, h));
    resizeTo(Math.round(w * s) + bx, Math.round(h * s) + by + bilah);
  }

  /* Annex B -> isi tiap NAL. */
  static pecah(b) {
    const nal = [];
    let awal = -1;
    for (let i = 0; i + 2 < b.length; i++) {
      if (b[i] || b[i + 1] || b[i + 2] !== 1) continue;
      if (awal >= 0) nal.push(b.subarray(awal, b[i - 1] ? i : i - 1));
      awal = i + 3;
      i += 2;
    }
    if (awal >= 0) nal.push(b.subarray(awal));
    return nal;
  }

  /* SPS dari iPad dan banyak HP tidak menyebut bahwa urutan gambarnya tidak pernah ditukar.
   * Tanpa keterangan itu sebagian dekoder menahan beberapa gambar dulu, dan yang terakhir
   * baru tampil saat layarnya berubah lagi. Di sini keterangannya ditambahkan (H.264,
   * lampiran E: bitstream_restriction). */
  static tanpaTahan(sps) {
    const isi = [];
    for (let i = 1; i < sps.length; i++) if (!(i > 2 && sps[i] === 3 && !sps[i - 1] && !sps[i - 2])) isi.push(sps[i]);
    const b = isi.map((x) => x.toString(2).padStart(8, '0')).join('');
    let p = 24;
    const u = (n) => { p += n; return parseInt(b.slice(p - n, p), 2); };
    const ue = () => { let n = 0; while (b[p + n] === '0') n++; p += n; return u(n + 1) - 1; };
    const lewati = (n) => { while (n-- > 0 && p < b.length) ue(); };
    const tulis = (v) => { const s = (v + 1).toString(2); return '0'.repeat(s.length - 1) + s; };
    lewati(1);
    if ([100, 110, 122, 244, 44, 83, 86, 118, 128].includes(isi[0])) {
      const warna = ue();
      if (warna === 3) p++;
      lewati(2);
      p++;
      if (u(1))
        for (let i = 0; i < (warna === 3 ? 12 : 8); i++)
          if (u(1))
            for (let j = 0, lalu = 8, kini = 8; j < (i < 6 ? 16 : 64) && kini; j++) {
              const k = ue();
              kini = (lalu + (k & 1 ? (k + 1) / 2 : -k / 2) + 256) % 256;
              lalu = kini || lalu;
            }
    }
    lewati(1);
    const urutan = ue();
    if (urutan === 0) lewati(1);
    else if (urutan === 1) { p++; lewati(2); lewati(ue()); }
    const rujukan = ue();
    p++;
    lewati(2);
    if (!u(1)) p++;
    p++;
    if (u(1)) lewati(4);
    let kepala;
    if (u(1)) {
      if (u(1) && u(8) === 255) p += 32;                        // bentuk piksel
      if (u(1)) p++;
      if (u(1)) { p += 4; if (u(1)) p += 24; }                  // warna
      if (u(1)) lewati(2);
      if (u(1)) p += 65;                                        // waktu
      let hrd = 0;
      for (let i = 0; i < 2; i++)
        if (u(1)) {
          hrd = 1;
          const n = ue() + 1;
          p += 8;
          for (let j = 0; j < n; j++) { lewati(2); p++; }
          p += 20;
        }
      p += hrd + 1;
      if (b[p] !== '0') return sps;                             // sudah disebutkan, atau isinya tidak dikenal
      kepala = b.slice(0, p);
    } else {
      if (p > b.length) return sps;
      kepala = `${b.slice(0, p - 1)}100000000`;
    }
    const baru = `${kepala}11${[2, 1, 16, 16, 0, Math.max(1, rujukan)].map(tulis).join('')}1`;
    const jadi = [sps[0]];
    let nol = 0;
    for (const x of baru.match(/.{1,8}/g)) {
      const v = parseInt(x.padEnd(8, '0'), 2);
      if (nol > 1 && v < 4) { jadi.push(3); nol = 0; }
      jadi.push(v);
      nol = v ? 0 : nol + 1;
    }
    return Uint8Array.from(jadi);
  }
}

/* Roda dan geseran dua jari di touchpad menjadi satu jari yang menggeser layar. */
/* eslint-disable-next-line no-unused-vars */
class TsunaguGeser {
  /* saat: { turun(p), gerak(p), angkat(p) } dengan p = [u, v] di layar perangkat */
  constructor(gambar, saat) {
    this.gambar = gambar;
    this.saat = saat;
    this.jari = null;           // { kini: [u, v], tuju: [u, v], akhir }
    this.timer = 0;
  }

  roda(e) {
    const satu = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 400 : 1;
    /* Sampai di tepi: jarinya diangkat dan mulai lagi dari letak mouse. */
    if (this.jari?.tuju.some((t) => t < 0.03 || t > 0.97)) this.lepas();
    if (!this.jari) {
      const p = this.gambar.titik(e.clientX, e.clientY, false);
      if (!p) return;
      /* Geseran dari tepi layar milik sistem: beranda, pusat kontrol, kembali. */
      const awal = p.map((t) => Math.min(0.9, Math.max(0.1, t)));
      this.jari = { kini: awal, tuju: awal, akhir: 0 };
      this.saat.turun(awal);
    }
    const k = this.gambar.kotak(), j = this.jari;
    j.tuju = [j.tuju[0] - e.deltaX * satu * 0.8 / k.w, j.tuju[1] - e.deltaY * satu * 0.8 / k.h].map((t) => Math.min(1, Math.max(0, t)));
    j.akhir = performance.now();
    if (!this.timer) this.#langkah();
  }

  /* Satu lekuk roda dibagi menjadi beberapa langkah kecil supaya geserannya halus. */
  #langkah() {
    const j = this.jari, jauh = Math.max(...j.tuju.map((t, i) => Math.abs(t - j.kini[i])));
    if (jauh > 0) {
      j.kini = jauh < 0.002 ? j.tuju : j.kini.map((t, i) => t + (j.tuju[i] - t) * 0.45);
      this.saat.gerak(j.kini);
    } else if (performance.now() - j.akhir > 90) {
      this.lepas();
      return;
    }
    this.timer = setTimeout(() => this.#langkah(), 11);
  }

  lepas() {
    clearTimeout(this.timer);
    this.timer = 0;
    const j = this.jari;
    this.jari = null;
    if (j) this.saat.angkat(j.kini);
  }
}
