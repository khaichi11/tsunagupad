#!/usr/bin/env bash
# Membangun aplikasi Android tanpa Gradle: aapt2, javac, d8, apksigner.
#
#   android/bangun.sh [FOLDER_HASIL]      bawaan: build/android
#
# Hasilnya dua APK dengan nama paket dan kunci yang sama (bisa saling menggantikan):
#   tsunagupad.apk          layar + berkas; kontrol lewat kabel USB
#   tsunagupad-kontrol.apk  sama, ditambah kontrol lewat Wi-Fi (layanan aksesibilitas)
#
# Kunci penanda tangan dibuat sekali di ~/.config/tsunagupad/android/ dan tidak
# pernah masuk repo. Pembaruan aplikasi hanya diterima HP bila kuncinya sama, jadi
# folder itu perlu dicadangkan. Lingkungan lain memakai TSUNAGUPAD_KUNCI (berkas
# PKCS12) dan TSUNAGUPAD_KUNCI_SANDI.
# SPDX-License-Identifier: MIT
set -euo pipefail

sini="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
hasil="${1:-$sini/../build/android}"
versi="$(sed -n 's/^VERSION *:= *//p' "$sini/../Makefile" | head -1)"

for d in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}" "$HOME/Android/Sdk" /usr/local/lib/android/sdk /usr/lib/android-sdk; do
    if [ -n "$d" ] && [ -d "$d/build-tools" ] && [ -d "$d/platforms" ]; then
        sdk="$d"
        break
    fi
done
[ -n "${sdk:-}" ] || { echo "Android SDK tidak ditemukan (atur ANDROID_HOME)" >&2; exit 2; }

# Versi jadi (bukan rc) yang terbaru; platform minimal 34.
alat="$(ls -d "$sdk"/build-tools/*/ | grep -Ev -- '-(rc|alpha|beta)' | sort -V | tail -1)"
platform="$(ls -d "$sdk"/platforms/android-*/ | grep -E 'android-[0-9]+(\.[0-9]+)?/$' | sort -V | tail -1)"
jar="${platform}android.jar"
[ -x "${alat}aapt2" ] && [ -f "$jar" ] || { echo "build-tools atau platform Android tidak lengkap di $sdk" >&2; exit 2; }
command -v javac >/dev/null || { echo "javac tidak ditemukan (pasang JDK 11 atau lebih baru)" >&2; exit 2; }

IFS=. read -r a b c <<<"$versi"
kode=$((a * 10000 + b * 100 + c))

mkdir -p "$hasil"
hasil="$(cd "$hasil" && pwd)"
kerja="$(mktemp -d)"
trap 'rm -rf "$kerja"' EXIT

kunci="${TSUNAGUPAD_KUNCI:-}"
if [ -z "$kunci" ]; then
    simpan="${XDG_CONFIG_HOME:-$HOME/.config}/tsunagupad/android"
    kunci="$simpan/kunci.p12"
    if [ ! -f "$kunci" ]; then
        mkdir -p "$simpan"
        chmod 700 "$simpan"
        (umask 077; head -c 24 /dev/urandom | base64 | tr -d '\n' >"$simpan/sandi")
        (umask 077; keytool -genkeypair -keystore "$kunci" -storetype PKCS12 -alias tsunagupad \
            -keyalg RSA -keysize 3072 -validity 10950 -dname "CN=Tsunagu-Pad" \
            -storepass:file "$simpan/sandi" -keypass:file "$simpan/sandi" 2>/dev/null)
        echo "Kunci penanda tangan baru dibuat di $simpan; cadangkan folder itu." >&2
    fi
    sandi="file:$simpan/sandi"
else
    sandi="env:TSUNAGUPAD_KUNCI_SANDI"
fi

cd "$sini"
mkdir -p "$kerja/gen" "$kerja/kelas"
"${alat}aapt2" compile --dir res -o "$kerja/res.zip"
sed '/<!-- kontrol -->/,/<!-- \/kontrol -->/d' AndroidManifest.xml >"$kerja/dasar.xml"
cp AndroidManifest.xml "$kerja/kontrol.xml"

tautkan() {     # manifest keluaran [folder-R]
    "${alat}aapt2" link -o "$2" -I "$jar" --manifest "$1" ${3:+--java "$3"} \
        --min-sdk-version 26 --target-sdk-version 36 --version-code "$kode" --version-name "$versi" \
        "$kerja/res.zip"
}
tautkan "$kerja/dasar.xml" "$kerja/dasar.apk" "$kerja/gen"
tautkan "$kerja/kontrol.xml" "$kerja/kontrol.apk"

# Sumber Java 8 supaya android.jar bisa menggantikan pustaka standar JDK: pemakaian
# API yang tidak ada di Android langsung ketahuan di sini.
find src "$kerja/gen" -name '*.java' >"$kerja/daftar"
sed -i 's/.*/"&"/' "$kerja/daftar"
javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options -nowarn -bootclasspath "$jar" \
    -classpath "${alat}core-lambda-stubs.jar" -d "$kerja/kelas" @"$kerja/daftar"
find "$kerja/kelas" -name '*.class' -print0 | xargs -0 "${alat}d8" --release --min-api 26 --lib "$jar" --output "$kerja"

for v in dasar kontrol; do
    nama=tsunagupad.apk
    [ "$v" = dasar ] || nama="tsunagupad-$v.apk"
    (cd "$kerja" && python3 - "$v.apk" <<'PY'
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'a', zipfile.ZIP_DEFLATED) as z:
    z.write('classes.dex')
PY
    )
    "${alat}zipalign" -f 4 "$kerja/$v.apk" "$kerja/$v-rata.apk"
    "${alat}apksigner" sign --ks "$kunci" --ks-key-alias tsunagupad --ks-pass "$sandi" \
        --out "$hasil/$nama" "$kerja/$v-rata.apk" 2> >(grep -v '^WARNING:' >&2)
    rm -f "$hasil/$nama.idsig"
    "${alat}apksigner" verify --min-sdk-version 26 "$hasil/$nama" 2> >(grep -v '^WARNING:' >&2)
    echo "$hasil/$nama ($(stat -c %s "$hasil/$nama") byte, versi $versi)"
done
