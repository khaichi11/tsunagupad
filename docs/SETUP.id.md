# Memasang, langkah demi langkah

Apa yang dipasang di mana, tombol mana yang ditekan, dan apa yang dilakukan dengan kode QR.

[English](SETUP.md) · [README](../README.id.md) · [Panduan lengkap](GUIDE.id.md)

## Apa yang dipasang di mana?

| Saya ingin memakai | Pasang Tsunagu-Pad di | Di perangkat satunya |
|---|---|---|
| iPad sebagai monitor laptop | Laptop | Tidak ada, cukup dibuka di Safari |
| iPad sebagai monitor Jetson | **Jetson saja** | Tidak ada. Laptop tidak ikut |
| Jetson dalam jendela di laptop, lewat USB-C | **Keduanya**, Jetson dan laptop | |
| HP Android dalam jendela di laptop | Laptop | Aplikasi kecil yang dibagikan laptop |
| iPad dalam jendela di laptop | Laptop | Tidak ada |

Jetson perlu JetPack 7, yaitu Ubuntu 24.04. Panelnya tidak jalan di JetPack 6.

## 1. Pasang

Unduh berkas untuk komputer Anda dari [rilis terbaru](https://github.com/khaichi11/tsunagupad/releases/latest):

| Komputer | Berkas |
|---|---|
| Laptop atau PC dengan Ubuntu 24.04 atau lebih baru | `tsunagupad_…_amd64.deb` |
| Jetson | `tsunagupad_…_arm64.deb` |
| Windows 10 atau 11 | `Tsunagu-Pad-…-setup.exe`, lihat [Pasang di Windows](GUIDE.id.md#pasang-di-windows) |

Di Ubuntu dan di Jetson, buka terminal di folder unduhannya:

```bash
sudo apt install ./tsunagupad_*.deb
```

Keluar lalu masuk lagi satu kali. Sesudah itu nyalakan panelnya, juga satu kali:

```bash
gnome-extensions enable tsunagu-pad@local
```

## 2. Letak tombolnya

Klik pojok kanan atas layar, tempat ikon jaringan dan suara. Di situ ada Pengaturan Cepat
dengan tombol **Tsunagu-Pad**. Panah di sebelahnya membuka yang lain.

<img src="media/buttons.png" width="860" alt="Panel selagi menunggu, panel dengan iPad yang tersambung, dan halaman di balik More, dengan nomor di sebelah setiap tombol">

Di kiri, panel sedang menunggu perangkat. Di kanan, iPad sudah tersambung, jadi kartunya
menggantikan kode QR; di bawahnya halaman di balik **More** (Lainnya). Tanda **‹** di atas
halaman itu untuk kembali.

Gambarnya berbahasa Inggris. Di sistem berbahasa Indonesia tulisannya berbahasa Indonesia,
dan letaknya sama.

| | Tombol | Gunanya |
|---:|---|---|
| 1 | **Tsunagu-Pad** | Menyalakan dan mematikan |
| 2 | **›** | Membuka panel di bawahnya |
| 3 | **Ubuntu to iPad** (Ubuntu ke iPad) | Layar komputer ini tampil di iPad |
| 4 | **Phone/iPad to Ubuntu** (HP/iPad ke Ubuntu) | HP, iPad, atau Jetson tampil di komputer ini |
| 5 | Kode QR | Pindai dengan kamera iPad atau HP. Klik kodenya untuk alamat lain |
| 6 | **Send files…** (Kirim berkas…) | Mengirim berkas ke perangkat yang tersambung |
| 7 | **Show on the iPad** (Tampilkan di iPad) | Salinan monitor, atau **Extra screen** (Layar tambahan) untuk monitor kedua |
| 8 | **Picture quality** (Kualitas gambar) | **Saver** (Hemat) untuk Wi-Fi lemah, **Smooth** (Lancar), atau **Sharp** (Tajam) |
| 9 | **Direct hotspot** (Hotspot langsung) | Bila kedua perangkat tidak berada di Wi-Fi yang sama |
| 10 | **More** (Lainnya) | Membuka sisanya |
| 11 | **Control the iPad** (Kendalikan iPad) | Mouse dan keyboard komputer ini dipakai di iPad |
| 12 | **Connect another device** (Sambungkan perangkat lain) | Menampilkan lagi kode QR-nya |
| 13 | **Full screen** (Layar penuh) | Gambar perangkat itu memenuhi layar ini |
| 14 | **Ready at sign-in** (Siap sejak login) | Menyala sendiri sesudah Anda masuk |
| 15 | **Review files before saving** (Tinjau berkas sebelum disimpan) | Menahan berkas yang masuk sampai Anda melihat isinya |
| 16 | **Set hotspot name and password…** (Atur nama dan kata sandi hotspot…) | Untuk hotspot langsung (9) |
| 17 | **Create a new access code** (Buat kode akses baru) | Kode QR yang lama tidak berlaku lagi |
| 18 | **Forget trusted devices** (Lupakan perangkat tepercaya) | Semua perangkat harus diizinkan lagi |

Di iPad, ketuk bilah kecil di tepi atas gambarnya:

<img src="media/ipad-menu.png" width="860" alt="Menu di iPad: keyboard, sentuhan, layar penuh, info, pintasan, bahasa, presentasi, kirim berkas, dan sambung ulang">

**Touch** (Sentuh) mengatur kerja jari: menggerakkan mouse, menggulir, atau mati, supaya
hanya pensil yang menggambar.

## 3. Laptop ke iPad

1. Pilih **Ubuntu to iPad** (3), lalu nyalakan (1).
2. Arahkan kamera iPad ke kode QR (5), lalu ketuk tautannya.
3. Laptop bertanya apakah perangkat ini boleh tersambung. Tekan **Allow** (Izinkan), cukup
   sekali untuk tiap perangkat.
4. Untuk monitor kedua, bukan salinan, pilih **Extra screen** (7).

## 4. Jetson ke iPad

Hanya Jetson yang dipasangi Tsunagu-Pad. Untuk pertama kali, Jetson perlu monitor, mouse,
dan keyboard.

1. [Pasang](#1-pasang) Tsunagu-Pad di Jetson.
2. Sambungkan Jetson dan iPad ke Wi-Fi yang sama, atau nyalakan **Direct hotspot** (9).
3. Ikuti [Laptop ke iPad](#3-laptop-ke-ipad), tetapi di Jetson. Layarnya kini ada di iPad.
4. Di Safari pilih Bagikan, lalu **Tambahkan ke Layar Utama**. Tanpa monitor, kode QR-nya
   tidak terlihat, jadi ikon inilah jalan masuknya.
5. Di terminal Jetson, dengan monitor masih terpasang:

   ```bash
   sudo tsunagupad-login-setup enable
   ```

6. Mulai ulang Jetson sekali dengan monitornya, lalu buka ikon tadi di iPad. Layar login
   tampil di sana, dan kata sandinya diketik di sana.
7. Sesudah itu monitornya boleh dilepas. `sudo tsunagupad-login-setup disable`
   mengembalikan semuanya.

Jalankan lagi perintah di langkah 5 sesudah mengizinkan iPad lain, karena di layar login tidak
ada yang bisa menekan **Allow**. Bila suatu saat ikonnya tidak lagi terbuka, router memberi
Jetson alamat yang baru; pesankan alamat tetap untuknya di router.

## 5. Jetson ke laptop, lewat USB-C

Keduanya dipasangi Tsunagu-Pad.

1. Di Jetson: **Ubuntu to iPad** (3), nyalakan (1), dan nyalakan **Ready at sign-in** (14).
2. Di laptop: **Phone/iPad to Ubuntu** (4), nyalakan (1).
3. Hubungkan port USB-C Jetson ke laptop.

Desktop-nya terbuka sendiri dalam jendela, tanpa Wi-Fi dan tanpa kode QR. Port itu membawa
data, bukan daya, jadi Jetson tetap memakai catu dayanya sendiri.

## 6. HP Android ke laptop

1. Di laptop: **Phone/iPad to Ubuntu** (4), nyalakan (1).
2. Pindai kode QR (5) dengan HP, ketuk **Unduh aplikasi**, lalu pasang. Cukup sekali.
   [Android menolak?](GUIDE.id.md#tampilkan-dan-kendalikan-hp-android)
3. Colokkan kabel USB, buka Tsunagu-Pad saat Android menawarkannya, lalu bagikan layarnya.

Mode debugging USB tetap mati.

## 7. iPad ke laptop

1. Di laptop: **Phone/iPad to Ubuntu** (4), nyalakan (1).
2. Di iPad: Pusat Kontrol, **Pencerminan Layar**, lalu **Tsunagu-Pad Ubuntu**.
3. Untuk mengendalikannya: **Control the iPad** (11). Jendelanya menunjukkan cara
   memasangkannya lewat Bluetooth.

## Kode QR, dan bila ada yang sempat melihatnya

**Kode di halaman ini bukan kode sungguhan.** Isinya halaman proyek ini, tanpa kunci apa pun.

Kode yang sungguhan berisi alamat komputer Anda di jaringan sendiri dan kunci aksesnya.
Dari internet kode itu tidak berguna. Orang di Wi-Fi atau jaringan Tailscale yang sama
bisa membuka halamannya, tetapi tetap harus menunggu Anda menekan **Allow** di komputer.

Bila kode sungguhan terlanjur ada di tangkapan layar, video, atau siaran:

1. Buka **More** (10), lalu tekan **Create a new access code** (17). Kode lama langsung
   tidak berlaku.
2. Tekan **Forget trusted devices** (18) bila ada perangkat asing yang terlanjur diizinkan.
3. Pindai kode baru dengan perangkat Anda sendiri. Bila layar login juga
   tampil di iPad, jalankan lagi `sudo tsunagupad-login-setup enable` supaya memakai kode baru.

Selengkapnya di [Keamanan](GUIDE.id.md#keamanan).

## Yang sudah dicoba

Laptop dan iPad sudah dipakai dengan perangkat sungguhan. Jetson dan HP Android sejauh ini
baru dicoba dengan perangkat tiruan, jadi
[ceritakan hasilnya](https://github.com/khaichi11/tsunagupad/issues) di perangkat Anda.
