import json
import sys
from pathlib import Path

data = json.loads(Path(sys.argv[1]).read_text())
assert data["source"]["mapSha256"] == "326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495"
assert set(data["heroes"]) == {"sven", "sniper"}
assert len({hero["id"] for hero in data["heroes"].values()}) == 2
assert data["heroes"]["sniper"]["range"] > data["heroes"]["sven"]["range"]
assert data["item"]["cost"] > 0
assert len(data["structures"]) >= 4
assert len(data["creeps"]) >= 2
assert all(len(row["id"]) == 4 for row in [*data["structures"], *data["creeps"], *data["heroes"].values()])
assert data["heroes"]["sniper"]["spell"]["minHeroLevel"] == 6
assert data["heroes"]["sniper"]["spell"]["castFieldMs"] == 1700
assert data["heroes"]["sniper"]["castPointMs"] == 300
assert data["heroes"]["sniper"]["castBackswingMs"] == 510
assert data["heroes"]["sven"]["spell"]["scriptRadius"] == 280
assert data["heroes"]["sven"]["spell"]["objectRadius"] == 255
assert data["item"]["id"] != data["item"]["shopUnitId"]
assert {row["role"] for row in data["structures"]} == {"midTower1", "ancient"}
assert all(row["middleSpawn"] and row["initialCount"] > 0 for row in data["creeps"])
assert all(len(item["sha256"]) == 64 for item in data["source"]["members"].values())
assert [point["cliffLayer"] for point in data["midRiverSamples"]] == [8, 9]
assert all(point["pathingMask"] & 2 == 0 for point in data["midRiverSamples"])
for hero in data["heroes"].values():
    assert set(hero["attributeGainTenths"]) == {"STR", "AGI", "INT"}
    assert hero["attackDice"]["count"] >= 1 and hero["attackDice"]["sides"] >= 1
    assert hero["hpLevel1Derived"] == hero["baseHp"] + hero["hpPerStrength"] * hero["attributesLevel1"]["STR"]
assert data["heroes"]["sniper"]["spell"]["targetVisionTimeoutMs"] == 4000
print("Verified two heroes, spells, item, mid structures, waves and river terrain")
