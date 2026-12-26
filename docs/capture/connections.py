#!/usr/bin/env python3
"""Draws docs/media/connections-{light,dark}.svg: which device connects how. SPDX-License-Identifier: MIT"""
import os

LINES = [  # x1, x2, y, text, by, dashed
    (400, 206, 96, 'screen', 'Wi-Fi', False), (206, 400, 146, 'touch, Pencil, keys', 'Wi-Fi', False),
    (206, 400, 196, 'iPad screen', 'AirPlay', False), (400, 206, 246, 'mouse, keyboard', 'Bluetooth', True),
    (838, 640, 86, 'phone screen', 'USB or Wi-Fi', False), (640, 838, 136, 'mouse, keyboard', 'USB or Wi-Fi', False),
    (800, 640, 216, 'desktop', 'USB-C', False), (640, 800, 266, 'mouse, keyboard', 'USB-C', False)]


def svg(ink, soft, screen, link):
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 340" font-family="-apple-system,Segoe UI,Ubuntu,Helvetica,Arial,sans-serif" font-size="14">',
           '<title>How each device connects to the computer</title>',
           f'<g fill="{screen}" stroke="{ink}" stroke-width="2">',
           '<rect x="36" y="64" width="158" height="212" rx="14"/><rect x="46" y="76" width="138" height="188" rx="4" stroke-width="1"/>',
           '<rect x="414" y="78" width="212" height="142" rx="9"/><path d="M394 220h252v8a10 10 0 0 1-10 10H404a10 10 0 0 1-10-10z"/>',
           '<rect x="852" y="52" width="66" height="128" rx="11"/><path d="M877 62h16" stroke-linecap="round"/>',
           '<rect x="814" y="208" width="142" height="66" rx="5"/><rect x="858" y="222" width="38" height="38" rx="3"/>'
           '<path d="M867 222v38M877 222v38M887 222v38" stroke-width="1"/><rect x="822" y="222" width="12" height="12" stroke-width="1"/><rect x="822" y="248" width="12" height="12" stroke-width="1"/></g>',
           f'<g fill="{ink}" font-weight="600" text-anchor="middle"><text x="115" y="304">iPad</text><text x="520" y="268">Ubuntu or Windows</text>',
           '<text x="885" y="200">Android phone</text><text x="885" y="298">Jetson</text></g>']
    for x1, x2, y, what, by, dashed in LINES:
        d = 1 if x2 > x1 else -1
        out.append(f'<g class="line"><path d="M{x1} {y}H{x2 - d * 8}" stroke="{link}" stroke-width="2"{" stroke-dasharray=\'5 5\'" if dashed else ""}/>'
                   f'<path d="M{x2} {y}l{-d * 10} -5v10z" fill="{link}"/>'
                   f'<text x="{(x1 + x2) / 2:g}" y="{y - 8}" text-anchor="middle" fill="{ink}">{what}</text>'
                   f'<text x="{(x1 + x2) / 2:g}" y="{y + 17}" text-anchor="middle" font-size="12" fill="{soft}">{by}</text></g>')
    return '\n'.join(out + ['</svg>', ''])


media = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'media')
for name, colours in {'light': ('#1f2a30', '#5a6870', '#ffffff', '#2f7d78'), 'dark': ('#e4eaec', '#9fadb3', '#161c20', '#6cc3bb')}.items():
    open(os.path.join(media, f'connections-{name}.svg'), 'w').write(svg(*colours))
