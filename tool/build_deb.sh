#!/usr/bin/env bash
# Membuat paket .deb supaya pemasangan cukup satu perintah atau satu klik, dan
# pustaka yang belum ada ditarik sendiri oleh apt dengan tampilan unduhannya.
#
#   tool/build_deb.sh            # hasilnya dist/tsunagupad_<versi>_<arsitektur>.deb
#
# Memasangnya:
#
#   sudo apt install ./dist/tsunagupad_*.deb
#
# atau klik dua kali berkasnya; App Center menampilkan kemajuan unduhannya.
#
# SPDX-License-Identifier: MIT
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(sed -n 's/^VERSION *:= *//p' Makefile | head -n1)
arch=$(dpkg --print-architecture)
pkg=tsunagupad
root=dist/${pkg}_${version}_${arch}
deb=dist/${pkg}_${version}_${arch}.deb

say() { printf '\033[1;36m==\033[0m %s\n' "$*"; }

say "Building version $version for $arch"
make clean >/dev/null
make PREFIX=/usr

rm -rf "$root"
install -d "$root/DEBIAN"

say "Assembling the package"
install -Dm755 build/tsunagupad "$root/usr/bin/tsunagupad"
install -d "$root/usr/share/tsunagupad/web"
install -m644 web/* "$root/usr/share/tsunagupad/web/"
# Aplikasi Android dari android/bangun.sh dist/android; tanpa itu paketnya tetap jadi.
if compgen -G 'dist/android/*.apk' >/dev/null; then
    install -m644 dist/android/*.apk "$root/usr/share/tsunagupad/web/"
else
    say "dist/android is empty: the package has no Android app"
fi
install -d "$root/usr/share/gnome-shell/extensions/tsunagu-pad@local"
cp -r extension/tsunagu-pad@local/. "$root/usr/share/gnome-shell/extensions/tsunagu-pad@local/"

# Pembantu hotspot. Di dalam paket letaknya /usr/lib, bukan /usr/local/lib yang
# memang bukan tempat berkas milik paket, jadi jalurnya ikut disesuaikan.
install -Dm755 system/tsunagupad-hotspot "$root/usr/lib/tsunagupad/hotspot"
install -Dm755 system/tsunagupad-hotspot-config "$root/usr/lib/tsunagupad/hotspot-config"
install -Dm644 system/tsunagupad-hotspot.service "$root/lib/systemd/system/tsunagupad-hotspot.service"
install -Dm644 system/60-tsunagupad.rules "$root/etc/polkit-1/rules.d/60-tsunagupad.rules"
install -Dm644 system/90-tsunagupad-unmanaged.conf \
    "$root/etc/NetworkManager/conf.d/90-tsunagupad-unmanaged.conf"
sed -i 's#/usr/local/lib/tsunagupad#/usr/lib/tsunagupad#g' \
    "$root/lib/systemd/system/tsunagupad-hotspot.service" \
    "$root/etc/polkit-1/rules.d/60-tsunagupad.rules" \
    "$root/usr/lib/tsunagupad/hotspot" \
    "$root/usr/lib/tsunagupad/hotspot-config"

# Irama Bluetooth yang lebih cepat untuk mengendalikan iPad.
install -Dm755 build/bluetooth-cepat "$root/usr/lib/tsunagupad/bluetooth-cepat"
install -Dm644 system/80-tsunagupad-bluetooth.rules "$root/lib/udev/rules.d/80-tsunagupad-bluetooth.rules"
install -d "$root/lib/systemd/system"
sed 's#/usr/local/lib/tsunagupad#/usr/lib/tsunagupad#g' system/tsunagupad-bluetooth@.service \
    > "$root/lib/systemd/system/tsunagupad-bluetooth@.service"
chmod 644 "$root/lib/systemd/system/tsunagupad-bluetooth@.service"

# Jetson atau mesin lain tanpa monitor: `sudo tsunagupad-login-setup enable`.
install -Dm755 system/tsunagupad-login-setup "$root/usr/sbin/tsunagupad-login-setup"
install -d "$root/usr/lib/systemd/user"
sed 's|@BINDIR@|/usr/bin|g' system/tsunagupad-share.service > "$root/usr/lib/systemd/user/tsunagupad-share.service"
chmod 644 "$root/usr/lib/systemd/user/tsunagupad-share.service"

# Tablet virtual untuk Apple Pencil butuh /dev/uinput yang bisa ditulis.
install -Dm644 system/60-tsunagupad-uinput.rules "$root/lib/udev/rules.d/60-tsunagupad-uinput.rules"
install -Dm644 system/70-tsunagupad-hp.rules "$root/lib/udev/rules.d/70-tsunagupad-hp.rules"

install -Dm644 README.md "$root/usr/share/doc/$pkg/README.md"
install -Dm644 README.id.md "$root/usr/share/doc/$pkg/README.id.md"
install -Dm644 docs/GUIDE.md "$root/usr/share/doc/$pkg/docs/GUIDE.md"
install -Dm644 docs/GUIDE.id.md "$root/usr/share/doc/$pkg/docs/GUIDE.id.md"
install -Dm644 THIRD_PARTY_NOTICES.md "$root/usr/share/doc/$pkg/THIRD_PARTY_NOTICES.md"
install -Dm644 LICENSE "$root/usr/share/doc/$pkg/copyright"

size=$(du -ks "$root" | cut -f1)

cat > "$root/DEBIAN/control" <<CONTROL
Package: $pkg
Version: $version
Architecture: $arch
Maintainer: khaichi11 <khaichi11@users.noreply.github.com>
Installed-Size: $size
Depends: libc6, libglib2.0-0t64 | libglib2.0-0, libgstreamer1.0-0,
 libgstreamer-plugins-base1.0-0, libgstreamer-plugins-bad1.0-0,
 libsoup-3.0-0, libjson-glib-1.0-0, libqrencode4, libx11-6, libxtst6, libxext6, libxfixes3,
 libssl3t64 | libssl3, libusb-1.0-0,
 libpipewire-0.3-0t64 | libpipewire-0.3-0,
 gstreamer1.0-plugins-base, gstreamer1.0-plugins-good,
 gstreamer1.0-plugins-bad, gstreamer1.0-nice, gstreamer1.0-pipewire,
 pipewire, xdg-desktop-portal, xdg-desktop-portal-gnome
Recommends: gstreamer1.0-vaapi, gstreamer1.0-plugins-ugly, gstreamer1.0-libav,
 network-manager, iw, iptables, hostapd, dnsmasq-base, uxplay, avahi-daemon, bluez
Section: utils
Priority: optional
Homepage: https://github.com/khaichi11/tsunagupad
Description: iPad as a second screen, phone and Jetson screens on your laptop
 Tsunagu-Pad gives a GNOME Wayland session a monitor that no cable is attached
 to: windows can be dragged onto it, the pointer crosses the edge, and the
 laptop's own cursor is drawn into the picture. The iPad installs nothing and
 opens the screen in Safari.
 .
 Touch and Apple Pencil travel back as a virtual tablet with pressure and tilt,
 so applications cannot tell them from a real one. The screen is captured
 through PipeWire, encoded as H.264 on the GPU, and sent as a WebRTC stream.
 .
 The other way round, an iPad, an Android phone (USB cable or Wi-Fi) or a
 Jetson (USB-C cable) shows its screen in a window on the laptop, and files
 travel in both directions.
CONTROL

cat > "$root/DEBIAN/conffiles" <<'CONF'
/etc/polkit-1/rules.d/60-tsunagupad.rules
/etc/NetworkManager/conf.d/90-tsunagupad-unmanaged.conf
CONF

cat > "$root/DEBIAN/postinst" <<'POST'
#!/bin/sh
set -e
if [ "$1" = configure ]; then
    udevadm control --reload-rules 2>/dev/null || true
    udevadm trigger --subsystem-match=misc --action=change 2>/dev/null || true
    udevadm trigger --subsystem-match=usb --action=change 2>/dev/null || true
    systemctl daemon-reload 2>/dev/null || true
    for a in /sys/class/bluetooth/hci*; do
        a=${a##*/}
        case $a in *:*|hci\*) continue ;; esac
        systemctl start --no-block "tsunagupad-bluetooth@$a.service" 2>/dev/null || true
    done
    systemctl try-restart polkit.service 2>/dev/null || true
    nmcli general reload conf 2>/dev/null || true

    # Kata sandi hotspot dibuat acak saat pemasangan pertama; tidak pernah ada
    # kata sandi bawaan yang sama untuk semua orang.
    conf=/etc/tsunagupad/hotspot.conf
    if [ ! -f "$conf" ]; then
        install -d -m 755 /etc/tsunagupad
        ssid="TsunaguPad-$(hostname | tr -dc 'A-Za-z0-9-' | cut -c1-16)"
        pass=$(od -An -N9 -tx1 /dev/urandom | tr -d ' \n')
        (umask 077; printf 'SSID=%s\nPASSWORD=%s\n' "$ssid" "$pass" > "$conf")
        chmod 640 "$conf"
        echo "Tsunagu-Pad hotspot: $ssid, password $pass (can be changed in the panel)"
    fi
    # Dibaca panel; yang boleh mengubahnya juga grup ini (60-tsunagupad.rules).
    case $(stat -c %G "$conf") in root|input) chgrp sudo "$conf" 2>/dev/null || true ;; esac

    cat <<'MSG'

