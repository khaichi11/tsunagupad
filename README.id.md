<div align="center">

# Tsunagu-Pad

**Satu meja untuk semua layar Anda.**

Menggambar di iPad, hasilnya langsung ada di komputer. HP Android, iPad, atau Jetson tanpa
monitor dipakai dalam jendela, dengan mouse dan keyboard yang sudah ada. Untuk Ubuntu dan
Windows, lewat kabel atau Wi-Fi. Tanpa akun, tanpa cloud, tanpa debugging USB.

[Mulai cepat](#mulai-cepat) · [Panduan lengkap](docs/GUIDE.id.md) · [English](README.md)

![Empat adegan singkat dengan laptop: menulis di iPad, menyeret jendela ke iPad sebagai monitor kedua, mengganti tema HP Android dengan mouse, dan membuka desktop Jetson lewat satu kabel USB-C](docs/media/tour.gif)

</div>

## Yang bisa dilakukan

- **Monitor kedua yang bisa digambari.** iPad menjadi salinan layar atau monitor tambahan
  sungguhan, dengan sentuhan, Apple Pencil bertekanan, trackpad, dan keyboard. Tidak ada yang
  dipasang. HP atau tablet Android juga bisa menampilkan layarnya, lewat Chrome.
- **HP Android dalam jendela.** Colokkan kabel USB, lalu lihat dan kendalikan. Mode debugging
  USB tidak dipakai. Lewat Wi-Fi juga bisa.
- **iPad dalam jendela.** Layarnya tampil lewat Pencerminan Layar, dan mouse serta keyboard
  komputer mengendalikannya lewat Bluetooth.
- **Jetson lewat satu kabel USB-C**, seperti ditancapkan ke monitor.
- **Kirim berkas dua arah.** Yang datang ditahan dulu sampai Anda melihat isinya.
- **Hotspot langsung** bila tidak ada Wi-Fi yang bisa dipakai bersama.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/connections-dark.svg">
  <img src="docs/media/connections-light.svg" alt="Cara tiap perangkat tersambung ke komputer">
</picture>

## Mulai cepat

> [!NOTE]
> Rilis yang terbit, 0.1.0, hanya bisa membagikan layar Ubuntu ke iPad. Yang lain ada di
> branch `main`, jadi untuk sekarang bangun dari kode sumbernya.

**Ubuntu 24.04 atau lebih baru, dengan GNOME**

```bash
git clone https://github.com/khaichi11/tsunagupad.git
cd tsunagupad
./install.sh        # meminta kata sandi satu kali
```

Keluar lalu masuk lagi satu kali. Buka Pengaturan Cepat di kanan atas, tekan
**Tsunagu-Pad**, lalu pindai kode QR dengan kamera iPad.

**Windows 10 (1809 atau lebih baru) dan Windows 11:** bangun pemasangnya dengan MSYS2,
lihat [panduannya](docs/GUIDE.id.md#bangun-sendiri-untuk-windows).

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
