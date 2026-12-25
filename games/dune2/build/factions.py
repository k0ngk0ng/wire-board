import hashlib
import json
from pathlib import Path
import struct
import sys

import replay
from campaign import select
from technology import ROOT, HASH, BUILDINGS, MOBILE, read


def sample(core):
    out = ROOT / ".local/dune2/factions"
    work = out / "tmp"
    work.mkdir(parents=True, exist_ok=True)
    replay.LOCAL = work
    rom = read()
    rows = []
    q = replay.Replay(core)
    try:
        q.start()
        q.tap(3, 120)
        for _ in range(5):
            q.tap(5)
        q.tap(1, 90)
        menu = q.checkpoint()
        for i in range(3):
            q.restore(menu)
            select(q, rom[0x20CD6 + i * 11:0x20CE0 + i * 11])
            q.step(160)
            q.output.clear()
            m = q.ram()
            units = []
            for slot in range(100):
                a = 0x1000 + slot * 140
                kind = m[a + 2]
                if m[a + 4] & 16 and kind < len(MOBILE):
                    units.append({"slot": slot, "kind": MOBILE[kind], "owner": m[a + 8], "hp": int.from_bytes(m[a + 18:a + 20], "big"), "baseHP": struct.unpack_from(">H", rom, 0x6BC00 + kind * 92 + 16)[0], "x": m[a + 12], "y": m[a + 10]})
            buildings = []
            for slot in range(75):
                a = 0x4EB8 + slot * 98
                if m[a + 4] & 16 and m[a + 2] < len(BUILDINGS):
                    buildings.append({"slot": slot, "kind": BUILDINGS[m[a + 2]], "owner": m[a + 8], "x": m[a + 12], "y": m[a + 10]})
            tag = "HAO"[i] + "8"
            q.picture().save(out / (tag + ".png"))
            rows.append({"mission": tag, "actor": int.from_bytes(m[0xC274:0xC276], "big"), "level": int.from_bytes(m[0xC050:0xC052], "big"), "units": units, "buildings": buildings})
        words = []
        for word in [b"EMPEROR", b"Emperor", b"SARDAUKAR", b"Sardaukar", b"FREMEN", b"Fremen"]:
            start = 0
            while (at := rom.find(word, start)) >= 0:
                words.append({"word": word.decode(), "address": hex(at), "context": rom[max(0, at - 20):at + 65].decode("ascii", errors="replace")})
                start = at + len(word)
        (out / "original.json").write_text(json.dumps({"rom": HASH, "core": hashlib.sha256(core.read_bytes()).hexdigest(), "method": "original cartridge passwords H8/A8/O8; initial object RAM sampled without mutation", "names": words, "samples": rows}, indent=2))
        print(json.dumps({"names": words, "owners": [{"mission": r["mission"], "units": sorted(set(u["owner"] for u in r["units"])), "buildings": sorted(set(u["owner"] for u in r["buildings"]))} for r in rows]}, indent=2))
    finally:
        q.close()


if __name__ == "__main__":
    sample(Path(sys.argv[1]))
