#!/usr/bin/env python3
"""Draws docs/media/connections-{light,dark}.svg: which device connects how. SPDX-License-Identifier: MIT

Every connection is a pair of lines: the picture in one direction, touch, mouse, and keys in the
other. Nothing crosses, and each line stops short of the devices. The two fonts are inside the
drawing, so it looks the same everywhere: Poppins and Inter, SIL Open Font License (fonts/)."""
import base64
import math
import os

here = os.path.dirname(os.path.abspath(__file__))

# name, way of connecting, where the words stand, path of the picture, path of the input
LINKS = [
    ('iPad as a monitor', 'Wi-Fi, hotspot, Tailscale', (375, 88, 'middle'), 'M474 122H276', 'M276 136H474'),
    ('iPad in a window', 'AirPlay and Bluetooth', (375, 170, 'middle'), 'M276 204H474', 'M474 218H276'),
    ('Phone in a window', 'USB cable or Wi-Fi', (887, 124, 'middle'), 'M1040 160H734', 'M734 174H1040'),
    ('Jetson in a window', 'One USB-C cable', (636, 326, 'start'), 'M597 398V256', 'M611 256V398'),
    ('Jetson on the iPad', 'Wi-Fi, hotspot, Tailscale', (338, 412, 'middle'), 'M512 462H170Q145 462 145 437V260', 'M159 260V434Q159 448 173 448H512'),
]


def tip(path):
    """The last point of a path, and the direction it arrives in."""
    x = y = 0.0
    way = 0
    number = ''
    steps, kind = [], None
    for c in path + ' ':
        if c.isalpha() or c == ' ':
            if number:
                steps.append((kind, float(number)))
                number = ''
            if c != ' ':
                kind = c
        else:
            number += c
    k = 0
    while k < len(steps):
        kind, v = steps[k]
        if kind == 'H':
            way, x, k = (0 if v > x else 180), v, k + 1
        elif kind == 'V':
            way, y, k = (90 if v > y else 270), v, k + 1
        else:
            points = 2 if kind == 'M' else 4
            x, y, k = steps[k + points - 2][1], steps[k + points - 1][1], k + points
    return x, y, way


def hills(x, y, w, h, tones):
    out = []
    for i, tone in enumerate(tones):
        top = y + h * (0.42 + 0.15 * i)
        points = []
        for k in range(25):
            p = k / 24 * 6.283
            points.append(f'{x + w * k / 24:.1f} {top - h * 0.085 * (math.sin(p * (0.9 + 0.35 * i) + i * 2.1) + 0.4 * math.sin(p * 2.3 + i)):.1f}')
        out.append(f'<path d="M{x} {y + h}L{" ".join(points)} {x + w} {y + h}z" fill="{tone}"/>')
    return ''.join(out)


def font(name, file, weight):
    with open(os.path.join(here, 'fonts', file + '.woff2'), 'rb') as f:
        return f'@font-face{{font-family:{name};font-weight:{weight};src:url(data:font/woff2;base64,{base64.b64encode(f.read()).decode()})}}'


