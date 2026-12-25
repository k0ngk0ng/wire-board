import hashlib
import json
from pathlib import Path
import struct
import sys

import replay
from oracle import Cartridge, ROM, TARGET, GRID, position
from technology import ROOT, HASH


def sample(core):
    out = ROOT / ".local/dune2/final-map-study/aircraft"
    work = out / "tmp"
    work.mkdir(parents=True, exist_ok=True)
    replay.LOCAL = work
    machine = Cartridge(core)
    rows = []
    try:
        for kind in [0, 1, 9]:
            machine.landscape(0)
            machine.call(0x468B2, "HHHIH", 65535, kind, 0, position(32, 32), 64)
            unit = machine.reg(8)
            if not 0xFF1000 <= unit < 0xFF4E00:
                raise ValueError((kind, hex(unit)))
            record = 0x6BC00 + kind * 92
            start = {"unit": hex(unit), "action": machine.byte(unit + 84), "defaultAction": struct.unpack_from(">H", ROM, record + 40)[0]}
            for i in range(100):
                other = 0xFF1000 + i * 140
                if other not in [unit, TARGET]:
                    machine.word(other + 4, machine.word(other + 4) & ~1)
            machine.byte(TARGET + 2, 9)
            machine.byte(TARGET + 8, 1)
            machine.long(TARGET + 10, position(36, 32))
            machine.long(GRID + 4 * (32 * 64 + 36), 0x8F1941)
            trace = []
            for n in range(120):
                machine.long(0xC598, 2000 + n)
                machine.call(0x43784)
                if n % 5 == 0:
                    trace.append({"clock": n, "action": machine.byte(unit + 84), "position": [machine.word(unit + 12), machine.word(unit + 10)], "goal": hex(machine.long(unit + 78)), "target": hex(machine.word(unit + 90)), "enemyHP": machine.word(TARGET + 18)})
            rows.append({"kind": kind, "start": start, "trace": trace})
        (out / "original.json").write_text(json.dumps({"rom": HASH, "core": hashlib.sha256(core.read_bytes()).hexdigest(), "method": "native allocation at 0x468b2 then md_update with a controlled enemy tile; no player order", "samples": rows}, indent=2))
        print(json.dumps(rows, indent=2))
    finally:
        machine.q.close()


if __name__ == "__main__":
    sample(Path(sys.argv[1]))
