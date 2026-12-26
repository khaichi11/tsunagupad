# Tsunagu-Pad guide

Everything in detail. For an overview see the [README](../README.md); to get going, with a
picture of every button, see [Step by step](SETUP.md).

[Bahasa Indonesia](GUIDE.id.md)

- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Install](#install)
- [Usage](#usage)
  - [Share the Ubuntu screen](#share-the-ubuntu-screen)
  - [Use the iPad as a second screen](#use-the-ipad-as-a-second-screen)
  - [Show and control the iPad screen](#show-and-control-the-ipad-screen)
  - [Show and control an Android phone](#show-and-control-an-android-phone)
  - [Send photos and files](#send-photos-and-files)
  - [A Jetson over USB-C](#a-jetson-over-usb-c)
  - [Direct hotspot](#direct-hotspot)
  - [Over Tailscale](#over-tailscale)
  - [On a Jetson or another machine without a screen](#on-a-jetson-or-another-machine-without-a-screen)
- [Windows](#windows)
  - [Install on Windows](#install-on-windows)
  - [Use on Windows](#use-on-windows)
  - [Build for Windows yourself](#build-for-windows-yourself)
- [Why it exists](#why-it-exists)
- [Quality and latency](#quality-and-latency)
- [Troubleshooting](#troubleshooting)
- [Limitations](#limitations)
- [Security](#security)
- [Disclaimer](#disclaimer)

## How it works

The `tsunagupad` daemon captures the screen, encodes it to H.264 with NVENC,
Intel VA-API, or x264, and serves two things on port 8765: a small web page for
the iPad and a WebSocket channel used for WebRTC signalling and input events.
The iPad renders the stream in Safari and sends pointer, pen, and key events
back.

- **Xorg session:** the screen region is captured with X11 and input is
  injected through XTest.
- **Wayland session:** the screen comes from the PipeWire stream of the
  xdg-desktop-portal ScreenCast portal, and pointer, scroll, and keyboard input
  goes through the RemoteDesktop portal. GNOME asks for permission once and
  remembers it.

Apple Pencil pressure and tilt go through a virtual tablet device on
`/dev/uinput`. On Wayland that tablet is mapped to the shared monitor.

On Wayland the capture asks GNOME for at most the preset frame rate, and Intel
VA-API encoders read the frames as DMA-BUF without a copy through the CPU.
While an iPad is connected, the automatic screen lock is held off, because GNOME
refuses new screen sharing sessions while the screen is locked.

Latency is kept low in three ways: the encoder runs in a zero latency mode and
sends a keyframe only every ten seconds or when the iPad asks for one, the
bitrate adapts to packet loss reported by the iPad, and the stream asks the
receiver to display each frame as soon as it is decoded instead of buffering
it.

## Requirements

- Ubuntu 24.04 or newer with GNOME 45 to 50.
- An Ubuntu on Xorg or a Wayland session. Both work; GNOME 50 (Ubuntu 26.04) is
  Wayland only.
- An iPad with Safari. No app and no jailbreak needed.
- To show a phone or Jetson screen, or to control the iPad: Chrome, Chromium,
  Edge, or Firefox on the computer. Phones need Android 8 or newer.
- Optional: an NVIDIA or Intel GPU for hardware encoding. On NVIDIA Jetson the
  Tegra encoder is used. Software encoding works as a fallback.

## Install

On Windows, see [Windows](#windows). On Ubuntu:

Download `tsunagupad_<version>_amd64.deb` from the
[releases page](https://github.com/khaichi11/tsunagupad/releases) and open it,
or install it from a terminal:

```bash
sudo apt install ./tsunagupad_<version>_amd64.deb
```

That is the whole installation. Everything the program needs is listed as a
dependency of the package, so anything missing is fetched for you, with the
usual progress bar in App Center or the usual list in apt. The hotspot gets its
own random password on first install, and the terminal prints it.

Afterwards, log out and log in again once, then turn the panel switch on:

```bash
gnome-extensions enable tsunagu-pad@local
```

### Or build it yourself

```bash
git clone https://github.com/khaichi11/tsunagupad.git
cd tsunagupad
chmod +x install.sh
./install.sh            # builds and installs into ~/.local
tool/build_deb.sh       # or build the .deb instead
```

The installer asks for the administrator password once. It installs the packages
it needs, builds the daemon, installs the program and the GNOME extension into
`~/.local`, and sets up the hotspot service, the firewall rules, and the
permission for Apple Pencil pressure.

The first time, GNOME still has to find the panel: log out and log in again, or on Xorg
press `Alt+F2`, type `r`, then Enter. After that, updates need no logout with GNOME 47 or
newer: `./install.sh` and `make install` switch to the new panel right away, a `.deb` does so
the next time you unlock the screen.

To remove everything:

```bash
./uninstall.sh
```

## Usage

Open Quick Settings in the top right corner and use the arrow next to the
Tsunagu-Pad button for the options.

### Share the Ubuntu screen

1. Select **Ubuntu to iPad**, then tap the Tsunagu-Pad button.
   On GNOME the screen is shared right away, without a permission window.
2. Scan the QR code with the iPad camera, or type the address into Safari. A new
   device has to be allowed on the laptop once.
3. Optional: in Safari use Share, then Add to Home Screen, so the page opens
   full screen like an app.

The choices in the panel:

| Choice | Meaning |
| --- | --- |
| **Show on the iPad** | Which monitor to show, or **Extra screen**: the iPad becomes a second monitor. |
| **Picture quality** | **Saver**: smaller picture, 30 fps, for weak Wi-Fi. **Smooth**: fastest response, 60 fps. **Sharp**: as sharp as the screen itself, needs good Wi-Fi. |
| **Text size** | Only for the extra screen: **Large**, **Medium**, or **Small**. Smaller text means more room to work. |

While a device is connected, the panel and the iPad or phone screen say how:
**USB-C cable**, **Wi-Fi**, **Laptop hotspot**, or **Tailscale**.

Wayland desktops other than GNOME use their own permission window. The chosen
screen is remembered; `tsunagupad share --pick-screen` asks again.

On the iPad, a finger acts as a mouse: tap to click, hold or tap with two
fingers to right click, drag two fingers to scroll. Apple Pencil draws with
pressure, which works in apps such as Xournal++ and Krita. A small menu at the
top of the screen holds the keyboard, the touch mode, the language, and the
connection info.

### Use the iPad as a second screen

Wayland only. The screen comes from the compositor's virtual monitor, which
Xorg does not have, so on an Xorg session the command stops with a message
instead of starting; the panel hides the switch there as well. If you are on
Xorg, log out and pick Ubuntu on Wayland at the login screen, or share the
screen you already have.

```bash
tsunagupad share --second 1280x800
```

GNOME gains a monitor that no cable is attached to. Windows can be dragged onto
it, and the pointer from the laptop crosses onto it and is drawn into the
picture, so it behaves like any other screen. Drag it into place once in
Settings, Displays, and the next session puts it back there: GNOME gives this
monitor a new serial number every time and so cannot match its own saved
layouts, which is why the position is kept in
`~/.config/tsunagupad/second-screen` instead.

The size is the desktop the iPad gets. `--scale` changes how large everything
on it looks: `1` by default, so a 1280x800 screen really is 1280 by 800 points
of room, `1.5` for larger text in two thirds of the room, or `ikut` to match
the scale of the main monitor. If an application refuses to fit, give it a
larger screen (`--second 1640x1024`) rather than a larger scale.

<a id="ipad"></a>

### Show and control the iPad screen

1. Select **Phone/iPad to Ubuntu** and tap the button.
2. On the iPad, open Control Center, then Screen Mirroring.
3. Choose the name of this laptop, **Tsunagu-Pad Ubuntu** at first.

The iPad's screen opens in its own window. To control it from that window:

1. Click **Control the iPad** in the bar at the bottom.
2. On the iPad, open Settings, Bluetooth, and tap the name the window shows: on
   Ubuntu **Tsunagu-Pad**, not the entry named after your laptop; on Windows the
   name of the computer itself. Compare the code; Windows asks for it in a
   notification. This is needed once; after that the iPad connects by itself.
3. Click the picture. There are two ways, chosen in the bar:

| Way | What happens | Setting on the iPad |
|---|---|---|
| **Mouse** | The laptop's mouse moves the iPad's pointer until you press `Esc` | None |
| **Touch** | A click in the picture touches that very spot. Right click = long press, wheel = swipe, `Ctrl` + wheel = pinch | Turn on Zoom in Settings, Accessibility. Just turn it on, no need to zoom in |

The laptop's keyboard types on the iPad, with `Ctrl` as `⌘`. Middle click = Home.

AirPlay carries picture and sound only, and iPadOS leaves no other way open to
control it. So this laptop becomes a Bluetooth mouse, keyboard, and touch screen,
only while that window uses it. This has been used with a real iPad on Ubuntu; on
Windows it has only been tested with a simulated radio. If the browser on this computer cannot
show the picture, the screen appears in UxPlay's own window, without control.

On Windows the iPad sometimes lists the computer twice; connect both. The computer
needs a Bluetooth radio that can act as an accessory, as most built in ones can; if
it cannot, the **Control the iPad** button is not shown.

Ubuntu 24.04 has an older Bluetooth system. If the program is restarted soon after the
first pairing, the iPad may have to be paired once more; the window says so, and after
that it keeps working. Newer Ubuntu versions do not need this.

Two things on the iPad make this nicer: turn off **Automatically Hide Pointer** under
Accessibility, Pointer Control, because the pointer otherwise vanishes when it rests,
and set its speed under General, Trackpad & Mouse.

On Ubuntu the installer adds a small service, `tsunagupad-bluetooth@hci0`, that lowers
the kernel's default Bluetooth interval from 30 to 50 ms down to 15 ms. Without it
Linux asks the iPad to slow down. Your own values in `/etc/bluetooth/main.conf` win.

When Bluetooth on Ubuntu does something you did not ask for:

| What you see | Why, and what to do |
|---|---|
| The iPad connects again after you disconnected it | While its control is on, the laptop waits for it. Closing the window ends that, and so does disconnecting the iPad in the laptop's Bluetooth settings |
| It still comes back every minute | Another app is calling it. Blueman does when the iPad is on its auto-connect list, and calls it as a speaker; the control window offers to take it off that list |
| The settings say the iPad is connected, but nothing works and it can't be connected again | Ubuntu sometimes misses that a connection has ended. The control window corrects that within a few seconds. Without it, disconnect the iPad in the laptop's Bluetooth settings and wait until it is shown as disconnected |
| The laptop can't connect to the iPad | iPads usually refuse a connection that the laptop starts. Start from the iPad: Settings, Bluetooth, then tap the laptop's name |
| The iPad is connected, but the control window keeps waiting | An iPad can use this laptop as a speaker, as a mouse and keyboard, or both. If it is only connected as a speaker, the window ends that so that the iPad can come back as the second. After three tries it asks you to pair again |
| Bluetooth is off and stays off while mirroring | Only **Control the iPad** switches it on |

<a id="hp"></a>

### Show and control an Android phone

Install the app on the phone once:

1. Select **Phone/iPad to Ubuntu** in the panel, tap the button, and scan the QR
   code with the phone's camera.
2. Tap **Download the app** and install it. It comes from the laptop, not from
   the internet.

From then on, just plug in the USB cable. Android offers to open Tsunagu-Pad;
accept, then allow the screen to be shared. The phone screen opens in its own
window and closes when the cable is unplugged. Left click = touch, right click =
Back, wheel = scroll, and typing on the laptop goes to the phone. Files dragged
onto that window are saved on the phone.

This uses Android's official USB accessory mode (Android Open Accessory): to the
phone, the laptop is simply a USB touchscreen and keyboard. Debugging does not
have to be turned on.

Without a cable, tap **Already installed: connect** on the QR page, or the
connect button in the app. Over Wi-Fi the phone can only be viewed. To control
it as well, install the **version that can also be controlled over Wi-Fi** from
the same page, then turn on Tsunagu-Pad under Settings, Accessibility.

**Android refuses to install it?** The app does not come from the Play Store, so
there is a guard to pass once:

- *Samsung:* turn off **Auto Blocker** under Settings, Security and privacy,
  install the app, then turn it back on.
- *"Unverified developer":* since 30 September 2026, Android in Brazil,
  Indonesia, Singapore, and Thailand holds back apps from developers who are not
  registered with Google. Google offers a one time flow to allow them, with a
  one day wait; the steps are on the
  [Android developer verification page](https://developer.android.com/developer-verification).
- *Play Protect:* the version for control over Wi-Fi uses an accessibility
  service, and such apps from outside the Play Store may be blocked. Use the
  regular version with the USB cable.

The cable path has been tested with a simulated phone and Android 16 in an
emulator, not yet with a real phone.

### Send photos and files

- **From any device, without an app:** scan the QR code in the panel, then tap
  **Send photos or files**.
- **From the Share menu, like AirDrop or Quick Share:** install
  [LocalSend](https://localsend.org) (free, open source) on the iPad, iPhone, or
  phone. The laptop shows up as a target while Tsunagu-Pad is on. On a phone that
  is connected through the Tsunagu-Pad app, choose **Send to laptop**.
- **From the laptop:** **Send files…** in the panel, or
  `tsunagupad send FILE…`.

**Reviewed before sending.** On the iPad, the phone, and other computers, what you
picked is shown first with a small picture, its name, and its size, and is sent
only after you press **Send**.

**Reviewed before saving.** A file that reaches the laptop does not go straight to
the Downloads folder. It is held in a separate place, and the panel tells you how
many are waiting. Click the notification, look at the contents, then choose
**Save** or **Discard**. Programs, files whose contents do not match their name,
and documents that carry macros are marked. Saved files go to
`Downloads/Tsunagu-Pad`. If you do not need this, turn off **Review files
before saving** under **More**. How the files are
isolated is described in [Security](#security).

The first transfer from a device is always asked about. If Wi-Fi drops briefly
during a transfer, the Tsunagu-Pad app and pages send the unfinished file again;
a transfer from the laptop is reported as failed and has to be sent again. AirDrop
and Quick Share themselves cannot be used: Apple and Google offer no official way
on Linux or, for AirDrop, on Windows.

### A Jetson over USB-C

1. On the Jetson: install `tsunagupad_<version>_arm64.deb`, then turn on
   **Ubuntu to iPad** and **Ready at sign-in** in the panel. For a
   Jetson without a monitor, also run
   [login-setup](#on-a-jetson-or-another-machine-without-a-screen).
2. On the laptop: turn on **Phone/iPad to Ubuntu**, with **Ready at sign-in** as well
   if it should always be ready.
3. Connect the Jetson's USB-C port to the laptop. Its screen opens by itself.

That USB-C port cannot carry HDMI, so the picture travels over the USB network
the Jetson creates (`192.168.55.1`), without WebRTC and without Wi-Fi. When
nothing on the screen changes, nothing is sent. Whoever holds the cable is
treated like someone sitting at the Jetson: no QR code and no approval.
`--no-cable` turns this off.

### Direct hotspot

Turn on the hotspot in the menu and scan the Wi-Fi QR code with the iPad camera.
The hotspot runs on a virtual access point named `ap0`, so the main Wi-Fi
connection stays up and internet access is shared with the iPad.

Because a Wi-Fi radio can only work on one channel at a time, the hotspot always
follows the channel of the main Wi-Fi connection and moves with it. If the main
connection uses a DFS channel, a simultaneous hotspot is not allowed by
regulation and the panel explains what to do. The name and the password are
generated during installation and can be changed from the menu.

### Over Tailscale

If the network blocks device to device traffic and the direct hotspot is not an
option, Tailscale works as the transport. Install Tailscale on Ubuntu and the
Tailscale app on the iPad, sign both into the same tailnet, then open the
`100.x.y.z` address that the panel lists under the other addresses. Tsunagu-Pad
prefers the Tailscale address for the QR code when the tunnel is up.

```bash
sudo apt install tailscale
sudo tailscale up
```

Nothing else needs to change: the access key still applies, and no port has to
be exposed to the internet. Expect more latency than on a local network,
especially when Tailscale cannot reach a direct connection and falls back to a
relay. The AirPlay direction does not work over Tailscale, because iPadOS looks
for the receiver on the local network.

### On a Jetson or another machine without a screen

The second screen works the same on an NVIDIA Jetson: the virtual monitor comes
from the compositor, not from a graphics card output, so no display has to be
plugged in. The Tegra encoder is picked automatically when it is present, and
the virtual monitor becomes the primary one when nothing else is attached.

What it does need is a running GNOME Wayland session on the Jetson. With no
display attached, a session usually does not start on its own. Either enable
automatic login and leave a cheap HDMI dummy plug in the port, or start a
headless GNOME session with GNOME Remote Desktop, then run the command inside
that session:

```bash
tsunagupad share --second 1280x800
```

This path has not been tested on Jetson hardware here. If the encoder is not
found, `--encoder cpu` still works, and `TSUNAGUPAD_DEBUG=1` prints which
encoders were tried.

To use the iPad as a replacement monitor, an Xorg session is enough and no dummy
plug is needed. With a monitor still plugged in, run
`sudo tsunagupad-login-setup enable` from a terminal on the desktop
(`make login-setup` when installed from source): Xorg then always has a 1080p
screen using that monitor's EDID, and the GDM login screen also appears on the
iPad, or on the laptop over USB-C, so the password is typed there. Connect
the iPad and allow it before you do this, because the sign-in screen only accepts
devices that were allowed before. The QR code will not be visible without a screen,
so save the address to the iPad Home Screen as well. The **iPad works in the next session** switch in the panel decides whether
this starts at the next login, and `sudo tsunagupad-login-setup disable`
(`make login-undo`) reverts everything.

Input from the iPad, including that password, travels encrypted and
authenticated (see [Security](#security)). Still, use a network you own with a
strong Wi-Fi password.

Options that cannot work are hidden automatically: `tsunagupad capabilities`
prints the machine model and what was detected. The hotspot only appears when
the Wi-Fi chip can be an access point while staying connected, and the encoder
is chosen by trying each one on that machine.

## Windows

The same program runs on Windows 10 (version 1809 or newer) and Windows 11,
64-bit. Every feature of the Ubuntu version has a Windows counterpart:

| Ubuntu | Windows |
|---|---|
| GNOME Quick Settings button | Icon next to the clock, kept visible beside Quick Settings, opening a panel built like Windows 11 Quick Settings (also `Ctrl+Alt+I`) |
| Capture through X11 or PipeWire | DXGI Desktop Duplication, on the GPU |
| NVENC, Intel VA-API, x264 | NVENC, Intel Quick Sync, AMD AMF, Media Foundation, x264 |
| Pen as a uinput tablet | Pen as a Windows Ink pen, with pressure (1024 levels) and tilt |
| Second screen from Mutter's virtual monitor | Second screen from Tsunagu-Pad's own driver, a monitor with no cable |
| UxPlay from the Ubuntu repositories | UxPlay built in and bundled, with its own mDNS, so Apple Bonjour is not needed |
| Hotspot on a virtual `ap0` | Windows Mobile Hotspot, which also keeps the main Wi-Fi connected |
| Android phone through USB accessory mode | Android phone over USB tethering or Wi-Fi |
| Jetson over USB-C | The same |
| `tsunagupad send` | **Send to** in File Explorer |
| Controlling the iPad over Bluetooth, through BlueZ | The same window and the same two ways, through the Bluetooth API of Windows itself; no driver is added |
| `tsunagupad-login-setup`, systemd user service | The Tsunagu-Pad service: the sign-in screen and the next session on the iPad |
| UFW rules | Windows Firewall rules for the local subnet and Tailscale only |

### Install on Windows

Run `Tsunagu-Pad-<version>-setup.exe` from the
[releases page](https://github.com/khaichi11/tsunagupad/releases). It has no paid
signature, so Windows may not know the publisher: choose **More info**, then **Run anyway**.
The installer carries everything it needs, so nothing is downloaded during
installation. It starts with a choice between English and Indonesian, asks for
the administrator password once, and offers four parts:

- **Tsunagu-Pad** (required): the program, the tray panel, the iPad page,
  AirPlay, and Windows Firewall rules that accept only the local subnet and
  Tailscale (`100.64.0.0/10`).
- **Second screen**: installs Tsunagu-Pad Display, Tsunagu-Pad's own virtual
  monitor driver (`windows/driver`). It runs in user mode, not in the kernel.
  Windows only installs drivers with a trusted signature, so the installer
  signs it on your computer: it creates a one-time certificate, signs the
  driver, trusts the certificate, and deletes its private key right away, so
  nobody can sign anything else with it. Uninstalling removes the driver and
  the certificate. No paid certificate and no third party are involved.
- **Sign-in screen and next session**: a Windows service that does nothing
  until the switch in the panel is turned on.
- **`tsunagupad` in PATH**, for use from a terminal or over SSH. Only a small
  folder with a launcher goes into PATH, not the folder with the program's
  libraries, so other programs never load them by accident.

A portable `.zip` is also published for machines where installing is not
possible; it has the program and AirPlay, but not the driver, the service, or
the firewall rules.

### Use on Windows

Windows does not let other applications add tiles to its Quick Settings
panel, so Tsunagu-Pad brings a panel that works the same way. Its icon sits
next to the clock, beside the Quick Settings icons, and the installer keeps it
visible instead of under the `^` arrow. Click it, or press `Ctrl+Alt+I`
anywhere. Everything is in that one panel, which scrolls when the screen is
short:

- the switch at the top turns Tsunagu-Pad on and off, with the status under
  the name;
- **Windows to iPad** or **Phone/iPad to Windows** chooses the direction;
- the devices that are connected, each with its path: **Kabel USB-C** (USB-C
  cable), **Wi-Fi**, **Laptop hotspot**, or **Tailscale**;
- the QR code to scan, with buttons to copy the address and send files. With the
  hotspot on there are two codes, shown one after the other: join the Wi-Fi
  first, then open the page;
- **Show on the iPad**, **Picture quality**, and **Text size**: the same
  choices as on Ubuntu, each explained in the panel;
- **Direct hotspot**: the hotspot switch;
- **More**: starting at sign-in, the next session and sign-in screen, the
  hotspot name and password, a new access key, and forgetting devices.

Right-clicking the icon opens the same panel; there are no separate menus. The
panel follows the dark or light theme of Windows. The Start menu also has
*Tsunagu-Pad - Turn on or off*, which can be pinned to Start or to the
taskbar for a one click switch. The *Mobile hotspot* tile that Windows already
has in Quick Settings controls the same hotspot that Tsunagu-Pad uses.

- **Second screen.** Turn on *Show on the iPad*, *Extra screen*. Windows gains a
  monitor while the iPad is connected and loses it again when Tsunagu-Pad
  stops; windows left on it move back to the other screens. Drag it into place
  once in Settings, System, Display, and the next session puts it back there.
  From a terminal: `tsunagupad share --second 1280x800 --scale 1.5`. A size the
  driver does not know yet is added by the service on first use.
- **Android phone.** Choose *Phone/iPad to Windows*, then scan the QR code and
  install the app as [above](#hp). Windows does not let an ordinary program turn
  a phone into a USB accessory, so for the cable turn on **USB tethering** in the
  phone's settings, then tap **Connect** in the app. Turn off mobile data if the
  laptop should not use it. Control needs the version for control over Wi-Fi.
- **Sending files.** Right-click the files in File Explorer, **Send to**,
  Tsunagu-Pad; or **Send files…** in the panel. Receiving works as on Ubuntu.
- **AirPlay.** Choose *Phone/iPad to Windows*, then on the iPad open Control Center,
  Screen Mirroring, and pick **Tsunagu-Pad Windows**. While the hotspot is on,
  the receiver is announced on the hotspot, where the iPad is.
- **Controlling the iPad.** Click **Control the iPad** in the window with its
  screen, or **Control the iPad** in the panel, and connect it once as
  [above](#ipad).
- **Campus networks.** eduroam and similar networks keep devices apart, so the
  iPad cannot reach the laptop even on the same Wi-Fi. The panel says so when
  the laptop is on such a network: turn on the hotspot and join it from the
  iPad.
- **Hotspot.** *Direct hotspot* turns on Windows Mobile Hotspot and the panel
  shows its Wi-Fi QR code. The name and password are changed right in the panel.
  Windows needs a Wi-Fi or Ethernet connection to share before it can start
  the hotspot.
- **Sign-in screen and next session.** *iPad works in the next session* asks for
  the administrator password, then the service shares the screen at the sign-in
  screen, the lock screen, and UAC prompts, and keeps going after you sign in.
  It uses a copy of your access key, so the iPad shortcut keeps working. This
  is also how `tsunagupad on` works over SSH.
- **Apple Pencil** reaches applications as a Windows Ink pen with pressure and
  tilt, so Krita, Photoshop, OneNote, and Xournal++ draw with it as with a
  tablet. Input into windows that run as administrator (Task Manager, installer
  windows) is blocked by Windows unless the session comes from the service.

The command line is the same as on Ubuntu, plus a few Windows commands:

```
tsunagupad share [--monitor N|primary|\\.\DISPLAY2] [--second WxH] [--scale S] [--quality Q]
tsunagupad receive [--fullscreen]
tsunagupad on | off | status
tsunagupad hotspot on|off|status|config NAME   (password from standard input)
tsunagupad monitors
tsunagupad service status
tsunagupad probe
```

### Build for Windows yourself

Install [MSYS2](https://www.msys2.org), open the **UCRT64** terminal, install the
packages listed at the top of [windows/build.sh](../windows/build.sh), then:

```bash
git clone https://github.com/khaichi11/tsunagupad.git
cd tsunagupad
windows/build.sh        # dist/windows/Tsunagu-Pad-<version>-setup.exe
```

The script builds the program and UxPlay, collects the GStreamer plugins and
DLLs, and runs NSIS. The second screen driver is built before that with
Visual Studio and the WDK (`windows/driver/TsunaguPadDisplay.vcxproj`), and
its files go into `dist/windows/driver`; without them the installer is built
without the second screen. The small Bluetooth program for controlling the iPad
is compiled with the C# compiler that is part of Windows; it needs the Windows SDK
(10.0.22000 or newer) for the descriptions of the Bluetooth API. GitHub Actions
runs the same script on every push, installs the result silently on a clean
Windows machine, and tests the installed program.

### Troubleshooting on Windows

- `tsunagupad probe` lists the encoder that works. `TSUNAGUPAD_DEBUG=1` prints
  each encoder that was tried and the GStreamer pipeline.
- No picture on the iPad: check that the network is the same, and that the
  Windows Firewall rules named *Tsunagu-Pad* exist (install again to restore
  them). Networks marked *Public* are allowed by the rules, but only from the
  local subnet.
- `tsunagupad service status` shows whether the service is installed and on.
- To remove everything, use Settings, Apps, Tsunagu-Pad, Uninstall. It removes
  the service, the firewall rules, the PATH entry, and the virtual display
  driver if Tsunagu-Pad installed it.

## Why it exists

I needed three things to be true at the same time: a screen the compositor
really owns on a Wayland session, nothing installed on the iPad, and an Apple
Pencil that reaches applications as a tablet with pressure and tilt rather than
as a mouse. Reaching all three meant solving a few things along the way: a
compositor that only repaints a virtual monitor when its contents change, a
cursor that is never drawn into the stream, and a monitor whose serial number
changes every session so the desktop forgets where it was placed.

## Quality and latency

Five presets are available, from 960 pixels wide at 30 frames per second up to
the native resolution at 60 frames per second. The `monitor` preset (up to 1920 pixels
wide, 30 frames per second) is meant for machines without a hardware encoder.
The bitrate starts around
6 Mbit/s, rises while the network is clear, and drops quickly when packets are
lost, so the sharpest preset needs a few seconds to reach full quality.

Tap the info button in the iPad menu to see the frame rate and the estimated
delay. Expect roughly 40 to 90 milliseconds on a quiet network. A busy shared
Wi-Fi channel adds more.

## Troubleshooting

Check the encoder and the AirPlay receiver:

```bash
~/.local/bin/tsunagupad probe
```

Check the hotspot:

```bash
systemctl status tsunagupad-hotspot.service --no-pager
journalctl -u tsunagupad-hotspot.service -b -n 50 --no-pager -o cat
```

Check the panel:

```bash
journalctl -b /usr/bin/gnome-shell | grep -i tsunagupad | tail -20
```

Old daemons that still hold a port, for example after a GNOME Shell reload, are
stopped automatically when Tsunagu-Pad starts again.

## Limitations

- **The second screen needs Wayland or Windows.** On an Xorg session the iPad
  only mirrors an existing monitor.
- **Some apps show up black.** Banking and movie apps forbid sharing their
  screen, on phones and on the iPad. That cannot and should not be bypassed.
- **Phone sound is not sent yet.** Only the picture and the controls are.
- **Wayland needs the GNOME permission window once.** Without **Allow Remote
  Interaction** the iPad can only watch. Apple Pencil pressure needs the virtual
  tablet to be mapped to the shared monitor, which is done through GNOME
  settings; if that fails, the Pencil acts as a plain pointer.
- **One device at a time** in each direction. A new connection replaces the
  previous one.
- **Tap the page once to keep the screen on.** While a cable picture, a
  presentation, or a file transfer is running, the iPad or phone does not lock
  itself, but Safari and Firefox only allow this after the page has been touched.

## Security

The same protections apply on Ubuntu and on Windows.

- **The access key never travels over the network.** The QR code carries it
  after `#` (`http://…:8765/#k=…`), the part of an address that a browser never
  sends to the server. When the iPad connects, the computer sends a random
  challenge and the iPad answers with HMAC-SHA256 of the key and both random
  values. Older shortcuts with `?k=` still work; the page moves the key behind
  `#` at once.
- **Everything on the connection is encrypted and authenticated.** Keys for
  this one connection are derived from the access key and the two random
  values. Every message, in both directions, is encrypted with ChaCha20 and
  carries an HMAC-SHA256 over its sequence number and content. A message that
  was changed, replayed, or reordered closes the connection. Typing, including
  a sign-in password, cannot be read by others on the network, commands cannot
  be injected, and the DTLS fingerprints of the WebRTC video are authenticated
  as well, so the video cannot be redirected. The implementation is
  [src/crypto.c](../src/crypto.c) and [web/secure.js](../web/secure.js), checked
  against the RFC test vectors and by [tool/test_channel.mjs](../tool/test_channel.mjs)
  in CI. It does not protect against someone who can change the page itself on
  its way to the iPad, which is why a network you own matters.
- **Local networks only.** Only loopback, private (`10/8`, `172.16/12`,
  `192.168/16`), link-local, and Tailscale (`100.64/10`, `fc00::/7`) addresses
  are served. `--allow-public` lifts this when it is really needed.
- **Limits.** After five wrong keys within a minute, that address waits a
  minute. WebSocket connections from pages of other sites (a different
  `Origin`) are refused, messages are capped in size, and the page is served
  with a Content Security Policy, `nosniff`, `no-referrer`, and no framing.
- **You see who connects.** The panel (GNOME and Windows) shows a notification
  with the address of every new device that takes control, and **Create a new
  access code** revokes the old key at once.
- **Incoming files are held first.** In the holding folder a file has a random name
  without an extension and can only be read by the account's owner, so nothing in it
  runs on a double click. Its contents are shown in a separate browser window, inside
  that browser's sandbox, and the window can only reach Tsunagu-Pad. If ClamAV is
  installed on Ubuntu, the files are scanned as well; on Windows the installed
  antivirus checks them when they are saved. This narrows the way in for malware but
  is no guarantee: do not save files from people you do not know.
- **Saved files are never opened by the program**, and their names cannot lead out of
  the download folder. LocalSend transfers from a new device wait for your approval,
  and so does the first transfer to one: on a shared network anyone can pick any name.
- **The phone and its window.** The phone's picture is only seen by the window
  this program opened on this computer, using a one time ticket. A phone looking
  for the laptop is only answered if it proves the access key.
- **Bluetooth.** An iPad can only find this laptop, or be connected to it, while
  the control window is open (on Windows up to 15 seconds longer). Mouse and
  keyboard reports only reach a paired device, over an encrypted connection.
- The hotspot password is stored in `/etc/tsunagupad/hotspot.conf` on Ubuntu,
  readable only by root and the user who installed the program (with the `.deb`:
  the administrators of the computer). On Windows it is the Mobile Hotspot
  setting of Windows itself.
- The Ubuntu hotspot runs DHCP and NAT on `10.88.0.0/24`. IP forwarding is
  restored to its previous value when the hotspot stops.
- Firewall: UFW on Ubuntu and Windows Firewall on Windows accept the page
  (`8765/tcp`), phones looking for the laptop (`8765/udp`), the video (`50000` to
  `50100/udp`), LocalSend (`53317/tcp` and `udp`), and AirPlay
  (`7000,7001,7100/tcp`, `6000,6001,7011,5353/udp`) only from private,
  link-local, and Tailscale addresses.
- Windows service: the copy of the access key and the session log live in
  `%ProgramData%\TsunaguPad\session`, readable only by SYSTEM and
  administrators. Turning the switch on or off needs administrator rights. The
  service accepts commands only from this computer, and only a fixed set of
  options (for example `--web-dir` is refused, so it cannot be told to serve
  arbitrary files).

## Disclaimer

This is an experimental hobby project, provided free of charge and without any
warranty. Use it at your own risk.

The installer changes system settings: it installs packages, adds a hotspot
service, opens firewall ports, lets whoever is logged in at the computer create
a virtual pen tablet (`/dev/uinput`), and writes a polkit rule. On Windows it adds firewall rules, and
when selected a virtual display driver, a service, and a PATH entry. Screen sharing gives anyone holding the
access key full control of your desktop, and the hotspot creates a Wi-Fi network
from your machine. Review the scripts before running them, and make sure this
kind of setup is allowed on the network you use.

The authors and contributors are not liable for any damage, data loss, downtime,
security incident, or policy violation resulting from the use of this software,
as stated in the MIT License.
