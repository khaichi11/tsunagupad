#!/usr/bin/env node
/* Uji jendela aplikasi dengan browser yang bermasalah: berhenti sebelum halamannya tampil,
 * lama menutup, tidak mau berhenti, atau tidak bisa jalan sama sekali.
 *
 *   dbus-run-session -- node tool/uji_jendela.mjs PROGRAM
 *
 * SPDX-License-Identifier: MIT
 */
import fs from 'node:fs';
import path from 'node:path';
import { bersihkan, jalankan, lingkungan, portJendela, rumah } from './daemon.mjs';
import { halamanTerbuka, harap, lulus, tunggu } from './peramban.mjs';

const ulah = path.join(rumah, 'ulah'), catatan = path.join(rumah, 'dibuka'), browser = path.join(rumah, 'browser');
fs.writeFileSync(browser, `#!/bin/bash
date +%s%3N >>'${catatan}'
case "$(cat '${ulah}')" in
hilang) [ "$(wc -l <'${catatan}')" = 1 ] && exit 0 ;;
rusak) exit 1 ;;
bandel) trap '' TERM ;;
lambat) trap 'sleep 0.9; kill $anak; wait $anak; exit 0' TERM ;;
*) trap 'kill $anak; wait $anak; exit 0' TERM ;;
esac
setpriv --pdeathsig KILL '${lingkungan.TSUNAGUPAD_BROWSER}' "$@" & anak=$!
while kill -0 $anak 2>/dev/null; do wait $anak; done
`, { mode: 0o755 });
const dibuka = () => (fs.existsSync(catatan) ? fs.readFileSync(catatan, 'utf8').trim().split('\n').map(Number) : []);
const mulai = (cara) => { fs.writeFileSync(ulah, cara); fs.rmSync(catatan, { force: true }); };

let d = null, h = null;
try {
  d = jalankan(process.argv[2], ['receive', '--no-airplay', '--no-cable', '--no-localsend', '--review'], { TSUNAGUPAD_BROWSER: browser });
  await d.sampai((k) => k.event === 'ready');
  /* Diminta berulang, sebab program baru membukanya sesudah tahu yang lama ditutup. */
  const buka = async (ms = 20000) => {
    h = null;
    for (const batas = Date.now() + ms; !h && Date.now() < batas;) { d.panel('Tinjau'); h = await halamanTerbuka(portJendela, '/tinjau.html', 700); }
    return h;
  };
  /* Masih ada sesudah browser yang lama pasti sudah dihentikan. */
  const bertahan = async () => { await tunggu(2600); return (await fetch(`http://127.0.0.1:${portJendela}/json`).then((r) => r.json()).catch(() => [])).some((t) => t.url.includes('/tinjau.html')); };
  const tutup = async () => { await h?.tutup(); };

  mulai('hilang');
  harap('browser yang berhenti sebelum tampil dibuka lagi', await buka(8000) && dibuka().length === 2, dibuka());
  harap('dan jendelanya bertahan', await bertahan());

  fs.writeFileSync(ulah, '');
  await tutup();
  await tunggu(2000);
  mulai('lambat');
  await buka();
  await tutup();
  harap('ditutup lalu seketika dibuka lagi: tampil', await buka(8000) && dibuka().length === 2, dibuka());
  harap('sesudah yang lama selesai menutup', await bertahan() && dibuka()[1] - dibuka()[0] > 900, dibuka());

  await tutup();
  await tunggu(3000);
  mulai('bandel');
  await buka();
  await tutup();
  harap('browser yang tidak mau berhenti dihentikan, dan yang baru tampil', await buka(8000) && await bertahan() && dibuka().length === 2, dibuka());

  await tutup();
  await tunggu(4000);
  mulai('rusak');
  d.panel('Tinjau');
  await tunggu(2500);
  harap('browser yang tidak bisa jalan hanya dicoba dua kali', dibuka().length === 2, dibuka());
  mulai('');
  harap('sesudah browsernya beres, jendelanya bisa dibuka', await buka(8000) && dibuka().length === 1, dibuka());

  /* Halamannya sudah tampil, jadi yang berikut ini ditutup pengguna: tidak boleh muncul lagi. */
  await tunggu(300);
  await tutup();
  await tunggu(3500);
  harap('jendela yang ditutup pengguna tidak muncul lagi', dibuka().length === 1, dibuka());
  harap('berhenti rapi', await d.berhenti() === 0, d.p.exitCode);
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  await d?.berhenti();
  await bersihkan();
}
process.exit(lulus() ? 0 : 1);
