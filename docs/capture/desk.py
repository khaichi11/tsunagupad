"""The desk in the README animation: laptop, iPad with a pencil, phone, and Jetson, modelled here
and rendered with Blender. Their screens are the captures that capture.mjs made.

    node docs/capture/capture.mjs plan                 # which capture is on which screen, per frame
    blender -b -P docs/capture/desk.py -- 1-420        # frames to render, or single ones: 60,200
    QUALITY=preview blender -b -P docs/capture/desk.py -- 60
    blender -b -P docs/capture/desk.py -- save         # docs/capture/desk.blend, to open and look around

Everything is built from simple shapes; there are no downloaded models or textures.
SPDX-License-Identifier: MIT
"""
import json
import math
import os
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

FILM = Path(__file__).resolve().parents[2] / "build" / "capture" / "film"
PLAN = json.loads((FILM / "plan.json").read_text())
PREVIEW = os.environ.get("QUALITY") == "preview"
W, H = PLAN["size"]

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.world = bpy.data.worlds.new("world")
sc.world.use_nodes = True


# ---------- materials ----------
def material(name, color, rough=0.5, metal=0.0, coat=0.0, spec=0.5):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*color, 1)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    p.inputs["Coat Weight"].default_value = coat
    p.inputs["Coat Roughness"].default_value = 0.05
    p.inputs["Specular IOR Level"].default_value = spec
    return m


def screen(name, folder, strength=1.0):
    """A lit panel under glass that shows one picture of a folder per frame."""
    m = material(name, (0, 0, 0), 0.22, spec=0.25)
    n, l = m.node_tree.nodes, m.node_tree.links
    t = n.new("ShaderNodeTexImage")
    t.image = bpy.data.images.load(str(FILM / folder / "0001.jpg"))
    t.image.source = "SEQUENCE"
    t.image_user.frame_duration = PLAN["frames"]
    t.image_user.frame_start = 1
    t.image_user.use_auto_refresh = True
    t.interpolation = "Cubic"
    p = n["Principled BSDF"]
    l.new(t.outputs["Color"], p.inputs["Emission Color"])
    p.inputs["Emission Strength"].default_value = strength
    return m


ALU = material("aluminium", (0.62, 0.63, 0.65), 0.32, 1.0)
GREY = material("dark aluminium", (0.115, 0.12, 0.13), 0.38, 1.0)
KEYS = material("keys", (0.012, 0.013, 0.015), 0.55)
WELL = material("key well", (0.03, 0.031, 0.034), 0.6)
GLASS = material("black glass", (0.004, 0.004, 0.005), 0.12, coat=0.4)
BEZEL = material("matte bezel", (0.006, 0.006, 0.007), 0.62, spec=0.3)       # a glossy one mirrors the corner of the keyboard as a loose patch
WHITE = material("white plastic", (0.86, 0.86, 0.85), 0.28, coat=0.3)
RUBBER = material("cable", (0.72, 0.72, 0.71), 0.5)
PLUG = material("plug", (0.55, 0.56, 0.58), 0.3, 1.0)
PCB = material("board", (0.012, 0.045, 0.04), 0.45, coat=0.25)
FIN = material("heat sink", (0.16, 0.165, 0.175), 0.42, 1.0)
FAN = material("fan", (0.012, 0.012, 0.013), 0.45)
PORT = material("port", (0.6, 0.61, 0.62), 0.28, 1.0)
HOLE = material("port inside", (0.01, 0.01, 0.012), 0.6)
CLAY = material("cup", (0.80, 0.36, 0.22), 0.55, coat=0.15)
COFFEE = material("coffee", (0.05, 0.018, 0.008), 0.08)
MAT = material("mat", (0.075, 0.115, 0.118), 0.92, spec=0.2)


def desk_material():
    """Oak: boards of 13 cm, each with its own grain, tone, and fine pores."""
    m = material("desk", (0.6, 0.6, 0.6), 0.42, coat=0.12)
    n, l = m.node_tree.nodes, m.node_tree.links
    p, c = n["Principled BSDF"], n.new("ShaderNodeTexCoord")

    def node(kind, **values):
        x = n.new("ShaderNode" + kind)
        for k, v in values.items():
            x.inputs[k.replace("_", " ")].default_value = v
        return x

    def math2(op, a, b):
        x = n.new("ShaderNodeMath")
        x.operation = op
        for i, v in enumerate((a, b)):
            if isinstance(v, (int, float)):
                x.inputs[i].default_value = v
            else:
                l.new(v, x.inputs[i])
        return x.outputs[0]

    boards = node("TexBrick", Color1=(0, 0, 0, 1), Color2=(1, 1, 1, 1), Mortar=(0.5, 0.5, 0.5, 1), Scale=1.0, Mortar_Size=0.0009, Mortar_Smooth=0.4, Brick_Width=1.7, Row_Height=0.13)
    boards.offset = 0.37
    l.new(c.outputs["Object"], boards.inputs["Vector"])
    tone = n.new("ShaderNodeSeparateColor")
    l.new(boards.outputs["Color"], tone.inputs[0])
    shift = n.new("ShaderNodeCombineXYZ")          # another piece of the tree for every board
    l.new(math2("MULTIPLY", tone.outputs[0], 37.0), shift.inputs[0])
    l.new(math2("MULTIPLY", tone.outputs[0], 11.0), shift.inputs[2])
    move = n.new("ShaderNodeVectorMath")
    l.new(c.outputs["Object"], move.inputs[0])
    l.new(shift.outputs[0], move.inputs[1])

    def stretched(x, y, kind, **values):
        g = node("Mapping", Scale=(x, y, 1))
        l.new(move.outputs[0], g.inputs["Vector"])
        w = node(kind, **values)
        l.new(g.outputs[0], w.inputs["Vector"])
        return w

    rings = stretched(0.55, 7.0, "TexWave", Scale=2.1, Distortion=7.5, Detail=4.0, Detail_Scale=1.2)
    rings.bands_direction = "Y"
    fibre = stretched(3.0, 150.0, "TexNoise", Scale=3.0, Detail=8.0, Roughness=0.62)
    cloud = stretched(1.2, 5.0, "TexNoise", Scale=1.6, Detail=3.0)
    mixed = math2("ADD", math2("ADD", math2("MULTIPLY", rings.outputs["Fac"], 0.09), math2("MULTIPLY", fibre.outputs["Fac"], 0.40)),
                  math2("ADD", math2("MULTIPLY", cloud.outputs["Fac"], 0.34), math2("MULTIPLY", tone.outputs[0], 0.17)))
    ramp = n.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position, ramp.color_ramp.elements[1].position = 0.30, 0.72
    ramp.color_ramp.elements[0].color, ramp.color_ramp.elements[1].color = (0.360, 0.225, 0.125, 1), (0.640, 0.460, 0.300, 1)
    l.new(mixed, ramp.inputs["Fac"])
    seam = n.new("ShaderNodeMix")
    seam.data_type = "RGBA"
    l.new(boards.outputs["Fac"], seam.inputs[0])
    l.new(ramp.outputs["Color"], seam.inputs[6])
    seam.inputs[7].default_value = (0.10, 0.055, 0.028, 1)
    l.new(seam.outputs[2], p.inputs["Base Color"])
    l.new(math2("ADD", math2("MULTIPLY", fibre.outputs["Fac"], 0.25), 0.30), p.inputs["Roughness"])
    bump = node("Bump", Strength=0.12, Distance=0.0006)
    l.new(math2("SUBTRACT", fibre.outputs["Fac"], math2("MULTIPLY", boards.outputs["Fac"], 1.5)), bump.inputs["Height"])
    l.new(bump.outputs["Normal"], p.inputs["Normal"])
    return m


