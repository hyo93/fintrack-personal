#!/usr/bin/env python3
"""Rasterise the FinTrack icon (teal tile + white trend line) to PNG without dependencies.
Usage: python3 tools/make-icons.py  (writes icons/*.png)"""
import math, struct, zlib, pathlib

TEAL, WHITE = (15, 118, 110), (255, 255, 255)
LINE = [(14, 42), (26, 29), (35, 37), (50, 20)]  # in a 64x64 design grid
STROKE = 5.5

def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)

def coverage(size, x, y, radius, inset):
    # 4x4 supersampling for anti-aliasing; returns (tile, line) coverage 0..1
    tile = line = 0
    for sy in range(4):
        for sx in range(4):
            u = (x + (sx + 0.5) / 4) / size * 64
            v = (y + (sy + 0.5) / 4) / size * 64
            cx, cy = min(max(u, radius), 64 - radius), min(max(v, radius), 64 - radius)
            if radius == 0 or math.hypot(u - cx, v - cy) <= radius:
                tile += 1
            # maskable icons shrink the glyph into the safe zone
            gu, gv = 32 + (u - 32) / inset, 32 + (v - 32) / inset
            if min(seg_dist(gu, gv, *LINE[i], *LINE[i + 1]) for i in range(3)) <= STROKE / 2:
                line += 1
    return tile / 16, line / 16

def png(size, radius, inset):
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            t, l = coverage(size, x, y, radius, inset)
            rgb = [round(TEAL[i] * (1 - l) + WHITE[i] * l) for i in range(3)]
            row += bytes(rgb + [round(255 * t)])
        rows.append(bytes(row))
    raw = zlib.compress(b''.join(rows), 9)
    chunk = lambda tag, data: struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)) + chunk(b'IDAT', raw) + chunk(b'IEND', b'')

out = pathlib.Path(__file__).resolve().parent.parent / 'icons'
for name, size, radius, inset in [('icon-180.png', 180, 0, 1), ('icon-192.png', 192, 14, 1),
                                  ('icon-512.png', 512, 14, 1), ('icon-maskable-512.png', 512, 0, 1.25)]:
    (out / name).write_bytes(png(size, radius, inset))
    print('wrote', name)
