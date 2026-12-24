import hashlib
import json
import subprocess
import sys
from array import array
from pathlib import Path

from replay import Replay
from technology import GAME, LOCAL, read

CLIPS = {
    0: "target",
    1: "menu",
    2: "select",
    3: "invalid",
    4: "building",
    5: "placement",
    10: "rifle",
    12: "machinegun",
    14: "cannon",
    15: "rocket",
    16: "sonic",
    17: "missile",
    19: "gas",
    21: "worm",
    22: "explosion",
    24: "destroy",
    31: "complete",
    32: "approach",
    33: "under-attack",
    34: "death-hand",
    35: "yes-sir",
    36: "acknowledged",
    37: "moving-out",
    38: "reporting",
}


def encode(name, pcm, rate, index, source):
    samples = array("h", pcm)
    peaks = [max(map(abs, samples[k : k + 882])) for k in range(0, len(samples), 882)]
    active = [i for i, p in enumerate(peaks) if p > 18]
    if not active:
        raise ValueError(name)
    start = max(0, active[0] - 1) * 1764
    end = (active[-1] + 4) * 1764
    trimmed = pcm[start:end]
    out = GAME / "assets/public/dune2/audio"
    out.mkdir(parents=True, exist_ok=True)
    file = out / (name + ".flac")
    args = ["ffmpeg", "-nostdin", "-loglevel", "error", "-y"]
    subprocess.run(
        [
            *args,
            "-f",
            "s16le",
            "-ar",
            str(rate),
            "-ac",
            "2",
            "-i",
            "pipe:0",
            "-c:a",
            "flac",
            "-compression_level",
            "8",
            str(file),
        ],
        input=trimmed,
        check=True,
    )
    decoded = subprocess.check_output([*args, "-i", str(file), "-f", "s16le", "pipe:1"])
    if trimmed != decoded:
        raise ValueError("音源回读失败 " + name)
    digest = lambda v: hashlib.sha256(v).hexdigest()
    return {
        "file": "audio/" + file.name,
        "source": source,
        "slot": index,
        "frames": len(decoded) // 4,
        "rate": rate,
        "channels": 2,
        "bits": 16,
        "peak": max(peaks),
        "pcm": digest(trimmed),
        "decoded": digest(decoded),
        "sha256": digest(file.read_bytes()),
        "size": file.stat().st_size,
    }


def additions(q, options, b, records):
    for i, name in {
        6: "countdown",
        7: "spending",
        8: "earning",
        18: "drop",
        23: "heavy",
        25: "multi",
        26: "dud",
        27: "scream",
    }.items():
        q.restore(options)
        q.tap(1, 28)
        for _ in range(4):
            q.tap(5, 14)
        for _ in range(i):
            q.tap(7, 15)
        q.step(70)
        q.output.clear()
        q.tap(1, 220)
        records[name] = encode(
            name,
            q.output,
            q.rate,
            i,
            b[0x20990 + i * 16 : 0x2099F + i * 16].decode().strip(),
        )
    music(
        q,
        options,
        b,
        records,
        [(3, "lego"), (4, "turbulence"), (6, "command"), (7, "trenching")],
    )


def music(q, options, b, records, songs):
    for i, name in songs:
        q.restore(options)
        q.tap(5, 20)
        q.tap(1, 24)
        for _ in range(2):
            q.tap(5, 20)
        for _ in range(i):
            q.tap(7, 18)
        q.step(100)
        q.output.clear()
        q.tap(1, 100)
        driver = q.checkpoint()[72638]
        q.step(10200 if i == 4 else 8500)
        records[name] = encode(
            name,
            q.output,
            q.rate,
            i,
            b[0x20870 + i * 16 : 0x2087F + i * 16].decode().strip(),
        )
        records[name]["driver"] = driver


def register(records):
    manifest = GAME / "assets/runtime-manifest.json"
    state = json.loads(manifest.read_text())
    table = {item["urlPath"]: item for item in state["entries"]}
    for info in records.values():
        path = "/dune2/" + info["file"]
        table[path] = {
            "urlPath": path,
            "bytes": info["size"],
            "sha256": info["sha256"],
            "mime": "audio/flac",
        }
    state["entries"] = [table[p] for p in sorted(table)]
    manifest.write_text(json.dumps(state, indent=2) + "\n")


def main():
    q = Replay(Path(sys.argv[1]))
    b = read()
    q.start()
    q.tap(3, 120)
    options = q.checkpoint()
    records = {}
    evidence = LOCAL / "campaign/evidence"
    evidence.mkdir(parents=True, exist_ok=True)
    if sys.argv[2:] == ["--turbulence"]:
        index = evidence / "sounds.json"
        previous = json.loads(index.read_text())
        try:
            music(q, options, b, records, [(4, "turbulence")])
            if records["turbulence"]["driver"] != 10:
                raise ValueError("unexpected song")
        finally:
            q.close()
        register(records)
        previous.update(records)
        index.write_text(json.dumps(previous, indent=2) + "\n")
        print(records)
        return
    q.tap(1, 28)
    for _ in range(4):
        q.tap(5, 14)
    for i in range(max(CLIPS) + 1):
        if i:
            q.tap(7, 15)
        if i not in CLIPS:
            continue
        q.step(70)
        if i in [31, 38]:
            q.picture().save(evidence / f"voice-{i}.png")
        q.output.clear()
        q.tap(1, 221 if i == 16 else 143)
        name = CLIPS[i]
        records[name] = encode(
            name,
            q.output,
            q.rate,
            i,
            b[0x20990 + i * 16 : 0x2099F + i * 16].decode().strip(),
        )
        q.step(50)
    for i, key in [(5, "music"), (9, "battle")]:
        q.restore(options)
        q.tap(5, 20)
        q.tap(1, 24)
        for _ in range(2):
            q.tap(5, 20)
        for _ in range(i):
            q.tap(7, 18)
        q.step(100)
        q.picture().save(evidence / (key + ".png"))
        q.output.clear()
        q.tap(1, 10200 if i == 5 else 4000)
        records[key] = encode(
            key,
            q.output,
            q.rate,
            i,
            b[0x20870 + i * 16 : 0x2087F + i * 16].decode().strip(),
        )
    additions(q, options, b, records)
    q.close()
    register(records)
    (evidence / "sounds.json").write_text(json.dumps(records, indent=2) + "\n")
    for name, meta in records.items():
        print(name, meta["source"], meta["frames"], meta["size"])


if __name__ == "__main__":
    main()
