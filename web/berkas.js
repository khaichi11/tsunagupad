/* Tsunagu-Pad, kirim dan terima berkas lewat sambungan yang sudah ada.
 * Pasangan dari src/berkas.c; bentuk pesannya dijelaskan di sana. Dipakai halaman
 * iPad, halaman pemasangan, dan jendela layar HP.
 * SPDX-License-Identifier: MIT
 */
'use strict';

const TsunaguBerkas = (() => {
  const TAWAR = 1, ISI = 2, HABIS = 3, TERIMA = 4, SELESAI = 5, GAGAL = 6, BATAL = 7;
  const POTONG = 60 * 1024;
  const JENDELA = 1024 * 1024;      // paling banyak yang boleh belum dilaporkan penerima
  const BLOK = 16 * POTONG;         // sekali baca dari berkas
  const LAPOR = 256 * 1024;
  const GABUNG = 8 * 1024 * 1024;   // potongan masuk dijadikan Blob supaya tidak menumpuk di memori

  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const JENIS = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', heic: 'image/heic', webp: 'image/webp',
    mp4: 'video/mp4', mov: 'video/quicktime', pdf: 'application/pdf', txt: 'text/plain',
  };

  class Berkas {
    /* kirim(Uint8Array): pesan lengkap diawali 'F'. berubah(item): tampilannya perlu digambar ulang.
     * item = { nama, ukuran, jalan, masuk, keadaan: antre|jalan|selesai|gagal, sebab, url } */
    constructor(kirim, berubah) {
      this.kirim = kirim;
      this.berubah = berubah;
      this.siap = false;
      this.nomor = 0;
      this.antre = [];
      this.keluar = null;
      this.masuk = new Map();
    }

    /* Sambungan sudah masuk; yang tertunda dilanjutkan dari awal. */
    tersambung() {
      this.siap = true;
      this.#berikutnya();
    }

    putus() {
      this.siap = false;
      if (this.keluar) {
        const it = this.keluar;
        this.keluar = null;
        it.jalan = 0;
        it.keadaan = 'antre';
        this.antre.unshift(it);
        it.bangun?.();
        this.berubah(it);
      }
      for (const it of this.masuk.values()) this.#akhiri(it, 'gagal', '');
      this.masuk.clear();
    }

    tambah(files) {
      for (const f of files) {
        const it = { file: f, nama: f.name, ukuran: f.size, jalan: 0, masuk: false, keadaan: 'antre' };
        this.antre.push(it);
        this.berubah(it);
      }
      this.#berikutnya();
    }

    /* Isi pesan sesudah 'F'. */
    pesan(d) {
      if (d.length < 5) return;
      const v = new DataView(d.buffer, d.byteOffset, d.length);
      const op = d[0], id = v.getUint32(1, true), isi = d.subarray(5);
      if (op >= TERIMA && op <= GAGAL) {
        const it = this.keluar;
        if (!it || it.id !== id) return;
        if (op === TERIMA) {
          it.boleh = true;
          it.jalan = v.getUint32(5, true) + v.getUint32(9, true) * 0x100000000;
          this.berubah(it);
        } else {
          it.akhir = op === SELESAI ? '' : dec.decode(isi) || 'Ditolak';
        }
        it.bangun?.();
        return;
      }
      if (op === TAWAR) {
        let o;
        try { o = JSON.parse(dec.decode(isi)); } catch { return; }
        const it = { id, nama: String(o.nama || 'berkas'), ukuran: Number(o.ukuran) || 0, jalan: 0, dilaporkan: 0,
          masuk: true, keadaan: 'jalan', bagian: [], tumpuk: 0 };
        this.masuk.set(id, it);
        this.#lapor(it);
        this.berubah(it);
        return;
      }
      const it = this.masuk.get(id);
      if (!it) return;
      if (op === ISI) {
        it.bagian.push(isi);
        it.jalan += isi.length;
        it.tumpuk += isi.length;
        if (it.tumpuk >= GABUNG) {
          it.bagian = [new Blob(it.bagian)];
          it.tumpuk = 0;
        }
        if (it.jalan - it.dilaporkan >= LAPOR) {
          this.#lapor(it);
          this.berubah(it);
        }
        return;
      }
      this.masuk.delete(id);
      if (op === BATAL) {
        this.#akhiri(it, 'gagal', '');
        return;
      }
      const akhiran = it.nama.split('.').pop().toLowerCase();
      it.url = URL.createObjectURL(new Blob(it.bagian, { type: JENIS[akhiran] || 'application/octet-stream' }));
      it.bagian = null;
      this.#json(SELESAI, id, { nama: it.nama });
      this.#akhiri(it, 'selesai', '');
    }

    #akhiri(it, keadaan, sebab) {
      it.keadaan = keadaan;
      it.sebab = sebab;
      it.bagian = null;
      this.berubah(it);
    }

    #lapor(it) {
      const b = new Uint8Array(8);
      const v = new DataView(b.buffer);
      v.setUint32(0, it.jalan >>> 0, true);
      v.setUint32(4, Math.floor(it.jalan / 0x100000000), true);
      it.dilaporkan = it.jalan;
      this.#pesan(TERIMA, it.id, b);
    }

    #pesan(op, id, isi) {
      const p = new Uint8Array(6 + isi.length);
      p[0] = 70;    // 'F'
      p[1] = op;
      new DataView(p.buffer).setUint32(2, id, true);
      p.set(isi, 6);
      this.kirim(p);
    }

    #json(op, id, o) { this.#pesan(op, id, enc.encode(JSON.stringify(o))); }

    #berikutnya() {
      if (!this.siap || this.keluar || !this.antre.length) return;
      const it = this.antre.shift();
      this.keluar = it;
      it.id = ++this.nomor;
      it.keadaan = 'jalan';
      it.jalan = 0;
      it.boleh = false;
      it.akhir = undefined;
      this.berubah(it);
      this.#unggah(it).then((sebab) => {
        if (this.keluar !== it) return;       // sambungannya putus; sudah diantrekan lagi
        this.keluar = null;
        if (sebab === null) {
          it.file = null;
          this.#akhiri(it, 'selesai', '');
        } else {
          this.#akhiri(it, 'gagal', sebab);
        }
        this.#berikutnya();
      });
    }

    /* null bila berhasil, atau sebab gagalnya. */
    async #unggah(it) {
      const hidup = () => this.keluar === it && it.akhir === undefined;
      const sampai = async (syarat) => {
        while (hidup() && !syarat()) await new Promise((ok) => { it.bangun = ok; });
        it.bangun = null;
        return hidup();
      };
      this.#json(TAWAR, it.id, { nama: it.nama, ukuran: it.ukuran });
      if (await sampai(() => it.boleh)) {
        try {
          let lanjut = it.file.slice(0, BLOK).arrayBuffer();
          for (let pos = 0, kirim = 0; pos < it.ukuran && hidup(); pos += BLOK) {
            const blok = new Uint8Array(await lanjut);
            if (!blok.length) throw new Error('Berkas berubah saat dikirim');
            lanjut = it.file.slice(pos + BLOK, pos + 2 * BLOK).arrayBuffer();
            lanjut.catch(() => {});
            for (let o = 0; o < blok.length; o += POTONG) {
              const p = blok.subarray(o, o + POTONG);
              if (!await sampai(() => kirim + p.length - it.jalan <= JENDELA)) break;
              this.#pesan(ISI, it.id, p);
              kirim += p.length;
            }
          }
        } catch (e) {
          if (hidup()) this.#pesan(BATAL, it.id, new Uint8Array(0));
          return e.message || 'Berkas tidak bisa dibaca';
        }
        if (hidup()) {
          this.#pesan(HABIS, it.id, new Uint8Array(0));
          await sampai(() => false);
        }
      }
      return it.akhir === '' ? null : it.akhir || '';
    }
  }

  function ukuran(n) {
    const s = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    while (n >= 1000 && i < s.length - 1) { n /= 1000; i++; }
    return `${i && n < 10 ? n.toFixed(1) : Math.round(n)} ${s[i]}`;
  }

  /* Daftar kiriman di dalam elemen <ul>; kata() = { simpan, antre, gagal }. */
  function daftar(wadah, kata) {
    const baris = new Map();
    const buang = (it, ms) => setTimeout(() => {
      baris.get(it)?.li.remove();
      baris.delete(it);
      if (it.url) URL.revokeObjectURL(it.url);
    }, ms);
    return (it) => {
      let b = baris.get(it);
      if (!b) {
        b = { li: document.createElement('li'), nama: document.createElement('span'), ket: document.createElement('span'),
          garis: document.createElement('progress') };
        b.nama.className = 'berkas-nama';
        b.ket.className = 'berkas-ket';
        b.garis.max = 1;
        b.nama.textContent = it.nama;
        b.li.append(b.nama, b.ket, b.garis);
        wadah.prepend(b.li);
        baris.set(it, b);
      }
      const k = kata();
      b.garis.hidden = it.keadaan !== 'jalan';
      b.garis.value = it.ukuran ? it.jalan / it.ukuran : 0;
      b.li.dataset.keadaan = it.keadaan;
      if (it.keadaan === 'selesai' && it.url) {
        const a = document.createElement('a');
        a.href = it.url;
        a.download = it.nama;
        a.textContent = k.simpan;
        a.addEventListener('click', () => buang(it, 60000), { once: true });
        b.ket.replaceChildren(a);
        return;
      }
      b.ket.textContent = it.keadaan === 'selesai' ? '✓' : it.keadaan === 'gagal' ? it.sebab || k.gagal
        : it.keadaan === 'antre' ? k.antre : `${ukuran(it.jalan)} / ${ukuran(it.ukuran)}`;
      if (it.keadaan === 'selesai') buang(it, 5000);
      else if (it.keadaan === 'gagal') buang(it, 20000);
    };
  }

  return { Berkas, daftar, ukuran };
})();
