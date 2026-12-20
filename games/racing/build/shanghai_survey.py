import json
import math
import statistics
from pathlib import Path
from xml.etree import ElementTree

BASE = Path(__file__).resolve().parents[3] / ".local/racing/shanghai"
WORK = BASE / "tmp"
SOURCES = BASE / "sources"


def ranges(points):
    return zip(points, points[1:] + points[:1])


def geographic(node):
    x = (float(node.get("lon")) - 121.2225) * 95162
    z = (float(node.get("lat")) - 31.33765) * 110879
    angle = 0.23010380992
    return [round(-x * math.cos(angle) - z * math.sin(angle), 1), round(z * math.cos(angle) - x * math.sin(angle) - 5.3, 1)]


def park():
    source = ElementTree.parse(WORK / "osm")
    nodes = {n.get("id"): geographic(n) for n in source.findall("node")}
    grouped = {"lot": [], "water": [], "lane": [], "road": [], "link": [], "path": [], "kart": [], "aisle": []}
    for way in source.findall("way"):
        tags = {t.get("k"): t.get("v") for t in way.findall("tag")}
        identifier = int(way.get("id"))
        kind = tags.get("highway")
        if tags.get("tunnel") == "yes":
            continue
        if tags.get("amenity") == "parking":
            group = "lot"
        elif tags.get("natural") == "water":
            group = "water"
        elif kind == "service":
            group = "aisle" if tags.get("service") == "parking_aisle" else "lane"
        elif kind in ["unclassified", "tertiary", "motorway", "motorway_link"]:
            group = "road"
        elif kind == "footway":
            group = "path"
        elif identifier in [329189199, 329189201, 329189204, 329189200]:
            group = "kart"
        elif identifier in [107371139, 107371144, 156328684, 156346104, 158533892]:
            group = "link"
        else:
            continue
        points = [nodes[p.get("ref")] for p in way.findall("nd") if p.get("ref") in nodes]
        if len(points) > 1:
            grouped[group].append(points)
    return grouped


def profile():
    laps = json.loads((WORK / "gps").read_text())
    samples = json.loads((WORK / "pos").read_text())
    bins = [[] for _ in range(218)]
    for lap, next_lap in zip(laps[1:], laps[2:]):
        if lap["is_pit_out_lap"] or not 90000 <= round(lap["lap_duration"] * 1000) <= 100000:
            continue
        points = [(p["x"], p["y"], p["z"]) for p in samples if lap["date_start"] <= p["date"] < next_lap["date_start"] and p["z"]]
        length = sum(math.dist(a[:2], b[:2]) for a, b in ranges(points))
        if not 53200 < round(length) < 55600:
            continue
        total = 0
        for a, b in ranges(points):
            bins[round(total * len(bins) / length) % len(bins)].append(a[2])
            total += math.dist(a[:2], b[:2])
    return [round(statistics.median(values)) for values in bins]


def main():
    for path in [WORK, SOURCES]:
        path.mkdir(parents=True, exist_ok=True)
    for name, data in [("grounds", park()), ("profile", profile())]:
        (SOURCES / (name + ".json")).write_text(json.dumps(data, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
