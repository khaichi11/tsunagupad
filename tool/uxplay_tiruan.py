#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""UxPlay tiruan dengan iPad tiruan, untuk uji_ipad.mjs dan uji_airplay.mjs.

Pipa GStreamer-nya dirangkai dari argumen -vrtp dan dipakai dengan urutan yang sama seperti
UxPlay 1.73 (renderers/video_renderer.c): menyambung sejak awal tanpa mengirim apa pun,
lalu dibongkar dan dirangkai lagi tiap kali iPad selesai mencerminkan layarnya.

Folder di UXPLAY_TIRUAN berisi berkas "perintah" (dibaca terus, satu per baris) dan
"catatan" (yang terjadi, JSON per baris):
  mulai BENTUK   iPad mulai mencerminkan; BENTUK: mendatar | tegak
  putar BENTUK   iPad diputar selagi mencerminkan
  henti          iPad selesai
Gambarnya empat kotak warna; di gambar terakhir kotak kiri atas berubah dari merah menjadi
kuning, dan sesudah itu tidak ada gambar lagi, seperti layar iPad yang diam.
"""
import base64
import json
import os
import signal
import sys
import time
import zlib

KLIP = base64.b64decode(
    'eNpLYWYAAUZOARCZnsIgt2ZT88H606ZMTIwODAzMDECCn/lo9zSQdMZLg5xNOkBGakeL/b+96c8iXm8qMc9+2cypI+F2/a/eZI6j6ndT3m6tVD'
    'l9iWm1lfqeP7ESIDPYNZvEqxjezrneys/AEHkgUGJCDM/a7rTeXfvX759drvhJ++jL//FzJn9b8WnXev+tn7f6dS7mXbrsbNGf/57lDRsezp7+'
    'y/+maMy9RYe2naiSDfwgdTjj+UnBE1p9uRcnfj9i9JDv4tIj25SeH9J6YKsfMYtB8n7aV8mOR9vS0iYwnC5/ydry7hhLanKw1EapCQ5rHzWCfW'
    'sAJBxnWcs/AftR8QGSYPhDnpk+9lCJh0gS+RyVRjOw6Zj0w/lTqgH/fyx6NuGWuoRb6hNOqdlCqFJIzphthFsqCLeBRbh1TcIthdtfs3H7azZu'
    'f83C7a9ZuP01C7e/ZuH2Fzy+JvyfJ1L///P7/nzmewZxXhI2e3QzJ2Q1na2cYHl/1Y6yDWnzpEpPSaiLHK5g4NVj9UjenHGH45LUtrnK/f8fv5'
    'keszduTYiCw+/XX5zU5oov3G2fWH6fwbP4zPKj36K7Jtu7vtG3KdWJeC/veU4wgXHtfSz5rOnhe33y81lT7pnOPccbLv9e+er9hwv+a+dVy/X5'
    'p6+IL7VjOaAfrbv2+1GzqJ+2LgcYGBp+zTRwdihZwb+EgeUJo+Sl2/NSDmkd2PFnO+8Jt8Kff6uv6Ts2zNnd8ZNlA8dqGaMFB3wY8lYn63YWd0'
    '++43w5RHvBgq3F3+Z/MG570KFwTPqKXGzkqfUX1tmzZMbzT+V0YhfuZiwu93/VoTbnc2dwaFKb70VrW8GPr7Nkda9sXL9crarvs5hbSwPHPNG/'
    'sXM+HU3qPfncteLgHieupYKjOXE0JxLKiUbKJmvn/+9Xzi26lf7FI4ZXOI3/tm1ixkvf9os6fs6TN57f1zdtJt+jrxd64uvrJzAwsDH7fFq8Rt'
    '3h7PaV4tXbJrIwMKjsZTA0ULpadzQ7pFlizo5g3XzJCqH4BL4mufO8F9JnfvNIjnWSctYLlnFJS9Y5HcTvazyLKXK6pVlKVo6m9fpVubneqyN/'
    'br9atlbBXs5H986a8y36Vza8efWv67u9vG6ASa5Dl8m0NXInljQAAFrziPw=')

folder = os.environ['UXPLAY_TIRUAN']


def catat(kejadian, **isi):
    with open(os.path.join(folder, 'catatan'), 'a', encoding='utf-8') as f:
        f.write(json.dumps({'event': kejadian, 'pid': os.getpid(), **isi}) + '\n')


def potong(b):
    """Satu gambar per bagian; pembatasnya (NAL jenis 9) dibuang, sebab iPad tidak mengirimnya."""
    return [b'\0\0\0\1' + g[1:].lstrip(b'\0')[1:] for g in b.split(b'\0\0\0\1\x09')[1:]]


def main():
    arg = sys.argv[1:]
    if '-h' in arg:
        print('UxPlay tiruan' if os.environ.get('UXPLAY_LAMA') else '-vrtp pl  Use rtph26[4,5]pay to send decoded video elsewhere')
        return
    catat('jalan', argumen=arg)
    print('Initialized server socket(s)', flush=True)
    if '-vrtp' not in arg:
        signal.pause()
    import gi
    gi.require_version('Gst', '1.0')
    from gi.repository import Gst
    Gst.init(None)
    n, klip = 0, {}
    isi = zlib.decompress(KLIP)
    for nama in ('mendatar', 'tegak'):
        m = int.from_bytes(isi[n:n + 4], 'little')
        klip[nama] = potong(isi[n + 4:n + 4 + m])
        n += 4 + m

    def rangkai():
        p = Gst.parse_launch('appsrc name=masuk caps=video/x-h264,stream-format=byte-stream,alignment=au is-live=true '
                             'format=time ! queue ! h264parse ! rtph264pay ' + arg[arg.index('-vrtp') + 1])
        p.set_state(Gst.State.PAUSED)
        return p

    pipa, mulai = rangkai(), time.monotonic()

    def kirim(bentuk):
        for i, g in enumerate(klip[bentuk]):
            b = Gst.Buffer.new_wrapped(g)
            b.pts = int((time.monotonic() - mulai) * 1e9)
            pipa.get_by_name('masuk').emit('push-buffer', b)
            time.sleep(1 / 60)
        catat('terkirim', bentuk=bentuk, jumlah=len(klip[bentuk]))

    dibaca = os.path.join(folder, 'perintah')
    open(dibaca, 'a').close()
    with open(dibaca, encoding='utf-8') as f:
        f.seek(0, os.SEEK_END)
        catat('siap')
        while True:
            kata = f.readline().split()
            if not kata:
                time.sleep(0.02)
            elif kata[0] == 'mulai':
                print('connection request from iPad Uji (iPad13,4) with deviceID = 00:11', flush=True)
                print('Begin streaming to GStreamer video pipeline', flush=True)
                pipa.set_state(Gst.State.PLAYING)
                mulai = time.monotonic()
                kirim(kata[1])
            elif kata[0] == 'putar':
                kirim(kata[1])
            elif kata[0] == 'henti':
                pipa.set_state(Gst.State.NULL)
                print('Connection closed for socket 9', flush=True)
                pipa = rangkai()
                catat('henti')


main()
