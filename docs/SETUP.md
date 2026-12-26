# Set up, step by step

What to install where, which button to press, and what to do with the QR code.

[Bahasa Indonesia](SETUP.id.md) · [README](../README.md) · [Full guide](GUIDE.md)

## What do I install where?

| I want to use | Install Tsunagu-Pad on | On the other device |
|---|---|---|
| The iPad as a monitor for my laptop | The laptop | Nothing, it opens in Safari |
| The iPad as the monitor of a Jetson | **Only the Jetson** | Nothing. No laptop is involved |
| The Jetson in a window on my laptop, by USB-C | **Both**, the Jetson and the laptop | |
| My Android phone in a window on my laptop | The laptop | A small app that the laptop hands out |
| My iPad in a window on my laptop | The laptop | Nothing |

A Jetson needs JetPack 7, which is Ubuntu 24.04. The panel does not run on JetPack 6.

## 1. Install

Download the file for your computer from the [latest release](https://github.com/khaichi11/tsunagupad/releases/latest):

| Computer | File |
|---|---|
| Laptop or PC with Ubuntu 24.04 or newer | `tsunagupad_…_amd64.deb` |
| Jetson | `tsunagupad_…_arm64.deb` |
| Windows 10 or 11 | `Tsunagu-Pad-…-setup.exe`, see [Install on Windows](GUIDE.md#install-on-windows) |

On Ubuntu and on the Jetson, open a terminal in the folder with the download:

```bash
sudo apt install ./tsunagupad_*.deb
```

Log out and in once. Then switch the panel on, also once:

```bash
gnome-extensions enable tsunagu-pad@local
```

## 2. Where the buttons are

Click the top right corner of the screen, where the network and volume icons are. That
opens Quick Settings, with the **Tsunagu-Pad** button in it. The arrow beside it opens
everything else.

<img src="media/buttons.png" width="860" alt="The panel while it waits, with an iPad connected, and the page behind More, with a number beside every button">

On the left the panel is waiting for a device. On the right an iPad is connected, so its
card takes the place of the QR code; below that is the page behind **More**. The **‹** at
the top of a page goes back.

| | Button | What it does |
|---:|---|---|
| 1 | **Tsunagu-Pad** | On and off |
| 2 | **›** | Opens the panel below it |
| 3 | **Ubuntu to iPad** | This computer's screen goes to the iPad |
| 4 | **Phone/iPad to Ubuntu** | A phone, an iPad, or a Jetson comes to this computer |
| 5 | QR code | Scan it with the camera of the iPad or phone. Click it for another address |
| 6 | **Send files…** | Sends files to the connected device |
| 7 | **Show on the iPad** | A copy of a monitor, or **Extra screen** for a second one |
| 8 | **Picture quality** | **Saver** for weak Wi-Fi, **Smooth**, or **Sharp** |
| 9 | **Direct hotspot** | For when the two devices share no Wi-Fi |
| 10 | **More** | Opens the rest |
| 11 | **Control the iPad** | This computer's mouse and keyboard work on the iPad |
| 12 | **Connect another device** | Shows the QR code again |
| 13 | **Full screen** | The other device's picture fills this screen |
| 14 | **Ready at sign-in** | Switches itself on when you log in |
| 15 | **Review files before saving** | Holds incoming files until you have looked at them |
| 16 | **Set hotspot name and password…** | For the direct hotspot (9) |
| 17 | **Create a new access code** | The old QR code stops working |
| 18 | **Forget trusted devices** | Every device has to be allowed again |

On the iPad, tap the small bar at the top of the picture:

<img src="media/ipad-menu.png" width="860" alt="The menu on the iPad: keyboard, touch, full screen, info, shortcuts, language, slides, send files, and reconnect">

**Touch** changes what a finger does: move the mouse, scroll, or nothing, so that only the
pencil draws.

## 3. Laptop to iPad

1. Choose **Ubuntu to iPad** (3) and switch it on (1).
2. Point the iPad's camera at the QR code (5) and tap the link.
3. The laptop asks whether this device may connect. Press **Allow**, once per device.
4. For a second monitor instead of a copy, choose **Extra screen** (7).

## 4. Jetson to iPad

Only the Jetson has Tsunagu-Pad. The first time you need a monitor, a mouse, and a
keyboard on it.

1. [Install](#1-install) Tsunagu-Pad on the Jetson.
2. Put the Jetson and the iPad on the same Wi-Fi, or switch on **Direct hotspot** (9).
3. Follow [Laptop to iPad](#3-laptop-to-ipad) on the Jetson. The iPad now shows its screen.
4. In Safari choose Share, then **Add to Home Screen**. Without a monitor there is no QR
   code to look at, so this icon is your way in.
5. In a terminal on the Jetson, still with the monitor attached:

   ```bash
   sudo tsunagupad-login-setup enable
   ```

6. Restart the Jetson once with the monitor, and open the icon on the iPad. You see the
   sign-in screen and type the password there.
7. From now on it works without the monitor. `sudo tsunagupad-login-setup disable`
   takes this back.

Run the command from step 5 again after you allow another iPad, because the sign-in screen has
nobody to press **Allow**. If the icon stops working after a while, the router has given the
Jetson another address; reserve a fixed one for it in the router.

## 5. Jetson to laptop, by USB-C

Both have Tsunagu-Pad.

1. On the Jetson: **Ubuntu to iPad** (3), switched on (1), and **Ready at sign-in** (14).
2. On the laptop: **Phone/iPad to Ubuntu** (4), switched on (1).
3. Connect the USB-C port of the Jetson to the laptop.

Its desktop opens in a window by itself, without Wi-Fi and without a QR code. That port
carries data, not power, so the Jetson keeps its own power supply.

## 6. Android phone to laptop

1. On the laptop: **Phone/iPad to Ubuntu** (4), switched on (1).
2. Scan the QR code (5) with the phone, tap **Download the app**, and install it. This is
   needed once. [Android refuses?](GUIDE.md#show-and-control-an-android-phone)
3. Plug in the USB cable, open Tsunagu-Pad when Android offers it, and share the screen.

USB debugging stays off.

## 7. iPad to laptop

1. On the laptop: **Phone/iPad to Ubuntu** (4), switched on (1).
2. On the iPad: Control Center, **Screen Mirroring**, then **Tsunagu-Pad Ubuntu**.
3. To control it: **Control the iPad** (11). The window shows how to pair it over Bluetooth.

## The QR code, and what to do if someone saw it

**The codes on this page are not real.** They open this project's page and hold no key.

A real one holds the address of your computer in your own network and an access key. It
is of no use from the internet. Someone in the same Wi-Fi or Tailscale network could open
the page with it, but still has to wait until you press **Allow** on the computer.

If a real code ended up in a screenshot, a video, or a stream:

1. Open **More** (10) and press **Create a new access code** (17). The old code stops
   working at once.
2. Press **Forget trusted devices** (18) if you allowed a device you do not know.
3. Scan the new code with your own devices. If the sign-in screen is on
   the iPad too, run `sudo tsunagupad-login-setup enable` again so it takes the new code.

More about this in [Security](GUIDE.md#security).

## What has been tried

The laptop and the iPad were used with real devices. The Jetson and the Android phone have
only been tried with simulated ones so far, so
[tell us](https://github.com/khaichi11/tsunagupad/issues) how it goes on yours.
