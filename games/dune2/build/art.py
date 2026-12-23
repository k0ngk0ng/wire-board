import struct

from PIL import Image, ImageDraw
from reference import INDICATORS
from technology import BUILDINGS, GAME, LOCAL, MOBILE, catalog, read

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


def loadsheet(start, second=False):
    tiles = b""
    while True:
        p = int.from_bytes(b[start : start + 4], "big")
        chunk, pos = unpack(p)
        tiles += chunk
        if b[start + 4 : start + 6] == b"\0\0":
            break
        start += 6
    maps, end = unpack(pos + pos % 2)
    if second:
        maps, _ = unpack(end + end % 2)
    a = 0
    out = []
    while a < len(maps) - 2:
        size = int.from_bytes(maps[a : a + 2], "big")
        a += 2
        if size == 65535:
            break
        end = a + size
        i = 0
        v = [0] * 1300 if not out else out[-1].copy()
        while a < end:
            h = maps[a]
            a += 1
            if h == 128:
                i += maps[a]
                a += 1
            elif h < 128:
                k = int.from_bytes(maps[a : a + 2], "big")
                a += 2
                v[i : i + h] = [k] * h
                i += h
            else:
                h -= 128
                v[i : i + h] = struct.unpack_from(">" + str(h) + "H", maps, a)
                a += 2 * h
                i += h
        out.append(v[:i])
    return tiles, out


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


def structures(image, words, team):
    tables = [palette(0x137F2), team_palette(team), palette(0x13832), palette(0x13852)]
    tables[0][18:24] = [205, 101, 0, 172, 32, 0]
    result = Image.new("RGBA", image.size)
    for i, word in enumerate(words):
        x, y = i % 40 * 8, i // 40 * 8
        part = cell(image, x, y, 8, 8)
        part.putpalette(tables[(word >> 13) & 3])
        part.info["transparency"] = 0
        result.paste(part.convert("RGBA"), (x, y))
    return result


def lamps(atlas, shots):
    for idx, frame in enumerate(INDICATORS):
        source = Image.open(shots / f"frame-{frame:05d}.png").convert("RGB")
        sphere = cell(source, 88, 99, 16, 16)
        for team in range(3):
            lookup = {
                tuple(team_palette(0)[i : i + 3]): tuple(team_palette(team)[i : i + 3])
                for i in (27, 39, 42, 45)
            }
            rgba = Image.new("RGBA", sphere.size)
            rgba.putdata(
                [
                    (*lookup[color], 255) if color in lookup else (0, 0, 0, 0)
                    for color in sphere.get_flattened_data()
                ]
            )
            atlas.paste(rgba, (idx * 16 + team * 128, 1152))
    return cell(source, 88, 163, 16, 16)


def cell(image, x, y, w=32, h=32):
    return image.crop((x, y, x + w, y + h))


