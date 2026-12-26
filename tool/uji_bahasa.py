#!/usr/bin/env python3
"""Every user-visible message has an English version, nothing is left over, and the printf
placeholders match. Also flags text that looks Indonesian but is not marked for translation.

  python3 tool/uji_bahasa.py

SPDX-License-Identifier: MIT
"""
import glob
import os
import re
import sys

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
TEKS = r'"(?:[^"\\\n]|\\.)*"(?:\s*"(?:[^"\\\n]|\\.)*")*'
UMUM = re.compile(r'\b(tidak|gagal|belum|sudah|untuk|yang|dari|bisa|nyalakan|jalankan|perangkat|hanya|dengan|sedang|'
                  r'menunggu|ditolak|pasang|tersambung|dihentikan|berhenti|dihapus|dinyalakan|dimatikan|disimpan|meminta|menjawab|seperti|bukan|alamat|aktif)\b', re.I)
# Catatan untuk pengembang, bukan untuk pengguna.
CATATAN = re.compile(r'g_printerr|catat\(|g_warning|g_debug|akhir =')
galat = []


def bersih(s):
    return re.sub(r'/\*.*?\*/', lambda m: '\n' * m.group().count('\n'), s, flags=re.S)


def isi(t):
    return re.sub(r'"\s*"', '', t)[1:-1]


tabel = dict(re.findall(r'\{ "((?:[^"\\\n]|\\.)*)",\s*"((?:[^"\\\n]|\\.)*)" \}', open('src/bahasa.c').read()))
dipakai = set()
for p in sorted(glob.glob('src/*.c') + glob.glob('src/win/*.c') + ['tray/tray.c']):
    if p == 'src/bahasa.c':
        continue
    s = bersih(open(p).read())
    for m in re.finditer(r'\bN?_\((' + TEKS + r')\)', s):
        k = isi(m.group(1))
        dipakai.add(k)
        if k not in tabel:
            galat.append(f'{p}:{s[:m.start()].count(chr(10)) + 1}: no English for "{k}"')
    for m in re.finditer(r'L?' + TEKS, s):
        if m.group()[0] == 'L':
            continue
        awal = s[:m.start()].rstrip()
        k, baris = isi(m.group()), s[s.rfind(';', 0, m.start()) + 1:m.start()]
        if not awal.endswith('_(') and ' ' in k and len(UMUM.findall(k)) and '<' not in k and not CATATAN.search(baris):
            galat.append(f'{p}:{s[:m.start()].count(chr(10)) + 1}: not translated: "{k[:90]}"')
galat += [f'src/bahasa.c: no longer used: "{k}"' for k in tabel if k not in dipakai]
for k, v in tabel.items():
    if re.findall(r'%[^a-zA-Z%]*l*[a-zA-Z]', k) != re.findall(r'%[^a-zA-Z%]*l*[a-zA-Z]', v):
        galat.append(f'src/bahasa.c: placeholders differ: "{k}"')

panel = 'extension/tsunagu-pad@local/extension.js'
s = bersih(open(panel).read())
for n, baris in enumerate(s.split('\n'), 1):
    if 'console.' in baris or 'catat(' in baris:
        continue
    for m in re.finditer(r"'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`", baris):
        if ' ' in m.group() and '${T(' not in m.group() and '-caption' not in m.group() and UMUM.search(m.group()) and 'T(' not in baris[:m.start()] and 'T(' not in s.split('\n')[n - 2]:
            galat.append(f'{panel}:{n}: not translated: {m.group()[:90]}')

print('\n'.join(galat) or f'OK, {len(tabel)} messages')
sys.exit(bool(galat))
