import argparse
import hashlib
import json
from pathlib import Path
import shutil

from PIL import Image, ImageDraw
from art import structure
from original import map_art, video_memory
import replay
from technology import ROOT, catalog, read


def render(core):
    out = ROOT / ".local/dune2/final-map-study"
    work = out / "tmp"
    work.mkdir(parents=True, exist_ok=True)
    replay.LOCAL = work
    initial = json.loads((out / "initial.json").read_text())
    borders = json.loads((out / "borders.json").read_text())
    specs = {s["kind"]: s for s in catalog(read())}
    rows = []
    q = replay.Replay(core)
    try:
        for source in initial["samples"]:
            tag = source["tag"]
            state = (work / (tag + ".sav")).read_bytes()
            land = (out / (tag + ".bin")).read_bytes()
            q.restore(state)
            vram = video_memory(state)
            terrain = map_art(vram, land)
            terrain.save(out / (tag + "-terrain.png"))
            overview = terrain.copy()
            draw = ImageDraw.Draw(overview)
            for unit in source["buildings"]:
                spec = specs[unit["kind"]]
                image = structure(vram, spec, 0)
                x, y = unit["x"] * 32, unit["y"] * 32
                overview.paste(image, (x, y), image)
                color = "#33d5ff" if unit["owner"] == source["actor"] else "#ff483d"
                draw.rectangle((x, y, x + spec["w"] * 32, y + spec["h"] * 32), outline=color, width=3)
            overview.resize((1024, 1024), Image.Resampling.NEAREST).save(out / (tag + "-layout.png"))
            corners = next(r for r in borders if r["mission"] == tag)["corners"]
            rows.append({
                "mission": tag,
                "map": source["map"],
                "tiles": [64, 64],
                "bytes": len(land),
                "sha256": hashlib.sha256(land).hexdigest(),
                "buildings": len(source["buildings"]),
                "owners": sorted(set(b["owner"] for b in source["buildings"])),
                "borders": {r["corner"]: r["samples"][-1]["camera"] for r in corners},
                "allCornersSameTerrain": all(r["samples"][-1]["maphash"] == source["maphash"] for r in corners),
            })
        (out / "maps.json").write_text(json.dumps({"rom": initial["rom"], "maps": rows}, indent=2))
        print(json.dumps(rows, indent=2))
    finally:
        q.close()
    sources = out / "method"
    sources.mkdir(parents=True, exist_ok=True)
    for file in ["initial.py", "borders.py", "repair.py", "repair-sprites.py"]:
        if (work / file).exists():
            shutil.copyfile(work / file, sources / file)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("core", type=Path)
    args = parser.parse_args()
    render(args.core)