# ---------- shapes ----------
def group(name, at=(0, 0, 0), turn=(0, 0, 0), parent=None):
    o = bpy.data.objects.new(name, None)
    sc.collection.objects.link(o)
    o.location, o.rotation_euler, o.parent = at, [math.radians(a) for a in turn], parent
    return o


def mesh(name, bm, mat, parent=None, at=(0, 0, 0), smooth=True, bevel=0.0):
    d = bpy.data.meshes.new(name)
    bm.to_mesh(d)
    bm.free()
    o = bpy.data.objects.new(name, d)
    sc.collection.objects.link(o)
    d.materials.append(mat)
    o.parent, o.location = parent, at
    if smooth:
        for f in d.polygons:
            f.use_smooth = True
    if bevel:
        b = o.modifiers.new("bevel", "BEVEL")
        b.width, b.segments, b.limit_method, b.angle_limit = bevel, 3, "ANGLE", math.radians(40)
        b.harden_normals = True
    return o


def slab(name, w, d, h, r, mat, parent=None, at=(0, 0, 0), bevel=0.0):
    """A plate with round corners; at is the middle of its bottom."""
    bm = bmesh.new()
    pts = []
    for cx, cy, a0 in ((w / 2 - r, d / 2 - r, 0), (-w / 2 + r, d / 2 - r, 90), (-w / 2 + r, -d / 2 + r, 180), (w / 2 - r, -d / 2 + r, 270)):
        for k in range(9):
            a = math.radians(a0 + k * 90 / 8)
            pts.append(bm.verts.new((cx + r * math.cos(a), cy + r * math.sin(a), 0)))
    f = bm.faces.new(pts)
    top = bmesh.ops.extrude_face_region(bm, geom=[f])
    bmesh.ops.translate(bm, verts=[v for v in top["geom"] if isinstance(v, bmesh.types.BMVert)], vec=(0, 0, h))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh(name, bm, mat, parent, at, bevel=min(bevel, h / 2.2))


