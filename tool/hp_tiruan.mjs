/* HP tiruan untuk pengujian: berperilaku seperti aplikasi Android (android/) di ujung
 * lain sambungan Wi-Fi atau kabel USB. Bentuk pesannya di src/hp.h dan src/berkas.c.
 * SPDX-License-Identifier: MIT
 */
import fs from 'node:fs';
import net from 'node:net';
import { webcrypto } from 'node:crypto';
import zlib from 'node:zlib';
import { T, kode, port } from './daemon.mjs';
import { tunggu } from './peramban.mjs';

/* Dua puluh gambar H.264 272x608 berwarna #3366cc: SPS dan PPS, lalu [utuh][gambar] */
const KLIP = zlib.inflateSync(Buffer.from('eNqt1EFIFFEYB/BvxtU2A9GlRKYO0x5My3OEdFg9yOCxo1EMRtPuZppB0PEFHhaF0JusBZOJLFJhKiEhMZeoLuGhwegQQyfp1LGbvbfOvu8/g4c97MPD9+2b9/32P/rsp/oy7o0G535mRq4GE0IIn6iNbKJTS78/fVe7xW/XxS9TFqq5W5krjg1QtvczGWYxIvvMpdS69figiZ+oPswcqIzNTQp6OvWQuvufkUlbj5KrqWEHt+vTjFy+52WfT/bNC5Q5/UqQGHqeXC+aG3fC6L0WjRb1cbSUbeVrpO3WjgtbNO6k5Ect/QMiZ/Ki1TNPZvu7gArVa5Q1v6ZWc9/vyR2KL8NINS8W6oU5uDqQ3ayXRq44b+4cl3uyHKqXtGQ1nqVtLkNZvjkuj/QwcryKnw/KzBQO4+Hm4FpX/JSRK7X5VwoxJOt80JD045LiOpR1534D488db3HYHJpizeVU6ybHKgnOpWodzIVkLkRzIZsL4Zaz8ruCJ4a1V2uraa9Mf7Snau3p56XHdahq7fHnjud3SW+WPb+78a7MwQ2jMx4sQTEaD5CgrBcaIB+QIjShauJfgTRhx/FqGfnmAA1yjL42Lmv0Po1rVNUa5QMShSZUDaOw43ibmVoCjc4y+tYYZ1TcYFTWGuUDEoUmVA2jsON4u+2JpCvUy+imUdboFE1oVNUN9DwfoG1sQtVoFOZKNGhPJF2x+xjdMuYZFZOMylqjfECi0ISqYRR2HO9LRzJpwWJ0x9jQ6AMqa1TVGuUDEoUmVA2jsON4+x3JpC6g7xEVgApAXURdRF1EXUR/pFAB6C6g05B0GpMKRAWiAlGBaJRCfUA/IApJpzGpj6iPqI+oj+hhCg0A3QN0BpLOYNIA0QDRANEA0b8pNAL0I6KQdAaTRohGiEaIRoj+S6JVAtQHtAhJi5DUIkCxCVXD/xwIUZFCbUBXEYWkRUhq2YjaiNqI2ohWUije0zVAS5C0hEnxnmITWnhPq4l7uphC8Z6uIwpJS5gU7yk2oYX3tJq4p8sK/Q8iDSpg', 'base64'));
const potongan = [];
for (let i = 0; i < KLIP.length;) {
  const n = KLIP.readUInt32LE(i);
  potongan.push(KLIP.subarray(i + 4, i + 4 + n));
  i += 4 + n;
}
const [PARAM, ...GAMBAR] = potongan;

/* Perangkat ini; rahasianya bisa didaftarkan sebagai perangkat yang pernah diizinkan. */
export const hex = (b) => Buffer.from(b).toString('hex');
export const perangkatBaru = () => {
  const rahasia = webcrypto.getRandomValues(new Uint8Array(32));
  return { rahasia, sidik: hex(T.sha256(rahasia)) };
};
export const { rahasia, sidik } = perangkatBaru();

function hpBaru(kirimMentah) {
  const pesan = [];
  const hp = {
    pesan,
    pendengar: null,
    kirim(jenis, isi = Buffer.alloc(0)) { kirimMentah(Buffer.concat([Buffer.from(jenis), Buffer.from(isi)])); },
    info(layar, lain = {}) {
      this.kirim('I', JSON.stringify({ nama: 'HP Uji', w: 272, h: 608, rot: 0, layar, kontrol: true, bisa_kontrol: true, ...lain }));
    },
    async sampai(cocok, ms = 10000) {
      for (const batas = Date.now() + ms; Date.now() < batas; await tunggu(20)) {
        const k = pesan.find(cocok);
        if (k) return k;
      }
      return null;
    },
  };
  hp.masuk = (d) => {
    const m = d[0] === 123 ? { jenis: '{', isi: JSON.parse(d.toString()) } : { jenis: String.fromCharCode(d[0]), isi: d.subarray(1) };
    pesan.push(m);
    hp.pendengar?.(m);
  };
  return hp;
}

