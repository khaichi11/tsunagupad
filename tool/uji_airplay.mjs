#!/usr/bin/env node
/* Uji pengawas penerima AirPlay (src/airplay.c) dengan UxPlay tiruan: keluarannya
 * diteruskan, dinyalakan lagi bila mati, dijelaskan bila gagal terus, dan tidak
 * tertinggal sesudah Tsunagu-Pad berhenti. UxPlay di sini versi lama yang belum bisa
 * menyerahkan gambarnya; yang bisa diuji di uji_ipad.mjs. Hanya Linux; di Windows
 * penerimanya diuji dengan UxPlay sungguhan di CI.
 *
 *   dbus-run-session -- node tool/uji_airplay.mjs PROGRAM
 * SPDX-License-Identifier: MIT
 */
import { isUtf8 } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { bersihkan, jalankan, rumah } from './daemon.mjs';
import { harap, lulus, tunggu } from './peramban.mjs';

const program = process.argv[2];
const buat = (...p) => { const d = path.join(rumah, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
const catatan = path.join(rumah, 'uxplay.log');
const rusak = path.join(rumah, 'rusak');
fs.writeFileSync(path.join(buat('.local', 'bin'), 'uxplay'), `#!/bin/sh
[ "$1" = -h ] && { echo "UxPlay 1.68: AirPlay mirroring server"; exit 0; }
echo "$$ $*" >>'${catatan}'
echo "Initialized server socket(s)"
[ -e '${rusak}' ] && { echo "*** ERROR: port 7100 dipakai program lain"; exit 1; }
echo "Local : 127.0.0.1"
echo "connection request from iPad Uji (iPad13,4) with deviceID = 00:11"
printf 'connection request from \\377\\376 iPad Rusak (iPad13,4) with deviceID = 00:22\n'
echo "sesudahnya"
exec sleep 1000
`, { mode: 0o755 });
const mulai = () => (fs.existsSync(catatan) ? fs.readFileSync(catatan, 'utf8').trim().split('\n') : []);
const pid = () => Number(mulai().at(-1)?.split(' ')[0]);
const hidup = (n) => { try { process.kill(n, 0); return true; } catch { return false; } };
const sampai = async (f, ms = 15000) => {
  for (const batas = Date.now() + ms; Date.now() < batas; await tunggu(50)) if (f()) return true;
  return false;
};

const argumen = ['receive', '--name', 'iPad “ke” siní', '--no-cable', '--no-localsend', '--no-window'];
let d = jalankan(program, argumen, { HOME: rumah });
let keluar = '';
const mentah = [];
d.p.stdout.on('data', (b) => { keluar += b; mentah.push(b); });
try {
  harap('receive siap', await d.sampai((k) => k.event === 'ready'));
  harap('UxPlay dijalankan', await sampai(() => mulai().length === 1), mulai());
  harap('nama dan port tetapnya diteruskan', /-n iPad “ke” siní -nh -p /.test(mulai()[0]), mulai()[0]);
  harap('versi lama memakai jendelanya sendiri', / -nc .*-vs xvimagesink/.test(mulai()[0]) && !mulai()[0].includes('-vrtp'), mulai()[0]);
  harap('keluarannya sampai ke panel', await sampai(() => keluar.includes('connection request from iPad Uji')));
  harap('nama yang bukan UTF-8 tetap menjadi teks yang sah', await sampai(() => keluar.includes('sesudahnya'))
    && isUtf8(Buffer.concat(mentah)) && keluar.includes('iPad Rusak'));

  const pertama = pid();
  process.kill(pertama, 'SIGKILL');
  const t = Date.now();
  harap('mati mendadak: dinyalakan lagi', await sampai(() => mulai().length === 2 && hidup(pid()), 6000), `${Date.now() - t} ms`);
  harap('tanpa peringatan', !d.kejadian.some((k) => k.event === 'warning'), d.kejadian);

  fs.writeFileSync(rusak, '');
  process.kill(pid(), 'SIGKILL');
  const w = await d.sampai((k) => k.event === 'warning', 20000);
  harap('gagal terus: sebabnya diberitahukan', w?.message.includes('port 7100 dipakai program lain'), w);
  const n = mulai().length;
  await tunggu(3000);
  harap('dicoba makin jarang', mulai().length - n <= 1, mulai().length - n);
  harap('HP tetap bisa menyambung', d.p.exitCode === null);
  fs.rmSync(rusak);
  harap('pulih sendiri sesudah sebabnya hilang', await sampai(() => hidup(pid()) && mulai().length > n, 20000));

  let anak = pid();
  harap('receive berhenti rapi', await d.berhenti() === 0);
  harap('UxPlay ikut berhenti', await sampai(() => !hidup(anak), 3000));

  /* Program yang dihentikan paksa pun tidak meninggalkan UxPlay. */
  d = jalankan(program, argumen, { HOME: rumah });
  await d.sampai((k) => k.event === 'ready');
  await sampai(() => hidup(pid()) && pid() !== anak);
  anak = pid();
  d.p.kill('SIGKILL');
  harap('dihentikan paksa: UxPlay ikut berhenti', await sampai(() => !hidup(anak), 5000));
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  await d.berhenti();
}
await bersihkan();
process.exit(lulus() ? 0 : 1);
