#!/usr/bin/env python3
"""Erzeugt alle App-Icons (PNG, ICO, ICNS) ohne externe Abhängigkeiten.

Motiv: drei helle Sankey-Ströme, die sich auf einem Blau-Violett-Verlauf
bündeln und wieder auffächern. Aufruf aus diesem Verzeichnis:

    python3 gen_icons.py
"""

import math
import struct
import zlib

BASE = 1024


def smoothstep(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


# Ströme: (Halbbreite, y links, y rechts)
STREAMS = [(0.070, 0.26, 0.30), (0.050, 0.50, 0.52), (0.062, 0.76, 0.72)]
_total = sum(hw for hw, _, _ in STREAMS)
_centers = []
_cursor = 0.5 - _total
for hw, _, _ in STREAMS:
    _centers.append(_cursor + hw)
    _cursor += 2 * hw

GRAD_TOP = (0x4A, 0x3A, 0xA7)  # Violett
GRAD_BOT = (0x2A, 0x78, 0xD6)  # Blau


def render_base() -> list[list[tuple[int, int, int, int]]]:
    size = BASE
    radius = 0.20 * size
    pixels = []
    for py in range(size):
        row = []
        y = (py + 0.5) / size
        for px in range(size):
            x = (px + 0.5) / size

            # Abgerundetes Quadrat als Alphamaske
            cx = min(max(px + 0.5, radius), size - radius)
            cy = min(max(py + 0.5, radius), size - radius)
            dist = math.hypot(px + 0.5 - cx, py + 0.5 - cy)
            mask = max(0.0, min(1.0, radius - dist + 0.5))
            if mask == 0.0:
                row.append((0, 0, 0, 0))
                continue

            t = (x + y) / 2
            r = lerp(GRAD_TOP[0], GRAD_BOT[0], t)
            g = lerp(GRAD_TOP[1], GRAD_BOT[1], t)
            b = lerp(GRAD_TOP[2], GRAD_BOT[2], t)

            # Sankey-Ströme: außen getrennt, in der Mitte gebündelt
            flow = 0.0
            for (hw, y_left, y_right), y_mid in zip(STREAMS, _centers):
                if x < 0.5:
                    yc = lerp(y_left, y_mid, smoothstep((x - 0.10) / 0.34))
                else:
                    yc = lerp(y_mid, y_right, smoothstep((x - 0.56) / 0.34))
                edge = abs(y - yc) - hw
                cover = max(0.0, min(1.0, -edge * size * 0.5 + 0.5))
                flow = max(flow, cover * 0.92)

            r = lerp(r, 255, flow)
            g = lerp(g, 255, flow)
            b = lerp(b, 255, flow)
            row.append((int(r + 0.5), int(g + 0.5), int(b + 0.5), int(mask * 255 + 0.5)))
        pixels.append(row)
    return pixels


def downsample(pixels, target: int):
    src = len(pixels)
    factor = src // target
    out = []
    for ty in range(target):
        row = []
        for tx in range(target):
            acc = [0, 0, 0, 0]
            for dy in range(factor):
                for dx in range(factor):
                    p = pixels[ty * factor + dy][tx * factor + dx]
                    a = p[3]
                    acc[0] += p[0] * a
                    acc[1] += p[1] * a
                    acc[2] += p[2] * a
                    acc[3] += a
            n = factor * factor
            alpha = acc[3] // n
            if acc[3] == 0:
                row.append((0, 0, 0, 0))
            else:
                row.append((acc[0] // acc[3], acc[1] // acc[3], acc[2] // acc[3], alpha))
        out.append(row)
    return out


def to_png(pixels) -> bytes:
    size = len(pixels)
    raw = bytearray()
    for row in pixels:
        raw.append(0)  # Filter: none
        for r, g, b, a in row:
            raw.extend((r, g, b, a))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )


def to_ico(pngs: dict[int, bytes], sizes: list[int]) -> bytes:
    entries = b""
    data = b""
    offset = 6 + 16 * len(sizes)
    for s in sizes:
        png = pngs[s]
        entries += struct.pack(
            "<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(png), offset
        )
        data += png
        offset += len(png)
    return struct.pack("<HHH", 0, 1, len(sizes)) + entries + data


def to_icns(pngs: dict[int, bytes]) -> bytes:
    types = {128: b"ic07", 256: b"ic08", 512: b"ic09", 1024: b"ic10"}
    body = b""
    for size, tag in types.items():
        png = pngs[size]
        body += tag + struct.pack(">I", len(png) + 8) + png
    return b"icns" + struct.pack(">I", len(body) + 8) + body


def main():
    base = render_base()
    sizes = [16, 32, 48, 64, 128, 256, 512, 1024]
    pngs = {}
    for s in sizes:
        pngs[s] = to_png(base if s == BASE else downsample(base, s))

    with open("32x32.png", "wb") as f:
        f.write(pngs[32])
    with open("128x128.png", "wb") as f:
        f.write(pngs[128])
    with open("128x128@2x.png", "wb") as f:
        f.write(pngs[256])
    with open("icon.png", "wb") as f:
        f.write(pngs[512])
    with open("icon.ico", "wb") as f:
        f.write(to_ico(pngs, [16, 32, 48, 64, 128, 256]))
    with open("icon.icns", "wb") as f:
        f.write(to_icns(pngs))
    # Windows-Store-Logos, die tauri-build für MSI/NSIS-Bundles erwartet
    for s, name in [(30, "Square30x30Logo"), (44, "Square44x44Logo"), (71, "Square71x71Logo"),
                    (89, "Square89x89Logo"), (107, "Square107x107Logo"), (142, "Square142x142Logo"),
                    (150, "Square150x150Logo"), (284, "Square284x284Logo"), (310, "Square310x310Logo"),
                    (50, "StoreLogo")]:
        nearest = min(sizes, key=lambda v: abs(v - s))
        with open(f"{name}.png", "wb") as f:
            f.write(pngs[nearest])
    print("Icons geschrieben.")


if __name__ == "__main__":
    main()
