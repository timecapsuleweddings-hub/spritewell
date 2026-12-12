#!/usr/bin/env python3
"""Draw the Spritewell icons from a 16×16 sprite. No third-party packages."""

import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "icons"

# A tiny top-down character. The background matches the app.
ART = [
    "................",
    "................",
    "......hhhh......",
    ".....hhhhhh.....",
    ".....hssssh.....",
    ".....hsoosh.....",
    ".......ddd......",
    ".....cccccc.....",
    "....cccccccc....",
    "....ccbccbcc....",
    ".....cccccc.....",
    "......c..c......",
    "......d..d......",
    ".....dd..dd.....",
    "................",
    "................",
]
PALETTE = {
    ".": (0x1C, 0x16, 0x12, 255),
    "h": (0x5A, 0x38, 0x24, 255),
    "s": (0xF0, 0xC9, 0xA0, 255),
    "o": (0x1C, 0x14, 0x0F, 255),
    "d": (0x2A, 0x1C, 0x14, 255),
    "c": (0x2F, 0x6F, 0x78, 255),
    "b": (0xE2, 0xA2, 0x3A, 255),
}


def png(width, height, rgba):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw = b"".join(b"\x00" + rgba[y * width * 4 : (y + 1) * width * 4] for y in range(height))
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


def render(size, scale, background):
    art = 16 * scale
    margin = (size - art) // 2
    pixels = bytearray(background * (size * size))
    for y, row in enumerate(ART):
        for x, pixel in enumerate(row):
            color = PALETTE[pixel]
            for py in range(scale):
                for px in range(scale):
                    i = ((margin + y * scale + py) * size + (margin + x * scale + px)) * 4
                    pixels[i : i + 4] = bytes(color)
    return png(size, size, pixels)


def main():
    OUT.mkdir(exist_ok=True)
    background = PALETTE["."]
    files = {
        "favicon-32.png": render(32, 2, background),
        "apple-touch-icon.png": render(180, 10, background),
        "icon-192.png": render(192, 12, background),
        "icon-512.png": render(512, 32, background),
        "icon-maskable-512.png": render(512, 22, background),
    }
    for name, data in files.items():
        (OUT / name).write_bytes(data)
        print(name, len(data))


if __name__ == "__main__":
    main()
