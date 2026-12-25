#!/usr/bin/env bash
# Membangun program Bluetooth untuk Windows dengan kompilator C# bawaan Windows. Hasilnya
# memakai .NET Framework yang sudah menjadi bagian Windows 10 dan 11, jadi tidak ada yang
# perlu dipasang. Dijalankan di MSYS2; yang dibutuhkan selain itu hanya Windows SDK 10.0.22000
# atau lebih baru (ikut Visual Studio), untuk keterangan jenis-jenis Bluetooth-nya.
#
#   windows/bluetooth/bangun.sh KELUARAN.exe              programnya
#   windows/bluetooth/bangun.sh KELUARAN.exe --tiruan     untuk uji: radio dan iPad-nya tiruan
#
# SPDX-License-Identifier: MIT
set -euo pipefail
keluar=$(cygpath -aw "$1") jenis=${2:-}
cd "$(dirname "$0")/../.."
net=$(cygpath -u "${SYSTEMROOT:-C:\\Windows}")/Microsoft.NET/Framework64/v4.0.30319
sumber=(windows/bluetooth/*.cs) rujukan=()
if [[ $jenis == --tiruan ]]; then
    sumber+=(tool/windows_tiruan.cs)
else
    sdk=$(cygpath -u "$(printenv 'ProgramFiles(x86)' || echo 'C:\Program Files (x86)')")/Windows\ Kits/10/UnionMetadata
    meta=$(printf '%s\n' "$sdk"/10.*/Windows.winmd | sort -V | tail -n1)
    if [[ ! -f $meta ]]; then
        echo "Windows SDK tidak ditemukan ($sdk)" >&2
        exit 1
    fi
    echo "Keterangan Windows: $meta"
    rujukan=("$meta" "$net"/System.Runtime.dll "$net"/System.Runtime.WindowsRuntime.dll
             "$net"/System.Runtime.InteropServices.WindowsRuntime.dll "$net"/System.Threading.Tasks.dll)
fi
isi=(-nologo -target:exe -platform:x64 -optimize -warn:4 "-out:$keluar")
for r in "${rujukan[@]}"; do isi+=("-r:$(cygpath -w "$r")"); done
for s in "${sumber[@]}"; do isi+=("$(cygpath -w "$s")"); done
MSYS2_ARG_CONV_EXCL='*' "$net/csc.exe" "${isi[@]}"
