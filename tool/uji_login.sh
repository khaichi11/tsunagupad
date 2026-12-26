#!/usr/bin/env bash
# Uji system/tsunagupad-login-setup seperti di Jetson tanpa monitor: xorg.conf Tegra,
# EDID, layar login, dan pengembaliannya. Semua berkas yang disentuh ditutup dulu dengan
# lapisan sementara di ruang mount sendiri, jadi komputernya tidak berubah.
#
#   tool/uji_login.sh dist/tsunagupad_*.deb        # tanpa sudo; dengan sudo juga bisa
#
# SPDX-License-Identifier: MIT
set -euo pipefail
deb=$(readlink -f "$1")
if [[ -z ${2:-} ]]; then
    pilihan=(--mount)
    [[ $EUID -eq 0 ]] || pilihan+=(--map-auto --map-root-user)
    T=$(mktemp -d)
    trap 'rmdir "$T"' EXIT
    unshare "${pilihan[@]}" "$(readlink -f "$0")" "$deb" "$T"
    exit
fi

gagal=0
harap() {
    local apa=$1; shift
    if "$@" >/dev/null 2>&1; then echo "OK    $apa"; else echo "GAGAL $apa"; gagal=1; fi
}

T=$2
mount --make-rprivate /
mount -t tmpfs -o mode=755 uji "$T"
dpkg-deb -x "$deb" "$T/deb"
skrip=$T/login-setup
cp "$(dirname "$(readlink -f "$0")")/../system/tsunagupad-login-setup" "$skrip"

# Isi foldernya tetap terbaca, tetapi tambahan dan penghapusan hanya terjadi di tmpfs.
mkdir -p "$T"/asli/{usr,etc}
mount --bind /usr "$T/asli/usr"
mount --bind /etc "$T/asli/etc"
shopt -s checkhash
export PATH=$T/asli/usr/bin:/usr/sbin:/usr/bin
lapis() {
    local d
    for d; do
        mount -t tmpfs -o mode=755 uji "$d"
        find "$T/asli$d" -mindepth 1 -maxdepth 1 -exec ln -s -t "$d" {} +
    done
}
kosong() { local d; for d; do [[ ! -d $d ]] || mount -t tmpfs -o mode=755 uji "$d"; done; }
lapis /usr/bin /usr/sbin /usr/share /usr/lib/systemd/user /etc
rm -rf /etc/X11 /etc/gdm3 /etc/systemd /usr/share/gdm /usr/share/tsunagupad /usr/{bin,sbin}/tsunagupad*
mkdir -p /etc/X11 /etc/gdm3 /etc/systemd/user /usr/share/gdm
kosong /usr/local /var/lib /var/log /home

# Pengguna, X, dan xrandr tiruan
cp --remove-destination "$T/asli/etc/passwd" /etc/passwd
cp --remove-destination "$T/asli/etc/group" /etc/group
sed -i '/^gdm:/d; /^uji:/d' /etc/passwd /etc/group
printf 'gdm:x:4120:4120::/var/lib/gdm3:/bin/false\nuji:x:4121:4121::/home/uji:/bin/bash\n' >>/etc/passwd
printf 'gdm:x:4120:\nuji:x:4121:\n' >>/etc/group
install -d -o uji -g uji /home/uji /home/uji/.config/tsunagupad
echo kode-rahasia | install -m 600 -o uji -g uji /dev/stdin /home/uji/.config/tsunagupad/token
IZIN=/home/uji/.config/tsunagupad/perangkat.json IZIN_LOGIN=/var/lib/tsunagupad/greeter/tsunagupad/perangkat.json
echo '{"sidik-ipad":"rahasia-ipad"}' | install -m 600 -o uji -g uji /dev/stdin "$IZIN"
cat >/etc/X11/xorg.conf <<'EOF'
Section "Device"
    Identifier  "Tegra0"
    Driver      "nvidia"
    Option      "AllowEmptyInitialConfiguration" "true"
EndSection
EOF
printf '[daemon]\nAutomaticLoginEnable=true\nAutomaticLogin=uji\n' >/etc/gdm3/custom.conf
echo '[    10.1] (--) NVIDIA(GPU-0): Monitor Uji (DFP-1): connected' >/var/log/Xorg.0.log
cp /etc/X11/xorg.conf "$T/xorg.asli"
mkdir -p /usr/local/bin
python3 -I - "$T/edid" >"$T/xrandr.txt" <<'EOF'
import sys
b = bytearray.fromhex('00ffffffffffff00') + bytes(range(119))
b.append(-sum(b) % 256)
open(sys.argv[1], 'wb').write(b)
print('DP-0 connected primary 1920x1080+0+0\n\tEDID:')
for i in range(0, 128, 16):
    print('\t\t' + b[i:i + 16].hex())