/* Lewat Wi-Fi. tundaKunci: jaringan lambat, kunci perangkat baru datang sesudah sekian ms. */
export async function hpJaringan(tuju = port, tundaKunci = 0, milik = { rahasia, sidik }) {
  const ws = new WebSocket(`ws://127.0.0.1:${tuju}/ws`);
  ws.binaryType = 'arraybuffer';
  let kanal = null;
  const hp = hpBaru((b) => ws.send(kanal.sealBytes(new Uint8Array(b))));
  hp.tutup = () => ws.close();
  hp.kodeTutup = 0;
  ws.onmessage = (e) => {
    if (typeof e.data === 'string') {
      const m = JSON.parse(e.data);
      if (m.type !== 'challenge') return;
      kanal = new T.Channel(kode(), m.nonce);
      ws.send(JSON.stringify({ ...kanal.hello, mode: 'hp', nama: 'HP Uji', pid: milik.sidik, pproof: kanal.buktiPerangkat(milik.rahasia) }));
      return;
    }
    const isi = Buffer.from(kanal.openBytes(e.data));
    hp.masuk(isi);
    if (isi[0] === 123 && JSON.parse(isi).type === 'menunggu_izin')
      setTimeout(() => hp.kirim('', JSON.stringify({ type: 'daftar', secret: Buffer.from(milik.rahasia).toString('base64') })), tundaKunci);
  };
  ws.onclose = (e) => { hp.kodeTutup = e.code; };
  await hp.sampai((m) => m.jenis === '{' && ['welcome', 'menunggu_izin'].includes(m.isi.type), 5000);
  return hp;
}

/* Lewat kabel: tool/libusb_tiruan.c menyambung ke soket ini. */
export function hpKabel(alamat) {
  let s = null, antre = Buffer.alloc(0), aliran = Buffer.alloc(0);
  const usb = (jenis, isi = Buffer.alloc(0)) => {
    const b = Buffer.alloc(5 + isi.length);
    b.writeUInt32LE(isi.length + 1, 0);
    b.write(jenis, 4);
    Buffer.from(isi).copy(b, 5);
    s.write(b);
  };
  const hp = hpBaru((b) => {
    const kepala = Buffer.alloc(4);
    kepala.writeUInt32LE(b.length, 0);
    usb('D', Buffer.concat([kepala, b]));
  });
  Object.assign(hp, { usb: [], hid: [], teks: [], menolak: false });
  hp.colok = (jenis = 'm') => { aliran = Buffer.alloc(0); usb('C', Buffer.from(jenis)); };
  hp.cabut = () => usb('X');
  hp.mentah = (b) => usb('D', b);
  const dariUsb = (jenis, d) => {
    if (jenis === 'L') hp.sisa = d.readUInt32LE(0);
    else if (jenis === 'T') hp.teks[d[0]] = d.subarray(1, -1).toString();
    else if (jenis === 'H') hp.hid.push({ minta: d[0], nilai: d.readUInt16LE(1), indeks: d.readUInt16LE(3), isi: Buffer.from(d.subarray(5)) });
    else if (jenis === 'B') {
      aliran = Buffer.concat([aliran, d]);
      while (aliran.length >= 4 && aliran.length >= 4 + aliran.readUInt32LE(0)) {
        const n = aliran.readUInt32LE(0);
        if (n) hp.masuk(Buffer.from(aliran.subarray(4, 4 + n)));
        aliran = aliran.subarray(4 + n);
      }
    } else {
      hp.usb.push({ jenis, t: Date.now() });
      if (jenis === 'S') setTimeout(() => hp.colok(hp.menolak ? 'm' : 'a'), 120);
      if (jenis === 'R') setTimeout(() => hp.colok('m'), 120);
    }
    hp.pantau?.(jenis, d);
  };
  try { fs.unlinkSync(alamat); } catch { /* belum ada */ }
  const pelayan = net.createServer((c) => {
    s = c;
    c.on('data', (d) => {
      antre = Buffer.concat([antre, d]);
      while (antre.length >= 4 && antre.length >= 4 + antre.readUInt32LE(0)) {
        const n = antre.readUInt32LE(0);
        dariUsb(String.fromCharCode(antre[4]), Buffer.from(antre.subarray(5, 4 + n)));
        antre = antre.subarray(4 + n);
      }
    });
    c.on('error', () => {});
  }).listen(alamat);
  hp.tersambung = async () => { for (let i = 0; i < 100 && !s; i++) await tunggu(50); return Boolean(s); };
  hp.tutup = () => { s?.destroy(); pelayan.close(); };
  return hp;
}

