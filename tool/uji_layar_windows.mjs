#!/usr/bin/env node
/* Uji "Windows ke iPad" ujung ke ujung pada program yang terpasang: layar sungguhan
 * ditangkap dan sampai di halaman iPad di peramban, setiap perubahannya menyusul, dan
 * sentuhan mendarat di titik yang sama. Untuk monitor utama, lalu untuk layar tambahan
 * (monitor virtual).
 *
 *   node tool/uji_layar_windows.mjs "C:\Program Files\Tsunagu-Pad\bin\tsunagupad.exe"
 * SPDX-License-Identifier: MIT
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bersihkan, izinkan, jalankan, kode, lingkungan, port, rumah } from './daemon.mjs';
import { hex, rahasia, sidik } from './hp_tiruan.mjs';
import { bukaPeramban, harap, lulus, tunggu } from './peramban.mjs';

const program = process.argv[2];
const AWAL = `localStorage.setItem('tsunagupad.perangkat', '${Buffer.from(rahasia).toString('base64')}')`;
/* Lewat alamat jaringan, seperti iPad: 127.0.0.1 dianggap kabel dan tidak memakai WebRTC. */
const alamat = Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address;
const monitor = () => JSON.parse(spawnSync(program, ['monitors'], { encoding: 'utf8', env: lingkungan }).stdout).monitors;

/* Jendela polos di atas segalanya. Tempat dan warnanya dibaca dari berkas; klik yang sampai
 * padanya dicatat dengan koordinat layar. */