EOF
printf '#!/bin/sh\n[ "$(id -un)$DISPLAY$XAUTHORITY" = uji:7/kunci ] && cat %q\n' "$T/xrandr.txt" >/usr/local/bin/xrandr
chmod 755 /usr/local/bin/xrandr
export PATH=/usr/local/bin:/usr/sbin:/usr/bin

cp "$T/deb/usr/bin/tsunagupad" /usr/bin/
cp "$T/deb/usr/sbin/tsunagupad-login-setup" /usr/sbin/
cp -r "$T/deb/usr/share/tsunagupad" /usr/share/
cp "$T/deb/usr/lib/systemd/user/tsunagupad-share.service" /usr/lib/systemd/user/

GREETER=/usr/local/lib/tsunagupad/greeter
WANTS=/etc/systemd/user/graphical-session.target.wants/tsunagupad-share.service
# Layar login dijalankan sebagai gdm dengan program tiruan yang mencatat argumennya.
greeter() {
    printf '#!/bin/sh\necho "$XDG_CONFIG_HOME" "$@"\n' >"$T/tiruan"
    chmod 755 "$T/tiruan"
    cp --remove-destination "$T/tiruan" "$1"
    runuser -u gdm -- "$GREETER"
}
periksa() {
    harap "$1: layar tetap di xorg.conf" grep -q '"CustomEDID" "DFP-1:/etc/X11/tsunagupad-edid.bin"' /etc/X11/xorg.conf
    harap "$1: EDID monitor tersalin utuh" cmp "$T/edid" /etc/X11/tsunagupad-edid.bin
    harap "$1: login otomatis mati" grep -qx 'AutomaticLoginEnable = false' /etc/gdm3/custom.conf
    harap "$1: kode akses hanya untuk gdm" test "$(stat -c %U:%a /var/lib/tsunagupad/greeter/tsunagupad/token)" = gdm:600
    harap "$1: perangkat yang pernah diizinkan ikut, hanya untuk gdm" test "$(stat -c %U:%a "$IZIN_LOGIN"):$(cat "$IZIN_LOGIN")" = "gdm:600:$(cat "$IZIN")"
    harap "$1: sakelar panel milik pengguna" test "$(stat -c %U /var/lib/tsunagupad/enabled)" = uji
    harap "$1: layar login membagikan layar" test "$(greeter "$2")" = "/var/lib/tsunagupad/greeter share --quality monitor --web-dir $3"
    rm /var/lib/tsunagupad/enabled
    harap "$1: sakelar mati = layar login tidak dibagikan" test -z "$(greeter "$2")"
}

# Dari paket .deb: pengguna dan layarnya diambil dari sudo.
harap 'program di paket berjalan' /usr/bin/tsunagupad --version
export SUDO_USER=uji DISPLAY=:7 XAUTHORITY=/kunci
harap 'paket: enable' tsunagupad-login-setup enable
harap 'paket: service pengguna aktif' test -L "$WANTS"
cp /etc/X11/xorg.conf "$T/xorg.pertama"
harap 'paket: enable lagi tidak menggandakan apa pun' tsunagupad-login-setup enable
harap 'paket: xorg.conf tetap' cmp /etc/X11/xorg.conf "$T/xorg.pertama"
periksa paket /usr/bin/tsunagupad /usr/share/tsunagupad/web
mv "$IZIN" "$T/izin"
harap 'paket: semua perangkat dilupakan = layar login juga lupa' eval '[[ $(tsunagupad-login-setup enable) == *"No iPad has been allowed yet"* && ! -e $IZIN_LOGIN ]]'
mv "$T/izin" "$IZIN"
harap 'paket: disable' tsunagupad-login-setup disable
harap 'paket: xorg.conf kembali semula' cmp /etc/X11/xorg.conf "$T/xorg.asli"
harap 'paket: tidak ada sisa' test ! -e "$GREETER" -a ! -e /var/lib/tsunagupad -a ! -L "$WANTS"

# Dari folder proyek: programnya ada di ~/.local pengguna.
install -Dm755 "$T/deb/usr/bin/tsunagupad" /home/uji/.local/bin/tsunagupad
mkdir -p /home/uji/.local/share/tsunagupad
cp -r /usr/share/tsunagupad/web /home/uji/.local/share/tsunagupad/
unset SUDO_USER DISPLAY XAUTHORITY
harap 'proyek: enable' "$skrip" enable uji :7 /kunci
harap 'proyek: program disalin untuk gdm' cmp /home/uji/.local/bin/tsunagupad /usr/local/bin/tsunagupad
periksa proyek /usr/local/bin/tsunagupad /usr/local/share/tsunagupad/web
harap 'proyek: disable' "$skrip" disable
harap 'proyek: tidak ada sisa' test ! -e "$GREETER" -a ! -e /usr/local/bin/tsunagupad -a ! -e /var/lib/tsunagupad
exit "$gagal"
