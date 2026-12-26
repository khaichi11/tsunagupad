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

  const KATA = {
    en: {
      simpan: 'Save', antre: 'Waiting', gagal: 'Failed', ditinjau: 'Sent, waiting for review', lihat: 'Preview',
      satu: 'Send 1 file?', banyak: 'Send {n} files?', kirim: 'Send', batal: 'Cancel', jangan: 'Do not send {nama}',
      buang: 'Discard', tutup: 'Close', polos: 'No preview for this kind of file.',
    },
    id: {
      simpan: 'Simpan', antre: 'Menunggu', gagal: 'Gagal', ditinjau: 'Terkirim, menunggu ditinjau', lihat: 'Lihat',
      satu: 'Kirim 1 berkas?', banyak: 'Kirim {n} berkas?', kirim: 'Kirim', batal: 'Batal', jangan: 'Jangan kirim {nama}',
      buang: 'Buang', tutup: 'Tutup', polos: 'Jenis berkas ini tidak bisa dilihat di sini.',
    },
  };
  const kata = () => KATA[document.documentElement.lang] ?? KATA.en;

  class Berkas {
    /* kirim(Uint8Array): pesan lengkap diawali 'F'. berubah(item): tampilannya perlu digambar ulang.
     * item = { nama, ukuran, jalan, masuk, keadaan: antre|jalan|selesai|gagal, sebab, isi, ditinjau } */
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
          /* Di sana berkasnya ditahan dulu sampai pemiliknya memilih menyimpan. */
          if (op === SELESAI) try { it.ditinjau = JSON.parse(dec.decode(isi)).ditinjau === true; } catch { /* versi lama */ }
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
      it.isi = new Blob(it.bagian, { type: jenis(it.nama) || 'application/octet-stream' });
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
      const id = it.id;
      this.berubah(it);
      this.#unggah(it).then((sebab) => {
        /* Sambungannya putus; sudah diantrekan lagi, dan mungkin sudah dikirim ulang dengan nomor lain. */
        if (this.keluar !== it || it.id !== id) return;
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
      /* Pembacaan berkas bisa selesai sesudah sambungannya putus dan berkasnya dikirim ulang:
       * kiriman yang lama berhenti di situ, tidak ikut mengisi yang baru. */
      const id = it.id;
      const hidup = () => this.keluar === it && it.id === id && it.akhir === undefined;
      const sampai = async (syarat) => {
        while (hidup() && !syarat()) await new Promise((ok) => { it.bangun = ok; });
        if (it.id === id) it.bangun = null;
        return hidup();
      };
      this.#json(TAWAR, id, { nama: it.nama, ukuran: it.ukuran });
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
              this.#pesan(ISI, id, p);
              kirim += p.length;
            }
          }
        } catch (e) {
          if (hidup()) this.#pesan(BATAL, id, new Uint8Array(0));
          return e.message || 'Berkas tidak bisa dibaca';
        }
        if (hidup()) {
          this.#pesan(HABIS, id, new Uint8Array(0));
          await sampai(() => false);
        }
      }
      return it.akhir === '' ? null : it.akhir || '';
    }
  }

  const jenis = (nama) => JENIS[nama.split('.').pop().toLowerCase()] || '';

  function elemen(nama, sifat = {}, ...isi) {
    const e = Object.assign(document.createElement(nama), sifat);
    e.append(...isi);
    return e;
  }

  function ukuran(n) {
    const s = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    while (n >= 1000 && i < s.length - 1) { n /= 1000; i++; }
    return `${i && n < 10 ? n.toFixed(1) : Math.round(n)} ${s[i]}`;
  }

  /* Gambar kecil di depan nama; yang bukan gambar cukup jenisnya. Diperkecil satu per satu:
   * puluhan foto yang dibuka utuh sekaligus menghabiskan memori iPad. */
  let giliran = Promise.resolve();
  function kecil(isi, nama) {
    const k = elemen('canvas', { width: 88, height: 88 });
    const e = elemen('span', { className: 'berkas-kecil', textContent: nama.includes('.') ? nama.split('.').pop().slice(0, 4).toUpperCase() : '' });
    if (jenis(nama).startsWith('image/')) giliran = giliran.then(async () => {
      const g = await createImageBitmap(isi, { resizeHeight: 176, resizeQuality: 'medium' }).catch(() => createImageBitmap(isi));
      const s = Math.min(g.width, g.height);
      k.getContext('2d').drawImage(g, (g.width - s) / 2, (g.height - s) / 2, s, s, 0, 0, 88, 88);
      g.close();
      e.replaceChildren(k);
    }).catch(() => { /* bukan gambar yang bisa dibuka peramban ini */ });
    return e;
  }

  const dialogAda = typeof HTMLDialogElement !== 'undefined';
  function dialog(kelas, ...isi) {
    const d = elemen('dialog', { className: `berkas-dialog ${kelas}` }, ...isi);
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });      // di luar kotaknya
    d.addEventListener('close', () => d.remove(), { once: true });
    /* Halaman di belakangnya mengirim ketikan dan sentuhan ke laptop. */
    for (const n of ['keydown', 'keyup', 'keypress', 'pointerdown', 'pointermove', 'pointerup', 'wheel', 'touchstart', 'touchmove', 'touchend'])
      d.addEventListener(n, (e) => e.stopPropagation());
    document.body.append(d);
    d.showModal();
    return d;
  }

  /* Yang dipilih ditunjukkan dulu dan bisa dikurangi; hasilnya yang jadi dikirim. */
  function pilihDulu(files) {
    let sisa = [...files];
    if (!sisa.length || !dialogAda) return Promise.resolve(sisa);
    const k = kata();
    return new Promise((ok) => {
      const judul = elemen('h2'), jumlah = elemen('p'), ul = elemen('ul');
      const batal = elemen('button', { type: 'button', textContent: k.batal }), kirim = elemen('button', { type: 'button', className: 'utama', textContent: k.kirim });
      const d = dialog('kirim-dulu', judul, ul, jumlah, elemen('div', { className: 'berkas-tombol' }, batal, kirim));
      const hitung = () => {
        judul.textContent = sisa.length === 1 ? k.satu : k.banyak.replace('{n}', sisa.length);
        jumlah.textContent = ukuran(sisa.reduce((a, f) => a + f.size, 0));
        if (!sisa.length) d.close();
      };
      for (const f of sisa) {
        const buang = elemen('button', { type: 'button', textContent: '✕', ariaLabel: k.jangan.replace('{nama}', f.name) });
        const li = elemen('li', {}, kecil(f, f.name), elemen('span', { className: 'berkas-nama', textContent: f.name }),
          elemen('span', { className: 'berkas-ket', textContent: ukuran(f.size) }), buang);
        buang.addEventListener('click', () => { sisa = sisa.filter((x) => x !== f); li.remove(); hitung(); });
        ul.append(li);
      }
      let jadi = false;
      batal.addEventListener('click', () => d.close());
      kirim.addEventListener('click', () => { jadi = true; d.close(); });
      d.addEventListener('close', () => ok(jadi ? sisa : []), { once: true });
      hitung();
      kirim.focus();
    });
  }

  /* Berkas yang datang dilihat dulu sebelum disimpan; isinya tidak pernah dijalankan. */
  async function lihat(it, simpan, buang) {
    const k = kata(), macam = jenis(it.nama), url = URL.createObjectURL(it.isi);
    const polos = () => elemen('p', { textContent: k.polos });
    const isi = elemen('div', { className: 'berkas-isi' });
    const tampil = macam.startsWith('image/') ? elemen('img', { alt: it.nama, src: url }) : macam.startsWith('video/')
      ? elemen('video', { controls: true, playsInline: true, src: url }) : macam.startsWith('text/')
        ? elemen('pre', { textContent: await it.isi.slice(0, 64 * 1024).text() }) : polos();
    tampil.addEventListener('error', () => isi.replaceChildren(polos()));
    isi.append(tampil);
    const b = elemen('button', { type: 'button', textContent: k.buang }), s = simpan(k.simpan), t = elemen('button', { type: 'button', textContent: '✕', className: 'tutup', ariaLabel: k.tutup });
    s.classList.add('utama');
    const d = dialog('berkas-lihat', elemen('h2', { textContent: it.nama }), t, isi, elemen('div', { className: 'berkas-tombol' }, b, s));
    for (const x of [b, s, t]) x.addEventListener('click', () => d.close());
    b.addEventListener('click', buang);
    d.addEventListener('close', () => URL.revokeObjectURL(url), { once: true });
  }

  /* Daftar kiriman di dalam elemen <ul>. */
  function daftar(wadah) {
    const baris = new Map();
    const hapus = (it) => {
      baris.get(it)?.li.remove();
      baris.delete(it);
      if (it.url) URL.revokeObjectURL(it.url);
    };
    const nanti = (it, ms) => setTimeout(hapus, ms, it);
    const simpan = (it) => (teks) => {
      it.url ??= URL.createObjectURL(it.isi);
      const a = elemen('a', { href: it.url, download: it.nama, textContent: teks });
      a.addEventListener('click', () => nanti(it, 60000), { once: true });
      return a;
    };
    return (it) => {
      let b = baris.get(it);
      if (!b) {
        b = { nama: elemen('span', { className: 'berkas-nama', textContent: it.nama }), ket: elemen('span', { className: 'berkas-ket' }),
          garis: elemen('progress', { max: 1 }) };
        b.li = elemen('li', {}, b.nama, b.ket, b.garis);
        wadah.prepend(b.li);
        baris.set(it, b);
      }
      const k = kata();
      b.garis.hidden = it.keadaan !== 'jalan';
      b.garis.value = it.ukuran ? it.jalan / it.ukuran : 0;
      b.li.dataset.keadaan = it.keadaan;
      if (it.keadaan === 'selesai' && it.isi) {
        const l = elemen('button', { type: 'button', textContent: k.lihat });
        l.addEventListener('click', () => lihat(it, simpan(it), () => hapus(it)));
        b.ket.replaceChildren(...(dialogAda ? [l] : []), simpan(it)(k.simpan));
        return;
      }
      b.ket.textContent = it.keadaan === 'selesai' ? it.ditinjau ? k.ditinjau : '✓' : it.keadaan === 'gagal' ? it.sebab || k.gagal
        : it.keadaan === 'antre' ? k.antre : `${ukuran(it.jalan)} / ${ukuran(it.ukuran)}`;
      if (it.keadaan === 'selesai') nanti(it, it.ditinjau ? 8000 : 5000);
      else if (it.keadaan === 'gagal') nanti(it, 20000);
    };
  }

  return { Berkas, daftar, pilihDulu, ukuran };
})();
