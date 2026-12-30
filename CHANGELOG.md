# Changelog

## Unreleased

**New**

- Presentation mode: a button hides the notes, so the drawing board uses the whole iPad screen.
- Presentation mode: choose any open window on the computer, such as a notebook in VS Code, and
  scroll it from the phone or iPad. Three speeds, and **Next** still goes back to the slides.

**Fixed**

- The Ubuntu panel is shorter and nothing in it overlaps: every choice opens as its own page,
  and a connected device takes the place of the QR code.
- An iPad that was already connected as a speaker could not be controlled, because Ubuntu
  took that for the mouse and keyboard. Now the two are told apart.
- The iPad no longer comes back by itself after you disconnect it in the laptop's Bluetooth
  settings, and after closing the control window it may still use the laptop as a speaker.
- Closing the control window sometimes left the iPad connected.
- Ubuntu sometimes keeps showing the iPad as connected after the connection has ended, and then
  it can't be connected again. The control window now corrects that within a few seconds.
- Updating no longer needs a logout with GNOME 47 or newer. Coming from 0.3.0 or older, one
  last logout is needed.
- Mirroring no longer switches Bluetooth on; only **Control the iPad** does.
- A second Tsunagu-Pad started without AirPlay no longer stops the mirroring of the first.

## 0.3.0

One desk for all your screens: the iPad was only the start.

**New**

- Your Android phone in a window on the computer, over the USB cable or Wi-Fi, with mouse,
  keyboard, and files. USB debugging stays off.
- Your iPad in the same kind of window: the picture over Screen Mirroring, the mouse and
  keyboard over Bluetooth.
- A Jetson without a monitor: its desktop on the iPad over Wi-Fi, or in a window on the
  laptop over one USB-C cable.
- The iPad as a real extra monitor, and the sign-in screen on the iPad.
- Files in both directions, also through LocalSend. Incoming files are held apart and shown
  in an isolated window before anything is saved.
- A hotspot from the laptop that keeps its own internet connection.
- Presentation mode: slides, notes, and drawing from a phone or iPad.
- Windows 10 and 11: an installer with the panel, the second monitor, the sign-in screen,
  and everything above.
- English everywhere, Indonesian on an Indonesian system.

**Better**

- New devices have to be allowed on the computer, and every message is encrypted.
- Nothing is sent while nothing changes: 0% CPU when no device is connected.
- The picture returns by itself after sleep, a new network, or a monitor that was plugged in.

**Good to know**

- The Windows installer has no paid signature. If Windows does not know the publisher, choose
  **More info**, then **Run anyway**.
- The Jetson and the Android phone were tested with simulated devices so far.
  [Tell us](https://github.com/khaichi11/tsunagupad/issues) how it goes on yours.
- [Step by step](https://github.com/khaichi11/tsunagupad/blob/main/docs/SETUP.md) shows what
  to install where and where every button is.

| Download | For |
|---|---|
| `tsunagupad_0.3.0_amd64.deb` | Ubuntu 24.04 or newer on a PC |
| `tsunagupad_0.3.0_arm64.deb` | Jetson with JetPack 7, and other ARM computers with Ubuntu 24.04 |
| `Tsunagu-Pad-0.3.0-setup.exe` | Windows 10 (1809 or newer) and Windows 11 |
| `Tsunagu-Pad-0.3.0-windows-x64.zip` | Windows without installing; no extra monitor or sign-in screen |
| `tsunagupad.apk`, `tsunagupad-kontrol.apk` | Not needed: the computer hands out the app itself |

## 0.1.0

The Ubuntu screen on an iPad in Safari, with touch and Apple Pencil.
