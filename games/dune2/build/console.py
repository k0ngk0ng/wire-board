import hashlib
import json
import pathlib
import struct
import subprocess
import sys
import tempfile

from art import b, icon, palette, screen, unpack
from PIL import Image
from reference import CORE_HASH
from technology import BUILDINGS, GAME, LOCAL, MOBILE, ROOT, catalog


def preview(address):
    tiles, _ = unpack(address + 202)
    words = struct.unpack_from(">84H", b, address + 32)
    image = screen(tiles, words, 12, address)
    image.putpalette(palette(address))
    image.info["transparency"] = 0
    result = Image.new("RGB", image.size, (139, 137, 172))
    result.paste(image, mask=image.convert("RGBA").getchannel("A"))
    return result


def option_art(target, bg):
    pointer = bg.crop((13, 36, 29, 52)).convert("RGBA")
    sand = bg.getpixel((0, 0))
    pointer.putdata(
        [p if p[:3] != sand else (0, 0, 0, 0) for p in pointer.get_flattened_data()]
    )
    target.paste(pointer, (448, 96))
    bg.paste(sand, (13, 36, 29, 52))
    for top in [40, 56, 72, 88, 104, 136, 152, 168, 192]:
        mask = set()
        for y in range(top, top + 7):
            for x in range(32, 296):
                if bg.getpixel((x, y)) in ((238, 238, 238), (65, 206, 238)):
                    mask.update([(x, y), (x + 1, y), (x, y + 1), (x + 1, y + 1)])
        for x, y in sorted(mask):
            for dist in range(1, 6):
                pts = [(x, y - dist), (x, y + dist), (x - dist, y), (x + dist, y)]
                clear = [p for p in pts if p not in mask]
                if clear:
                    bg.putpixel((x, y), bg.getpixel(clear[0]))
                    break
    target.paste(bg, (1152, 0))


def extract_panel(core, dst):
    if hashlib.sha256(core.read_bytes()).hexdigest() != CORE_HASH:
        raise ValueError("对照内核不匹配")
    inputs = json.loads((GAME / "tests/reference-inputs.json").read_text())
    harness = ROOT / "docs/research/md-yuyuhakusho/probe.py"
    (LOCAL / "tmp").mkdir(parents=True, exist_ok=True)
    dst.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=LOCAL / "tmp") as folder:
        tmp = pathlib.Path(folder)
        rom = tmp / "cartridge.bin"
        rom.write_bytes(b)
        for tag, cut, extra, shots, mark in [
            (
                "damage",
                6200,
                [(6370, 5), (6520, 6), (6700, 7), (6810, 7)],
                [6900],
                5400,
            ),
            ("options", 3900, [(4780, 3)], [4900], 3800),
            ("neutral", 5000, [], [4600, 4690, 4820, 4890, 4930], 3800),
            ("repair", 5810, [(5990, 1), (6090, 1), (6310, 7)], [6280, 6400], 5400),
            ("stop", 5200, [(5230, 1), (5410, 7), (5490, 7)], [5370, 5620], 3800),
        ]:
            script = [v for v in inputs if v["start"] < cut] + [
                {"start": t, "end": t + 4, "buttons": [btn]} for t, btn in extra
            ]
            steps = tmp / (tag + ".json")
            steps.write_text(json.dumps(script))
            subprocess.run(
                [
                    sys.executable,
                    "-B",
                    str(harness),
                    "--core",
                    str(core),
                    "--rom",
                    str(rom),
                    "--out",
                    str(tmp / tag),
                    "--inputs",
                    str(steps),
                    "--frames",
                    str(shots[-1] + 1),
                    "--checkpoint",
                    str(mark),
                    "--shots",
                    ",".join(map(str, shots)),
                ],
                check=True,
                stdout=subprocess.DEVNULL,
            )
            for frame in shots:
                (dst / f"{frame}.png").write_bytes(
                    (tmp / tag / f"frame-{frame:05d}.png").read_bytes()
                )


def build():
    source = LOCAL / "interface/evidence"

    def shot(frame):
        return Image.open(source / f"{frame}.png").convert("RGB")

    neutral = shot(4600)
    plate = neutral.copy()
    for box in [
        (32, 48, 128, 192),
        (160, 40, 256, 96),
        (160, 104, 256, 112),
        (232, 16, 296, 24),
    ]:
        plate.paste((0, 0, 0), box)
    target = Image.new("RGBA", (1472, 512))
    target.paste(plate, (0, 0))
    for i in range(96):
        addr = 0x4F6C0 + (i + 32) * 32
        glyph = Image.frombytes("P", (8, 8), b[addr : addr + 32], "raw", "P;4")
        glyph.putpalette(palette(0x13812))
        target.paste(glyph.convert("RGB"), (320 + i % 16 * 8, i // 16 * 8))
        letters = Image.new("RGBA", (8, 8))
        for y in range(7):
            for x in range(7):
                if glyph.getpixel((x, y)) == 9:
                    letters.paste((0, 0, 0, 255), (x, y, x + 2, y + 2))
                    letters.putpixel((x, y), (238, 238, 238, 255))
        target.paste(letters, (320 + i % 16 * 8, 120 + i // 16 * 8))
    standard = shot(4690)
    for j, (frame, x) in enumerate(
        [(4690, 32), (4600, 64), (4600, 96), (6280, 64), (5370, 96)]
    ):
        target.paste(shot(frame).crop((x, 48, x + 32, 72)), (320 + j * 32, 64))
    target.paste(standard.crop((160, 104, 192, 112)), (320, 96))
    for i, frame in enumerate([4930, 4820, 4600, 4690, 4890, 5620, 6280, 6400]):
        image = shot(frame)
        target.paste(image.crop((126, 12, 184, 27)), (480 + i * 64, 0))
        target.paste(image.crop((272, 54, 280, 62)), (480 + i * 64, 16))
    for idx, v in enumerate(catalog(b)):
        name = v["kind"]
        if name in BUILDINGS:
            n = BUILDINGS.index(name)
            addr = 0x6AFA8 + n * 102
            pointer = 0x8829C + n * 4
        else:
            n = MOBILE.index(name)
            addr = 0x6BC02 + n * 92
            pointer = 0x8F1C8 + n * 4
        panel = struct.unpack_from(">I", b, pointer)[0]
        thumbnail = icon(struct.unpack_from(">H", b, addr + 18)[0])
        target.paste(thumbnail, (idx % 12 * 96, 224 + idx // 12 * 88))
        if panel == 0x95CD0:
            im = thumbnail.resize((96, 56), 0)
        else:
            im = preview(panel)
            if name == "refinery":
                im.paste(shot(6900).crop((248, 88, 256, 96)), (88, 48))
        target.paste(im, (idx % 12 * 96, 248 + idx // 12 * 88))
    option_art(target, shot(4900))
    path = GAME / "assets/public/dune2/console.png"
    path.parent.mkdir(exist_ok=True, parents=True)
    target.save(path, optimize=True)


if __name__ == "__main__":
    if len(sys.argv) > 1:
        extract_panel(pathlib.Path(sys.argv[1]), LOCAL / "interface/evidence")
    build()
