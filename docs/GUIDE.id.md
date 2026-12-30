# Panduan Tsunagu-Pad

Semuanya secara rinci. Ringkasannya ada di [README](../README.id.md); untuk mulai memakai,
lengkap dengan gambar setiap tombol, buka [Langkah demi langkah](SETUP.id.md).

[English](GUIDE.md)

- [Cara kerja](#cara-kerja)
- [Kebutuhan](#kebutuhan)
- [Pemasangan](#pemasangan)
  - [Atau bangun sendiri](#atau-bangun-sendiri)
- [Pemakaian](#pemakaian)
  - [Bagikan layar Ubuntu](#bagikan-layar-ubuntu)
  - [Pakai iPad sebagai layar kedua](#pakai-ipad-sebagai-layar-kedua)
  - [Tampilkan dan kendalikan layar iPad](#tampilkan-dan-kendalikan-layar-ipad)
  - [Tampilkan dan kendalikan HP Android](#tampilkan-dan-kendalikan-hp-android)
  - [Kirim foto dan berkas](#kirim-foto-dan-berkas)
  - [Jetson lewat kabel USB-C](#jetson-lewat-kabel-usb-c)
  - [Hotspot langsung](#hotspot-langsung)
  - [Lewat Tailscale](#lewat-tailscale)
  - [Di Jetson atau mesin lain tanpa layar](#di-jetson-atau-mesin-lain-tanpa-layar)
  - [Mode Presentasi (HP atau iPad sebagai remote + contekan)](#mode-presentasi-hp-atau-ipad-sebagai-remote--contekan)
  - [Izin perangkat baru](#izin-perangkat-baru)
- [Windows](#windows)
  - [Pasang di Windows](#pasang-di-windows)
  - [Pemakaian di Windows](#pemakaian-di-windows)
  - [Bangun sendiri untuk Windows](#bangun-sendiri-untuk-windows)
  - [Penyelesaian masalah di Windows](#penyelesaian-masalah-di-windows)
- [Kenapa ini dibuat](#kenapa-ini-dibuat)
- [Kualitas dan latensi](#kualitas-dan-latensi)
- [Penyelesaian masalah](#penyelesaian-masalah)
- [Batasan](#batasan)
- [Keamanan](#keamanan)
- [Penafian](#penafian)

## Cara kerja

Program `tsunagupad` menangkap layar, meng-encode-nya menjadi H.264 dengan
NVENC, Intel VA-API, atau x264, lalu menyajikan dua hal di port 8765: halaman
web kecil untuk iPad dan kanal WebSocket untuk negosiasi WebRTC serta event
masukan. iPad menampilkan video di Safari dan mengirim balik event penunjuk,
pena, dan tombol.

- **Sesi Xorg:** area layar ditangkap lewat X11 dan masukan disuntikkan lewat
  XTest.
- **Sesi Wayland:** layar berasal dari aliran PipeWire portal ScreenCast
  xdg-desktop-portal, dan masukan penunjuk, gulir, serta keyboard lewat portal
  RemoteDesktop. GNOME meminta izin satu kali lalu mengingatnya.

Tekanan dan kemiringan Apple Pencil lewat perangkat tablet virtual di
`/dev/uinput`. Di Wayland tablet itu dipetakan ke monitor yang dibagikan.

Di Wayland penangkapan meminta GNOME paling banyak sebesar laju frame preset,
dan encoder Intel VA-API membaca frame sebagai DMA-BUF tanpa salinan lewat CPU.
Selama iPad tersambung, penguncian layar otomatis ditahan, karena GNOME menolak
sesi berbagi layar baru selama layar terkunci.

Latensi ditekan dengan tiga cara: encoder berjalan pada mode tanpa penundaan dan
hanya mengirim keyframe sepuluh detik sekali atau saat iPad memintanya, bitrate
menyesuaikan diri terhadap paket yang hilang menurut laporan iPad, dan penerima
diminta menampilkan setiap frame begitu selesai didekode alih-alih menyimpannya
di buffer.

## Kebutuhan

- Ubuntu 24.04 atau lebih baru dengan GNOME 45 sampai 50.
- Sesi Ubuntu on Xorg atau Wayland. Keduanya bisa; GNOME 50 (Ubuntu 26.04) hanya
  Wayland.
- iPad dengan Safari. Tidak perlu aplikasi dan tidak perlu jailbreak.
- Untuk menampilkan layar HP atau Jetson, atau mengendalikan iPad: Chrome,
  Chromium, Edge, atau Firefox di komputer. HP-nya minimal Android 8.
- Opsional: GPU NVIDIA atau Intel untuk encoding perangkat keras. Di NVIDIA
  Jetson dipakai encoder Tegra. Encoding perangkat lunak tersedia sebagai
  cadangan.

## Pemasangan

Di Windows, lihat [Windows](#windows). Di Ubuntu:

Unduh `tsunagupad_<versi>_amd64.deb` dari
[halaman rilis](https://github.com/khaichi11/tsunagupad/releases) lalu buka
berkasnya, atau pasang lewat terminal:

```bash
sudo apt install ./tsunagupad_<versi>_amd64.deb
```

Sudah, itu saja pemasangannya. Semua yang dibutuhkan programnya terdaftar
sebagai ketergantungan paket, jadi yang belum ada diunduhkan sendiri, lengkap
dengan bilah kemajuan di App Center atau daftar biasa di apt. Hotspotnya
mendapat kata sandi acak sendiri saat pertama dipasang, dan kata sandinya
dicetak di terminal.

Setelah itu keluar lalu masuk lagi sekali, kemudian nyalakan sakelarnya:

```bash
gnome-extensions enable tsunagu-pad@local
```

### Atau bangun sendiri

```bash
git clone https://github.com/khaichi11/tsunagupad.git
cd tsunagupad
chmod +x install.sh
./install.sh            # membangun dan memasang ke ~/.local
tool/build_deb.sh       # atau membuat berkas .deb-nya
```

Pemasang meminta kata sandi administrator satu kali. Ia memasang paket yang
dibutuhkan, membangun program, memasang program dan extension GNOME ke
`~/.local`, lalu menyiapkan layanan hotspot, aturan firewall, dan izin untuk
tekanan Apple Pencil.

Pertama kali, GNOME masih harus menemukan panelnya: log out lalu login lagi, atau di Xorg tekan
`Alt+F2`, ketik `r`, lalu Enter. Sesudah itu, pembaruan tidak perlu logout di GNOME 47 ke atas:
`./install.sh` dan `make install` langsung memakai panel yang baru, sedangkan `.deb` begitu
kunci layar dibuka berikutnya.

Untuk menghapus semuanya:

```bash
./uninstall.sh
```

## Pemakaian

Buka Quick Settings di pojok kanan atas, lalu pakai panah di sebelah tombol
Tsunagu-Pad untuk melihat pilihan.

### Bagikan layar Ubuntu

1. Pilih **Ubuntu ke iPad**, lalu ketuk tombol Tsunagu-Pad. Di GNOME layarnya
   langsung dibagikan, tanpa jendela izin.
2. Pindai QR dengan kamera iPad, atau ketik alamatnya di Safari. Perangkat baru
   harus diizinkan sekali di laptop.
3. Opsional: di Safari pilih Bagikan, lalu Tambahkan ke Layar Utama, supaya
   halaman terbuka layar penuh seperti aplikasi.

Yang bisa dipilih di panel:

| Pilihan | Artinya |
| --- | --- |
| **Tampilkan di iPad** | Monitor mana yang ditampilkan, atau **Layar tambahan**: iPad menjadi monitor kedua. |
| **Kualitas gambar** | **Hemat**: gambar lebih kecil, 30 fps, untuk Wi-Fi yang lemah. **Lancar**: paling cepat merespons, 60 fps. **Tajam**: sejernih layar aslinya, perlu Wi-Fi yang bagus. |
| **Ukuran tulisan** | Hanya untuk layar tambahan: **Besar**, **Sedang**, atau **Kecil**. Makin kecil tulisannya, makin luas ruang kerjanya. |

Saat perangkatnya tersambung, panel dan layar iPad atau HP menuliskan jalurnya:
**Kabel USB-C**, **Wi-Fi**, **Hotspot laptop**, atau **Tailscale**.

Desktop Wayland selain GNOME memakai jendela izin bawaannya. Pilihan layarnya
diingat; `tsunagupad share --pick-screen` menanyakannya lagi.

Di iPad, jari berfungsi sebagai mouse: ketuk untuk klik, tahan atau ketuk dua
jari untuk klik kanan, geser dua jari untuk menggulir. Apple Pencil menggambar
dengan tekanan, yang bekerja di aplikasi seperti Xournal++ dan Krita. Menu kecil
di bagian atas layar berisi keyboard, mode sentuh, pilihan bahasa, dan informasi
sambungan.

### Pakai iPad sebagai layar kedua

Hanya di Wayland. Layarnya datang dari monitor virtual kompositor, dan Xorg
tidak punya itu, jadi di sesi Xorg perintahnya berhenti dengan pesan, bukan
jalan setengah-setengah; panelnya pun menyembunyikan sakelar itu di sana. Kalau
sedang di Xorg, keluar lalu masuk lagi dan pilih Ubuntu on Wayland, atau
bagikan saja layar yang sudah ada.

```bash
tsunagupad share --second 1280x800
```

GNOME mendapat satu monitor tambahan yang tidak tercolok kabel apa pun. Jendela
bisa diseret ke sana, dan penunjuk dari laptop ikut menyeberang lalu digambar ke
dalam videonya, jadi rasanya seperti layar biasa. Atur sekali letaknya di
Pengaturan, Tampilan, dan sesi berikutnya menaruhnya di situ lagi: GNOME memberi
monitor ini nomor seri baru tiap sesi sehingga susunan simpanannya sendiri tidak
pernah cocok, jadi letaknya dicatat di `~/.config/tsunagupad/second-screen`.

Ukuran yang diminta itulah luas desktop yang didapat iPad. `--scale` mengatur
besar tampilannya: bawaannya `1`, jadi layar 1280x800 benar-benar seluas 1280
kali 800 titik; `1.5` membuat tulisan lebih besar dengan ruang dua pertiganya;
`ikut` menyamakan dengan skala monitor utama. Kalau ada aplikasi yang tidak mau
muat, beri layar yang lebih luas (`--second 1640x1024`), bukan skala yang lebih
besar.

<a id="ipad"></a>

### Tampilkan dan kendalikan layar iPad

1. Pilih mode **HP/iPad ke Ubuntu** lalu ketuk tombolnya.
2. Di iPad, buka Pusat Kontrol, lalu Pencerminan Layar.
3. Pilih nama laptop ini, awalnya **Tsunagu-Pad Ubuntu**.

Layar iPad terbuka di jendela sendiri. Untuk mengendalikannya dari jendela itu:

1. Klik **Kendalikan iPad** di bilah bawahnya.
2. Di iPad, buka Pengaturan, Bluetooth, lalu ketuk nama yang ditulis jendela itu:
   di Ubuntu **Tsunagu-Pad**, bukan yang bernama laptop Anda; di Windows nama
   komputernya sendiri. Cocokkan kodenya; Windows menanyakannya lewat notifikasi.
   Cukup sekali; berikutnya iPad menyambung sendiri.
3. Klik gambarnya. Ada dua cara, dipilih di bilah bawah:

| Cara | Yang terjadi | Setelan di iPad |
|---|---|---|
| **Mouse** | Mouse laptop menggerakkan pointer iPad sampai Anda menekan `Esc` | Tidak ada |
| **Sentuh** | Klik di gambar langsung menyentuh titik itu. Klik kanan = tekan lama, roda = mengusap, `Ctrl` + roda = mencubit | Nyalakan Zoom di Pengaturan, Aksesibilitas. Cukup dinyalakan, tidak perlu diperbesar |

Keyboard laptop ikut mengetik di iPad, dengan `Ctrl` sebagai `⌘`. Klik tengah =
Beranda.

AirPlay hanya membawa gambar dan suara, dan iPadOS tidak membuka jalan lain untuk
mengendalikannya. Karena itu laptop ini menjadi mouse, keyboard, dan layar sentuh
Bluetooth, yang hidup hanya selama jendela itu memakainya. Ini sudah
dipakai dengan iPad sungguhan di Ubuntu; di Windows baru diuji dengan radio tiruan.
Bila browser di komputer ini tidak bisa menampilkan gambarnya, layarnya tampil di
jendela UxPlay sendiri, tanpa kendali.

Di Windows, komputernya kadang muncul dua kali di daftar iPad; sambungkan
keduanya. Komputernya perlu radio Bluetooth yang bisa berperan sebagai aksesori,
seperti kebanyakan radio bawaan laptop; bila tidak bisa, tombol **Kendalikan
iPad** tidak ditampilkan.

Dua setelan di iPad membuatnya lebih nyaman: matikan **Sembunyikan Penunjuk Secara
Otomatis** di Aksesibilitas, Kontrol Penunjuk, karena penunjuknya hilang saat diam, dan
atur kecepatannya di Umum, Trackpad & Mouse.

Di Ubuntu pemasangnya menambah layanan kecil, `tsunagupad-bluetooth@hci0`, yang
menurunkan irama Bluetooth bawaan kernel dari 30 sampai 50 ms menjadi 15 ms. Tanpa itu
Linux meminta iPad melambat. Nilai Anda sendiri di `/etc/bluetooth/main.conf` tetap
didahulukan.

Bila Bluetooth di Ubuntu berbuat sesuatu yang tidak Anda minta:

| Yang terlihat | Sebabnya, dan yang bisa dilakukan |
|---|---|
| iPad tersambung lagi sesudah diputuskan | Selama kendalinya menyala, laptop menunggu iPad. Itu selesai bila jendelanya ditutup, atau bila iPad diputuskan di pengaturan Bluetooth laptop |
| Tetap kembali setiap menit | Ada aplikasi lain yang memanggilnya. Blueman begitu bila iPad ada di daftar sambungan otomatisnya, dan memanggilnya sebagai pengeras suara; jendela kendali menawarkan mengeluarkan iPad dari daftar itu |
| Pengaturan menyebut iPad tersambung, tetapi tidak ada yang jalan dan tidak bisa disambungkan lagi | Ubuntu kadang tidak tahu bahwa sambungannya sudah berakhir. Jendela kendali membetulkannya dalam beberapa detik. Tanpa jendela itu, putuskan iPad di pengaturan Bluetooth laptop dan tunggu sampai tertulis terputus |
| Laptop tidak bisa menyambung ke iPad | iPad biasanya menolak sambungan yang dimulai dari laptop. Mulailah dari iPad: Pengaturan, Bluetooth, lalu ketuk nama laptop |
| iPad tersambung, tetapi jendela kendali terus menunggu | iPad bisa memakai laptop ini sebagai pengeras suara, sebagai mouse dan keyboard, atau keduanya. Bila hanya sebagai pengeras suara, jendela itu memutuskannya supaya iPad bisa kembali sebagai yang kedua. Sesudah tiga kali, Anda diminta memasangkannya lagi |
| Bluetooth mati dan tetap mati selagi mencerminkan | Hanya **Kendalikan iPad** yang menyalakannya |

<a id="hp"></a>

### Tampilkan dan kendalikan HP Android

Sekali saja, pasang aplikasinya di HP:

1. Pilih mode **HP/iPad ke Ubuntu** di panel, ketuk tombolnya, lalu pindai QR-nya
   dengan kamera HP.
2. Ketuk **Unduh aplikasi** dan pasang. Aplikasinya diambil dari laptop, bukan
   dari internet.

Sesudah itu cukup colokkan kabel USB. Android menawarkan membuka Tsunagu-Pad;
setujui, lalu izinkan layarnya dibagikan. Layar HP tampil di jendela sendiri dan
tertutup saat kabelnya dicabut. Klik kiri = sentuh, klik kanan = Kembali, roda =
gulir, dan ketikan laptop masuk ke HP. Berkas yang diseret ke jendela itu
tersimpan di HP.

Yang dipakai adalah mode aksesori USB resmi Android (Android Open Accessory):
bagi HP, laptop hanyalah layar sentuh dan keyboard USB. Mode debugging tidak
perlu dinyalakan.

Tanpa kabel, ketuk **Sudah terpasang: sambungkan** di halaman QR, atau tombol
sambung di aplikasinya. Lewat Wi-Fi HP hanya bisa dilihat. Untuk mengendalikannya
juga, pasang versi **yang juga bisa dikendalikan lewat Wi-Fi** dari halaman yang
sama, lalu nyalakan Tsunagu-Pad di Setelan, Aksesibilitas.

**Android menolak memasangnya?** Aplikasinya tidak lewat Play Store, jadi ada
penjaga yang harus dilewati sekali:

- *Samsung:* matikan **Auto Blocker** di Setelan, Keamanan dan privasi, pasang
  aplikasinya, lalu nyalakan lagi.
- *"Pengembang belum terverifikasi":* sejak 30 September 2026 Android di
  Indonesia, Brasil, Singapura, dan Thailand menahan aplikasi dari pengembang
  yang belum terdaftar di Google. Google menyediakan alur sekali jalan untuk
  mengizinkannya, dengan masa tunggu satu hari; langkahnya ada di
  [halaman verifikasi pengembang Android](https://developer.android.com/developer-verification).
- *Play Protect:* versi untuk kendali lewat Wi-Fi memakai layanan aksesibilitas,
  dan aplikasi seperti itu dari luar Play Store bisa diblokir. Pakai versi biasa
  dengan kabel USB.

Jalur kabelnya sudah diuji dengan HP tiruan dan Android 16 di emulator, belum
dengan HP sungguhan.

### Kirim foto dan berkas

- **Dari perangkat apa pun, tanpa aplikasi:** pindai QR di panel, lalu ketuk
  **Kirim foto atau berkas**.
- **Dari menu Bagikan, seperti AirDrop atau Quick Share:** pasang
  [LocalSend](https://localsend.org) (gratis, sumber terbuka) di iPad, iPhone,
  atau HP. Laptop muncul sebagai tujuan selama Tsunagu-Pad menyala. Di HP yang
  sedang tersambung lewat aplikasi Tsunagu-Pad, pilih saja **Kirim ke laptop**.
- **Dari laptop:** **Kirim berkas…** di panel, atau `tsunagupad send BERKAS…`.

**Ditinjau sebelum dikirim.** Di iPad, HP, dan komputer lain, yang Anda pilih
ditunjukkan dulu dengan gambar kecil, nama, dan ukurannya, lalu baru dikirim
sesudah **Kirim** ditekan.

**Ditinjau sebelum disimpan.** Berkas yang sampai di laptop tidak langsung masuk
ke folder Unduhan. Ia ditahan dulu di tempat terpisah, dan panel memberi tahu
berapa yang menunggu. Klik pemberitahuannya, lihat isinya, lalu pilih **Simpan**
atau **Buang**. Program, berkas yang isinya tidak sesuai namanya, dan dokumen
yang membawa makro ditandai. Yang disimpan masuk ke `Unduhan/Tsunagu-Pad`. Kalau
tidak perlu, matikan **Tinjau berkas sebelum disimpan** di bagian **Lainnya**.
Cara isolasinya ada di [Keamanan](#keamanan).

Kiriman pertama dari sebuah perangkat selalu ditanyakan dulu. Bila Wi-Fi hilang
sebentar di tengah kiriman, aplikasi dan halaman Tsunagu-Pad mengirim lagi berkas
yang belum selesai; kiriman dari laptop dilaporkan gagal dan perlu dikirim lagi.
AirDrop dan Quick Share sendiri tidak bisa dipakai: Apple dan Google tidak
menyediakan cara resmi untuk Linux maupun, bagi AirDrop, Windows.

### Jetson lewat kabel USB-C

1. Di Jetson: pasang `tsunagupad_<versi>_arm64.deb`, lalu di panel nyalakan mode
   **Ubuntu ke iPad** dan **Siap sejak login**. Untuk Jetson tanpa monitor, jalankan
   juga [login-setup](#di-jetson-atau-mesin-lain-tanpa-layar).
2. Di laptop: nyalakan mode **HP/iPad ke Ubuntu**, juga dengan **Siap sejak login**
   bila ingin selalu siap.
3. Hubungkan port USB-C Jetson ke laptop. Layarnya terbuka sendiri.

Port USB-C itu tidak bisa membawa HDMI, jadi gambarnya lewat jaringan USB yang
dibuat Jetson sendiri (`192.168.55.1`), tanpa WebRTC dan tanpa Wi-Fi. Bila isi
layar tidak berubah, tidak ada yang dikirim. Yang memegang kabelnya dianggap
seperti yang duduk di depan Jetson: tidak ada QR dan tidak ada pertanyaan izin.
`--no-cable` mematikannya.

### Hotspot langsung

Nyalakan hotspot di menu, lalu pindai QR Wi-Fi dengan kamera iPad. Hotspot
berjalan di titik akses virtual bernama `ap0`, sehingga sambungan Wi-Fi utama
tetap hidup dan internetnya ikut dibagikan ke iPad.

Karena radio Wi-Fi hanya bisa bekerja pada satu kanal, hotspot selalu mengikuti
kanal Wi-Fi utama dan berpindah bersamanya. Bila Wi-Fi utama memakai kanal DFS,
hotspot bersamaan tidak diizinkan oleh regulasi, dan panel menjelaskan apa yang
perlu dilakukan. Nama dan kata sandinya dibuat saat pemasangan dan bisa diubah
dari menu.

### Lewat Tailscale

Bila jaringan memblokir lalu lintas antar perangkat dan hotspot langsung tidak
memungkinkan, Tailscale bisa dipakai sebagai jalurnya. Pasang Tailscale di
Ubuntu dan aplikasi Tailscale di iPad, masuk ke tailnet yang sama, lalu buka
alamat `100.x.y.z` yang ditampilkan panel pada daftar alamat lain. Tsunagu-Pad
mengutamakan alamat Tailscale untuk QR bila tunnel-nya hidup.

```bash
sudo apt install tailscale
sudo tailscale up
```

Tidak ada yang perlu diubah lagi: kode akses tetap berlaku dan tidak ada port
yang perlu dibuka ke internet. Latensinya lebih tinggi daripada jaringan lokal,
terutama bila Tailscale tidak mendapat sambungan langsung dan memakai relay.
Arah AirPlay tidak bisa lewat Tailscale, karena iPadOS mencari penerima di
jaringan lokal.

### Di Jetson atau mesin lain tanpa layar

Layar kedua bekerja sama saja di NVIDIA Jetson: monitor virtualnya datang dari
kompositor, bukan dari keluaran kartu grafis, jadi tidak perlu ada layar yang
tercolok. Encoder Tegra dipilih otomatis kalau tersedia, dan monitor virtual itu
menjadi monitor utama bila memang tidak ada layar lain.

Yang tetap dibutuhkan adalah sesi Wayland GNOME yang berjalan di Jetson-nya.
Tanpa layar tercolok, sesi biasanya tidak mau jalan sendiri. Pilihannya: nyalakan
login otomatis lalu biarkan dummy HDMI murah tertancap di portnya, atau jalankan
sesi GNOME headless lewat GNOME Remote Desktop, kemudian jalankan perintahnya di
dalam sesi itu:

```bash
tsunagupad share --second 1280x800
```

Jalur ini belum diuji di perangkat Jetson sungguhan. Kalau encoder-nya tidak
ketemu, `--encoder cpu` tetap bisa dipakai, dan `TSUNAGUPAD_DEBUG=1` menampilkan
encoder apa saja yang sudah dicoba.

Kalau iPad dipakai sebagai pengganti monitor, sesi Xorg juga cukup, dan dummy
plug tidak diperlukan. Saat monitor masih tercolok, jalankan
`sudo tsunagupad-login-setup enable` dari terminal di desktop (`make login-setup`
bila dipasang dari kode sumber): Xorg akan selalu punya layar 1080p memakai EDID
monitor itu, dan layar login GDM ikut tampil di iPad, atau di laptop lewat kabel
USB-C, sehingga password diketik dari sana. Sebelum itu, sambungkan
iPad dan izinkan dulu, karena layar login hanya menerima perangkat yang sudah pernah
diizinkan. QR tidak akan terlihat tanpa layar, jadi simpan juga alamatnya di Layar
Utama iPad. Sakelar **iPad aktif di sesi
berikutnya** di panel menentukan apakah ini menyala saat login berikutnya, dan
`sudo tsunagupad-login-setup disable` (`make login-undo`) mengembalikan semuanya.

Input dari iPad, termasuk password itu, dikirim terenkripsi dan terautentikasi
(lihat [Keamanan](#keamanan)). Tetap pakai jaringan milik sendiri dengan sandi
Wi-Fi yang kuat.

Pilihan yang tidak bisa dipakai disembunyikan otomatis: `tsunagupad capabilities`
menampilkan model mesin dan hasil deteksinya. Hotspot hanya muncul kalau chip
Wi-Fi bisa menjadi titik akses sambil tetap tersambung, dan encoder dipilih
dengan mencobanya satu per satu di mesin itu.

### Mode Presentasi (HP atau iPad sebagai remote + contekan)

Di halaman sambungan, ketuk **Mode Presentasi** (atau buka `presentasi.html`). Tombol
**Next** dan mundur mengirim panah kanan/kiri ke komputer, jadi bekerja di PowerPoint,
LibreOffice Impress, Canva, Google Slides, dan penampil PDF. Contekan slide yang sedang
tampil ada di layar yang sama, sehingga tidak perlu pindah aplikasi (Safari menghentikan
halaman web begitu ditinggal).

- **Contekan** ditempel lewat menu, dengan format gaya LaTeX: `\slide{Judul}` memulai slide,
  `\textbf{..}` kalimat utama, `\baca{..}` cara baca, `\ringkasan{..}` catatan, `% ..` komentar.
  Baris `Slide 1: Judul` juga dikenali. Tiap slide bisa diubah sendiri tanpa menempel ulang.
  Contekan disimpan di perangkat itu dan dicadangkan di komputer
  (`~/.config/tsunagupad/contekan.txt`), jadi tetap ada walau alamat berganti.
- **Tombol terpisah** untuk memindah slide saja atau contekan saja, bila keduanya tidak sejajar.
  Tombol yang tertahan saat layar HP mati dibuang, supaya slide tidak melompat.
- **Jendela tujuan**: sebelum tombol dikirim, panel GNOME mengaktifkan jendela yang judulnya
  memuat kata kunci (bawaan `canva, presentation, powerpoint, impress, slides`).
- **Pratinjau dan papan coret**: layar komputer tampil kecil di atas contekan (di iPad
  berdampingan). Mode Coret menggambar di atas presentasi (digambar panel GNOME di atas semua
  jendela); mode Sentuh menjadikan Pencil atau jari sebagai mouse. Dua jari untuk zoom dan geser.
- **Papan luas**: tombol panah serong di bilah atas menyembunyikan contekan, sehingga papannya
  memakai seluruh layar iPad. Pilihan ini diingat.
- **Jendela dan gulir**: tombol Jendela menampilkan jendela yang terbuka di komputer, misalnya
  notebook di VSCode. Yang dipilih diangkat ke depan, lalu papannya masuk ke mode Gulir: geser
  jari untuk menggulir, ketuk untuk mengklik, atau pakai tombol naik dan turun. Lajunya Pelan,
  Sedang, atau Cepat. Jendela di monitor lain bisa dibawa ke layar yang dibagikan. Next tetap
  kembali ke presentasi.
- **Kunci layar**: hanya Next dan mundur yang aktif; tahan ikon gembok untuk membuka.

### Izin perangkat baru

Kode akses di QR saja tidak cukup untuk mengendalikan komputer. Perangkat yang belum pernah
dipakai harus diizinkan dulu di komputer: GNOME menampilkan jendela "Izinkan perangkat baru?",
dan di Windows ikon tray menampilkan kotak dialog. Jadi orang lain yang ikut memindai QR (mis.
yang tampil di proyektor) atau menumpang hotspot tidak bisa mengambil alih. Perangkat yang
diizinkan membuat rahasia sendiri dan membuktikannya setiap menyambung tanpa mengirim rahasia
itu lagi; daftarnya di `~/.config/tsunagupad/perangkat.json`. "Lupakan perangkat tepercaya" di
menu menghapus semuanya.

## Windows

Program yang sama berjalan di Windows 10 (versi 1809 atau lebih baru) dan
Windows 11, 64-bit. Setiap fitur versi Ubuntu punya padanannya di Windows:

| Ubuntu | Windows |
|---|---|
| Tombol GNOME Quick Settings | Ikon di samping jam, selalu tampil di sebelah Quick Settings, membuka panel yang dibuat seperti Quick Settings Windows 11 (juga `Ctrl+Alt+I`) |
| Tangkap layar lewat X11 atau PipeWire | DXGI Desktop Duplication, di GPU |
| NVENC, Intel VA-API, x264 | NVENC, Intel Quick Sync, AMD AMF, Media Foundation, x264 |
| Pena sebagai tablet uinput | Pena Windows Ink, dengan tekanan (1024 tingkat) dan kemiringan |
| Layar kedua dari monitor virtual Mutter | Layar kedua dari driver milik Tsunagu-Pad sendiri, monitor tanpa kabel |
| UxPlay dari repositori Ubuntu | UxPlay ikut dibangun dan dibawa pemasang, dengan mDNS sendiri, jadi Bonjour Apple tidak perlu |
| Hotspot di `ap0` virtual | Mobile Hotspot Windows, Wi-Fi utama tetap tersambung |
| HP Android lewat mode aksesori USB | HP Android lewat *tethering* USB atau Wi-Fi |
| Jetson lewat kabel USB-C | Sama |
| `tsunagupad send` | **Kirim ke** di File Explorer |
| Kendali iPad lewat Bluetooth, melalui BlueZ | Jendela dan dua caranya sama, melalui API Bluetooth milik Windows sendiri; tidak ada driver yang ditambahkan |
| `tsunagupad-login-setup`, service systemd pengguna | Layanan Tsunagu-Pad: layar login dan sesi berikutnya di iPad |
| Aturan UFW | Aturan Windows Firewall untuk subnet lokal dan Tailscale saja |

### Pasang di Windows

Unduh `Tsunagu-Pad-<versi>-setup.exe` dari
[halaman rilis](https://github.com/khaichi11/tsunagupad/releases), lalu jalankan.
Pemasangnya tidak memakai tanda tangan berbayar, jadi Windows mungkin tidak mengenal
penerbitnya: pilih **Info selengkapnya**, lalu **Tetap jalankan**.
Pemasang membawa semua yang dibutuhkan, jadi tidak ada yang diunduh saat
memasang. Pemasang dibuka dengan pilihan bahasa, English atau Bahasa Indonesia;
kata sandi administrator diminta sekali, dan ada empat bagian:

- **Tsunagu-Pad** (wajib): program, panel di area notifikasi, halaman iPad,
  AirPlay, dan aturan Windows Firewall yang hanya menerima subnet lokal dan
  Tailscale (`100.64.0.0/10`).
- **Layar kedua**: memasang Tsunagu-Pad Display, driver monitor virtual milik
  Tsunagu-Pad sendiri (`windows/driver`). Driver ini berjalan di mode pengguna,
  bukan di kernel. Windows hanya memasang driver yang tanda tangannya
  dipercaya, jadi pemasang menandatanganinya di komputer Anda: membuat
  sertifikat sekali pakai, menandatangani driver, mencatat sertifikat itu
  sebagai tepercaya, lalu langsung menghapus kunci rahasianya, sehingga tidak
  ada siapa pun yang bisa menandatangani apa pun lagi dengannya. Saat
  Tsunagu-Pad dihapus, driver dan sertifikatnya ikut dihapus. Tanpa
  sertifikat berbayar dan tanpa pihak ketiga.
- **Layanan layar login dan sesi berikutnya**: layanan Windows yang tidak
  melakukan apa pun sampai sakelarnya dinyalakan di panel.
- **`tsunagupad` di PATH**, untuk dipakai dari terminal atau lewat SSH. Yang
  masuk PATH hanya folder kecil berisi peluncur, bukan folder pustaka
  programnya, supaya program lain tidak ikut memuatnya.

Tersedia juga arsip `.zip` portabel untuk mesin yang tidak boleh dipasangi
program; isinya program dan AirPlay, tanpa driver, layanan, dan aturan firewall.

### Pemakaian di Windows

Windows tidak mengizinkan aplikasi lain menambah tombol ke panel Quick
Settings-nya, jadi Tsunagu-Pad membawa panel yang cara kerjanya sama. Ikonnya
ada di samping jam, di sebelah ikon Quick Settings, dan dibuat selalu tampil,
tidak tersembunyi di balik tanda `^`. Klik ikonnya, atau tekan `Ctrl+Alt+I` dari
mana saja. Semua pilihan ada di panel itu saja, yang bisa digulir bila
layarnya pendek:

- sakelar di atas menyalakan dan mematikan Tsunagu-Pad, dengan statusnya di
  bawah nama;
- **Windows ke iPad** atau **HP/iPad ke Windows** memilih arah;
- perangkat yang tersambung, masing-masing dengan jalurnya: **Kabel USB-C**,
  **Wi-Fi**, **Hotspot laptop**, atau **Tailscale**;
- QR untuk dipindai, dengan tombol untuk menyalin alamatnya dan mengirim berkas.
  Saat hotspot menyala ada dua kode yang tampil bergantian: masuk Wi-Fi dulu,
  lalu buka halamannya;
- **Tampilkan di iPad**, **Kualitas gambar**, dan **Ukuran tulisan**: pilihan
  yang sama dengan di Ubuntu, dijelaskan di panelnya;
- **Hotspot langsung**: sakelar hotspot;
- **Lainnya**: mulai otomatis saat masuk Windows, sesi berikutnya dan layar
  login, nama dan kata sandi hotspot, kode akses baru, dan melupakan perangkat.

Klik kanan pada ikonnya membuka panel yang sama; tidak ada menu terpisah.
Panelnya mengikuti tema gelap atau terang Windows. Di menu Start juga ada
*Tsunagu-Pad - Nyalakan atau matikan*, yang bisa di-pin ke Start atau taskbar
untuk menyalakan dan mematikan dengan sekali klik. Kotak *Mobile hotspot* yang
sudah ada di Quick Settings Windows mengendalikan hotspot yang sama dengan yang
dipakai Tsunagu-Pad.

- **Layar kedua.** Nyalakan *Jadikan iPad layar kedua*. Windows mendapat satu
  monitor selama iPad tersambung dan kehilangannya lagi saat Tsunagu-Pad
  berhenti; jendela yang tertinggal di sana dipindah ke layar lain. Seret
  letaknya sekali di Pengaturan, Sistem, Layar, dan sesi berikutnya monitor itu
  kembali ke tempat yang sama. Dari terminal:
  `tsunagupad share --second 1280x800 --scale 1.5`. Ukuran yang belum dikenal
  driver ditambahkan oleh layanan saat pertama dipakai.
- **HP Android.** Pilih *HP/iPad ke Windows*, lalu pindai QR-nya dan pasang
  aplikasinya seperti [di atas](#hp). Windows tidak mengizinkan program biasa
  mengubah HP menjadi aksesori USB, jadi lewat kabel nyalakan **tethering USB**
  di Setelan HP, lalu ketuk **Sambungkan** di aplikasinya. Matikan data seluler
  bila laptop tidak boleh memakai kuotanya. Kendalinya memakai versi kendali
  lewat Wi-Fi.
- **Kirim berkas.** Klik kanan berkasnya di File Explorer, **Kirim ke**,
  Tsunagu-Pad; atau **Kirim berkas…** di panel. Menerimanya sama seperti di
  Ubuntu.
- **AirPlay.** Pilih *HP/iPad ke Windows*, lalu di iPad buka Pusat Kontrol,
  Pencerminan Layar, dan pilih **Tsunagu-Pad Windows**. Selama hotspot
  menyala, penerimanya diumumkan di hotspot, tempat iPad tersambung.
- **Kendalikan iPad.** Klik **Kendalikan iPad** di jendela layarnya atau di
  panel, lalu sambungkan sekali seperti [di atas](#ipad).
- **Jaringan kampus.** eduroam dan jaringan sejenis memisahkan perangkat satu
  sama lain, jadi iPad tidak bisa menyambung ke laptop walau di Wi-Fi yang
  sama. Panel memberi tahu bila laptop ada di jaringan seperti itu: nyalakan
  hotspot dan sambungkan iPad ke sana.
- **Hotspot.** *Hotspot langsung* menyalakan Mobile Hotspot Windows dan panel
  menampilkan QR Wi-Fi-nya. Nama dan kata sandinya diubah langsung di panel.
  Windows butuh sambungan Wi-Fi atau Ethernet untuk dibagikan sebelum
  hotspotnya bisa menyala.
- **Layar login dan sesi berikutnya.** *iPad aktif di sesi berikutnya* meminta
  kata sandi administrator, lalu layanan membagikan layar di layar login, layar
  kunci, dan jendela UAC, dan tetap berjalan setelah Anda masuk. Layanan memakai
  salinan kode akses Anda, jadi shortcut di iPad tetap berlaku. Lewat jalur ini
  pula `tsunagupad on` bekerja dari SSH.
- **Apple Pencil** sampai ke aplikasi sebagai pena Windows Ink dengan tekanan
  dan kemiringan, jadi Krita, Photoshop, OneNote, dan Xournal++ menggambar
  seperti dengan tablet. Masukan ke jendela yang berjalan sebagai administrator
  (Task Manager, jendela pemasang) diblokir Windows, kecuali sesinya berasal dari
  layanan.

Baris perintahnya sama seperti di Ubuntu, ditambah beberapa perintah Windows:

```
tsunagupad share [--monitor N|primary|\\.\DISPLAY2] [--second WxH] [--scale S] [--quality Q]
tsunagupad receive [--fullscreen]
tsunagupad on | off | status
tsunagupad hotspot on|off|status|config NAMA   (kata sandi dari input standar)
tsunagupad monitors
tsunagupad service status
tsunagupad probe
```

### Bangun sendiri untuk Windows

Pasang [MSYS2](https://www.msys2.org), buka terminal **UCRT64**, pasang paket yang
tercantum di bagian atas [windows/build.sh](../windows/build.sh), lalu:

```bash
git clone https://github.com/khaichi11/tsunagupad.git
cd tsunagupad
windows/build.sh        # dist/windows/Tsunagu-Pad-<versi>-setup.exe
```

Skrip itu membangun program dan UxPlay, mengumpulkan plugin GStreamer dan
DLL-nya, lalu menjalankan NSIS. Driver layar kedua dibangun lebih dulu dengan
Visual Studio dan WDK (`windows/driver/TsunaguPadDisplay.vcxproj`), dan
berkasnya ditaruh di `dist/windows/driver`; tanpa berkas itu pemasang dibuat
tanpa layar kedua. Program Bluetooth kecil untuk mengendalikan iPad dikompilasi
dengan kompilator C# bawaan Windows; yang dibutuhkannya hanya Windows SDK
(10.0.22000 atau lebih baru) untuk keterangan API Bluetooth-nya.
GitHub Actions menjalankan skrip yang sama di setiap push, memasang hasilnya
tanpa tampilan di Windows yang bersih, lalu menguji program yang terpasang.

### Penyelesaian masalah di Windows

- `tsunagupad probe` menampilkan encoder yang jalan. `TSUNAGUPAD_DEBUG=1`
  mencetak setiap encoder yang dicoba dan pipeline GStreamer-nya.
- Gambar tidak muncul di iPad: pastikan jaringannya sama, dan aturan Windows
  Firewall bernama *Tsunagu-Pad* ada (pasang ulang untuk memulihkannya).
  Jaringan berlabel *Public* tetap diizinkan, tetapi hanya dari subnet lokal.
- `tsunagupad service status` menunjukkan apakah layanannya terpasang dan menyala.
- Untuk menghapus semuanya: Pengaturan, Aplikasi, Tsunagu-Pad, Uninstall.
  Layanan, aturan firewall, entri PATH, dan driver layar virtual (bila dulu
  dipasang oleh Tsunagu-Pad) ikut dihapus.

## Kenapa ini dibuat

Ada tiga hal yang harus benar sekaligus: layar yang benar-benar dimiliki
kompositor di sesi Wayland, tidak ada yang perlu dipasang di iPad, dan Apple
Pencil yang sampai ke aplikasi sebagai tablet dengan tekanan serta kemiringan,
bukan sebagai mouse. Untuk sampai ke sana ada beberapa hal yang harus
dipecahkan dulu: kompositor yang hanya menggambar ulang monitor virtual saat
isinya berubah, kursor yang tidak pernah ikut terkirim, dan monitor yang nomor
serinya berganti tiap sesi sehingga letaknya selalu dilupakan.

## Kualitas dan latensi

Tersedia lima pilihan, dari lebar 960 piksel pada 30 frame per detik sampai
resolusi asli pada 60 frame per detik. Pilihan `monitor` (sampai 1920 piksel, 30 frame
per detik) ditujukan untuk mesin tanpa encoder perangkat keras. Bitrate dimulai sekitar 6 Mbit/s, naik
selama jaringan lega, dan turun cepat saat ada paket hilang, sehingga pilihan
paling tajam butuh beberapa detik untuk mencapai kualitas penuh.

Ketuk tombol info di menu iPad untuk melihat frame rate dan perkiraan jeda. Pada
jaringan yang lapang, jedanya sekitar 40 sampai 90 milidetik. Kanal Wi-Fi yang
ramai menambah jeda itu.

## Penyelesaian masalah

Memeriksa encoder dan penerima AirPlay:

```bash
~/.local/bin/tsunagupad probe
```

Memeriksa hotspot:

```bash
systemctl status tsunagupad-hotspot.service --no-pager
journalctl -u tsunagupad-hotspot.service -b -n 50 --no-pager -o cat
```

Memeriksa panel:

```bash
journalctl -b /usr/bin/gnome-shell | grep -i tsunagupad | tail -20
```

Program lama yang masih memegang port, misalnya setelah GNOME Shell dimuat
ulang, dihentikan otomatis saat Tsunagu-Pad dinyalakan kembali.

## Batasan

- **Layar kedua butuh Wayland atau Windows.** Di sesi Xorg, iPad hanya
  menampilkan salinan monitor yang sudah ada.
- **Sebagian aplikasi tampil hitam.** Aplikasi bank dan film melarang layarnya
  dibagikan, di HP maupun di iPad. Itu tidak bisa dan tidak boleh dilewati.
- **Suara HP belum ikut dikirim.** Baru gambar dan kendalinya.
- **Wayland butuh jendela izin GNOME satu kali.** Tanpa **Allow Remote
  Interaction** iPad hanya bisa menonton. Tekanan Apple Pencil butuh tablet
  virtual yang dipetakan ke monitor yang dibagikan lewat pengaturan GNOME; bila
  gagal, Pencil bekerja sebagai penunjuk biasa.
- **Satu perangkat sekaligus** untuk tiap arah. Sambungan baru menggantikan yang
  lama.
- **Sentuh halamannya sekali supaya layar tetap menyala.** Selama gambar lewat
  kabel, presentasi, atau kiriman berkas berjalan, iPad atau HP tidak mengunci
  diri, tetapi Safari dan Firefox baru mengizinkannya sesudah halamannya disentuh.

## Keamanan

Perlindungan yang sama berlaku di Ubuntu dan Windows.

- **Kode akses tidak pernah lewat jaringan.** QR membawanya setelah tanda `#`
  (`http://…:8765/#k=…`), bagian alamat yang tidak pernah dikirim browser ke
  server. Saat iPad menyambung, komputer mengirim tantangan acak dan iPad
  menjawab dengan HMAC-SHA256 dari kode akses dan kedua nilai acak itu. Shortcut
  lama dengan `?k=` tetap berlaku; halamannya langsung memindahkan kode ke
  belakang `#`.
- **Semua isi sambungan dienkripsi dan diautentikasi.** Kunci khusus untuk satu
  sambungan diturunkan dari kode akses dan kedua nilai acak. Setiap pesan, dua
  arah, dienkripsi ChaCha20 dan membawa HMAC-SHA256 atas nomor urut dan isinya.
  Pesan yang diubah, diputar ulang, atau tertukar urutannya memutus sambungan.
  Ketikan, termasuk kata sandi di layar login, tidak bisa dibaca orang lain di
  jaringan, perintah tidak bisa disisipkan, dan sidik jari DTLS video WebRTC ikut
  terautentikasi sehingga videonya tidak bisa dibelokkan. Implementasinya ada di
  [src/crypto.c](../src/crypto.c) dan [web/secure.js](../web/secure.js), dicek dengan
  vektor uji RFC dan oleh [tool/test_channel.mjs](../tool/test_channel.mjs) di CI.
  Yang tidak bisa dicegah: orang yang mampu mengubah halaman itu sendiri dalam
  perjalanannya ke iPad. Karena itu jaringan milik sendiri tetap penting.
- **Hanya jaringan lokal.** Yang dilayani hanya alamat loopback, privat
  (`10/8`, `172.16/12`, `192.168/16`), link-local, dan Tailscale (`100.64/10`,
  `fc00::/7`). `--allow-public` membuka batas ini bila memang perlu.
- **Batasan.** Setelah lima kode salah dalam satu menit, alamat itu harus
  menunggu satu menit. Sambungan WebSocket dari halaman situs lain (`Origin`
  berbeda) ditolak, ukuran pesan dibatasi, dan halamannya dikirim dengan Content
  Security Policy, `nosniff`, `no-referrer`, dan larangan dibingkai situs lain.
- **Anda melihat siapa yang menyambung.** Panel (GNOME maupun Windows) memberi
  notifikasi berisi alamat setiap perangkat baru yang memegang kendali, dan
  **Buat kode akses baru** langsung mencabut kode lama.
- **Berkas yang datang ditahan dulu.** Di folder penahanan namanya diacak,
  akhirannya dibuang, dan hanya pemilik akun yang bisa membacanya, jadi tidak ada
  yang bisa dijalankan dengan klik ganda. Isinya ditampilkan di jendela browser
  tersendiri, di dalam kurungan (*sandbox*) browser itu, dan jendelanya hanya bisa
  menghubungi Tsunagu-Pad. Bila ClamAV terpasang di Ubuntu, berkasnya sekalian
  dipindai; di Windows antivirus yang terpasang memeriksanya saat disimpan. Ini
  mempersempit jalan masuk malware, tetapi bukan jaminan: jangan simpan berkas dari
  orang yang tidak Anda kenal.
- **Yang disimpan tidak pernah dibuka sendiri**, dan nama berkasnya tidak bisa
  keluar dari folder unduhan. Kiriman LocalSend dari perangkat baru menunggu
  persetujuan Anda, begitu juga kiriman pertama ke sana: di jaringan bersama siapa
  pun bisa memakai nama apa saja.
- **HP dan jendelanya.** Gambar HP hanya dilihat jendela yang dibuka program ini
  di komputer ini sendiri, dengan karcis sekali pakai. HP yang mencari laptop
  hanya dijawab bila bisa membuktikan kode aksesnya.
- **Bluetooth** untuk kendali iPad hanya hidup selama jendelanya terbuka (di
  Windows paling lama 15 detik sesudahnya).
  Laporan mouse dan keyboard hanya diterima perangkat yang sudah dipasangkan,
  lewat sambungan yang dienkripsi.
- Kata sandi hotspot di Ubuntu disimpan di `/etc/tsunagupad/hotspot.conf`, hanya
  bisa dibaca root dan pengguna yang memasang program (lewat `.deb`: para
  administrator komputernya). Di Windows itu adalah pengaturan Mobile Hotspot
  milik Windows sendiri.
- Hotspot Ubuntu menjalankan DHCP dan NAT pada `10.88.0.0/24`. Nilai IP
  forwarding dikembalikan seperti semula saat hotspot dimatikan.
- Firewall: UFW di Ubuntu dan Windows Firewall di Windows menerima halaman
  (`8765/tcp`), pencarian laptop oleh HP (`8765/udp`), video (`50000` sampai
  `50100/udp`), LocalSend (`53317/tcp` dan `udp`), dan AirPlay
  (`7000,7001,7100/tcp`, `6000,6001,7011,5353/udp`) hanya dari alamat privat,
  link-local, dan Tailscale.
- Layanan Windows: salinan kode akses dan log sesinya ada di
  `%ProgramData%\TsunaguPad\session`, hanya bisa dibaca SYSTEM dan
  administrator. Menyalakan atau mematikan sakelarnya butuh hak administrator.
  Layanan hanya menerima perintah dari komputer ini sendiri, dan hanya
  sekumpulan opsi tertentu (misalnya `--web-dir` ditolak, sehingga ia tidak bisa
  disuruh menyajikan berkas sembarangan).

## Penafian

Ini proyek eksperimental yang dibuat untuk kesenangan sendiri, diberikan gratis
dan tanpa jaminan apa pun. Pemakaian sepenuhnya menjadi tanggung jawab Anda.

Pemasang mengubah pengaturan sistem: memasang paket, menambah layanan hotspot,
membuka port firewall, mengizinkan pengguna yang sedang login membuat tablet pena
virtual (`/dev/uinput`), dan menulis aturan polkit. Di Windows pemasang menambah aturan firewall, dan bila
dipilih juga driver layar virtual, sebuah layanan, dan entri PATH. Berbagi layar memberi kendali penuh atas desktop kepada
siapa pun yang memegang kode akses, dan hotspot membuat jaringan Wi-Fi dari
komputer Anda. Periksa dulu isi skripnya sebelum dijalankan, dan pastikan
pemakaian seperti ini diizinkan di jaringan yang Anda pakai.

Penulis dan kontributor tidak bertanggung jawab atas kerusakan, kehilangan data,
gangguan layanan, insiden keamanan, atau pelanggaran kebijakan yang timbul dari
pemakaian perangkat lunak ini, sebagaimana dinyatakan dalam Lisensi MIT.
