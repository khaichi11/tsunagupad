/* Tsunagu-Pad, layar iPad atau HP tetap menyala selama dibutuhkan: layar kedua lewat kabel,
 * presentasi, dan kiriman berkas. Kunci otomatis menghentikan halamannya juga, jadi tanpa ini
 * gambarnya hilang dan kirimannya terputus di tengah jalan.
 *
 * Wake Lock hanya ada di halaman https. Di http jaringan lokal dipakai video pendek:
 *   Safari   hanya menahan layar untuk video bersuara yang tidak dibisukan dan tidak memakai
 *            loop, dan baru boleh diputar sesudah layar disentuh. Suaranya hening.
 *            Cara ini berlaku juga di Firefox.
 *   Chrome   cukup video bisu, asal memenuhi halaman; tembus pandang tidak apa-apa.
 * Gambar yang datang lewat WebRTC menahan layar sendiri.
 * SPDX-License-Identifier: MIT
 */
'use strict';

/* eslint-disable-next-line no-unused-vars */
const TsunaguNyala = (() => {
  /* 2 detik gambar hitam dan suara hening */
  const VIDEO = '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MSB0cmVsbGlzPTEgOHg4ZGN0PTEgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9LTQgdGhyZWFkcz0xIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MyBiX3B5cmFtaWQ9MiBiX2FkYXB0PTEgYl9iaWFzPTAgZGlyZWN0PTEgd2VpZ2h0Yj0xIG9wZW5fZ29wPTAgd2VpZ2h0cD0yIGtleWludD0yNTAga2V5aW50X21pbj0xIHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhlYWQ9NDAgcmM9Y3JmIG1idHJlZT0xIGNyZj0yMy4wIHFjb21wPTAuNjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRpbz0xLjQwIGFxPTE6MS4yMACAAAAAEWWIhAAXzn/+99S3zLLuByOBARggBwEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAcAAAAJQZohbEF85/7wARggBwEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAc=';
  const CHROME = /Chrome\//.test(navigator.userAgent);
  const SENTUHAN = ['touchend', 'click', 'keydown'];
  const alasan = new Set();
  let pakaiKunci = window.isSecureContext && 'wakeLock' in navigator;
  let kunci = null;           // janji Wake Lock
  let video = null;

  /* Safari memberi izin memutar lewat sentuhan. Sesudah sekali diizinkan, videonya boleh
   * diputar kapan saja, jadi halaman yang baru membutuhkannya nanti memanggil ini di awal. */
  function siapkan() {
    if (pakaiKunci || video) return;
    video = document.createElement('video');
    video.setAttribute('playsinline', '');
    video.disableRemotePlayback = true;
    video.title = 'Tsunagu-Pad';
    video.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;opacity:0;pointer-events:none;z-index:-1';
    if (CHROME) {
      video.muted = video.loop = true;
    } else {
      video.addEventListener('timeupdate', () => { if (video.currentTime > 1) video.currentTime = 0; });
      video.addEventListener('ended', terapkan);      // halamannya sempat terlalu sibuk untuk memundurkannya
      for (const n of SENTUHAN) addEventListener(n, disentuh, { capture: true, passive: true });
      /* Musik dari aplikasi lain di iPad tidak ikut berhenti. */
      if (navigator.audioSession) navigator.audioSession.type = 'ambient';
    }
    /* CSP hanya mengizinkan media dari server ini atau blob:. */
    video.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(VIDEO), (c) => c.charCodeAt(0))], { type: 'video/mp4' }));
    document.body.append(video);
  }

  function disentuh() {
    video.play().then(() => {
      for (const n of SENTUHAN) removeEventListener(n, disentuh, { capture: true });
      terapkan();
    }, () => {});
  }

  function terapkan() {
    const ya = alasan.size > 0 && !document.hidden;
    if (!pakaiKunci) {
      if (ya) {
        siapkan();
        if (video.paused) video.play().catch(() => { /* menunggu sentuhan */ });
      } else {
        video?.pause();
      }
      return;
    }
    if (ya && !kunci) {
      const ini = navigator.wakeLock.request('screen');
      kunci = ini;
      ini.then((k) => k.addEventListener('release', () => { if (kunci === ini) kunci = null; }),
        () => { pakaiKunci = false; terapkan(); });
    } else if (!ya && kunci) {
      kunci.then((k) => k.release(), () => {});
      kunci = null;
    }
  }
  document.addEventListener('visibilitychange', terapkan);

  return {
    siapkan,
    /* sebab: nama yang memintanya; layar boleh mati lagi bila tidak ada lagi yang perlu. */
    perlu(sebab, ya) {
      if (ya === alasan.has(sebab)) return;
      if (ya) alasan.add(sebab); else alasan.delete(sebab);
      terapkan();
    },
  };
})();