def svg(ink, soft, body, edge, picture, touch):
    day, dusk = ('#9cc4bf', '#5a9a96', '#2a686a'), ('#8a567a', '#51386a', '#231f45')
    style = ''.join(f'.p{i}{{offset-path:path("{a}");animation-delay:-{i * .5}s}}.t{i}{{offset-path:path("{b}");animation-delay:-{i * .5 + 1.1}s}}' for i, (_, _, _, a, b) in enumerate(LINKS))
    out = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1180 560" font-family="Inter,-apple-system,Segoe UI,Ubuntu,Helvetica,Arial,sans-serif" font-size="16">',
           f'<style>{font("Inter", "Inter", "100 900")}{font("Poppins", "Poppins-SemiBold", 600)}.name{{font-family:Poppins,Inter,sans-serif;font-weight:600}}</style>',
           '<title>How each device connects</title>',
           f'<style>.dot{{opacity:0;animation:go 2.6s ease-in-out infinite}}{style}.fan{{animation:turn 3s linear infinite;transform-origin:616px 453px}}'
           '@keyframes go{0%{offset-distance:0%;opacity:0}14%,86%{opacity:1}100%{offset-distance:100%;opacity:0}}@keyframes turn{to{transform:rotate(360deg)}}'
           '@media (prefers-reduced-motion:reduce){.dot,.fan{animation:none}}</style>',
           '<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#bfdcda"/><stop offset=".7" stop-color="#f6e8cf"/></linearGradient>'
           '<linearGradient id="dusk" x2="0" y2="1"><stop stop-color="#34365e"/><stop offset=".7" stop-color="#e2a085"/></linearGradient>'
           '<clipPath id="pad"><rect x="52" y="98" width="200" height="136" rx="6"/></clipPath><clipPath id="pc"><rect x="495" y="80" width="218" height="137" rx="4"/></clipPath></defs>']

    # iPad, with a word on its screen
    out += [f'<rect x="40" y="86" width="224" height="160" rx="17" fill="{body}" stroke="{edge}" stroke-width="1.5"/>',
            '<g clip-path="url(#pad)"><rect x="52" y="98" width="200" height="136" fill="url(#sky)"/>', hills(52, 98, 200, 136, day), '</g>',
            '<rect x="82" y="118" width="140" height="84" rx="4" fill="#fff"/>',
            '<path d="M103 176v-38m0 25c5-9 17-10 17 2v11m10-10h16c0-15-18-14-17 0 1 13 14 11 17 6m9-35v38m10-38v38m21 0c-14 0-14-23 0-23s14 23 0 23" fill="none" stroke="#1c2733" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>',
            '<path d="M102 190c30-5 66-4 96-1" fill="none" stroke="#e0452f" stroke-width="3" stroke-linecap="round"/>']
    # Laptop, with the phone and the Jetson in windows
    out += [f'<rect x="486" y="70" width="236" height="156" rx="12" fill="{body}" stroke="{edge}" stroke-width="1.5"/>',
            '<g clip-path="url(#pc)"><rect x="495" y="80" width="218" height="137" fill="url(#sky)"/>', hills(495, 80, 218, 137, day), '</g>',
            '<rect x="511" y="98" width="118" height="92" rx="4" fill="#1b1d2b"/><rect x="511" y="106" width="118" height="84" fill="url(#dusk)"/>', hills(511, 106, 118, 84, dusk),
            '<rect x="524" y="118" width="66" height="44" rx="3" fill="#fff"/><path d="M531 127h26M531 135h40M531 143h32M531 151h20" stroke="#9fb0b8" stroke-width="2.4" stroke-linecap="round"/>',
            '<rect x="652" y="92" width="46" height="100" rx="4" fill="#12151f"/><path d="M660 106h20M660 120h26M660 132h18M660 156h22M660 168h16" stroke="#5f6b85" stroke-width="2.6" stroke-linecap="round"/><rect x="677" y="139" width="15" height="8" rx="4" fill="#aebcff"/>',
            f'<path d="M462 226h284v6a10 10 0 0 1-10 10H472a10 10 0 0 1-10-10z" fill="{body}" stroke="{edge}" stroke-width="1.5"/><path d="M574 226h60a7 7 0 0 1-7 6h-46a7 7 0 0 1-7-6z" fill="{edge}"/>']
    # Phone
    out += [f'<rect x="1052" y="74" width="80" height="164" rx="16" fill="{body}" stroke="{edge}" stroke-width="1.5"/><rect x="1058" y="80" width="68" height="152" rx="11" fill="#12151f"/>',
            '<circle cx="1092" cy="88" r="2.4" fill="#2c3142"/><path d="M1068 106h30M1068 126h40M1068 141h28M1068 176h34M1068 191h42M1068 206h24" stroke="#5f6b85" stroke-width="3" stroke-linecap="round"/><path d="M1068 158h22" stroke="#d5dcf5" stroke-width="3" stroke-linecap="round"/><rect x="1100" y="152" width="20" height="11" rx="5.5" fill="#aebcff"/><circle cx="1114.500" cy="157.500" r="4" fill="#27314f"/>']
    # Jetson: a board with ports, a heat sink, and a fan
    fins = ''.join(f'M{x} 424v58' for x in range(578, 656, 6))
    out += ['<rect x="524" y="412" width="164" height="94" rx="6" fill="#17463f" stroke="#0e2f2a" stroke-width="1.5"/>',
            '<g fill="#c3c9cc" stroke="#7f888c"><rect x="518" y="420" width="26" height="15" rx="2"/><rect x="518" y="441" width="26" height="15" rx="2"/><rect x="518" y="462" width="22" height="14" rx="2"/><rect x="518" y="483" width="15" height="9" rx="2"/></g>',
            f'<rect x="574" y="420" width="84" height="66" rx="4" fill="#23282b"/><path d="{fins}" stroke="#4a5257" stroke-width="2"/><rect x="594" y="431" width="44" height="44" rx="5" fill="#15181a"/>',
            '<g class="fan">' + ''.join(f'<path d="M616 453q4-15 13-13q-1 9-13 13z" fill="#4d565b" transform="rotate({k * 60} 616 453)"/>' for k in range(6)) + '<circle cx="616" cy="453" r="5" fill="#6a747a"/></g>',
            '<g fill="#d9dfe1"><circle cx="532" cy="501" r="2"/><circle cx="680" cy="420" r="2.500"/><circle cx="680" cy="498" r="2.500"/></g>']

    out.append(f'<g class="name" fill="{ink}" font-size="17.5" text-anchor="middle"><text x="152" y="64">iPad</text><text x="604" y="50">Ubuntu or Windows</text><text x="1092" y="54">Android phone</text><text x="606" y="536">Jetson</text></g>')
    for i, (what, how, (x, y, side), a, b) in enumerate(LINKS):
        for path, tone, dot in ((a, picture, f'p{i}'), (b, touch, f't{i}')):
            tx, ty, way = tip(path)
            out.append(f'<path d="{path}" fill="none" stroke="{tone}" stroke-width="2" stroke-opacity=".55"/><path d="M-9 -5.500L1 0L-9 5.500z" fill="{tone}" transform="translate({tx:g} {ty:g}) rotate({way})"/><circle class="dot {dot}" r="4.500" fill="{tone}"/>')
        out.append(f'<text x="{x}" y="{y}" text-anchor="{side}" fill="{ink}" class="name" font-size="16">{what}</text><text x="{x}" y="{y + 20}" text-anchor="{side}" fill="{soft}" font-size="15">{how}</text>')
    for y, tone, words in ((436, picture, 'Picture'), (466, touch, 'Touch, pencil, mouse, and keys')):
        out.append(f'<path d="M850 {y}h40" stroke="{tone}" stroke-width="3" stroke-linecap="round"/><text x="906" y="{y + 5}" fill="{soft}">{words}</text>')
    return '\n'.join(out + ['</svg>', ''])


media = os.path.join(here, '..', 'media')
for name, colours in {'light': ('#1b262b', '#56646b', '#23292c', '#3d464a', '#12907e', '#d8692b'), 'dark': ('#e9eef0', '#a4b1b7', '#2a3135', '#65727a', '#43d1ba', '#f59a63')}.items():
    with open(os.path.join(media, f'connections-{name}.svg'), 'w', encoding='utf-8') as f:
        f.write(svg(*colours))