def panel(name, w, d, r, mat, parent, at):
    """A flat screen with round corners and the picture over all of it."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("uv")
    pts = []
    for cx, cy, a0 in ((w / 2 - r, d / 2 - r, 0), (-w / 2 + r, d / 2 - r, 90), (-w / 2 + r, -d / 2 + r, 180), (w / 2 - r, -d / 2 + r, 270)):
        for k in range(9):
            a = math.radians(a0 + k * 90 / 8)
            pts.append(bm.verts.new((cx + r * math.cos(a), cy + r * math.sin(a), 0)))
    f = bm.faces.new(pts)
    for loop in f.loops:
        loop[uv].uv = (loop.vert.co.x / w + 0.5, loop.vert.co.y / d + 0.5)
    return mesh(name, bm, mat, parent, at, smooth=False)


def turned(name, profile, mat, parent=None, at=(0, 0, 0), steps=64):
    """A round body from (radius, height) pairs."""
    bm = bmesh.new()
    rings = [[bm.verts.new((r * math.cos(2 * math.pi * k / steps), r * math.sin(2 * math.pi * k / steps), z)) for k in range(steps)] for r, z in profile]
    for a, b in zip(rings, rings[1:]):
        for k in range(steps):
            bm.faces.new((a[k], a[(k + 1) % steps], b[(k + 1) % steps], b[k]))
    for ring, flip in ((rings[0], True), (rings[-1], False)):
        bm.faces.new(ring[::-1] if flip else ring)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh(name, bm, mat, parent, at, bevel=0.0004)


def tube(name, points, radius, mat, parent=None):
    c = bpy.data.curves.new(name, "CURVE")
    c.dimensions, c.bevel_depth, c.bevel_resolution, c.resolution_u = "3D", radius, 5, 24
    s = c.splines.new("BEZIER")
    s.bezier_points.add(len(points) - 1)
    for b, (co, left, right) in zip(s.bezier_points, points):
        b.co, b.handle_left, b.handle_right = co, left, right
        b.handle_left_type = b.handle_right_type = "FREE"
    c.materials.append(mat)
    o = bpy.data.objects.new(name, c)
    sc.collection.objects.link(o)
    o.parent = parent
    return o, s


# ---------- the desk ----------
bm = bmesh.new()
bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=4)
mesh("desk", bm, desk_material(), smooth=False)
slab("mat", 1.08, 0.87, 0.003, 0.02, MAT, at=(0.11, -0.125, 0), bevel=0.001)
TOP = 0.003

# Laptop: 16 inch, 16:10
laptop = group("laptop", (0, 0.03, TOP))
slab("base", 0.352, 0.240, 0.0135, 0.012, GREY, laptop, (0, 0, 0.002), 0.0016)
slab("well", 0.300, 0.108, 0.0004, 0.004, WELL, laptop, (0, 0.040, 0.0155))
FONT = next((bpy.data.fonts.load(f) for f in ("/usr/share/fonts/opentype/inter/Inter-Medium.otf", "/usr/share/fonts/truetype/adwaita/AdwaitaSans-Regular.ttf") if os.path.exists(f)), None)
LETTER = material("letters", (0.55, 0.56, 0.57), 0.6)


def write(text, height, mat, parent, at):
    if not text:
        return
    d = bpy.data.curves.new("text", "FONT")
    d.body, d.size, d.align_x, d.align_y = text, height, "CENTER", "CENTER"
    if FONT:
        d.font = FONT
    d.materials.append(mat)
    o = bpy.data.objects.new("text", d)
    sc.collection.objects.link(o)
    o.parent, o.location = parent, at


LEGENDS = [["esc", *(f"F{k}" for k in range(1, 13)), "del"], [*"`1234567890-=", "back"], ["tab", *"QWERTYUIOP[]"], ["caps", *"ASDFGHJKL;", "enter"],
           ["shift", *"ZXCVBNM,.", "shift"], ["fn", "ctrl", "alt", "", "alt", "ctrl", "\u2190", "\u2192"]]
rows = [(0.0088, 14, 0.0), (0.0152, 14, 0.0), (0.0152, 13, 0.004), (0.0152, 12, 0.007), (0.0152, 11, 0.011), (0.0152, 0, 0)]
y = 0.0885
for depth, n, inset in rows:
    y -= depth / 2
    if n:
        w = (0.294 - 2 * inset) / n
        cells = [(-0.147 + inset + (k + 0.5) * w, w - 0.0024) for k in range(n)]
        if inset:      # wider keys at both ends fill the row
            cells = [(-0.147 + (inset + w) / 2, inset + w - 0.0024)] + cells[1:-1] + [(0.147 - (inset + w) / 2, inset + w - 0.0024)]
    else:
        cells = [(-0.135, 0.0215), (-0.111, 0.0215), (-0.087, 0.0215), (-0.019, 0.110), (0.052, 0.0265), (0.080, 0.0245), (0.106, 0.0235), (0.1335, 0.0265)]
    for (x, w), label in zip(cells, LEGENDS.pop(0)):
        slab("key", w, depth - 0.0024, 0.0012, 0.0016, KEYS, laptop, (x, y, 0.0156), 0.0004)
        write(label, 0.0043 if len(label) == 1 and depth > 0.01 else 0.0021, LETTER, laptop, (x, y, 0.01686))
    y -= depth / 2 + 0.0008
slab("trackpad", 0.118, 0.072, 0.0003, 0.004, material("trackpad", (0.125, 0.13, 0.14), 0.44, 1.0), laptop, (0, -0.066, 0.0155), 0.00012)
hinge = group("hinge", (0, 0.116, 0.0125), (-17, 0, 0), laptop)
turned("hinge bar", [(0.0045, -0.14), (0.0045, 0.14)], KEYS, hinge, (0, 0.0005, 0.001)).rotation_euler = (0, math.pi / 2, 0)
lid = group("lid", (0, 0, 0.004), (90, 0, 0), hinge)       # its plane is x, y; the screen looks to +z
slab("lid body", 0.352, 0.232, 0.0052, 0.011, GREY, lid, (0, 0.116, -0.0052), 0.0012)
slab("lid front", 0.347, 0.227, 0.0005, 0.009, BEZEL, lid, (0, 0.116, 0.0))
SCREEN_W, SCREEN_H = 0.334, 0.334 / 1.6
turned("webcam", [(0.0013, 0), (0.0013, 0.0001)], HOLE, lid, (0, 0.2262, 0.0006))
for side in (-1, 1):
    for k in range(26):
        slab("speaker slot", 0.0085, 0.0011, 0.0002, 0.0005, HOLE, laptop, (side * 0.1625, -0.004 + k * 0.0036, 0.01545))
for side in (-1, 1):
    for yy in (0.075, 0.091, 0.0555):
        slab("laptop port", 0.0004, 0.0094 if yy > 0.06 else 0.0140, 0.0034 if yy > 0.06 else 0.0052, 0.0001, HOLE, laptop, (side * 0.17595, yy, 0.0068 if yy > 0.06 else 0.0059))
panel("laptop screen", SCREEN_W, SCREEN_H, 0.003, screen("laptop picture", "pc"), lid, (0, 0.1185, 0.0007))

def stand(device, hold, foot, deep, thick, plate, hooks, neck):
    """An aluminium stand: a foot, a neck, a plate behind the device, and two hooks that carry it."""
    (fw, fd, fy), (pw, ph, py) = foot, plate
    slab("stand foot", fw, fd, 0.004, 0.013, ALU, device, (0, fy, 0), 0.0012)
    slab("stand plate", pw, ph, 0.003, 0.008, ALU, hold, (0, py, deep - 0.0034), 0.0010)
    (ny, nh, lean_back) = neck
    slab("stand neck", pw * 0.62, 0.0036, nh, 0.0012, ALU, device, (0, ny, 0.003), 0.0008).rotation_euler = (math.radians(lean_back), 0, 0)
    for x in (-hooks, hooks):
        slab("hook arm", 0.011, py - ph / 2 + 0.0105, 0.003, 0.0010, ALU, hold, (x, (py - ph / 2 + 0.0035) / 2, deep - 0.0034), 0.0008)
        slab("hook", 0.011, 0.003, thick + 0.0070, 0.0010, ALU, hold, (x, -0.0020, deep - 0.0034), 0.0008)
        slab("hook lip", 0.011, 0.0074, 0.0026, 0.0012, ALU, hold, (x, 0.0002, deep + thick + 0.0010), 0.0008)


# iPad: 11 inch, on a stand
TILT = 27
ipad = group("ipad", (0.465, -0.070, TOP), (0, 0, -10))
rest = group("rest", (0, -0.082, 0.029), (TILT, 0, 0), ipad)
slab("ipad body", 0.2476, 0.1785, 0.0056, 0.016, ALU, rest, (0, 0.0893, 0), 0.0016)
slab("ipad glass", 0.2446, 0.1755, 0.0004, 0.0148, GLASS, rest, (0, 0.0893, 0.0056))
PAD_W, PAD_H = 0.2286, 0.2286 * 820 / 1180
panel("ipad screen", PAD_W, PAD_H, 0.006, screen("ipad picture", "ipad"), rest, (0, 0.0893, 0.0062))
stand(ipad, rest, (0.150, 0.150, -0.030), 0.0, 0.0056, (0.120, 0.110, 0.080), 0.046, (0.020, 0.066, 26))
turned("ipad camera", [(0.0012, 0), (0.0012, 0.0001)], HOLE, rest, (0, 0.0893 + PAD_H / 2 + 0.0045, 0.0061))

# A pencil; its tip is the origin
pencil = group("pencil", (0, 0, 0), parent=rest)
lean = group("lean", (0, 0, 0), (0, 0, 0), pencil)
turned("pencil body", [(0.0004, 0), (0.0011, 0.0022), (0.0041, 0.0195), (0.00445, 0.0225), (0.00445, 0.160), (0.0042, 0.1645), (0.0030, 0.1665)], WHITE, lean)
turned("pencil ring", [(0.00452, 0.0222), (0.00452, 0.0228)], PLUG, lean)

# Phone on a small stand, left of the laptop
phone = group("phone", (-0.292, -0.030, TOP), (0, 0, 16))
hold = group("hold", (0, 0, 0.046), (62, 0, 0), phone)
slab("phone body", 0.0722, 0.1545, 0.0078, 0.0115, GREY, hold, (0, 0.0772, -0.0078), 0.0018)
slab("phone glass", 0.0702, 0.1525, 0.0004, 0.0105, GLASS, hold, (0, 0.0772, 0))
PH_W = 0.0664
panel("phone screen", PH_W, PH_W * 1600 / 720, 0.0085, screen("phone picture", "phone"), hold, (0, 0.0772, 0.0006))
turned("camera", [(0.0016, 0), (0.0016, 0.0001)], GLASS, hold, (0, 0.0772 + PH_W * 1600 / 720 / 2 - 0.0055, 0.0007))
stand(phone, hold, (0.074, 0.088, 0.022), -0.0078, 0.0078, (0.054, 0.072, 0.052), 0.0205, (0.056, 0.0825, 14))

# Jetson: carrier board, heat sink with a fan, ports
jetson = group("jetson", (0.292, 0.232, TOP), (0, 0, -8))
slab("board", 0.100, 0.079, 0.0016, 0.003, PCB, jetson, (0, 0, 0.011), 0.0003)
for x in (-0.045, 0.045):
    for yy in (-0.0345, 0.0345):
        turned("leg", [(0.0026, 0), (0.0026, 0.011)], PORT, jetson, (x, yy, 0))
        turned("screw", [(0.0030, 0), (0.0028, 0.0014)], PORT, jetson, (x, yy, 0.0126))
slab("module", 0.070, 0.046, 0.0035, 0.001, HOLE, jetson, (0.004, 0.010, 0.0126))
slab("sink base", 0.066, 0.052, 0.004, 0.002, FIN, jetson, (0.004, 0.011, 0.0160), 0.0004)
for k in range(17):
    slab("fin", 0.0013, 0.052, 0.0125, 0.0003, FIN, jetson, (0.004 - 0.032 + k * 0.004, 0.011, 0.0200))
slab("fan frame", 0.044, 0.044, 0.0080, 0.004, FAN, jetson, (0.004, 0.011, 0.0255), 0.0006)
turned("fan well", [(0.0195, 0), (0.0195, 0.0002)], HOLE, jetson, (0.004, 0.011, 0.0336))
rotor = group("rotor", (0.004, 0.011, 0.0334), parent=jetson)
turned("hub", [(0.0075, 0), (0.0075, 0.0018), (0.0068, 0.0022)], FAN, rotor)
for k in range(9):
    b = slab("blade", 0.0115, 0.0062, 0.0006, 0.0018, material("blade", (0.05, 0.05, 0.055), 0.4), group("arm", (0, 0, 0.0008), (0, 0, k * 40), rotor), (0.0130, 0, 0))
    b.rotation_euler = (math.radians(26), 0, 0)
for k, (w, h) in enumerate(((0.0135, 0.0155), (0.0135, 0.0155), (0.016, 0.0135), (0.0165, 0.0055))):      # USB, USB, Ethernet, DisplayPort
    x = -0.037 + (0, 0.0165, 0.0345, 0.054)[k]
    slab("port", w, 0.016, h, 0.0006, PORT, jetson, (x, -0.0315, 0.0126), 0.0003)
    for z in ((0.0022, 0.0092) if k < 2 else (0.0022,)):
        slab("slot", w - 0.003, 0.0008, h - 0.0042 if k > 1 else 0.0044, 0.0003, HOLE, jetson, (x, -0.0399, 0.0126 + z))
slab("usb-c port", 0.0092, 0.0092, 0.0032, 0.0010, PORT, jetson, (0.0375, -0.0355, 0.0126), 0.0003)
slab("power jack", 0.0095, 0.0130, 0.0110, 0.0008, HOLE, jetson, (-0.0300, 0.0335, 0.0126), 0.0004)
for k in range(12):
    slab("chip", 0.0028 + 0.0012 * (k % 3), 0.0020, 0.0009, 0.0002, HOLE, jetson, (-0.044 + 0.0072 * k, 0.0372 - 0.0035 * (k % 2), 0.0126))


# ---------- cables ----------
def sweep(name, path, radii, mat):
    """A round tube along a path. Every point knows its distance from the start, in metres."""
    bm = bmesh.new()
    far = bm.verts.layers.float.new("along")
    across, gone, rings = None, 0.0, []
    for i, p in enumerate(path):
        ahead = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        across = ahead.orthogonal().normalized() if across is None else (across - ahead * across.dot(ahead)).normalized()
        other = ahead.cross(across)
        gone += (p - path[i - 1]).length if i else 0
        ring = []
        for k in range(20):
            a = 2 * math.pi * k / 20
            v = bm.verts.new(p + (across * math.cos(a) + other * math.sin(a)) * radii[i])
            v[far] = gone
            ring.append(v)
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for k in range(20):
            bm.faces.new((a[k], a[(k + 1) % 20], b[(k + 1) % 20], b[k]))
    mesh(name, bm, mat)
    return gone


def plugged(device, at, out, up, look, front=0.0186):
    """A plug pushed into a port all the way: at is the middle of the port's mouth, out points away
    from the device. Returns where its cable leaves it, and in which direction."""
    m = device.matrix_world
    turn = m.to_3x3()
    at, x, z = m @ Vector(at), (turn @ Vector(out)).normalized(), (turn @ Vector(up)).normalized()
    y = z.cross(x)
    g = bpy.data.objects.new("plug", None)
    sc.collection.objects.link(g)
    g.matrix_world = Matrix.Translation(at) @ Matrix((x, y, z)).transposed().to_4x4()
    upright = Matrix(((0, 0, 1), (1, 0, 0), (0, 1, 0))).to_euler()       # a slab grows along z, a plug along x
    if look is WHITE:
        slab("shell", 0.0083, 0.0025, 0.0070, 0.0012, PLUG, g, (-0.0062, 0, 0)).rotation_euler = upright
        slab("grip", 0.0112, 0.0062, front, 0.0029, WHITE, g, (0.0003, 0, 0), 0.0009).rotation_euler = upright
    else:
        slab("grip", 0.0098, 0.0098, front, 0.0048, look, g, (0.0002, 0, 0), 0.0009).rotation_euler = upright
    neck = [at + x * (front - 0.0010 + 0.0125 * k / 12) for k in range(13)]
    sweep("strain relief", neck, [0.0030 - 0.0008 * k / 12 for k in range(13)], look)
    return at + x * (front - 0.0010), x


def cable(name, start, end, over, radius, mat):
    """From one plug to another. It leaves both of them straight, lies on the desk in between, and is
    as relaxed as a real one: its bends are eased out until only the wide ones are left."""
    (a, a_out), (b, b_out) = start, end
    firm = 0.0135                                                    # the part inside the plug and its strain relief
    rough = [a, a + a_out * firm, a + a_out * firm * 1.6, *(Vector((x, y, z + radius)) for x, y, z in over), b + b_out * firm * 1.6, b + b_out * firm, b]
    rough = np.array(rough)
    gone = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(rough, axis=0), axis=1))])
    n = int(gone[-1] / 0.00125)
    x = np.stack([np.interp(np.linspace(0, gone[-1], n), gone, rough[:, k]) for k in range(3)], axis=1)
    k = int(math.ceil(firm / 0.00125)) + 1
    for s in range(k):                                               # exactly on the axis of each plug
        x[s] = np.array(a + a_out * firm * s / (k - 1))
        x[-1 - s] = np.array(b + b_out * firm * s / (k - 1))
    low = np.where((np.abs(x[:, 0] - 0.11) < 0.54) & (x[:, 1] < 0.31), TOP, 0.0) + radius
    free = slice(k, n - k)
    for _ in range(60000 if n < 400 else 20000):
        d = x[:-4] - 4 * x[1:-3] + 6 * x[2:-2] - 4 * x[3:-1] + x[4:]
        x[free] -= 0.06 * d[k - 2:n - k - 2]
        x[free, 2] = np.maximum(x[free, 2] - 2e-6, low[free])        # its own weight, and the desk
    path = [Vector(p) for p in x]
    bends = [((q - p).cross(o - q).length * 2 / max(1e-12, (q - p).length * (o - q).length * (o - p).length)) for p, q, o in zip(path, path[4:], path[8:])]
    long = sweep(name, path, [radius] * len(path), mat)
    print(f"{name}: {long * 100:.1f} cm, tightest bend {1000 / max(bends):.0f} mm")
    return long


def lit(name):
    """A white cable that a short light can run through; its node "head" says how far it has come."""
    m = material(name, (0.72, 0.72, 0.71), 0.5)
    n, l = m.node_tree.nodes, m.node_tree.links
    far, head = n.new("ShaderNodeAttribute"), n.new("ShaderNodeValue")
    far.attribute_name, head.name, head.label = "along", "head", "head"
    head.outputs[0].default_value = -1

    def math2(op, a, b=0.0):
        x = n.new("ShaderNodeMath")
        x.operation = op
        for i, v in enumerate((a, b)):
            if isinstance(v, (int, float)):
                x.inputs[i].default_value = v
            else:
                l.new(v, x.inputs[i])
        return x.outputs[0]

    behind = math2("SUBTRACT", head.outputs[0], far.outputs["Fac"])
    front = n.new("ShaderNodeMapRange")
    front.interpolation_type = "SMOOTHSTEP"
    front.inputs["From Min"].default_value, front.inputs["From Max"].default_value = -0.004, 0.004
    l.new(behind, front.inputs["Value"])
    tail = math2("EXPONENT", math2("DIVIDE", math2("MAXIMUM", behind, 0.0), -0.022))
    p = n["Principled BSDF"]
    p.inputs["Emission Color"].default_value = (0.10, 0.95, 0.78, 1)
    l.new(math2("MULTIPLY", math2("MULTIPLY", front.outputs["Result"], tail), 7.0), p.inputs["Emission Strength"])
    return m, head


bpy.context.view_layer.update()
PORT_Z = 0.0085
PHONE_WIRE, PHONE_HEAD = lit("phone cable")
PHONE_LONG = cable("phone cable", plugged(hold, (0, -0.0001, -0.0039), (0, -1, 0), (0, 0, 1), WHITE), plugged(laptop, (-0.1760, 0.075, PORT_Z), (-1, 0, 0), (0, 0, 1), WHITE),
                   [(-0.2790, -0.0800, TOP), (-0.2420, -0.0900, TOP), (-0.2260, -0.0300, TOP), (-0.2300, 0.0450, TOP)], 0.0019, PHONE_WIRE)
JETSON_WIRE, JETSON_HEAD = lit("jetson cable")
JETSON_LONG = cable("jetson cable", plugged(jetson, (0.0375, -0.0401, 0.0142), (0, -1, 0), (0, 0, 1), WHITE), plugged(laptop, (0.1760, 0.075, PORT_Z), (1, 0, 0), (0, 0, 1), WHITE),
                    [(0.3180, 0.1100, TOP), (0.2800, 0.0760, TOP)], 0.0019, JETSON_WIRE)
BLACK = material("black rubber", (0.016, 0.016, 0.018), 0.5)
cable("power cable", plugged(jetson, (-0.0300, 0.0400, 0.0182), (0, 1, 0), (0, 0, 1), BLACK, 0.024), (Vector((2.4, 0.42, 0.002)), Vector((1, 0, 0))),
      [(0.278, 0.375, 0), (0.330, 0.420, 0), (0.430, 0.418, 0), (0.620, 0.375, 0), (0.900, 0.350, 0), (1.500, 0.300, 0)], 0.0017, BLACK)


# ---------- a cup, for company ----------
cup = group("cup", (-0.560, 0.400, 0), (0, 0, 20))
turned("cup body", [(0.030, 0), (0.0345, 0.004), (0.0395, 0.045), (0.0405, 0.084), (0.0385, 0.0845), (0.0372, 0.045), (0.033, 0.010)], CLAY, cup)
turned("coffee", [(0.0376, 0.0), (0.0376, 0.0004)], COFFEE, cup, (0, 0, 0.069))
tube("handle", [((0.0385, 0, 0.068), (0.030, 0, 0.068), (0.064, 0, 0.074)), ((0.0680, 0, 0.046), (0.0705, 0, 0.060), (0.0655, 0, 0.030)),
                ((0.0370, 0, 0.022), (0.052, 0, 0.016), (0.030, 0, 0.024))], 0.0048, CLAY, cup)


# ---------- a mouse and a plant ----------
def shell(s, a, w, d, h):
    """A point on the mouse: s from its top (0) to its edge (1), a around it."""
    c, k = math.cos(a), math.sin(a)
    out = Vector((math.copysign(abs(c) ** 0.72, c) * w / 2, math.copysign(abs(k) ** 0.72, k) * d / 2, 0)) * s
    out.z = h * (1 - s ** 3.2) ** 0.52 * (1 - 0.10 * out.y / (d / 2))
    return out


mouse = group("mouse", (0.246, -0.052, TOP + 0.0008))
MOUSE = (0.0600, 0.1080, 0.0270)
bm = bmesh.new()
top = bm.verts.new(shell(0, 0, *MOUSE))
rings = [[bm.verts.new(shell(math.sin(s / 28 * math.pi / 2), 2 * math.pi * k / 72, *MOUSE)) for k in range(72)] for s in range(1, 29)]
rings.append([bm.verts.new(v.co * 0.965 + Vector((0, 0, -0.0008))) for v in rings[-1]])
for k in range(72):
    bm.faces.new((top, rings[0][k], rings[0][(k + 1) % 72]))
    for a, b in zip(rings, rings[1:]):
        bm.faces.new((a[k], b[k], b[(k + 1) % 72], a[(k + 1) % 72]))
mesh("mouse body", bm, material("mouse", (0.80, 0.79, 0.77), 0.42, coat=0.1), mouse)
bm = bmesh.new()
edge = []
for s in range(40):                                # the gap between its two buttons
    at = shell(s / 39 * 0.985, math.pi / 2, *MOUSE)
    edge.append([bm.verts.new(at + Vector((x, 0, 0.00010))) for x in (-0.0004, 0.0004)])
for a, b in zip(edge, edge[1:]):
    bm.faces.new((a[0], a[1], b[1], b[0]))
mesh("button gap", bm, HOLE, mouse)
turned("wheel", [(0.0058, -0.0030), (0.0066, -0.0020), (0.0066, 0.0020), (0.0058, 0.0030)], WELL, mouse, (0, 0.0290, 0.0212)).rotation_euler = (0, math.pi / 2, 0)

LEAF = material("leaf", (0.05, 0.13, 0.055), 0.38, coat=0.1)
EDGE = material("leaf edge", (0.40, 0.44, 0.16), 0.45)
plant = group("plant", (0.735, 0.500, 0))
turned("pot", [(0.052, 0), (0.060, 0.006), (0.070, 0.105), (0.071, 0.110), (0.066, 0.110), (0.064, 0.098)], material("pot", (0.78, 0.76, 0.72), 0.7), plant)
turned("soil", [(0.0645, 0), (0.0645, 0.001)], material("soil", (0.03, 0.02, 0.014), 0.95), plant, (0, 0, 0.096))
for k in range(13):
    around, long, wide = k * 2.4, 0.19 + 0.13 * ((k * 7) % 5) / 4, 0.021 + 0.004 * (k % 3)
    out_, r0 = 0.10 + 0.05 * ((k * 3) % 4) / 3 + 0.004 * k, 0.010 + 0.0028 * k
    for part, mat, a0, a1 in (("leaf", LEAF, 0.0, 0.80), ("edge", EDGE, 0.80, 1.0)):
        for side in ((-1, 1) if part == "edge" else (0,)):
            bm = bmesh.new()
            strip = []
            for s in range(15):
                q = s / 14
                half = wide * (0.62 + 0.62 * q - 1.24 * q ** 4 + 0.001)
                lo, hi = (-a1, a1) if side == 0 else sorted((side * a0, side * a1))
                strip.append([bm.verts.new((half * x, r0 + long * out_ * 2.2 * q * q + 0.35 * half * x * x, 0.085 + long * q)) for x in [lo + (hi - lo) * j / 4 for j in range(5)]])
            for s0, s1 in zip(strip, strip[1:]):
                for j in range(4):
                    bm.faces.new((s0[j], s0[j + 1], s1[j + 1], s1[j]))
            o = mesh(part, bm, mat, plant)
            o.rotation_euler = (0, 0, around)


# ---------- light and camera ----------
def area(name, at, look, size, power, color, size_y=None):
    d = bpy.data.lights.new(name, "AREA")
    d.shape, d.size, d.size_y, d.energy, d.color = "RECTANGLE", size, size_y or size, power, color
    o = bpy.data.objects.new(name, d)
    sc.collection.objects.link(o)
    o.location = at
    o.rotation_euler = (Vector(look) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    return o


bg = sc.world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value, bg.inputs["Strength"].default_value = (0.80, 0.86, 0.90, 1), 0.33
bm = bmesh.new()
bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=4)
mesh("wall", bm, material("wall", (0.72, 0.66, 0.59), 0.9, spec=0.2), at=(0, 1.15, 0), smooth=False).rotation_euler = (math.pi / 2, 0, 0)
area("window", (-1.35, 0.75, 1.15), (0.05, 0.0, 0), 0.9, 15, (1.0, 0.92, 0.82), 1.2)
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
sc.collection.objects.link(sun)
sun.data.energy, sun.data.angle, sun.data.color = 3.4, math.radians(1.6), (1.0, 0.83, 0.62)
SUN = Vector((1.0, 0.30, -0.80)).normalized()
sun.rotation_euler = SUN.to_track_quat("-Z", "Y").to_euler()
# The window it shines through: only its shadow is ever seen
frame_at = Vector((0.10, 0.12, 0)) - SUN * 2.2
opening = group("opening", frame_at)
opening.rotation_euler = SUN.to_track_quat("-Z", "Y").to_euler()
for x, yy, w, d in ((0, 0.86, 4, 0.9), (0, -0.86, 4, 0.9), (1.35, 0, 1.5, 4), (-1.35, 0, 1.5, 4), (0.12, 0, 0.035, 4), (0, 0.02, 4, 0.03)):
    o = slab("window frame", w, d, 0.02, 0.001, WHITE, opening, (x, yy, 0))
    o.visible_camera = o.visible_glossy = o.visible_diffuse = False
area("sky", (0.5, 0.9, 1.6), (0.1, 0, 0), 1.6, 9, (0.80, 0.90, 1.0))
area("fill", (1.3, -1.0, 1.1), (0.1, 0, 0), 1.2, 3.5, (1.0, 0.95, 0.9))

cam = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
sc.collection.objects.link(cam)
sc.camera = cam
cam.data.sensor_width, cam.data.clip_start = 36, 0.01
cam.data.dof.use_dof, cam.data.dof.aperture_blades = True, 7

# Where the camera stands, what it looks at, its lens, and how far open it is
VIEWS = {
    "desk": ((0.105, -1.180, 0.640), (0.112, 0.000, 0.034), 39, 6.3),
    "draw": ((0.420, -0.760, 0.520), (0.240, -0.005, 0.085), 31, 7.1),
    "second": ((0.300, -0.880, 0.480), (0.225, -0.010, 0.074), 35, 8.0),
    "phone": ((-0.222, -0.780, 0.420), (-0.098, -0.026, 0.064), 35.5, 6.3),
    "jetson": ((0.330, -0.690, 0.590), (0.292, 0.000, 0.018), 36, 6.3),
    "cable": ((0.335, -0.650, 0.530), (0.146, 0.014, 0.062), 31.5, 6.3),
}


def smooth(t):
    t = max(0.0, min(1.0, t))
    return t * t * t * (t * (6 * t - 15) + 10)


def place(f):
    a, b = VIEWS[f["from"]], VIEWS[f["to"]]
    t = smooth(f["way"])
    at = Vector(a[0]).lerp(Vector(b[0]), t)
    at.z += 0.05 * math.sin(math.pi * t) * (f["from"] != f["to"])          # a small arc between two views
    look = Vector(a[1]).lerp(Vector(b[1]), t)
    drift = f["drift"]                                                      # never quite still
    at = look + Matrix.Rotation(math.radians(drift * 2.2), 3, "Z") @ (at - look) * (1 - 0.018 * drift)
    cam.location = at
    cam.rotation_euler = (look - at).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = a[2] + (b[2] - a[2]) * t
    cam.data.dof.focus_distance = (look - at).length
    cam.data.dof.aperture_fstop = a[3] + (b[3] - a[3]) * t


def draw_with(f):
    """The pencil: its tip in parts of the iPad's screen, and how high it is above the glass."""
    x, y, up, show = f["pen"]
    pencil.location = ((x - 0.5) * PAD_W, 0.0893 + (0.5 - y) * PAD_H, 0.0063 + up)
    lean.rotation_euler = Euler((math.radians(-24 - 8 * show), math.radians(38), 0), "XYZ")


