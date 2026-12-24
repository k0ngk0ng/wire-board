import gzip
import json
import struct
import sys
from pathlib import Path

from oracle import GRID, ROM, Cartridge, position
from technology import HASH, LOCAL, MOBILE

OUT = LOCAL / "parity/evidence/encounter"
PALACE = 0xFF4EB8 + 196
HOUSES = ["harkonnen", "atreides", "ordos"]
SEEDS = [0xEC9CC, 0x11F2AB, 0x123456, 0x543210, 0x800001, 0x10000, 0xFFFFFF, 0x7FFFFF]
OPENINGS = {"arrakis8": 0xA452C0, "arrakis17": 0x48A5E0, "arrakis27": 0xA99401}


def save(name, payload):
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / (name + ".json")).write_text(
        json.dumps({"rom": HASH, **payload}, separators=(",", ":")) + "\n"
    )


def tracks(m):
    songs = {}
    for slot in range(18):
        label, driver = struct.unpack_from(">II", ROM, 0x87F3C + slot * 8)
        songs[driver] = ROM[label : label + 15].decode().strip()
    rotations = {}
    for name, seed in OPENINGS.items():
        m.reset()
        m.seed(seed)
        m.word(0xC8B8, 12)
        rows = []
        for _ in range(20):
            pick = (m.call(0x437E, "HH", 0, 4) & 65535) + 8
            m.call(0xA806, "H", pick)
            driver = m.word(0xC8BC)
            rows.append(
                {
                    "draw": pick,
                    "selected": m.word(0xC8B8),
                    "driver": driver,
                    "frames": m.word(0xC574),
                    "name": songs[driver],
                    "state": m.seed(),
                }
            )
        rotations[name] = rows
    save("tracks", {"openings": OPENINGS, "rotations": rotations})


def field_units(m):
    return {i: a for i in range(102) if m.word((a := 0xFF1000 + i * 140) + 4) & 1}


def activate(m, h, seed, target):
    a = PALACE
    m.landscape(0)
    m.long(a + 10, 0x1F001900)
    for y in range(31, 34):
        for x in range(25, 28):
            m.long(GRID + 4 * (64 * y + x), 0x08F2803)
    m.byte(a + 8, h)
    m.word(0xC274, h)
    m.long(0xD5AC, a)
    m.long(0xD5A8, 0x6B072)
    m.call(0x2291E, "H", h)
    house = m.reg(8)
    m.long(0xC204, house)
    m.word(house + 4, 3)
    m.long(house + 34, position(26, 32))
    m.word(0xC1A8, target)
    m.seed(seed)
    before = field_units(m)
    ok = m.call(0x22CC4, "I", a) & 65535
    result = {
        "house": HOUSES[h],
        "seed": seed,
        "target": target,
        "lock": m.word(a + 78),
        "charge": m.word(a + 86),
        "accepted": ok,
        "units": [],
        "flight": [],
    }
    if not ok:
        raise ValueError(result)
    if h == 0:
        m.call(0x2313A, "H", target)
    result["state"] = m.seed()
    for i, p in field_units(m).items():
        if i in before:
            continue
        k = m.byte(p + 2)
        if k == 18:
            result.update(
                origin=[m.word(p + 12), m.word(p + 10)],
                goal=[m.word(p + 80), m.word(p + 78)],
                angle=m.byte(p + 106),
            )
            for n in range(100):
                if m.advance(p, n):
                    break
                result["flight"].append(
                    [m.word(p + 12), m.word(p + 10), m.byte(p + 106)]
                )
            else:
                raise ValueError("missile lifetime")
            last = m.word(0xD2FC)
            effects = []
            for _ in range(17):
                if not last:
                    break
                effects.append([m.word(last + 2), m.word(last)])
                last = m.word(last + 14)
            result["blasts"] = effects[::-1]
        else:
            result["units"].append(
                [
                    k,
                    m.word(p + 12) >> 8,
                    m.word(p + 10) >> 8,
                    m.word(p + 18),
                    m.byte(p + 106),
                    m.byte(p + 8),
                ]
            )
    return result


