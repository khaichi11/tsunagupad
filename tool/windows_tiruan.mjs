/* Sisi uji dari Bluetooth Windows tiruan (tool/windows_tiruan.cs): menerima sambungannya,
 * memberi keadaan awal, mengirim perintah, dan mengumpulkan kabarnya. Program pembantunya
 * bisa dijalankan berkali-kali; keadaan iPad-nya diingat di sini, seperti Windows
 * mengingat pemasangannya. SPDX-License-Identifier: MIT
 */
import net from 'node:net';
import { tunggu } from './peramban.mjs';

export async function windowsTiruan() {
  const kabar = [];
  const alat = new Map();
  let awal = ['adaptor ya', 'radio nyala'], soket = null;
  const server = net.createServer((s) => {
    soket = s;
    s.setNoDelay(true).on('error', () => {}).on('close', () => { if (soket === s) soket = null; });
    let sisa = '';
    s.on('data', (d) => {
      const baris = (sisa + d).split('\n');
      sisa = baris.pop();
      kabar.push(...baris);
    });
    s.write([...awal, ...[...alat].map(([id, k]) => `perangkat ${id} ${k}`), 'mulai', ''].join('\n'));
  });
  await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
  const perintah = (b) => soket?.write(`${b}\n`);
  return {
    env: { BLUETOOTH_TIRUAN: String(server.address().port) },
    kabar, perintah,
    awal(...b) { awal = b; },
    terhubung: () => soket !== null,
    /* pasang, sambung: 0 atau 1 */
    perangkat(id, pasang, sambung, nama) { alat.set(id, `${pasang} ${sambung} ${nama}`); perintah(`perangkat ${id} ${pasang} ${sambung} ${nama}`); },
    lupakan() { alat.clear(); },
    /* [nomor, isi] yang sampai di iPad itu */
    laporan: (id) => kabar.filter((b) => b.startsWith(`laporan ${id} `)).map((b) => b.split(' ')).map(([, , n, h]) => [Number(n), Buffer.from(h, 'hex')]),
    async sampai(cocok, ms = 10000) {
      for (const batas = Date.now() + ms; Date.now() < batas; await tunggu(10)) {
        const b = kabar.find(typeof cocok === 'string' ? (x) => x === cocok : cocok);
        if (b !== undefined) return b;
      }
      return null;
    },
    tutup() { soket?.destroy(); server.close(); },
  };
}