Tsunagu-Pad is installed.

  1. Log out and log in again once, so that GNOME loads the panel.
  2. Turn the extension on:  gnome-extensions enable tsunagu-pad@local
  3. Or run it directly:  tsunagupad share --second 1280x800

MSG
fi
exit 0
POST
chmod 755 "$root/DEBIAN/postinst"

cat > "$root/DEBIAN/prerm" <<'PRE'
#!/bin/sh
set -e
if [ "$1" = remove ] || [ "$1" = purge ]; then
    if grep -qs '^    /usr/bin/tsunagupad ' /usr/local/lib/tsunagupad/greeter; then
        /usr/sbin/tsunagupad-login-setup disable || true
    fi
    systemctl stop tsunagupad-hotspot.service 2>/dev/null || true
    systemctl disable tsunagupad-hotspot.service 2>/dev/null || true
fi
exit 0
PRE
chmod 755 "$root/DEBIAN/prerm"

cat > "$root/DEBIAN/postrm" <<'POSTRM'
#!/bin/sh
set -e
# Berisi kata sandi Wi-Fi. Dibiarkan bila pemasangan lewat install.sh masih memakainya.
if [ "$1" = purge ] && [ ! -e /usr/local/lib/tsunagupad/hotspot-config ]; then
    rm -f /etc/tsunagupad/hotspot.conf
    rmdir /etc/tsunagupad 2>/dev/null || true
fi
systemctl daemon-reload 2>/dev/null || true
exit 0
POSTRM
chmod 755 "$root/DEBIAN/postrm"

say "Packing"
dpkg-deb --build --root-owner-group "$root" "$deb" >/dev/null
rm -rf "$root"
ls -lh "$deb" | awk '{print $9, $5}'
dpkg-deb --info "$deb" | sed -n '/Depends/,/Description/p' | head -12