def bake():
    """Everything that moves gets a key in every frame; the blur between them needs that."""
    for n, f in enumerate(PLAN["each"], 1):
        place(f)
        draw_with(f)
        for head, far in ((PHONE_HEAD, f["glow"][0] * (PHONE_LONG + 0.12) - 0.01), (JETSON_HEAD, f["glow"][1] * (JETSON_LONG + 0.12) - 0.01)):
            head.outputs[0].default_value = far
            head.outputs[0].keyframe_insert("default_value", frame=n)
        mouse.location.x = 0.246 + f["mouse"] * 0.018
        rotor.rotation_euler = (0, 0, -n * 0.7)
        for o, path in ((cam, "location"), (cam, "rotation_euler"), (pencil, "location"), (lean, "rotation_euler"), (mouse, "location"), (rotor, "rotation_euler")):
            o.keyframe_insert(path, frame=n)
        cam.data.keyframe_insert("lens", frame=n)
        cam.data.dof.keyframe_insert("focus_distance", frame=n)
        cam.data.dof.keyframe_insert("aperture_fstop", frame=n)


bake()

# ---------- render ----------
r = sc.render
r.engine = "CYCLES"
r.resolution_x, r.resolution_y, r.resolution_percentage = W, H, 100
r.image_settings.file_format, r.image_settings.compression = "PNG", 30
r.use_persistent_data = True
r.use_motion_blur, r.motion_blur_shutter = True, 0.45
c = sc.cycles
c.samples, c.use_adaptive_sampling, c.adaptive_threshold = (24, True, 0.08) if PREVIEW else (128, True, 0.02)
c.use_denoising, c.denoiser = True, "OPENIMAGEDENOISE"
c.max_bounces, c.diffuse_bounces, c.glossy_bounces = 6, 3, 4
c.sample_clamp_indirect = 4
prefs = bpy.context.preferences.addons["cycles"].preferences
for kind in ("OPTIX", "CUDA", "HIP", "ONEAPI", "METAL"):
    try:
        prefs.compute_device_type = kind
    except TypeError:
        continue
    prefs.get_devices()
    if any(d.type == kind for d in prefs.devices):
        for d in prefs.devices:
            d.use = d.type == kind
        c.device = "GPU"
        c.denoising_use_gpu = True
        break
