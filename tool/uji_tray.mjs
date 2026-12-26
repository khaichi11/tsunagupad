#!/usr/bin/env node
/* Uji panel Windows (ikon di samping jam) pada program yang terpasang, dengan setelan di
 * folder sementara: siap sejak masuk Windows, izin HP baru lewat kotak pesan, "Kirim ke"
 * dari File Explorer, berkas masuk yang ditinjau dulu, jendela kendali iPad, pulih sesudah
 * programnya mati mendadak, keluar, dan coretan mode presentasi di layar.
 *
 *   node tool/uji_tray.mjs "C:\Program Files\Tsunagu-Pad\bin"
 * SPDX-License-Identifier: MIT
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

process.env.TSUNAGUPAD_UJI_PORT = '8765';       // panel memakai port bawaan
const { bersihkan, kode, lingkungan, portJendela, rumah } = await import('./daemon.mjs');
const { hpJaringan, kirimBerkas, perangkatBaru, terimaBerkas } = await import('./hp_tiruan.mjs');
const { bukaPeramban, halamanTerbuka, harap, lulus, tunggu } = await import('./peramban.mjs');

const bin = process.argv[2];
const tray = path.join(bin, 'tsunagupad-tray.exe');
const PERINTAH = { TOGGLE: 100, SHOW_PANEL: 105, COPY: 106, EXIT: 113, BUKA_LAIN: 124, TINJAU: 125, TINJAU_DULU: 126, IPAD: 127, KUALITAS_TAJAM: 442 };   // enum di tray/tray.c

const PESAN_IKON = 0x8001;       // WM_TRAY di tray/tray.c
/* Judul kosong ditulis [NullString]::Value: PowerShell mengubah $null menjadi teks kosong. */
function powershell(isi) {
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(`$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -Namespace Uji -Name W -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowW(string kelas, string judul);
[DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, int[] r);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, System.Text.StringBuilder t, int n);
[DllImport("user32.dll")] public static extern int GetSystemMetrics(int n);
[DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
[DllImport("gdi32.dll")] public static extern uint GetPixel(IntPtr dc, int x, int y);
'@
${isi}`, 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 60000 });
  if (r.stderr.trim()) console.error(r.stderr.slice(0, 600));
  return r.stdout.trim();
}
const perintah = (nama) => powershell(`[Uji.W]::PostMessageW([Uji.W]::FindWindowW('TsunaguPadTray', [NullString]::Value), 0x111, [IntPtr]${PERINTAH[nama]}, [IntPtr]::Zero)`);
/* Menjawab kotak pesan dengan judul itu: 6 = Ya, 7 = Tidak. */
const jawab = (judul, tombol, kali = 100) => powershell(`for ($i = 0; $i -lt ${kali}; $i++) {
  $h = [Uji.W]::FindWindowW('#32770', '${judul}')
  if ($h -ne [IntPtr]::Zero) { Start-Sleep -Milliseconds 300; [Uji.W]::PostMessageW($h, 0x111, [IntPtr]${tombol}, [IntPtr]::Zero); break }
  Start-Sleep -Milliseconds 200 }`);
const terbuka = () => new Promise((ok) => {
  const s = net.connect(8765, '127.0.0.1');
  s.on('connect', () => { s.destroy(); ok(true); });
  s.on('error', () => ok(false));
});
const sampai = async (f, ms = 15000) => {
  for (const batas = Date.now() + ms; Date.now() < batas; await tunggu(200)) {
    const v = await f();
    if (v) return v;
  }
  return null;
};
/* Yang melayani port itu, bukan sembarang tsunagupad.exe: panel juga menjalankannya sebentar
 * untuk bertanya, mis. keadaan hotspot. Kosong bila prosesnya sudah tidak ada. */
const pidProgram = () => powershell(`Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue } | Select-Object -First 1 -ExpandProperty Id`);
const setelan = path.join(rumah, 'tsunagupad');
const setelanPanel = () => JSON.parse(fs.readFileSync(path.join(setelan, 'panel.json'), 'utf8'));

