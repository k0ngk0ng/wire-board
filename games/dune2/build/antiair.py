import hashlib
import json
from pathlib import Path
import sys

import replay
from oracle import Cartridge, ROM, TARGET, position
from technology import ROOT


def sample(core):
    out = ROOT / ".local/dune2/final-map-study/antiair"
    work = out / "tmp"
    work.mkdir(parents=True, exist_ok=True)
    replay.LOCAL = work
    machine = Cartridge(core)
    rows = []
    try:
        for air in [False, True]:
            launch = machine.tower(16, 5, 0)
            projectile = 0xFF1000 + 12 * 140
            machine.byte(TARGET + 2, 1 if air else 9)
            machine.word(TARGET + 4, machine.word(TARGET + 4) | 4)
            for i in range(100):
                unit = 0xFF1000 + i * 140
                if unit not in [projectile, TARGET]:
                    machine.word(unit + 4, machine.word(unit + 4) & ~1)
            trace = []
            for n in range(22):
                machine.long(TARGET + 10, position(37, 32 - min(5, n // 3)))
                machine.long(0xC598, 2000 + n)
                machine.call(0x43784)
                row = {
                    "step": n,
                    "target": [machine.word(TARGET + 12), machine.word(TARGET + 10)],
                    "position": [machine.word(projectile + 12), machine.word(projectile + 10)],
                    "goal": [machine.word(projectile + 80), machine.word(projectile + 78)],
                    "angle": machine.byte(projectile + 106),
                    "desired": machine.byte(projectile + 105),
                    "life": machine.byte(projectile + 86),
                    "flags": machine.word(projectile + 4),
                    "targetRef": machine.word(projectile + 90),
                }
                trace.append(row)
                if not row["flags"] & 1:
                    break
            rows.append({"air": air, "launch": launch, "trace": trace})
        report = {
            "rom": hashlib.sha256(ROM).hexdigest(),
            "core": hashlib.sha256(core.read_bytes()).hexdigest(),
            "method": "Cartridge functions: md_towerFire then md_update; controlled target positions; other unit logic disabled",
            "samples": rows,
        }
        (out / "original.json").write_text(json.dumps(report, indent=2))
        print(json.dumps(report, indent=2))
    finally:
        machine.q.close()


if __name__ == "__main__":
    sample(Path(sys.argv[1]))
