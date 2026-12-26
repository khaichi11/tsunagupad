/* Tsunagu-Pad, mengenali isi berkas dari byte-nya, bukan dari namanya, dan menandai yang
 * bisa menjalankan sesuatu di komputer. Tidak ada isi berkas yang dijalankan di sini.
 * SPDX-License-Identifier: MIT
 */
'use strict';

const TsunaguPeriksa = (() => {
  const teksDari = (d, awal, n) => String.fromCharCode(...d.subarray(awal, awal + n));
  const u16 = (d, i) => d[i] | d[i + 1] << 8;
  const u32 = (d, i) => (d[i] | d[i + 1] << 8 | d[i + 2] << 16 | d[i + 3] << 24) >>> 0;
  const u64 = (d, i) => u32(d, i) + u32(d, i + 4) * 0x100000000;
  const berawal = (d, ...b) => b.every((x, i) => d[i] === x);

  /* Akhiran yang menjalankan sesuatu bila dibuka dengan klik ganda. */
  const PROGRAM = new Set(('exe com scr pif bat cmd msi msp msix msixbundle appx appxbundle appinstaller ps1 psm1 vbs vbe js jse ws wsf ' +
    'wsh wsc hta cpl jar jnlp reg lnk url scf inf gadget application dll sys drv ocx msc chm hlp ' +
    'settingcontent-ms library-ms search-ms theme themepack iso img vhd vhdx dmg pkg app command workflow terminal ' +
    'sh bash zsh csh ksh fish run bin elf out appimage desktop deb rpm snap flatpak flatpakref flatpakrepo ' +
    'py pyw pyc pyz rb pl php lua tcl apk apks xapk aab ipa crx xpi class ' +
    'docm dotm xlsm xltm xlam xll pptm potm ppam ppsm sldm iqy slk').split(' '));
  const TAMPILAN = new Set('jpg jpeg png gif webp heic bmp avif mp4 mov mp3 m4a wav pdf txt doc docx xls xlsx ppt pptx csv zip'.split(' '));
  const akhiran = (nama) => { const p = nama.toLowerCase().split('.'); return p.length > 1 ? p.pop() : ''; };

  /* Dari byte-byte pertama: [kelas, jenis]. */
  function kenali(d, akhir, ukuran) {
    if (berawal(d, 0x89, 0x50, 0x4e, 0x47)) return ['gambar', 'png'];
    if (berawal(d, 0xff, 0xd8, 0xff)) return ['gambar', 'jpeg'];
    if (teksDari(d, 0, 4) === 'GIF8') return ['gambar', 'gif'];
    if (teksDari(d, 0, 4) === 'RIFF') {
      const isi = teksDari(d, 8, 4);
      if (isi === 'WEBP') return ['gambar', 'webp'];
      if (isi === 'WAVE') return ['suara', 'wav'];
      return ['lain', 'riff'];
    }
    if (teksDari(d, 0, 2) === 'BM' && (u32(d, 2) === ukuran || akhir === 'bmp')) return ['gambar', 'bmp'];
    if (teksDari(d, 4, 4) === 'ftyp') {
      const merek = teksDari(d, 8, 4);
      if (/^avi[fs]$/.test(merek)) return ['gambar', 'avif'];
      if (/^(hei[cxms]|hev[cxms]|mif1|msf1)$/.test(merek)) return ['gambar', 'heic'];
      if (/^M4[AB] $/.test(merek)) return ['suara', 'm4a'];
      return ['video', merek === 'qt  ' ? 'mov' : 'mp4'];
    }
    if (berawal(d, 0x1a, 0x45, 0xdf, 0xa3)) return ['video', teksDari(d, 0, 64).includes('webm') ? 'webm' : 'mkv'];
    if (teksDari(d, 0, 3) === 'ID3' || (akhir === 'mp3' && d[0] === 0xff && (d[1] & 0xe0) === 0xe0)) return ['suara', 'mp3'];
    if (teksDari(d, 0, 4) === 'OggS') return ['suara', 'ogg'];
    if (teksDari(d, 0, 4) === 'fLaC') return ['suara', 'flac'];
    if (berawal(d, 0x50, 0x4b, 3, 4) || berawal(d, 0x50, 0x4b, 5, 6)) return ['arsip', 'zip'];
    if (teksDari(d, 0, 4) === 'Rar!') return ['arsip', 'rar'];
    if (berawal(d, 0x37, 0x7a, 0xbc, 0xaf)) return ['arsip', '7z'];
    if (berawal(d, 0x1f, 0x8b)) return ['arsip', 'gz'];
    if (berawal(d, 0xfd, 0x37, 0x7a, 0x58)) return ['arsip', 'xz'];
    if (berawal(d, 0x28, 0xb5, 0x2f, 0xfd)) return ['arsip', 'zst'];
    if (teksDari(d, 0, 3) === 'BZh') return ['arsip', 'bz2'];
    if (teksDari(d, 257, 5) === 'ustar') return ['arsip', 'tar'];
    if (teksDari(d, 0, 4) === 'MSCF') return ['arsip', 'cab'];
    if (teksDari(d, 0, 2) === 'MZ') return ['program', 'windows'];
    if (berawal(d, 0x7f, 0x45, 0x4c, 0x46)) return ['program', 'linux'];
    if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xbebafeca].includes(u32(d, 0))) return ['program', 'mac'];
    if (teksDari(d, 0, 2) === '#!') return ['program', 'skrip'];
    if (teksDari(d, 0, 8) === '!<arch>\n' || berawal(d, 0xed, 0xab, 0xee, 0xdb)) return ['program', 'pemasang'];
    if (berawal(d, 0x4c, 0, 0, 0, 1, 0x14, 2, 0)) return ['program', 'pintasan'];
    if (teksDari(d, 0, 4) === 'ITSF') return ['program', 'windows'];
    if (berawal(d, 0xd0, 0xcf, 0x11, 0xe0)) return ['lain', 'ole'];
    if (teksDari(d, 0, 1024).includes('%PDF-')) return ['pdf', 'pdf'];          // boleh didahului byte lain, jadi sesudah program
    return sandiTeks(d) ? ['teks', 'teks'] : ['lain', ''];
  }

  /* Penyandian teksnya, atau '' bila bukan teks. Teks lama dari Windows bukan UTF-8. */
  function sandiTeks(d) {
    if (berawal(d, 0xff, 0xfe)) return 'utf-16le';
    if (berawal(d, 0xfe, 0xff)) return 'utf-16be';
    if (d.includes(0)) return '';
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(d.subarray(0, Math.max(0, d.length - 4)));     // ujungnya bisa terpotong
      return 'utf-8';
    } catch {
      return d.some((x) => x < 9 || (x > 13 && x < 32 && x !== 27)) ? '' : 'windows-1252';
    }
  }

  /* Daftar isi ZIP dari direktori di ujungnya; isinya tidak pernah dibongkar. */
  async function bacaZip(ukuran, ambil) {
    const awalEkor = Math.max(0, ukuran - 65557);
    const ekor = await ambil(awalEkor, ukuran - awalEkor);
    let e = ekor.length - 22;
    while (e >= 0 && u32(ekor, e) !== 0x06054b50) e--;
    if (e < 0) return null;
    let n = u16(ekor, e + 10), besar = u32(ekor, e + 12), mulai = u32(ekor, e + 16);
    if ((n === 0xffff || besar === 0xffffffff || mulai === 0xffffffff) && e >= 20 && u32(ekor, e - 20) === 0x07064b50) {
      const z = await ambil(u64(ekor, e - 12), 56);
      if (z.length < 56 || u32(z, 0) !== 0x06064b50) return null;
      n = u64(z, 32); besar = u64(z, 40); mulai = u64(z, 48);
    }
    let d = await ambil(mulai, Math.min(besar, 4 << 20, ukuran - mulai));
    if (n && u32(d, 0) !== 0x02014b50) {        // arsip yang ditempelkan sesudah data lain
      mulai = awalEkor + e - besar;
      if (mulai < 0) return null;
      d = await ambil(mulai, Math.min(besar, 4 << 20));
    }
    const isi = [];
    for (let i = 0; i + 46 <= d.length && u32(d, i) === 0x02014b50;) {
      const tanda = u16(d, i + 8), nama = d.subarray(i + 46, i + 46 + u16(d, i + 28));
      isi.push({ nama: new TextDecoder(tanda & 0x800 ? 'utf-8' : 'latin1').decode(nama), ukuran: u32(d, i + 24), sandi: (tanda & 1) !== 0 });
      i += 46 + u16(d, i + 28) + u16(d, i + 30) + u16(d, i + 32);
    }
    return { isi, semua: isi.length >= n };
  }

  const DOKUMEN = [['word/', 'docx'], ['xl/', 'xlsx'], ['ppt/', 'pptx']];

  /* ambil(awal, panjang) memberi Uint8Array. Hasil: { kelas, jenis, tanda: [{ kode, bahaya, isi }], arsip }. */
  async function periksa(nama, ukuran, ambil) {
    const akhir = akhiran(nama), tanda = [];
    if (!ukuran) return { kelas: 'lain', jenis: 'kosong', tanda: PROGRAM.has(akhir) ? [{ kode: 'program', bahaya: true }] : [] };
    const d = await ambil(0, Math.min(ukuran, 4096));
    let [kelas, jenis] = kenali(d, akhir, ukuran), arsip = null;
    const awal = new TextDecoder(sandiTeks(d) || 'latin1').decode(d).trimStart().toLowerCase();

    if (jenis === 'zip') {
      arsip = await bacaZip(ukuran, ambil).catch(() => null);
      const n = arsip?.isi.map((x) => x.nama) ?? [];
      const dokumen = DOKUMEN.find(([folder]) => n.includes('[Content_Types].xml') && n.some((x) => x.startsWith(folder)));
      if (n.includes('AndroidManifest.xml')) [kelas, jenis] = ['program', 'android'];
      else if (n.some((x) => /^Payload\/[^/]+\.app\//.test(x))) [kelas, jenis] = ['program', 'ios'];
      else if (n.includes('META-INF/MANIFEST.MF') && n.some((x) => x.endsWith('.class'))) [kelas, jenis] = ['program', 'java'];
      else if (dokumen) [kelas, jenis] = ['dokumen', dokumen[1]];
      else if (n[0] === 'mimetype' || n.includes('mimetype')) [kelas, jenis] = ['dokumen', akhir === 'epub' ? 'epub' : 'odf'];
      if (n.some((x) => /(^|\/)vbaProject\.bin$/i.test(x) || /^Basic\/.*\.xml$/.test(x))) tanda.push({ kode: 'makro', bahaya: true });
      if (kelas === 'arsip') {
        const program = n.filter((x) => PROGRAM.has(akhiran(x)));
        if (program.length) tanda.push({ kode: 'arsip-program', bahaya: true, isi: program.slice(0, 3).join(', ') });
        if (n.some((x) => /(^|[\\/])\.\.([\\/]|$)/.test(x) || /^([\\/]|[a-z]:)/i.test(x))) tanda.push({ kode: 'arsip-luar', bahaya: true });
        if (arsip?.isi.some((x) => x.sandi)) tanda.push({ kode: 'arsip-sandi' });
        if (!arsip || !arsip.semua) tanda.push({ kode: 'arsip-tutup' });
      }
    } else if (kelas === 'arsip') {
      tanda.push({ kode: 'arsip-tutup' });
    }

    if (kelas === 'teks') {
      const pokok = awal.replace(/^(<\?xml[^>]*>\s*)?(<!--(?:(?!-->)[^])*-->\s*)*/, '');
      if (/^<svg[\s>]/.test(pokok)) jenis = 'svg';
      else if (/^<(!doctype html|html|head|body|script)[\s>]/.test(pokok) || /^(x?html?|mht(ml)?|svg)$/.test(akhir)) jenis = 'html';
      if (jenis !== 'teks') tanda.push({ kode: 'web' });
      if (awal.startsWith('[desktop entry]')) [kelas, jenis] = ['program', 'pintasan'];
    }
    if (jenis === 'ole') tanda.push(/^(msi|msp)$/.test(akhir) ? { kode: 'program', bahaya: true } : { kode: 'dokumen-lama' });
    if (kelas === 'pdf') {
      const potong = [d, await ambil(0, Math.min(ukuran, 1 << 20)), await ambil(Math.max(0, ukuran - (1 << 20)), Math.min(ukuran, 1 << 20))];
      if (potong.some((p) => /\/(JavaScript|JS|Launch)\b/.test(new TextDecoder('latin1').decode(p)))) tanda.push({ kode: 'pdf-skrip' });
    }

    const program = kelas === 'program' || PROGRAM.has(akhir);
    if (program && !tanda.some((t) => t.kode === 'program' || t.kode === 'makro')) {
      const sebelum = nama.toLowerCase().split('.').at(-2)?.trim();
      const samar = kelas === 'program' && TAMPILAN.has(akhir) ? akhir
        : PROGRAM.has(akhir) && nama.split('.').length > 2 && TAMPILAN.has(sebelum) ? sebelum : '';
      tanda.unshift(samar ? { kode: 'samar', bahaya: true, isi: samar } : { kode: 'program', bahaya: true });
    } else if (!program && kelas === 'lain' && jenis !== 'ole' && TAMPILAN.has(akhir)) {
      tanda.push({ kode: 'beda', isi: akhir });
    }
    return { kelas, jenis, tanda, arsip };
  }

  return { periksa, sandiTeks };
})();
