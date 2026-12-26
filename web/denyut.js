/* Tsunagu-Pad, penjaga sambungan halaman. Laptop yang tidur atau Wi-Fi yang hilang tidak
 * pernah menutup sambungannya; tanpa ini halamannya membeku sampai pengguna memuat ulang.
 * SPDX-License-Identifier: MIT
 */
'use strict';

const TsunaguDenyut = (() => {
  const SELANG = 2000;
  const DIAM = 8000;

  return class {
    #dengar = Infinity;     // terakhir ada kabar; Infinity: tidak sedang menunggu kabar
    #detak = 0;

    /* ping(t): mengirim ping bila sudah masuk. ulang(): menyambung dari awal. */
    constructor(ping, ulang) {
      setInterval(() => {
        const kini = performance.now();
        /* Halamannya sendiri yang baru bangun: laptop diberi waktu menjawab dulu. */
        if (document.hidden || kini - this.#detak > 2 * SELANG) this.#dengar = Math.max(this.#dengar, kini);
        this.#detak = kini;
        if (kini - this.#dengar > DIAM) ulang();
        else ping(kini);
      }, SELANG);
    }

    kabar() { this.#dengar = performance.now(); }
    henti() { this.#dengar = Infinity; }
    /* Menunggu izin di laptop: selama itu memang tidak ada kabar. */
    sabar(ms) { this.#dengar = performance.now() + ms; }
  };
})();
