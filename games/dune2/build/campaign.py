import hashlib
import json
import sys
from pathlib import Path

from replay import Replay
from technology import GAME, LOCAL, read

HOMES = {
    8: [(22, 42), (51, 5), (11, 20)],
    17: [(13, 29), (48, 8), (53, 44)],
    27: [(43, 43), (10, 16), (48, 6)],
}
EVIDENCE = LOCAL / "campaign/evidence"


def select(q, word):
    n = 0
    for ch in word:
        k = ch - 65
        for _ in range(abs(k // 10 - n // 10)):
            q.tap(5 if k // 10 > n // 10 else 4, 10)
        for _ in range(abs(k % 10 - n % 10)):
            q.tap(7 if k % 10 > n % 10 else 6, 10)
        q.tap(1, 10)
        n = k
    for _ in range(11):
        q.tap(1, 155)


def main():
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    b = read()

    def ptr(p):
        return int.from_bytes(b[p : p + 4], "big")

    q = Replay(Path(sys.argv[1]))
    q.start()
    q.tap(3, 120)
    for _ in range(5):
        q.tap(5)
    q.tap(1, 90)
    checkpoint = q.checkpoint()
    maps = {}
    for i in range(6):
        house = "HAO"[i % 3]
        num = 8 + i // 3
        tag = house + str(num)
        record = 0x52C7C + 8 * (i % 3 * 9 + num - 1)
        if b[ptr(record) : ptr(record) + 12] != f"SCEN{house}00{num}.INI".encode():
            raise ValueError(tag)
        address = ptr(record + 4)
        p = b.index(b"\x01S", address, address + 125)
        idx = int.from_bytes(b[p + 2 : p + 4], "big")
        addr = ptr(0x1B276 + (idx - 1) * 4)
        raw = b[addr : addr + 4096].replace(b"\xb0", b"\x7f").replace(b"\xc0", b"\xbf")
        q.restore(checkpoint)
        select(q, b[0x20CD6 + i * 11 : 0x20CE0 + i * 11])
        if i == 0:
            resume = q.checkpoint()
            observe(q)
            q.restore(resume)
        if i == 2:
            q.tap(1, 80)
        q.step(160)
        q.picture().save(EVIDENCE / (tag + ".png"))
        actual = q.ram()[0x6C98:0x7C98]
        if actual != raw:
            raise ValueError(tag + " 地形与运行记录不一致")
        (EVIDENCE / (tag + ".bin")).write_bytes(actual)
        ground = "".join(
            {0: "s", 1: "r", 2: "d", 3: "d", 5: "r", 6: "m", 7: "m", 8: "l", 9: "h"}[
                b[0x5818 + x]
            ]
            for x in raw
        )
        m = maps.setdefault(
            raw,
            {
                "code": "arrakis" + str(idx),
                "index": idx,
                "address": hex(addr),
                "width": 64,
                "height": 64,
                "homes": HOMES[idx],
                "sha256": hashlib.sha256(raw).hexdigest(),
                "sources": [],
                "spice": ground.count("l") + ground.count("h"),
                "original": "".join(str(b[0x5818 + k]) for k in raw),
            },
        )
        m["sources"].append({"name": tag, "offset": hex(address), "field": hex(p)})
    q.close()
    if len(maps) != 3:
        raise ValueError("地图数异常")
    rows = ["package dune2", "", "var campaigns = map[string]landscape{", '"rift": riftLandscape(),']
    for m in sorted(maps.values(), key=lambda m: m["index"]):
        homes = ",".join(f"{{{x},{y}}}" for x, y in m["homes"])
        field = m.pop("original")
        rows.append('"' + m["code"] + '":readLandscape([3]Point{' + homes + "},")
        rows.append(
            "+\n".join('"' + field[k : k + 64] + '"' for k in range(0, 4096, 64)) + "),"
        )
        print(m["code"], m["sources"])
    (GAME / "server/landscapes.go").write_text("\n".join([*rows, "}", ""]))
    (EVIDENCE / "maps.json").write_text(
        json.dumps(list(maps.values()), indent=2) + "\n"
    )


def observe(q):
    import ctypes

    samples = []
    prev = {}
    for tick in range(34000):
        q.step()
        if tick < 32800:
            continue
        row = ctypes.string_at(q.memory + 0x1000, 140 * 65)
        for idx in [25, 26, 59, 60, 61, 62, 63, 64]:
            a = idx * 140
            val = row[a + 87]
            if val > prev.get(idx, 255):
                samples.append([tick, idx, row[a + 3], val])
            prev[idx] = val
    if not samples:
        raise ValueError("未观察到装填")
    (EVIDENCE / "timing.json").write_text(
        json.dumps({"fps": q.fps, "scenario": "H8", "events": samples}, indent=2) + "\n"
    )


if __name__ == "__main__":
    main()
