import json
import struct

from art import palette, screen
from PIL import Image
from technology import LOCAL


class Sequence:
    def __init__(self):
        self.samples = {}
        self.frames = []
        self.guides = []
        self.grains = []
        self.changes = []

    def take(self, kind, phase, img, frame, pattern, x=None, y=None):
        rows = self.samples.setdefault(kind, [])
        if any(r["phase"] == phase for r in rows):
            return
        pic = Image.new("RGBA", (64, 64))
        if x is None:
            x = (64 - img.width) // 2
        if y is None:
            y = (64 - img.height) // 2
        pic.paste(img.convert("RGBA"), (x, y))
        rows.append(
            {
                "phase": phase,
                "frame": frame,
                "pattern": hex(pattern),
                "line": len(self.frames),
            }
        )
        self.frames.append(pic)

    def capture(self, g, frame, mining=False):
        items = []
        n = 0
        for _ in range(80):
            y, link, attr, x = struct.unpack_from(">4H", g, 0xF000 + n * 8)
            items.append((y - 128, link, attr, x - 128))
            n = link & 127
            if not n:
                break
        truck = next(
            ((x + 16, y + 16) for y, _, attr, x in items if attr & 2047 == 0x5E0), None
        )
        for y, link, attr, x in items:
            tile = attr & 2047
            if mining and truck and tile in (0x39A, 0x39E, 0x3A2):
                key = "dust"
                phase = (tile - 0x39A) // 4
                if not self.grains or self.grains[-1][1] != phase:
                    self.grains.append([frame, phase])
            elif tile in (0x573, 0x577, 0x57B):
                key = "hit"
                phase = (tile - 0x573) // 4
            elif tile in (0x446, 0x44F, 0x458, 0x461, 0x46A):
                key = "heavy"
                phase = (tile - 0x446) // 9
            elif tile == 0x6C6:
                key = "bullet"
                phase = 0
            elif attr == 0x4EDD:
                key = "rocket"
                phase = 2
            else:
                continue
            if any(r["phase"] == phase for r in self.samples.get(key, [])):
                continue
            cols = (link >> 10 & 3) + 1
            rows = (link >> 8 & 3) + 1
            pic = screen(
                g, [tile + i * rows + j for j in range(rows) for i in range(cols)], cols
            )
            bank = (attr >> 13) & 3
            colors = palette(0x137F2 + 32 * bank)
            if not bank:
                colors[18:24] = [205, 101, 0, 172, 32, 0]
            pic.putpalette(colors)
            pic.info["transparency"] = 0
            if attr & 0x800:
                pic = pic.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            if attr & 0x1000:
                pic = pic.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
            if key == "dust":
                self.take(
                    key, phase, pic, frame, tile, 32 + x - truck[0], 32 + y - truck[1]
                )
            else:
                self.take(key, phase, pic, frame, tile)

    def guide(self, q, frame, g):
        m = q.ram()
        tile = (
            int.from_bytes(
                m[0x7D9C + (37 * 64 + 28) * 4 : 0x7D9E + (37 * 64 + 28) * 4], "big"
            )
            & 511
        )
        if not self.guides or self.guides[-1][1] != tile:
            self.guides.append([frame, tile])
        if tile in (0x138, 0x13A, 0x13C) and frame - self.guides[-1][0] == 20:
            words = []
            for i in range(8):
                words.extend(struct.unpack_from(">4H", g, 0xCA60 + 128 * i))
            layer = screen(g, words, 4)
            pic = Image.new("RGB", (32, 64))
            for j, desc in enumerate(words):
                x, y = j % 4 * 8, j // 4 * 8
                part = layer.crop((x, y, x + 8, y + 8))
                part.putpalette(palette(0x137F2 + 32 * ((desc >> 13) & 3)))
                pic.paste(part, (x, y))
            self.take("bay", (tile - 0x138) // 2, pic, frame, tile)

    def finish(self):
        dest = LOCAL / "parity/evidence/md"
        dest.mkdir(exist_ok=True, parents=True)
        image = Image.new("RGBA", (64, len(self.frames) * 64))
        for i, pic in enumerate(self.frames):
            image.paste(pic, (0, 64 * i))
        image.save(dest / "sprites.png")
        (dest / "sprites.json").write_text(json.dumps(self.samples, indent=2) + "\n")
        (dest / "phases.json").write_text(
            json.dumps(
                {"bay": self.guides, "dust": self.grains, "music": self.changes},
                indent=2,
            )
            + "\n"
        )


def submitted_angles(m, faction, cartridge):
    def read(position, size=2):
        return int.from_bytes(cartridge[position : position + size], "big")

    yard = next(
        a
        for a in range(0x4EB8, 0x4EB8 + 75 * 98, 98)
        if m[a + 4] & 16 and m[a + 8] == faction and m[a + 2] == 8
    )
    hx, hy = m[yard + 12], m[yard + 10]
    commands = {}
    i = 0
    for _ in range(80):
        y, link, attr, x = struct.unpack_from(">4H", m, 0xE428 + 8 * i)
        x = (x & 511) - 128 + 4 * ((link >> 10 & 3) + 1)
        y = (y & 511) - 128 + 4 * ((link >> 8 & 3) + 1)
        commands.setdefault((x, y), []).append(attr)
        i = link & 127
        if not i:
            break

    def direction(index, commands, current):
        if index == 65535:
            return current
        metadata = read(0x60E88 + index * 8, 4) & 0xFFFFFF
        base = read(metadata + 10) & 2047
        step = (read(metadata + 2) // 8) ** 2
        count = 5 if index in (238, 243) else 3
        for flags in commands:
            offset = (flags & 2047) - base
            if offset < 0 or offset % step or offset >= count * step:
                continue
            octant = 2 * (offset // step) // (count - 1)
            if flags & 4096:
                octant = 4 - octant
            if flags & 2048:
                octant = (-octant) % 8
            return octant * 32
        raise ValueError((index, commands, current))

    queued = []
    logic = []
    for k in range(100):
        at = 0x1000 + k * 140
        if (
            m[at + 4] & 16
            and m[at + 8] == faction
            and m[at + 2] < 18
            and m[at + 10] < 64
            and m[at + 12] < 64
        ):
            face, aim = m[at + 106], m[at + 109]
            logic.append([face, aim])
            x, y = 137 + (m[at + 12] - hx) * 32, 105 + (m[at + 10] - hy) * 32
            row = 0x6BC00 + m[at + 2] * 92
            top = read(row + 70)
            body = read(row + 72)
            entries = commands[(x, y)]
            if body == 65535:
                queued.append([direction(top, entries, face), aim])
            else:
                queued.append(
                    [direction(body, entries, face), direction(top, entries, aim)]
                )
    return queued, logic


def opening_sequence(q, name, faction, cartridge, vram):
    dest = LOCAL / "parity/evidence/md"
    dest.mkdir(exist_ok=True, parents=True)
    frames = []
    sources = {}
    for _ in range(180):
        headings, logic = submitted_angles(q.ram(), faction, cartridge)
        q.step()
        m = q.ram()
        g = vram(q.checkpoint())
        pixels = q.picture().tobytes()
        if pixels not in sources:
            sources[pixels] = len(sources)
        bracket = False
        n = 0
        for _ in range(80):
            _, link, attr, _ = struct.unpack_from(">4H", g, 0xF000 + n * 8)
            if attr & 2047 == 0x7C4:
                bracket = True
            n = link & 127
            if not n:
                break
        emblem = cartridge.index(g[0x2BE * 32 : 0x2C2 * 32], 0x690C, 0x6D0C)
        frames.append(
            {
                "reference": sources[pixels],
                "headings": headings,
                "unitAngles": logic,
                "lamp": (emblem - 0x690C) // 128,
                "bracket": bracket,
                "credits": int.from_bytes(m[0xC056:0xC058], "big"),
            }
        )
    sheet = Image.new("RGB", (320, 224 * len(sources)))
    for pixels, i in sources.items():
        sheet.paste(Image.frombytes("RGB", (320, 224), pixels), (0, 224 * i))
    sheet.save(dest / (name + "-source.png"))
    return {"frames": frames, "distinct": len(sources)}