const perintah = path.join(rumah, 'jendela.txt'), klik = path.join(rumah, 'klik.txt');
const jendela = spawn('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(`$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace Uji -Name D -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
[void][Uji.D]::SetProcessDPIAware()
$f = New-Object Windows.Forms.Form
$f.FormBorderStyle = 'None'; $f.StartPosition = 'Manual'; $f.TopMost = $true; $f.ShowInTaskbar = $false
$f.Add_MouseDown({ param($s, $e) $p = $f.PointToScreen($e.Location); Add-Content -Path '${klik}' "$($p.X),$($p.Y)" })
$t = New-Object Windows.Forms.Timer
$t.Interval = 20
$t.Add_Tick({
  try { $i = [IO.File]::ReadAllText('${perintah}') } catch { return }
  if (-not $i -or $i -eq $script:lama) { return }
  $script:lama = $i
  $x, $y, $w, $h, $c = $i.Split(',')
  $f.SetBounds($x, $y, $w, $h)
  $f.BackColor = [Drawing.ColorTranslator]::FromHtml($c)
  $f.Refresh()
})
$t.Start()
[Windows.Forms.Application]::Run($f)`, 'utf16le').toString('base64')], { stdio: ['ignore', 'inherit', 'inherit'] });
const cat = (m, warna) => fs.writeFileSync(perintah, [m.x + Math.round(m.width * .1), m.y + Math.round(m.height * .1),
  Math.round(m.width * .8), Math.round(m.height * .8), warna].join());

const TAMPIL = `ready && overlay.hidden && video.videoWidth > 0 && video.currentTime > 0`;
const WARNA = `(() => { const c = new OffscreenCanvas(1, 1), g = c.getContext('2d');
  g.drawImage(video, .5 * video.videoWidth, .5 * video.videoHeight, 1, 1, 0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3); })()`;
const CARI = { '#20c060': '([r, g, b]) => g > 140 && r < 110 && b < 150', '#2040e0': '([r, g, b]) => b > 150 && g < 120 && r < 110' };
const DI_HALAMAN = (x, y) => `(() => { const k = video.getBoundingClientRect(), s = Math.min(k.width / video.videoWidth, k.height / video.videoHeight);
  return [k.left + (k.width - video.videoWidth * s) / 2 + ${x} * video.videoWidth * s, k.top + (k.height - video.videoHeight * s) / 2 + ${y} * video.videoHeight * s]; })()`;
/* Berkasnya bisa sedang ditulis jendela uji tepat saat dibaca; Windows menolaknya dengan EBUSY. */
const bacaKlik = () => {
  for (let i = 0; ; i++) {
    try { return fs.readFileSync(klik, 'utf8'); } catch (e) {
      if (e.code !== 'EBUSY' || i >= 40) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
};
const klikSampai = () => (fs.existsSync(klik) ? bacaKlik().trim().split(/\r?\n/).filter(Boolean).map((b) => b.split(',').map(Number)) : []);

const peramban = await bukaPeramban();
async function layar(nama, pilih, ...opsi) {
  const d = jalankan(program, ['share', '--pen', 'mouse', '--no-localsend', ...opsi], { TSUNAGUPAD_DEBUG: '1' });
  let h = null;
  try {
    const siap = await d.sampai((k) => k.event === 'ready', 60000);
    harap(`${nama}: siap`, siap, siap ? [siap.encoder, siap.size, siap.fps] : d.kejadian);
    const m = monitor().find(pilih);
    harap(`${nama}: monitornya ada`, m, m ?? monitor());
    cat(m, '#20c060');
    h = await peramban.halaman(`http://${alamat}:${port}/#k=${kode()}`, AWAL);
    const tampil = await h.sampai(TAMPIL, 40000);
    harap(`${nama}: gambar tampil di iPad`, tampil, tampil ? await h.nilai('[video.videoWidth, video.videoHeight]')
      : [await h.nilai(`document.body.innerText.trim().replace(/\\s+/g, ' ').slice(0, 200)`), d.kejadian.slice(-4)]);
    if (!tampil) return;
    const lama = [];
    for (let i = 0; i < 8; i++) {
      const warna = i % 2 ? '#2040e0' : '#20c060', mulai = Date.now();
      cat(m, warna);
      lama.push(await h.sampai(`(${CARI[warna]})(${WARNA})`, 8000) ? Date.now() - mulai : 9999);
      await tunggu(150);
    }
    harap(`${nama}: setiap perubahan sampai`, Math.max(...lama) < 3000, lama);
    if (Math.max(...lama) === 9999) console.log('warna terakhir:', await h.nilai(WARNA));

    fs.rmSync(klik, { force: true });
    const hasil = [];
    for (const [x, y] of [[.2, .3], [.5, .5], [.8, .75]]) {
      const n = klikSampai().length, [px, py] = await h.nilai(DI_HALAMAN(x, y));
      const t = { x: px, y: py, button: 'left', clickCount: 1, pointerType: 'mouse' };
      await h.kirim('Input.dispatchMouseEvent', { ...t, type: 'mouseMoved', button: 'none' });
      await h.kirim('Input.dispatchMouseEvent', { ...t, type: 'mousePressed' });
      await h.kirim('Input.dispatchMouseEvent', { ...t, type: 'mouseReleased' });
      for (let i = 0; i < 50 && klikSampai().length === n; i++) await tunggu(100);
      const p = klikSampai()[n];
      hasil.push([x, y, p && Math.round((p[0] - m.x) / m.width * 1000) / 1000, p && Math.round((p[1] - m.y) / m.height * 1000) / 1000]);
    }
    harap(`${nama}: sentuhan mendarat di titik yang sama`, hasil.every(([x, y, a, b]) => Math.abs(x - a) < .01 && Math.abs(y - b) < .01), hasil);
  } catch (e) {
    harap(`${nama}: terhenti: ${e.stack}`, false);
  } finally {
    await h?.tutup();
    harap(`${nama}: berhenti rapi`, await d.berhenti() === 0);
  }
}

try {
  izinkan(sidik, hex(rahasia));
  console.log('monitor:', JSON.stringify(monitor()));
  await layar('monitor utama', (m) => m.primary);
  await layar('layar tambahan', (m) => m.virtual, '--second', '1280x800');
  harap('monitor tambahannya dilepas lagi', !monitor().some((m) => m.virtual));
} finally {
  jendela.kill();
  await peramban.tutup();
  await bersihkan();
}
process.exit(lulus() ? 0 : 1);