sc.view_settings.view_transform = "Khronos PBR Neutral"       # keeps the colours of the screens
sc.view_settings.exposure = 0.0

out_dir = FILM / ("preview" if PREVIEW else "render")
out_dir.mkdir(exist_ok=True)
which = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else f"1-{PLAN['frames']}"


def save(still):
    """The whole scene as one file. A sequence cannot be packed, so each screen keeps one picture."""
    for i in list(bpy.data.images):
        if i.source == "SEQUENCE":
            folder = Path(i.filepath).parent
            i.source, i.filepath, i.name = "FILE", str(folder / f"{still:04d}.jpg"), folder.name + " screen"
            i.pack()
            i.filepath = f"//{folder.name}.jpg"
    if FONT:
        FONT.pack()
    about = bpy.data.texts.new("About this file")
    about.write("The desk of Tsunagu-Pad, https://github.com/khaichi11/tsunagupad\n\n"
                "Modelled from scratch for this project: docs/capture/desk.py builds every object here from\n"
                "simple shapes. No downloaded models, textures, or photos. The screens are captures of the\n"
                "program itself, made by docs/capture/capture.mjs, which also draws the wallpaper.\n\n"
                "Copyright (c) 2026 Tsunagu-Pad contributors. MIT License.\n"
                "Letters on the keys: Inter, SIL Open Font License 1.1 (docs/capture/fonts/OFL-Inter.txt).\n")
    for area in (a for s in bpy.data.screens for a in s.areas if a.type == "VIEW_3D"):
        area.spaces.active.region_3d.view_perspective = "CAMERA"
        area.spaces.active.shading.type = "MATERIAL"
    sc.frame_start, sc.frame_end, r.fps, r.filepath = 1, PLAN["frames"], 30, "//"
    sc.frame_set(still)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(Path(__file__).resolve().with_name("desk.blend")), compress=True)


if which == "save":
    save(PLAN["titles"][-1]["start"] + 30)
    sys.exit()
for part in which.split(","):
    a, _, b = part.partition("-")
    for n in range(int(a), int(b or a) + 1):
        target = out_dir / f"{n:04d}.png"
        if target.exists() and not PREVIEW:
            continue
        sc.frame_set(n)
        r.filepath = str(target)
        bpy.ops.render.render(write_still=True)
        print(f"frame {n}", flush=True)