def main():
    from motion import make_frames

    out = GAME / "assets/public/dune2"
    out.mkdir(parents=True, exist_ok=True)
    atlas = Image.new("RGBA", (1152, 2976))
    terrain, terrain_maps = loadsheet(0x30876, True)
    desert = screen(terrain, terrain_maps[0], color_address=0x137F2).convert("RGB")
    ground = [
        cell(desert, *pos)
        for pos in [
            (160, 64),
            (192, 160),
            (32, 0),
            (224, 128),
            (32, 128),
            (0, 192),
            (64, 32),
            (256, 96),
        ]
    ]

    def put(im, idx, row):
        p = im.convert("RGBA")
        atlas.paste(
            p,
            (
                (idx % 12) * 96 + (96 - p.width) // 2,
                (row + idx // 12) * 96 + (96 - p.height) // 2,
            ),
        )

    for j, t in enumerate(ground):
        put(t, j, 12)
    shots = LOCAL / "md-verification" / "records"
    wind_base = lamps(atlas, shots)
    crests = Image.open(shots / "houses.png")
    for j, x in enumerate((32, 120, 208)):
        put(cell(crests, x, 64, 80, 64), 8 + j, 12)
    t, m = loadsheet(0x3322E)
    build = [
        [structures(screen(t, m[j]), m[j], team) for j in (7, 12, 17)]
        for team in range(3)
    ]
    u, um = loadsheet(0x30876)
    fleet = screen(u, um[-1])
    patches = {
        "yard": (0, 32, 16),
        "wind": (0, 96, 16),
        "outpost": (0, 160, 16),
        "wor": (0, 224, 16),
        "barracks": (0, 224, 16),
        "refinery": (0, 64, 80),
        "silo": (0, 192, 80),
        "light": (1, 64, 16),
        "heavy": (1, 64, 16),
        "repair": (1, 160, 16),
        "turret": (1, 64, 80),
        "high": (1, 128, 80),
        "rocket": (1, 224, 80),
        "starport": (2, 64, 16),
        "palace": (2, 160, 16),
        "wall": (2, 32, 80),
    }
    frames = {
        "harvester": (32, 40),
        "mcv": (76, 43),
        "soldier": (116, 43),
        "trooper": (156, 43),
        "trike": (199, 48),
        "quad": (240, 48),
        "launcher": (282, 46),
        "tank": (28, 98),
        "siege": (76, 98),
        "carryall": (120, 96),
        "thopter": (164, 98),
        "sonic": (202, 100),
        "devastator": (283, 100),
    }
    for idx, spec in enumerate(catalog(b)):
        keyname = spec["kind"]
        addr = (
            0x6AFA8 + 102 * BUILDINGS.index(keyname)
            if keyname in BUILDINGS
            else 0x6BC02 + 92 * MOBILE.index(keyname)
        )
        put(icon(int.from_bytes(b[addr + 18 : addr + 20], "big")), idx, 9)
        for team in range(3):
            if keyname in patches:
                n, x, y = patches[keyname]
                part = cell(build[team][n], x, y, spec["w"] * 32, spec["h"] * 32)
                if keyname == "wind":
                    part.paste(wind_base, (0, 48))
                if keyname in ("heavy", "wor"):
                    d = ImageDraw.Draw(part)
                    d.rectangle((5, 7, 25, 12), fill="#1b1927")
                    d.rectangle((6, 8, 24, 10), fill="#f4c52b")
                    for xx in range(7, 24, 5):
                        d.line((xx, 8, xx - 2, 10), fill="black", width=2)
            elif keyname in ("tile", "slab"):
                part = Image.new("RGBA", (32, 32), "#454325")
                d = ImageDraw.Draw(part)
                d.line((0, 31, 0, 0, 31, 0), fill="#b5ad88")
                d.line((1, 31, 31, 31, 31, 1), fill="#251c0b")
            else:
                original = {
                    "soldier": "soldier",
                    "infantry": "soldier",
                    "troopers": "trooper",
                    "saboteur": "trooper",
                    "deviator": "launcher",
                    "raider": "trike",
                }.get(keyname, keyname)
                x, y = frames[original]
                part = house(cell(fleet, x - 16, y - 16), team)
                part = part.crop(part.getbbox())
                if keyname in ("infantry", "troopers"):
                    man = part
                    part = Image.new("RGBA", (19, 18))
                    for loc in ((6, 0), (0, 10), (12, 10)):
                        part.alpha_composite(man, loc)
            put(
                part.resize((96, 96), 0)
                if not spec["speed"]
                else part.resize((part.width * 3, part.height * 3), 0),
                idx,
                team * 3,
            )
    make_frames(atlas)
    atlas.save(out / "atlas.png", optimize=True)
    cover = Image.open(shots / "title.png").convert("RGB")
    cover.crop((32, 4, 288, 156)).resize((480, 285), 0).save(out / "cover.png")
    assert atlas.getbbox()
    print("MD atlas", out)


if __name__ == "__main__":
    main()
