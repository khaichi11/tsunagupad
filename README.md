<div align="center">

# Tsunagu-Pad

**One desk for all your screens.**

Draw on an iPad and it lands on your computer. Use your Android phone, your iPad, or a
Jetson without a monitor in a window, with the mouse and keyboard you already have.
Ubuntu and Windows, by cable or Wi-Fi. No account, no cloud, no USB debugging.

[![build](https://github.com/khaichi11/tsunagupad/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/khaichi11/tsunagupad/actions/workflows/build.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Ubuntu 24.04+](https://img.shields.io/badge/Ubuntu-24.04%2B-E95420?logo=ubuntu&logoColor=white)
![Windows 10 and 11](https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4)

[Quick start](#quick-start) · [Step by step](docs/SETUP.md) · [Guide](docs/GUIDE.md) · [Common problems](#common-problems) · [Bahasa Indonesia](README.id.md)

<picture>
  <source type="image/avif" srcset="docs/media/tour.avif">
  <img src="docs/media/tour.jpg" width="100%" alt="A desk with a laptop, an iPad, an Android phone, and a Jetson. Writing on the iPad appears on the laptop, a window is dragged over to the iPad, the phone is switched to its dark theme with the mouse, and the desktop of the Jetson opens on the iPad and then on the laptop">
</picture>

</div>

## What you can do

| What | How |
|---|---|
| **A second monitor you can draw on** | Mirror a monitor to an iPad, or add the iPad as a real extra one. Touch, Apple Pencil with pressure and tilt, trackpad, and keyboard come back to the computer. Nothing to install: it opens in Safari. An Android phone or tablet can show the screen too, in Chrome. |
| **Your Android phone in a window** | Plug in the USB cable, and see and control the phone. No USB debugging. Wi-Fi works too. |
| **Your iPad in a window** | Its screen appears through Screen Mirroring, and the computer's mouse and keyboard control it over Bluetooth. |
| **Your Jetson without a monitor** | Its desktop opens on the iPad over Wi-Fi, or in a window on the laptop over one USB-C cable. |
| **Send files both ways** | From a web page, or from the Share menu through LocalSend. Incoming files are held apart until you have looked at them. |
| **Without shared Wi-Fi** | The laptop makes its own hotspot and stays online while doing so. |

<p align="center">
  <img src="docs/media/panel.png" width="49%" alt="Quick Settings panel with a QR code for the iPad, picture quality, and hotspot">
  <img src="docs/media/phone.png" width="49%" alt="Android settings shown in a window on the computer, with Back, Home, and Recents buttons">
  <br><sub>The panel in Ubuntu, and an Android phone that you click with your own mouse.</sub>
</p>

<p align="center">
  <img src="docs/media/files.png" width="99%" alt="Review window warning that invoice.pdf.exe is a Windows program made to look like a PDF">
  <br><sub>Files are held until you have looked at them. This one only pretends to be an invoice.</sub>
</p>

<sub>The screens are captures of the program on hidden test desktops: the iPad is a browser of
its size, the phone an emulator, and the Jetson a second desktop. The desk around them is
our own, modelled from scratch for this page: here are the [Blender file](docs/capture/desk.blend)
and [the script that builds it](docs/capture/desk.py). The animation does not show the real
delay. [Make them yourself](docs/capture/capture.mjs).</sub>

## Quick start

**Ubuntu 24.04 or newer, with GNOME**

Download the `.deb` from the [latest release](https://github.com/khaichi11/tsunagupad/releases/latest):
`amd64` for a PC, `arm64` for a Jetson. In the folder with the download:

```bash
sudo apt install ./tsunagupad_*.deb
# log out and in once, then:
gnome-extensions enable tsunagu-pad@local
```

Open Quick Settings in the top right corner, press **Tsunagu-Pad**, and scan the QR code
with the iPad's camera.

New to this? [Step by step](docs/SETUP.md) shows which device needs what, where every button
is, how to set up a Jetson, and what to do if someone saw your QR code.

**Windows 10 (1809 or newer) and Windows 11**

Run the `setup.exe` from the [latest release](https://github.com/khaichi11/tsunagupad/releases/latest).
It has no paid signature, so Windows may not know the publisher: choose **More info**, then
**Run anyway**. Tsunagu-Pad then sits next to the clock; `Ctrl+Alt+I` opens it.

You can also build it yourself, for [Ubuntu](docs/GUIDE.md#or-build-it-yourself) and for
[Windows](docs/GUIDE.md#build-for-windows-yourself).

The panel speaks English, or Indonesian on an Indonesian system.

## Which way does it connect?

| Direction | Picture | Control | Path | To install on the device |
|---|:---:|:---:|---|---|
| Computer → iPad | ✓ | ✓ | Wi-Fi, hotspot, Tailscale | Nothing |
| iPad → computer | ✓ | ✓ | Wi-Fi for the picture, Bluetooth for control | Nothing |
| Android → computer | ✓ | ✓ | USB cable, or Wi-Fi | A small app, served by your computer |
| Jetson → iPad | ✓ | ✓ | Wi-Fi, hotspot, Tailscale | Tsunagu-Pad on the Jetson, nothing on the iPad |
| Jetson → computer | ✓ | ✓ | USB-C cable | Tsunagu-Pad on both |

On Windows an Android phone connects by USB tethering or Wi-Fi instead of USB
accessory mode, and control then needs the app version made for Wi-Fi.

## How light is it?

Measured on one laptop with Ubuntu 26.04 and an Intel GPU. CPU use is a share of
**one** core.

| Situation | CPU | Memory |
|---|---:|---:|
| Switched on, nothing connected | 0% | 13 to 35 MB |
| Sharing the screen, nothing moving | 6% | 175 MB |
| Sharing the screen, constant motion | 8% | 175 MB |
| Extra monitor, constant motion | 24% | 190 MB |
| Over a USB-C cable | 2 to 5% | |

The program itself is 1.6 MB and the Android app 66 kB. Over the laptop's hotspot a
real iPad ran the extra monitor at 63 to 72 frames per second with a delay of 10 to
27 ms. Your network and GPU will give other numbers.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/connections-dark.svg">
  <img src="docs/media/connections-light.svg" alt="iPad as a monitor over Wi-Fi, hotspot, or Tailscale; iPad in a window over AirPlay and Bluetooth; Android phone over a USB cable or Wi-Fi; Jetson in a window over one USB-C cable, or on the iPad over Wi-Fi. The picture goes one way, and touch, pencil, mouse, and keys the other">
</picture>

It is a small C program on top of GStreamer and libsoup, with a GNOME Quick Settings
button, a Windows panel, and plain web pages. When nothing on the screen changes, next
to nothing is sent. The details are in the [guide](docs/GUIDE.md#how-it-works).

## Private by design

- Only local and Tailscale addresses are served, and nothing goes to a server of ours.
  There is none.
- The access key stays out of the network traffic, and every message is encrypted and
  authenticated. A new device has to be allowed on the computer first.
- Incoming files wait in a separate place and are shown in an isolated window before
  you save them.

What this protects against, and what it does not, is in [Security](docs/GUIDE.md#security).

## Common problems

<details>
<summary><b>The iPad's pointer disappears while I control it</b></summary>

iPadOS hides the pointer after a moment without movement. On the iPad, open Settings,
Accessibility, Pointer Control and turn off **Automatically Hide Pointer**. Your
computer's own cursor is hidden on purpose while the mouse works on the iPad; press
`Esc` to get it back.
</details>

<details>
<summary><b>Controlling the iPad feels slow</b></summary>

Linux asks the iPad for a slow Bluetooth rhythm, 30 to 50 ms. The installer lowers
that to 15 ms, so run `./install.sh` again if you installed an earlier version, then
reconnect the iPad. Pointer speed itself is set on the iPad under General, Trackpad &
Mouse. The picture arrives through AirPlay, which has a delay of its own.
</details>

<details>
<summary><b>Bluetooth keeps switching between connected and disconnected</b></summary>

If you use Blueman, check whether the iPad is on its auto-connect list. Blueman then
calls the iPad every minute as if it were a speaker. The control window detects this
and offers to stop it.
</details>

<details>
<summary><b>The page does not open on a campus or office network</b></summary>

Such networks often keep devices apart. Turn on **Direct hotspot** in the panel and
join it from the iPad, or use [Tailscale](docs/GUIDE.md#over-tailscale).
</details>

<details>
<summary><b>A banking or movie app shows up black</b></summary>

Those apps forbid sharing their screen. That is not something Tsunagu-Pad bypasses.
</details>

More in the [guide](docs/GUIDE.md#troubleshooting).

## Project status

This is a young hobby project. What has been checked, and how:

| Part | Checked with |
|---|---|
| Computer screen to iPad | A real iPad with Ubuntu; a real Windows desktop with a simulated iPad in CI |
| iPad screen and control on Ubuntu | A real iPad: pairing, picture, and control. The 15 ms rhythm so far only in simulation |
| iPad control on Windows | A simulated radio only |
| Android over USB | A simulated phone and an Android 16 emulator, not a real phone yet |
| Jetson, on the iPad or over USB-C | A simulated device, and the ARM build in CI. Not real hardware yet |

Reports from real devices are the most useful contribution right now. Every push is
built and tested on Ubuntu (x64 and ARM) and Windows.

## Contributing

Bug reports, device reports, and pull requests are welcome. Start with
[CONTRIBUTING.md](CONTRIBUTING.md); for a security problem, see
[SECURITY.md](SECURITY.md). If Tsunagu-Pad is useful to you, a star helps others
find it.

**Contributors:** [khaichi11](https://github.com/khaichi11) (author), Aulia Haq.

## License

[MIT](LICENSE). Third party components keep their own licenses, listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The software comes without warranty;
please read the [disclaimer](docs/GUIDE.md#disclaimer) before installing.

Apple, iPad, iPadOS, iPhone, Safari, Apple Pencil, AirDrop, and AirPlay are trademarks
of Apple Inc. Windows is a trademark of Microsoft Corporation. Android is a trademark
of Google LLC. NVIDIA and Jetson are trademarks of NVIDIA Corporation. Samsung is a
trademark of Samsung Electronics Co., Ltd. This project is not affiliated with or
endorsed by any of them. AirPlay is received by [UxPlay](https://github.com/FDH2/UxPlay),
a separate program.
