import base64
import ctypes
import hashlib
import json
import struct
import subprocess
import sys
from pathlib import Path

from art import b, build_atlas, palette, screen, terrain_tile, unpack
from campaign import select
from PIL import Image, ImageChops
from replay import Replay
from technology import BUILDINGS, GAME, LOCAL, MOBILE
from traces import Sequence, opening_sequence

OUT = LOCAL / "parity/evidence"
MEDIA = GAME / "assets/public/dune2"
VRAM = 74789


def word(buf, at):
    return int.from_bytes(buf[at : at + 2], "big")


def ptr(at):
    return int.from_bytes(b[at : at + 4], "big")


def video_memory(raw):
    if not raw.startswith(b"GENPLUS-GX 1.7.6"):
        raise ValueError("未知状态格式")
    data = bytearray(raw[VRAM : VRAM + 65536])
    data[::2], data[1::2] = data[1::2], data[::2]
    return bytes(data)


def colors(bank):
    base = palette(0x137F2 + bank * 32)
    if not bank:
        base[18:24] = [205, 101, 0, 172, 32, 0]
    return base


def tile(g, index):
    return terrain_tile(g, index).convert("RGB")


def map_art(g, raw):
    ground = Image.new("RGB", (2048, 2048))
    tiles = {k: tile(g, k) for k in set(raw)}
    for i, k in enumerate(raw):
        ground.paste(tiles[k], (i % 64 * 32, i // 64 * 32))
    return ground


def scene(q, idx):
    faction = idx % 3
    number = 8 + idx // 3
    tag = "HAO"[faction] + str(number)
    start = ptr(0x52C80 + 8 * (faction * 9 + number - 1))
    end = next(n for n in range(start, start + 3200, 2) if word(b, n) == 65535)
    p = b.index(b"\x01S", start, start + 125)
    map_id = word(b, p + 2)
    addr = ptr(0x1B276 + (map_id - 1) * 4)
    data = b[addr : addr + 4096].replace(b"\xb0", b"\x7f").replace(b"\xc0", b"\xbf")
    money = word(b, b.index(bytes([2 + faction, 0x43]), p, p + 80) + 2)
    units = []
    for i in range(p, end, 2):
        seq, h, k, hp, loc = struct.unpack_from(">5H", b, i)
        if h == faction and seq >> 8 == 8 and hp == 256 and k < len(MOBILE):
            units.append([MOBILE[k], loc % 64, loc // 64])
    m = q.ram()

    def active(a):
        return (
            m[a + 4] & 16 and m[a + 8] == faction and m[a + 10] < 64 and m[a + 12] < 64
        )

    vehicles = [
        [MOBILE[m[a + 2]], m[a + 12], m[a + 10]]
        for a in range(0x1000, 0x1000 + 100 * 140, 140)
        if active(a) and m[a + 2] < 18
    ]
    buildings = [
        a
        for a in range(0x4EB8, 0x4EB8 + 75 * 98, 98)
        if active(a) and m[a + 2] < len(BUILDINGS)
    ]
    kinds = [BUILDINGS[m[a + 2]] for a in buildings]
    if kinds != ["yard"] or units != vehicles or money != word(m, 0xC056):
        raise ValueError((tag, units, vehicles, kinds, money, word(m, 0xC056)))
    x, y = m[buildings[0] + 12], m[buildings[0] + 10]
    observed = m[0x6C98:0x7C98]
    if observed != data:
        raise ValueError("底图不一致")
    raw = q.picture()
    raw.save(OUT / (tag + ".png"))
    video = video_memory(q.checkpoint())
    ground = map_art(video, data)
    emblem = b.index(video[0x2BE * 32 : 0x2C2 * 32], 0x690C, 0x6D0C)
    angles = [0, 4, 1, 5, 2, 6, 3, 7]

    def facing(value):
        return angles[((value + 16) // 32) % 8]

    actors = []
    for a in range(0x1000, 0x1000 + 140 * 100, 140):
        if not active(a) or m[a + 2] >= 18:
            continue
        actors.append(
            {
                "kind": MOBILE[m[a + 2]],
                "x": m[a + 12],
                "y": m[a + 10],
                "face": facing(m[a + 106]),
                "turret": facing(m[a + 109]),
            }
        )

    ground.convert(
        "P", palette=Image.Palette.ADAPTIVE, colors=64, dither=Image.Dither.NONE
    ).save(MEDIA / f"arrakis{map_id}.png", optimize=True)
    rendered = ground.crop((x * 32 - 121, y * 32 - 89, x * 32 + 199, y * 32 + 135))
    delta = ImageChops.difference(raw, rendered)
    mismatch = total = 0
    for col in range(-3, 5):
        for row in range(-2, 4):
            if -1 <= col <= 2 and -1 <= row <= 2 or (col >= 3 and row >= 1) or col == 4:
                continue
            if any(i == x + col and j == y + row for _, i, j in vehicles):
                continue
            sx = 121 + 32 * col
            sy = 89 + 32 * row
            region = delta.crop((sx, sy, sx + 32, sy + 32))
            total += 1024
            mismatch += sum(pixel != (0, 0, 0) for pixel in region.get_flattened_data())
    if mismatch:
        raise ValueError((tag, mismatch, total))
    explored = bytearray(512)
    for i in range(4096):
        if m[0x7D9E + i * 4] & 8:
            explored[i >> 3] |= 1 << (i & 7)
    cells = [word(m, 0x7D9C + i * 4) & 511 for i in range(4096)]
    walls = []
    for n, wall_tile in enumerate(cells):
        if 0x22 <= wall_tile <= 0x2D:
            mask = 0
            for side, adj in enumerate([n - 64, n + 1, n + 64, n - 1]):
                if (
                    0 <= adj < 4096
                    and abs(n % 64 - adj % 64) <= 1
                    and 0x22 <= cells[adj] <= 0x2D
                ):
                    mask |= 1 << side
            walls.append({"cell": n, "tile": wall_tile, "mask": mask})
    return tag, {
        "walls": walls,
        "explored": base64.b64encode(explored).decode(),
        "id": map_id,
        "lamp": (emblem - 0x690C) // 128,
        "actors": actors,
        "selected": 0x794 in patterns(q),
        "bracket": 0x7C4 in patterns(q),
        "terrain": "".join(
            {0: "s", 1: "r", 2: "d", 3: "d", 5: "r", 6: "m", 7: "m", 8: "l", 9: "h"}[
                b[0x5818 + n]
            ]
            for n in data
        ),
        "position": [x, y],
        "offset": hex(start),
        "money": money,
        "vehicles": units,
        "live": vehicles,
        "structures": kinds,
        "terrainMatches": len(data),
        "groundPixels": total,
        "groundMismatch": mismatch,
    }


def effect_art(g):
    sheet = Image.new("RGBA", (16 * 32, 24 * 32))
    for idx, count, size, bank in [
        (153, 3, 16, 2),
        (159, 3, 24, 0),
        (174, 1, 8, 0),
        (180, 3, 24, 0),
        (183, 5, 24, 2),
        (188, 5, 24, 2),
        (198, 5, 24, 0),
        (208, 5, 24, 3),
        (213, 1, 32, 0),
        (218, 5, 32, 0),
        (223, 3, 16, 0),
        (263, 5, 16, 2),
        (273, 5, 8, 2),
        (278, 5, 24, 0),
    ]:
        addr = ptr(0x60E84 + idx * 8) & 0xFFFFFF
        raw = (
            b[addr : addr + count * size * size // 2]
            if idx in (174, 180, 218, 278)
            else unpack(addr)[0]
        )
        for j in range(count):
            h = 16 if idx == 180 else size
            cols, rows = size // 8, h // 8
            piece = screen(
                raw,
                [(j * cols + x) * rows + y for y in range(rows) for x in range(cols)],
                cols,
            )
            piece.putpalette(colors(bank))
            piece.info["transparency"] = 0
            x = (idx + j) % 16 * 32 + (32 - size) // 2
            y = (idx + j) // 16 * 32 + (32 - h) // 2
            sheet.paste(piece.convert("RGBA"), (x, y))
    for n in range(6):
        sheet.paste(tile(g, 0x138 + n), (n // 2 * 32, 640 + n % 2 * 32))
    sheet.paste(tile(g, 0x7F), (96, 640))
    sheet.paste(tile(g, 0xBF), (128, 640))
    for index in range(20):
        sheet.paste(
            tile(g, 0x152 + index), ((index % 16) * 32, 704 + (index // 16) * 32)
        )
    for index in range(12):
        sheet.paste(terrain_tile(g, index + 1, True), ((index + 4) * 32, 736))
    sheet.save(MEDIA / "effects.png", optimize=True)
    preview = Image.new("RGB", (768, 256))
    for i, idx in enumerate([8, 17, 27]):
        full = Image.open(MEDIA / f"arrakis{idx}.png").convert("RGB")
        preview.paste(full.resize((256, 256), Image.Resampling.LANCZOS), (i * 256, 0))
    preview.save(MEDIA / "maps.webp", quality=95, method=6)


def camera(name):
    return subprocess.Popen(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-y",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-s",
            "320x224",
            "-framerate",
            "25",
            "-i",
            "pipe:0",
            "-vf",
            "scale=960:672:flags=neighbor",
            "-c:v",
            "libx264",
            "-crf",
            "14",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            str(OUT / (name + ".mp4")),
        ],
        stdin=subprocess.PIPE,
    )


def finish(movie):
    movie.stdin.close()
    if movie.wait():
        raise RuntimeError("无法完成录制")


def patterns(q):
    g = video_memory(q.checkpoint())
    seen = set()
    n = 0
    for _ in range(80):
        _, link, attr, _ = struct.unpack_from(">4H", g, 0xF000 + n * 8)
        seen.add(attr & 2047)
        n = link & 127
        if not n:
            break
    return seen


def battle(q, trace):
    movie = camera("md-combat")
    for i in range(0, 31800, 25):
        q.step(25)
        player = q.checkpoint()[72638]
        if not trace.changes or trace.changes[-1][1] != player:
            trace.changes.append([i + 25, player])
    launched = hits = 0
    shots = set()
    blasts = set()
    for j in range(1750):
        q.step()
        if j % 2:
            continue
        if j >= 500:
            movie.stdin.write(q.picture().tobytes())
        trace.capture(video_memory(q.checkpoint()), 31801 + j)
        seen = patterns(q)
        flying = {
            0x6C6,
            0x6D0,
            0x6D1,
            0x6D2,
            0x6D3,
            0x6D4,
            0x6D5,
            0x6D9,
            0x6DD,
            0x6E1,
            0x6E5,
        }.intersection(seen)
        exploding = (
            set(range(0x419, 0x473)) | set(range(0x3B6, 0x3E3)) | {0x573, 0x577, 0x57B}
        ).intersection(seen)
        shots.update(flying)
        blasts.update(exploding)
        if flying:
            launched += 1
        if exploding:
            hits += 1
    finish(movie)
    return {
        "projectiles": launched,
        "hits": hits,
        "shotTiles": sorted(shots),
        "impactTiles": sorted(blasts),
        "window": [32300, 33550],
    }


def mining(q, trace):
    inputs = json.loads((GAME / "tests/reference-inputs.json").read_text())
    keys = {
        n: sum(1 << i for i in a["buttons"])
        for a in inputs
        for n in range(a["start"], a["end"] + 1)
    }
    movie = camera("md-refinery")
    p = q.memory + 0x1000 + 42 * 140
    counters = {}
    before = -1
    peak = 0
    bank = 0
    transactions = []
    health = []
    frames = set()
    for n in range(3801, 19601):
        q.key = keys.get(n, 0)
        q.run()
        if n == 8500:
            state = q.checkpoint()
            for _ in range(96):
                q.key = (1 << 4) | (1 << 6)
                q.run()
            for i in range(180):
                q.step()
                if i % 2:
                    continue
                trace.capture(video_memory(q.checkpoint()), 8500 + 96 + i + 1, True)
                frames.update(patterns(q) & {0x39A, 0x39E, 0x3A2})
                if i >= 42:
                    movie.stdin.write(q.picture().tobytes())
            q.restore(state)
        if n < 8000:
            continue
        if 14400 <= n < 15100:
            trace.guide(q, n, video_memory(q.checkpoint()))
        row = ctypes.string_at(p, 140)
        cargo = row[95]
        if n in (8000, 14866, 14924, 14965):
            ram = q.ram()
            buildings = []
            for slot in range(64):
                address = 0x4EB8 + 98 * slot
                kind = ram[address + 2]
                owner = ram[address + 8]
                if (
                    kind < len(BUILDINGS)
                    and ram[address + 4] & 16
                    and owner == ram[0x1000 + 42 * 140 + 8]
                ):
                    buildings.append(
                        {
                            "kind": BUILDINGS[kind],
                            "slot": slot,
                            "health": word(ram, address + 18),
                            "link": ram[address + 3],
                            "owner": owner,
                        }
                    )
            health.append({"frame": n, "buildings": buildings, "cargo": cargo})
        if row[3] != 16:
            raise ValueError("采集车槽位变化")
        if cargo > 0:
            counters.setdefault("first", n)
        peak = max(peak, cargo)
        harvested = sum(
            ctypes.c_uint16.from_address(q.memory + address).value
            for address in (0xC09E, 0xC0A0)
        )
        if cargo == 100:
            counters.setdefault("loaded", n)
        if n > 14500 and row[13] == 28 and row[11] == 38:
            counters.setdefault("entered", n)
        if cargo < before:
            counters.setdefault("paid", n)
            transactions.append(
                {"frame": n, "units": before - cargo, "credits": harvested - bank}
            )
        if before > 0 and cargo == 0:
            counters.setdefault("emptied", n)
        if "emptied" in counters and row[11] != 38:
            counters.setdefault("left", n)
        before = cargo
        bank = harvested
        if n % 2 == 0 and (14720 <= n < 15068 or 19140 <= n < 19490):
            movie.stdin.write(q.picture().tobytes())
        if n in [14840, 14920, 19340]:
            q.picture().save(OUT / f"refinery-{n}.png")
    finish(movie)
    (OUT / "rules").mkdir(exist_ok=True, parents=True)
    (OUT / "rules/bay-health.json").write_text(json.dumps(health, indent=2) + "\n")
    return {
        **counters,
        "frames": sorted(frames),
        "full": peak,
        "multiplier": sum(t["credits"] for t in transactions) // peak,
        "transfers": transactions,
    }


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    MEDIA.mkdir(parents=True, exist_ok=True)
    q = Replay(Path(sys.argv[1]))
    q.start()
    first = q.checkpoint()
    q.tap(3, 120)
    for _ in range(5):
        q.tap(5)
    q.tap(1, 90)
    key = q.checkpoint()
    stats = {"rom": hashlib.sha256(b).hexdigest(), "fps": q.fps, "starts": {}}
    motion = {}
    for i in range(6):
        q.restore(key)
        select(q, b[0x20CD6 + i * 11 : 0x20CE0 + i * 11])
        if i == 0:
            attack = q.checkpoint()
        if i == 2:
            q.tap(1, 80)
        q.step(520)
        tag, info = scene(q, i)
        print(tag, info["structures"], info["money"], info["groundPixels"], flush=True)
        stats["starts"][tag] = info
        snapshot = q.checkpoint()
        motion[tag] = opening_sequence(q, tag, i % 3, b, video_memory)
        q.restore(snapshot)
    (OUT / "md/openings.json").write_text(json.dumps(motion) + "\n")
    build_atlas(video_memory(q.checkpoint()))
    effect_art(video_memory(q.checkpoint()))
    q.restore(first)
    trace = Sequence()
    stats["harvest"] = mining(q, trace)
    print({k: v for k, v in stats["harvest"].items() if k != "transfers"}, flush=True)
    q.restore(attack)
    stats["combat"] = battle(q, trace)
    trace.finish()
    print(stats["combat"], flush=True)
    q.close()
    (OUT / "original.json").write_text(json.dumps(stats, indent=2) + "\n")
    manifest = GAME / "assets/runtime-manifest.json"
    catalog = json.loads(manifest.read_text())
    entries = {v["urlPath"]: v for v in catalog["entries"]}
    for filename in [
        "atlas.png",
        "effects.png",
        "arrakis8.png",
        "arrakis17.png",
        "arrakis27.png",
        "maps.webp",
    ]:
        path = "/dune2/" + filename
        data = (MEDIA / filename).read_bytes()
        entries[path] = {
            "urlPath": path,
            "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
            "mime": "image/" + filename.split(".")[-1],
        }
    catalog["entries"] = [entries[p] for p in sorted(entries)]
    manifest.write_text(json.dumps(catalog, indent=2) + "\n")


if __name__ == "__main__":
    main()