const kepalaF = (op, id) => { const b = Buffer.alloc(5); b[0] = op; b.writeUInt32LE(id, 1); return b; };
const angka64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };

/* HP menerima satu berkas; mengembalikan isinya. */
export function terimaBerkas(hp) {
  return new Promise((ok) => {
    const bagian = [];
    let ada = 0, dilaporkan = 0, nama = '';
    hp.pendengar = (m) => {
      if (m.jenis !== 'F') return;
      const op = m.isi[0], id = m.isi.readUInt32LE(1), isi = m.isi.subarray(5);
      if (op === 1) {
        nama = JSON.parse(isi.toString()).nama;
        hp.kirim('F', Buffer.concat([kepalaF(4, id), angka64(0)]));
      } else if (op === 2) {
        bagian.push(Buffer.from(isi));
        ada += isi.length;
        if (ada - dilaporkan >= 256 * 1024) { dilaporkan = ada; hp.kirim('F', Buffer.concat([kepalaF(4, id), angka64(ada)])); }
      } else if (op === 3) {
        hp.pendengar = null;
        hp.kirim('F', Buffer.concat([kepalaF(5, id), Buffer.from(JSON.stringify({ nama }))]));
        ok({ nama, isi: Buffer.concat(bagian) });
      }
    };
  });
}

/* HP baru sempat mengirim sepotong berkas. */
export async function kirimSebagian(hp, id, nama, isi) {
  hp.kirim('F', Buffer.concat([kepalaF(1, id), Buffer.from(JSON.stringify({ nama, ukuran: isi.length * 9 }))]));
  await hp.sampai((m) => m.jenis === 'F' && m.isi[0] === 4 && m.isi.readUInt32LE(1) === id);
  hp.kirim('F', Buffer.concat([kepalaF(2, id), isi]));
}

/* HP mengirim satu berkas, menunggu laporan laptop seperti aplikasinya. */
export async function kirimBerkas(hp, id, nama, isi) {
  const awal = hp.pesan.length;
  const laporan = () => hp.pesan.slice(awal).filter((m) => m.jenis === 'F' && m.isi[0] === 4).at(-1);
  hp.kirim('F', Buffer.concat([kepalaF(1, id), Buffer.from(JSON.stringify({ nama, ukuran: isi.length }))]));
  for (let i = 0; i < 200 && !laporan(); i++) await tunggu(20);
  for (let o = 0; o < isi.length; o += 60 * 1024) {
    while (o + 60 * 1024 - Number(laporan().isi.readBigUInt64LE(5)) > 1024 * 1024) await tunggu(2);
    hp.kirim('F', Buffer.concat([kepalaF(2, id), isi.subarray(o, o + 60 * 1024)]));
  }
  hp.kirim('F', kepalaF(3, id));
}

export async function kirimGambar(hp, dari = 0) {
  const ukuran = Buffer.alloc(4);
  ukuran.writeUInt16LE(272, 0);
  ukuran.writeUInt16LE(608, 2);
  hp.kirim('K', Buffer.concat([ukuran, PARAM]));
  for (let i = dari; i < GAMBAR.length; i++) {
    const g = GAMBAR[i];
    const kepala = Buffer.alloc(5);
    kepala[0] = g[0];
    kepala.writeUInt32LE(i * 33, 1);
    hp.kirim('V', Buffer.concat([kepala, g.subarray(1)]));
    await tunggu(5);
  }
}

/* Sampai jendela j menampilkannya. HP sungguhan mengirim terus; cuplikan yang pendek ini
 * diulang karena di komputer yang lambat sebagian sudah lewat sebelum halamannya siap. */
export async function tampil(hp, j) {
  for (let i = 0; i < 6; i++) {
    await kirimGambar(hp);
    if (await j.sampai('statistik.frame >= 10 && pesan.hidden', 2500)) return true;
  }
  return false;
}

/* ---------- berkas contoh ---------- */

export const u32 = (n, besar = false) => { const b = Buffer.alloc(4); if (besar) b.writeUInt32BE(n >>> 0); else b.writeUInt32LE(n >>> 0); return b; };
export const crc = (b) => { let c = -1; for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = c >>> 1 ^ (c & 1 ? 0xedb88320 : 0); } return ~c; };
export function png(w, h, warna) {
  const potong = (jenis, isi) => Buffer.concat([u32(isi.length, true), Buffer.from(jenis), isi, u32(crc(Buffer.concat([Buffer.from(jenis), isi])), true)]);
  const baris = Buffer.concat([Buffer.from([0]), ...Array(w).fill(Buffer.from(warna))]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), potong('IHDR', Buffer.concat([u32(w, true), u32(h, true), Buffer.from([8, 2, 0, 0, 0])])),
    potong('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(baris)))), potong('IEND', Buffer.alloc(0))]);
}