harap('port 8765 kosong sebelum diuji', !await terbuka());
fs.writeFileSync(path.join(setelan, 'panel.json'), JSON.stringify({ mode: 'receive', autoReceive: true }));
for (const tanda of ['autostart-asked', 'tray-promoted']) fs.writeFileSync(path.join(setelan, tanda), '');

/* Jendela peninjau dibuka sungguhan, bukan headless. */
const env = { ...lingkungan, TSUNAGUPAD_BROWSER_ARGS: lingkungan.TSUNAGUPAD_BROWSER_ARGS.replace('--headless=new ', '') };
const p = spawn(tray, ['--autostart'], { env, stdio: 'ignore' });
let hp = null;
try {
  harap('siap menerima sejak masuk Windows', await sampai(terbuka, 40000));
  const simpan = setelanPanel();
  harap('setelan tetap tersimpan', simpan.autoReceive === true && simpan.mode === 'receive', simpan);
  const tautan = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'SendTo', 'Tsunagu-Pad.lnk');
  harap('pintasan "Kirim ke" dibuat', await sampai(() => fs.existsSync(tautan)));
  const tujuan = powershell(`$l = (New-Object -ComObject WScript.Shell).CreateShortcut('${tautan}'); $l.TargetPath + '|' + $l.Arguments`);
  harap('pintasannya menunjuk ke panel', tujuan.toLowerCase() === `${tray}|--kirim`.toLowerCase(), tujuan);

  /* ---------- HP baru ---------- */
  const pergi = await hpJaringan(undefined, 0, perangkatBaru());
  const kotak = (judul) => powershell(`[Uji.W]::FindWindowW('#32770', '${judul}') -ne [IntPtr]::Zero`) === 'True';
  const ditanya = await sampai(() => kotak('Tsunagu-Pad: izinkan perangkat?'));
  pergi.tutup();
  harap('kotak izin menutup sendiri saat HP-nya pergi', ditanya && await sampai(() => !kotak('Tsunagu-Pad: izinkan perangkat?')), ditanya);
  hp = await hpJaringan();
  harap('HP baru menunggu izin', hp.pesan.some((m) => m.isi.type === 'menunggu_izin'));
  harap('kotak izin dijawab Ya', jawab('Tsunagu-Pad: izinkan perangkat?', 6) === 'True');
  harap('HP masuk sesudah diizinkan', await hp.sampai((m) => m.isi.type === 'welcome', 8000), hp.kodeTutup);
  hp.info(false);

  /* ---------- panel ---------- */
  const ukuran = () => powershell(`Start-Sleep -Milliseconds 800; $r = New-Object 'int[]' 4
[void][Uji.W]::GetWindowRect([Uji.W]::FindWindowW('TsunaguPadPanel', [NullString]::Value), $r); "$($r[2] - $r[0])x$($r[3] - $r[1])"`)
    .split('x').map(Number);
  perintah('SHOW_PANEL');
  const [lebar, tinggi] = ukuran();
  harap('panel digambar', lebar >= 340 && tinggi >= 400, [lebar, tinggi]);
  perintah('BUKA_LAIN');
  const terbuka2 = ukuran();
  perintah('BUKA_LAIN');
  const tertutup = ukuran();
  harap('pilihan terbuka lalu tertutup lagi', terbuka2[1] >= tinggi && tertutup[1] === tinggi, [terbuka2, tertutup]);
  /* Klik ikon selagi panel terbuka: Windows lebih dulu menonaktifkan panelnya (WM_ACTIVATE),
   * baru mengabari kliknya. Panelnya harus tetap tertutup, dan klik berikutnya membukanya. */
  const klik = powershell(`$t = [Uji.W]::FindWindowW('TsunaguPadTray', [NullString]::Value); $n = [Uji.W]::FindWindowW('TsunaguPadPanel', [NullString]::Value)
function Kirim($h, $m, $l) { [void][Uji.W]::PostMessageW($h, $m, [IntPtr]::Zero, [IntPtr]$l) }
function Tampak { Start-Sleep -Milliseconds 250; [int][Uji.W]::IsWindowVisible($n) }
[void][Uji.W]::PostMessageW($t, 0x111, [IntPtr]${PERINTAH.SHOW_PANEL}, [IntPtr]::Zero); $a = Tampak
Kirim $n 6 0; Kirim $t ${PESAN_IKON} 0x400; $b = Tampak
Start-Sleep -Milliseconds 500; Kirim $t ${PESAN_IKON} 0x400; $c = Tampak
Kirim $t ${PESAN_IKON} 0x400; $d = Tampak
"$a$b$c$d"`);
  harap('klik ikon menutup panel yang terbuka, klik berikutnya membukanya', klik === '1010', klik);
  perintah('KUALITAS_TAJAM');
  harap('pilihan kualitas tersimpan', await sampai(() => setelanPanel().quality === 'tajam', 5000));
  perintah('COPY');
  const alamat = powershell('Start-Sleep -Milliseconds 500; Get-Clipboard');
  harap('alamat sambungan di papan klip', /^http:\/\/[\d.]+:8765\/#k=/.test(alamat) && alamat.endsWith(kode()), alamat.replace(kode(), 'KODE'));

  /* ---------- berkas ---------- */
  const isi = randomBytes(3 * 1024 * 1024 + 11);
  const asal = path.join(rumah, 'dari laptop ✓ & (1).bin');
  fs.writeFileSync(asal, isi);
  const datang = terimaBerkas(hp);
  spawnSync(tray, ['--kirim', asal], { env: lingkungan });
  const f = await Promise.race([datang, tunggu(15000)]);
  harap('"Kirim ke" sampai utuh di HP', f && f.isi.equals(isi) && f.nama === path.basename(asal), f?.nama);
  const nama = `uji tray ${Date.now()}.dat`, simpanan = path.join(os.homedir(), 'Downloads', 'Tsunagu-Pad', nama);
  const tersimpan = () => fs.existsSync(simpanan) && fs.readFileSync(simpanan).equals(isi);
  await kirimBerkas(hp, 3, nama, isi);
  await tunggu(1500);     // pemberitahuannya sempat tampil
  harap('berkas dari HP ditahan dulu', !fs.existsSync(simpanan) && p.exitCode === null, p.exitCode);
  perintah('TINJAU');
  const tinjau = await halamanTerbuka(portJendela, '/tinjau.html', 30000);
  harap('panel membuka peninjaunya', !!tinjau && await tinjau.sampai('berkas.length === 1 && !!berkas[0].hasil', 20000));
  console.log('di depan:', powershell(`$t = New-Object System.Text.StringBuilder 200; [void][Uji.W]::GetWindowTextW([Uji.W]::GetForegroundWindow(), $t, 200); $t.ToString()`));
  harap('jendelanya berjudul', powershell(`(@('Tinjau berkas', 'Review files') | Where-Object { [Uji.W]::FindWindowW([NullString]::Value, $_) -ne [IntPtr]::Zero }).Count`) === '1');
  await tinjau.nilai(`$('simpan-semua').click(); true`);
  harap('sesudah disimpan ada di Unduhan', await sampai(tersimpan), simpanan);
  harap('lalu tidak ada lagi yang menunggu', await tinjau.sampai('berkas.length === 0', 20000));   // antivirus selesai memeriksa
  try { fs.unlinkSync(simpanan); } catch { /* tidak ada */ }
  await tinjau.tutup();

  /* ---------- kendali iPad: mesin uji tidak punya Bluetooth, dan jendelanya mengatakannya ---------- */
  perintah('IPAD');
  const ipad = await halamanTerbuka(portJendela, '/ipad.html', 30000);
  harap('panel membuka jendela kendali iPad', !!ipad && await ipad.sampai(`keadaan === 'gagal' && teks === 'tidak-ada'`, 20000),
    ipad && await ipad.nilai('[keadaan, teks]'));
  harap('sebabnya tertulis di sana', /Bluetooth/.test(await ipad.nilai(`$('isi').textContent`)));
  await ipad.tutup();

  hp.tutup();
  const sebelum = pidProgram();
  perintah('TINJAU_DULU');
  harap('peninjauan bisa dimatikan', await sampai(async () => {
    const pid = setelanPanel().tinjau === false && await terbuka() && pidProgram();
    return pid && pid !== sebelum;
  }, 25000), [sebelum, pidProgram(), setelanPanel().tinjau]);
  hp = await hpJaringan();
  harap('HP tersambung lagi', await hp.sampai((m) => m.isi.type === 'welcome', 8000), hp.kodeTutup);
  hp.info(false);
  await kirimBerkas(hp, 3, nama, isi);
  harap('tanpa ditinjau langsung tersimpan di Unduhan', await sampai(tersimpan), simpanan);
  await tunggu(1500);     // pemberitahuannya sempat tampil
  harap('panel tetap berjalan', p.exitCode === null);
  try { fs.unlinkSync(simpanan); } catch { /* tidak ada */ }

  /* ---------- pulih dan berhenti ---------- */
  hp.tutup();
  const lama = pidProgram();
  spawnSync('taskkill', ['/F', '/IM', 'tsunagupad.exe']);
  harap('dinyalakan lagi sesudah mati mendadak', await sampai(async () => {
    const pid = await terbuka() && pidProgram();
    return pid && pid !== lama;
  }, 25000), [lama, pidProgram()]);
  hp = await hpJaringan();
  harap('HP yang sudah diizinkan langsung masuk', await hp.sampai((m) => m.isi.type === 'welcome', 8000), hp.pesan.map((m) => m.isi.type));
  hp.tutup();
  spawnSync(path.join(bin, 'tsunagupad.exe'), ['off'], { env: lingkungan, stdio: 'inherit' });
  harap('berhenti dari terminal', await sampai(async () => !await terbuka()));
  await tunggu(5000);
  harap('yang dihentikan sengaja tidak dinyalakan lagi', !await terbuka());
  perintah('TOGGLE');
  harap('menyala lagi dari panel', await sampai(terbuka, 25000));
  perintah('EXIT');
  harap('keluar rapi', await sampai(() => p.exitCode !== null) && p.exitCode === 0, p.exitCode);
  harap('programnya ikut berhenti', await sampai(async () => !await terbuka()));
  const catatan = fs.readFileSync(path.join(setelan, 'catatan.txt'), 'utf8');
  harap('jejaknya tercatat tanpa kode akses', /mulai: .*receive/.test(catatan) && catatan.includes('"event":"ready"')
    && !catatan.includes(kode()) && !/#k=[^.]|"qr":"[^.]/.test(catatan), catatan.slice(0, 300).replaceAll(kode(), 'KODE'));
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  if (p.exitCode === null) p.kill();
}

/* ---------- coretan mode presentasi: digambar panel di atas layar laptop ---------- */
/* Warna layar di titik-titik itu (0..1) begitu sama dengan yang dicari, atau yang terakhir terlihat. */
const warnaLayar = (titik, cari) => powershell(`$dc = [Uji.W]::GetDC([IntPtr]::Zero); $w = [Uji.W]::GetSystemMetrics(0); $h = [Uji.W]::GetSystemMetrics(1)
for ($i = 0; $i -lt 40; $i++) {
  $ada = @(${titik.map(([x, y]) => `[Uji.W]::GetPixel($dc, [int]($w * ${x}), [int]($h * ${y}))`).join(', ')}) | ForEach-Object {
    switch ($_) { 0x303bff { 'merah' } 0x58d130 { 'hijau' } 0 { 'hitam' } 4294967295 { 'gagal' } default { 'lain' } } }
  if (($ada -join ',') -eq '${cari}') { break }
  Start-Sleep -Milliseconds 100
}
$ada -join ','`);
fs.writeFileSync(path.join(setelan, 'panel.json'), JSON.stringify({ mode: 'share' }));
const q = spawn(tray, ['--autostart'], { env, stdio: 'ignore' });
let peramban = null;
try {
  harap('panel dibuka lagi', await sampai(() => powershell(`[Uji.W]::FindWindowW('TsunaguPadTray', [NullString]::Value) -ne [IntPtr]::Zero`) === 'True', 20000));
  perintah('TOGGLE');
  harap('berbagi layar menyala dari panel', await sampai(terbuka, 40000));
  peramban = await bukaPeramban();
  const h = await peramban.halaman(`http://127.0.0.1:8765/presentasi.html#k=${kode()}`);
  harap('halaman presentasi tersambung', await sampai(async () => await h.nilai('siap')
    || (jawab('Tsunagu-Pad: izinkan perangkat?', 6, 1), await h.nilai('siap')), 40000), await h.nilai(`$('pesan').textContent`));
  const TITIK = [[.4, .5], [.6, .5], [.5, .3], [.2, .8]];      // jauh dari pemberitahuan di kanan bawah
  const semula = warnaLayar(TITIK, '');
  harap('layarnya bisa dibaca', /^(lain|hitam)(,(lain|hitam)){3}$/.test(semula), semula);
  await h.nilai(`goresan = [{ warna: '#ff3b30', tebal: 14, titik: [[.25, .5], [.5, .5], [.75, .5]] }]; kirimCoretan(); true`);
  const satu = warnaLayar(TITIK.slice(0, 2), 'merah,merah'), sekitar = warnaLayar(TITIK.slice(2), semula.split(',').slice(2).join());
  harap('coretan tampil di atas layar', satu === 'merah,merah', satu);
  harap('selain coretannya tembus pandang', sekitar === semula.split(',').slice(2).join(), [semula, sekitar]);
  await h.nilai(`send({ type: 'gambar', aksi: 'mulai', x: .5, y: .1, warna: '#30d158', tebal: 14 });
    for (let i = 1; i <= 60; i++) send({ type: 'gambar', aksi: 'titik', x: .5, y: .1 + i * .005 }); true`);
  const dua = warnaLayar(TITIK.slice(0, 3), 'merah,merah,hijau');
  harap('goresan berikutnya ditambahkan ruas demi ruas', dua === 'merah,merah,hijau', dua);
  await h.nilai(`send({ type: 'gambar', aksi: 'undo' }); true`);
  const tiga = warnaLayar(TITIK.slice(0, 3), ['merah,merah', semula.split(',')[2]].join());
  harap('undo hanya menghapus yang terakhir', tiga === ['merah,merah', semula.split(',')[2]].join(), tiga);
  await h.nilai(`$('btn-hapus').click(); true`);
  const empat = warnaLayar(TITIK, semula);
  harap('hapus membersihkan layarnya', empat === semula, [semula, empat]);
  perintah('EXIT');
  harap('panel kedua keluar rapi', await sampai(() => q.exitCode !== null) && q.exitCode === 0, q.exitCode);
} catch (e) {
  harap(`terhenti: ${e.stack}`, false);
} finally {
  await peramban?.tutup();
  if (q.exitCode === null) q.kill();
}
/* Tanpa jejaknya, kegagalan yang hanya sesekali tidak bisa ditelusuri. */
if (!lulus()) console.log(fs.readFileSync(path.join(setelan, 'catatan.txt'), 'utf8').replaceAll(kode(), 'KODE'));
await bersihkan();
process.exit(lulus() ? 0 : 1);
