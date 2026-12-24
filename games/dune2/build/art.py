import struct

from PIL import Image
from technology import BUILDINGS, GAME, catalog, read

b = read()


def unpack(start):
    p = start
    o = bytearray()
    while len(o) < 160000:
        f = b[p]
        p += 1
        if f == 128:
            return bytes(o), p
        if f == 254:
            n = b[p] + 256 * b[p + 1]
            o.extend(bytes([b[p + 2]]) * n)
            p += 3
            continue
        if 128 < f < 192:
            n = f & 63
            o.extend(b[p : p + n])
            p += n
            continue
        if f < 128:
            n = (f >> 4) + 3
            a = len(o) - ((f & 15) * 256 + b[p])
            p += 1
        else:
            n = (f & 63) + 3
            if f == 255:
                n = b[p] + b[p + 1] * 256
                p += 2
            a = b[p] + b[p + 1] * 256
            p += 2
        if a < 0 or a >= len(o):
            raise ValueError((hex(start), len(o), hex(p)))
        for i in range(n):
            o.append(o[a + i])
    raise ValueError()


def palette(a):
    return [
        (v * 4 + v // 4) * 255 // 63 if shift == 4 else (v * 2 + v // 8) * 255 // 31
        for n in struct.unpack_from(">16H", b, a)
        for shift in (0, 4, 8)
        for v in [(n >> shift) & 14]
    ]


def screen(tiles, words, cols=40, color_address=0x13812):
    buf = Image.new("P", (cols * 8, 8 * ((len(words) + cols - 1) // cols)))
    buf.putpalette(palette(color_address))
    for i, n in enumerate(words):
        a = 32 * (n & 2047)
        if a >= len(tiles):
            continue
        t = Image.frombytes("P", (8, 8), tiles[a : a + 32], "raw", "P;4")
        if n & 2048:
            t = t.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        if n & 4096:
            t = t.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        buf.paste(t, (i % cols * 8, i // cols * 8))
    return buf


def icon(index):
    addr = 0x60E84 + index * 8
    first = int.from_bytes(b[addr + 1 : addr + 4], "big")
    image = Image.new("P", (32, 24))
    image.putpalette(palette(0x13812 if b[addr + 4] == 254 else 0x137F2))
    for j in range(12):
        k = first + j * 32
        tile = Image.frombytes("P", (8, 8), b[k : k + 32], "raw", "P;4")
        image.paste(tile, (j // 3 * 8, j % 3 * 8))
    return image.convert("RGB")


def team_palette(team):
    colors = palette(0x13812)
    colors[39:48] = [
        (0, 238, 238, 0, 68, 205, 0, 0, 32),
        (238, 170, 0, 172, 0, 0, 32, 0, 0),
        (205, 238, 0, 0, 170, 0, 0, 32, 0),
    ][team]
    return colors


def house(image, team):
    data = image.copy()
    data.putpalette(team_palette(team))
    data.info["transparency"] = 0
    return data.convert("RGBA")


def cell(image, x, y, w=32, h=32):
    return image.crop((x, y, x + w, y + h))


def terrain_tile(vram, index, transparent=False):
    words = struct.unpack_from(">16H", b, 0x4ADE8 + 32 * index)
    im = screen(vram, words, 4)
    out = Image.new("RGBA", (32, 32))
    for n, descriptor in enumerate(words):
        x = n % 4 * 8
        y = n // 4 * 8
        part = cell(im, x, y, 8, 8)
        bank = (descriptor >> 13) & 3
        colors = palette(0x137F2 + bank * 32)
        if not bank:
            colors[18:24] = [205, 101, 0, 172, 32, 0]
        part.putpalette(colors)
        if transparent:
            part.info["transparency"] = 0
        out.paste(part.convert("RGBA"), (x, y))
    return out


def structure(vram, spec, phase):
    key = spec["kind"]
    number = BUILDINGS.index(key)
    record = struct.unpack_from(">I", b, 0x6B94C + 4 * number)[0]
    group = struct.unpack_from(">H", b, record + 62)[0]
    table = struct.unpack_from(">I", b, 0x4AA24)[0]
    first = table + 2 * struct.unpack_from(">H", b, table + 2 * group)[0]
    w, h = spec["w"], spec["h"]
    size = w * h
    start = 2 * size if key != "high" else 12
    if key in ("turret", "rocket"):
        start += phase
    if key == "wall":
        start = (1, 4, 2, 3, 4, 4, 5, 6, 2, 7, 2, 8, 9, 10, 11, 12)[phase]
    result = Image.new("RGBA", (32 * w, 32 * h))
    for n in range(size):
        tile = (
            struct.unpack_from(">H", b, first + 2 * (start + n))[0]
            if key not in ("tile", "slab")
            else 0x7E
        )
        result.paste(terrain_tile(vram, tile), (n % w * 32, n // w * 32))
    return result


def build_atlas(vram):
    from motion import make_frames

    out = GAME / "assets/public/dune2"
    out.mkdir(parents=True, exist_ok=True)
    atlas = Image.new("RGBA", (1152, 2976))
    for i, idx in enumerate([0x7F, 0x8F, 0x9F, 0xA3, 0xBF, 0xCF, 0x7F, 0x8E]):
        atlas.paste(terrain_tile(vram, idx), (i * 96 + 32, 1184))
    for i, spec in enumerate(catalog(b)):
        if spec["speed"]:
            continue
        image = structure(vram, spec, 0)
        atlas.paste(image, ((i % 12) * 96, (i // 12) * 96))
        if spec["kind"] in ("turret", "rocket"):
            for f in range(8):
                atlas.paste(
                    structure(vram, spec, f),
                    (f * 32 + (256 if spec["kind"] == "rocket" else 0), 1216),
                )
    for n in range(16):
        atlas.paste(terrain_tile(vram, 0x6C + n, True), (512 + n * 32, 1216))
    for n in range(16):
        atlas.paste(
            structure(vram, {"kind": "wall", "w": 1, "h": 1}, n), (n * 32, 1104)
        )
    for index in range(20):
        atlas.paste(terrain_tile(vram, 0x13E + index), (index * 32, 1056))
    for phase in range(8):
        p = 0x690C + phase * 128
        img = screen(b[p : p + 128], range(4), 2)
        for team in range(3):
            atlas.paste(house(img, team), (team * 128 + phase * 16, 1152))
    bracket = screen(b[0x64D3E:0x64DBE], [0, 2, 1, 3], 2, 0x137F2)
    bracket.info["transparency"] = 0
    atlas.paste(bracket.convert("RGBA"), (384, 1152))
    make_frames(atlas)
    atlas.save(out / "atlas.png", optimize=True)
    return atlas


def main():
    from original import main as generate

    generate()


if __name__ == "__main__":
    main()