def palace(m):
    groups = []
    for h in range(3):
        for seed in SEEDS:
            for target in [2080, 65, 62 * 64 + 62, 33 * 64 + 51] if h == 0 else [2080]:
                groups.append(activate(m, h, seed, target))
    m.reset()
    m.word(PALACE + 78, 2)
    m.word(PALACE + 86, 3)
    m.word(PALACE + 6, 0x180)
    ticks = []
    for i in range(450):
        if i == 260:
            m.word(PALACE + 6, 0x80)
        last = m.long(0xD598)
        m.q.step()
        if m.long(0xD598) != last:
            ticks.append(
                [
                    i + 1,
                    m.long(0xD598),
                    m.word(PALACE + 78),
                    m.word(PALACE + 86),
                    m.word(PALACE + 6) >> 8 & 1,
                ]
            )
    save("palace", {"groups": groups, "ticks": ticks})


def record(m):
    events = []
    timer = []
    music = []
    for i in range(521, 37001):
        m.q.run()
        if i % 300 == 0:
            m.q.output.clear()
        if i < 31700:
            continue
        if i < 36200:
            units = [
                [
                    j,
                    m.byte(a + 2),
                    m.byte(a + 8),
                    m.byte(a + 86),
                    m.word(a + 18),
                    m.long(a + 10),
                    m.word(a + 90),
                    m.word(a + 82),
                ]
                for j, a in field_units(m).items()
                if m.byte(a + 2) <= 24
            ]
            events.append(
                [
                    i,
                    m.long(0xC598),
                    m.long(0xDE98),
                    m.long(0xDE94),
                    m.word(0xC8BC),
                    m.word(0xC574),
                    m.seed(),
                    units,
                ]
            )
        if not music or music[-1][1] != m.word(0xC8BC):
            music.append(
                [
                    i,
                    m.word(0xC8BC),
                    m.word(0xC574),
                    m.word(0xC8B8),
                    m.long(0xC598),
                    m.seed(),
                    m.q.checkpoint()[72638],
                ]
            )
        if not timer or m.long(0xD598) != timer[-1][1]:
            timer.append([i, m.long(0xD598), m.long(0xC598)])
    return {"tracks": music, "timer": timer, "events": events}


def skirmish(m, cached):
    z = json.loads(cached.read_text()) if cached else record(m)
    prev = {}
    deadlines = []
    shots = []
    hits = []
    volleys = []
    fired = {}
    ticks = {}
    for frame, _, deadline, _, driver, _, _, units in z["events"]:
        if not deadlines or deadline != deadlines[-1][1]:
            deadlines.append([frame, deadline])
        actors = {u[0]: u for u in units}
        for j, k, owner, delay, hp, loc, target, origin in units:
            if j not in prev:
                continue
            if k >= len(MOBILE) or k != prev[j][1]:
                continue
            if hp < prev[j][4]:
                hits.append([frame, j, hp])
            if delay > prev[j][3]:
                if j in fired:
                    prior = fired[j]
                    if (
                        prior["target"] == target
                        and prior["point"] == loc
                        and j in ticks
                    ):
                        volleys.append(
                            {
                                "slot": j,
                                "kind": MOBILE[k],
                                "frames": frame - prior["frame"],
                                "counter": prior["counter"],
                                "spent": ticks[j],
                                "start": prior["frame"],
                                "next": frame,
                            }
                        )
                fired[j] = {
                    "frame": frame,
                    "slot": j,
                    "kind": MOBILE[k],
                    "target": target,
                    "point": loc,
                    "counter": delay,
                    "track": driver,
                }
                shots.append(fired[j])
                ticks[j] = 0
            if delay < prev[j][3] and j in ticks:
                ticks[j] += prev[j][3] - delay
        prev = actors
    save(
        "battle",
        {
            "tracks": z["tracks"],
            "shots": shots,
            "hits": hits,
            "volleys": volleys,
            "deadlines": deadlines,
            "palaceCycles": [t[:3] for t in z["timer"]],
        },
    )
    (OUT / "battle-ram.json.gz").write_bytes(
        gzip.compress(json.dumps(z["events"], separators=(",", ":")).encode(), mtime=0)
    )


def main():
    part = sys.argv[2]
    m = Cartridge(Path(sys.argv[1]))
    try:
        if part == "battle":
            skirmish(m, Path(sys.argv[3]) if len(sys.argv) > 3 else None)
        elif part == "tracks":
            tracks(m)
        elif part == "palace":
            palace(m)
        else:
            raise ValueError(part)
    finally:
        m.q.close()


if __name__ == "__main__":
    main()
