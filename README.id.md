<div align="center">

# Tsunagu-Pad

**Satu meja untuk semua layar Anda.**

Menggambar di iPad, hasilnya langsung ada di komputer. HP Android, iPad, atau Jetson tanpa
monitor dipakai dalam jendela, dengan mouse dan keyboard yang sudah ada. Untuk Ubuntu dan
Windows, lewat kabel atau Wi-Fi. Tanpa akun, tanpa cloud, tanpa debugging USB.

[Mulai cepat](#mulai-cepat) · [Langkah demi langkah](docs/SETUP.id.md) · [Panduan lengkap](docs/GUIDE.id.md) · [English](README.md)

<picture>
  <source type="image/avif" srcset="docs/media/tour.avif">
  <img src="docs/media/tour.jpg" width="100%" alt="Meja dengan laptop, iPad, HP Android, dan Jetson. Tulisan di iPad muncul di laptop, sebuah jendela diseret ke iPad, tema gelap HP dinyalakan dengan mouse, dan desktop Jetson terbuka di iPad lalu di laptop">
</picture>

</div>

## Yang bisa dilakukan

- **Monitor kedua yang bisa digambari.** iPad menjadi salinan layar atau monitor tambahan
  sungguhan, dengan sentuhan, Apple Pencil bertekanan, trackpad, dan keyboard. Tidak ada yang
  dipasang. HP atau tablet Android juga bisa menampilkan layarnya, lewat Chrome.
- **HP Android dalam jendela.** Colokkan kabel USB, lalu lihat dan kendalikan. Mode debugging
  USB tidak dipakai. Lewat Wi-Fi juga bisa.
- **iPad dalam jendela.** Layarnya tampil lewat Pencerminan Layar, dan mouse serta keyboard
  komputer mengendalikannya lewat Bluetooth.
- **Jetson tanpa monitor.** Desktop-nya terbuka di iPad lewat Wi-Fi, atau dalam jendela di
  laptop lewat satu kabel USB-C.
- **Kirim berkas dua arah.** Yang datang ditahan dulu sampai Anda melihat isinya.
- **Hotspot langsung** bila tidak ada Wi-Fi yang bisa dipakai bersama.

<p align="center">
  <img src="docs/media/panel.png" width="49%" alt="Panel Pengaturan Cepat dengan kode QR untuk iPad, kualitas gambar, dan hotspot">
  <img src="docs/media/phone.png" width="49%" alt="Setelan Android tampil dalam jendela di komputer, dengan tombol Kembali, Beranda, dan Aplikasi terkini">
  <br><sub>Panel di Ubuntu, dan HP Android yang diklik dengan mouse laptop.</sub>
</p>

<p align="center">
  <img src="docs/media/files.png" width="99%" alt="Jendela peninjauan memperingatkan bahwa invoice.pdf.exe adalah program Windows yang disamarkan sebagai PDF">
  <br><sub>Berkas ditahan sampai Anda melihatnya. Yang ini hanya berpura-pura menjadi faktur.</sub>
</p>

<sub>Isi layarnya tangkapan asli program ini di desktop uji: iPad-nya peramban seukuran iPad, HP-nya
emulator, dan Jetson-nya desktop kedua. Mejanya kami modelkan sendiri dari nol: ini
[berkas Blender](docs/capture/desk.blend) dan [skrip pembuatnya](docs/capture/desk.py). Animasinya
tidak menunjukkan jeda yang sebenarnya.</sub>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/connections-dark.svg">
  <img src="docs/media/connections-light.svg" alt="Cara tiap perangkat tersambung ke komputer">
</picture>

## Mulai cepat

**Ubuntu 24.04 atau lebih baru, dengan GNOME**

Unduh berkas `.deb` dari [rilis terbaru](https://github.com/khaichi11/tsunagupad/releases/latest):
`amd64` untuk PC, `arm64` untuk Jetson. Di folder unduhannya:

```bash
sudo apt install ./tsunagupad_*.deb
# keluar lalu masuk lagi satu kali, kemudian:
gnome-extensions enable tsunagu-pad@local
```

Buka Pengaturan Cepat di kanan atas, tekan **Tsunagu-Pad**, lalu pindai kode QR dengan
kamera iPad.

Apa yang dipasang di mana, letak setiap tombol, cara memasang Jetson, dan apa yang dilakukan
bila kode QR-nya terlihat orang ada di [Langkah demi langkah](docs/SETUP.id.md).

**Windows 10 (1809 atau lebih baru) dan Windows 11:** jalankan `setup.exe` dari
[rilis terbaru](https://github.com/khaichi11/tsunagupad/releases/latest). Pemasangnya tidak
memakai tanda tangan berbayar, jadi Windows mungkin tidak mengenal penerbitnya: pilih
**Info selengkapnya**, lalu **Tetap jalankan**.

Bisa juga dibangun sendiri, untuk [Ubuntu](docs/GUIDE.id.md#atau-bangun-sendiri) dan
[Windows](docs/GUIDE.id.md#bangun-sendiri-untuk-windows).

Panelnya berbahasa Indonesia di sistem berbahasa Indonesia, dan berbahasa Inggris di
sistem lain. Untuk memilih sendiri, isi `TSUNAGUPAD_BAHASA=id` atau `en`.

## Selengkapnya

- [Pemakaian](docs/GUIDE.id.md#pemakaian), [penyelesaian masalah](docs/GUIDE.id.md#penyelesaian-masalah),
  dan [keamanan](docs/GUIDE.id.md#keamanan)
- [Bagian mana yang sudah diuji di perangkat sungguhan](README.md#project-status)
- [Cara ikut membantu](CONTRIBUTING.md)

**Kontributor:** [khaichi11](https://github.com/khaichi11) (pembuat), Aulia Haq.

Kode memakai [Lisensi MIT](LICENSE); komponen pihak ketiga memakai lisensinya
masing-masing, lihat [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Merek yang disebut
milik pemiliknya masing-masing, dan proyek ini tidak berafiliasi dengan mereka. Tanpa
jaminan; baca [penafiannya](docs/GUIDE.id.md#penafian) sebelum memasang.
