import hashlib
import json
import pathlib
import struct
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[3]
GAME = ROOT / "games" / "dune2"
LOCAL = ROOT / ".local" / "dune2"
HASH = "31979d1d9a5d6fe5c9ae95f3cfc1dd6f9f51e9e075268bb8a9f9ca57da847547"
BUILDINGS = [
    "tile",
    "slab",
    "palace",
    "light",
    "heavy",
    "high",
    "ix",
    "wor",
    "yard",
    "wind",
    "barracks",
    "starport",
    "refinery",
    "repair",
    "wall",
    "turret",
    "rocket",
    "silo",
    "outpost",
]
MOBILE = [
    "carryall",
    "thopter",
    "infantry",
    "troopers",
    "soldier",
    "trooper",
    "saboteur",
    "launcher",
    "deviator",
    "tank",
    "siege",
    "devastator",
    "sonic",
    "trike",
    "raider",
    "quad",
    "harvester",
    "mcv",
]
NAMES = [
    "单格地基",
    "四格地基组",
    "王宫",
    "车辆工厂",
    "车辆工厂",
    "高科工厂",
    "IX",
    "重兵营",
    "建造厂",
    "风力发电站",
    "兵营",
    "星际港",
    "精炼厂",
    "维修厂",
    "围墙",
    "炮塔",
    "导弹塔",
    "储料仓",
    "前哨站",
    "运输机",
    "扑翼机",
    "步兵小队",
    "重兵小队",
    "步兵",
    "重装兵",
    "破坏者",
    "导弹车",
    "偏离者",
    "坦克",
    "攻城坦克",
    "毁灭者",
    "声波坦克",
    "三轮车",
    "掠夺者",
    "四轮车",
    "采集车",
    "基地车",
]
FIELDS = [
    "kind",
    "name",
    "hp",
    "cost",
    "ticks",
    "w",
    "h",
    "power",
    "storage",
    "mask",
    "from",
    "needs",
    "speed",
    "reload",
    "reach",
    "damage",
    "sight",
]


def read():
    with zipfile.ZipFile(LOCAL / "Dune - The Battle for Arrakis (E).zip") as z:
        data = z.read("Dune - The Battle for Arrakis (E).smd")
    if hashlib.sha256(data).hexdigest() != HASH:
        raise ValueError("需要已验证的 MD 欧版")
    return data


def catalog(data):
    for i, kind in enumerate(BUILDINGS + MOBILE):
        unit = i >= len(BUILDINGS)
        offset = 0x6BC02 + (i - len(BUILDINGS)) * 92 if unit else 0x6AFA8 + i * 102
        row = struct.unpack_from(">46h", data, offset)
        mask = data[offset + 48] & 7
        if not mask:
            continue
        req = (row[13] << 16 | (row[14] & 65535)) if kind != "yard" else 0
        needs = ",".join(k for n, k in enumerate(BUILDINGS) if req & (1 << n))
        if kind == "rocket":
            needs = "wind,outpost"
        if kind == "wor":
            needs = "wind,outpost"
        if kind == "palace":
            needs = "wind,starport"
        if kind in ("tile", "slab"):
            needs = ""
        w, h = (1, 1) if unit else {0: (1, 1), 3: (2, 2), 5: (3, 2), 6: (3, 3)}[row[29]]
        power, storage = (0, 0) if unit else (-row[28], row[27])
        producer = "yard"
        if kind in ("yard", "saboteur"):
            producer = ""
        elif unit:
            producer = (
                "high"
                if kind in MOBILE[:2]
                else "barracks,wor"
                if kind in MOBILE[2:6]
                else "light"
                if kind in ("trike", "raider", "quad")
                else "heavy"
            )
        if kind == "heavy":
            producer = ""
        if kind in ("high", "repair"):
            needs = "light,wind,outpost"
        if producer in ("light", "heavy"):
            producer = "light,heavy"
        speed, reload, reach, damage = (0, 0, 0, 0)
        if unit:
            speed = max(1, min(5, (60 + row[32] - 1) // row[32]))
            reload, reach, damage = row[39], row[40], row[41]
        if kind == "thopter":
            reach = 4
        if kind == "turret":
            reload, reach, damage = 24, 5, 20
        if kind == "rocket":
            reload, reach, damage = 54, 8, 30
        values = [
            kind,
            NAMES[i],
            row[7],
            row[10],
            row[11],
            w,
            h,
            power,
            storage,
            mask,
            producer,
            needs,
            speed,
            reload,
            reach,
            damage,
            max(5, row[8], reach),
        ]
        yield dict(zip(FIELDS, values, strict=True))


def main():
    data = read()
    specs = list(catalog(data))
    assert len(specs) == 36
    assert [
        s["mask"] for s in specs if s["kind"] in ("deviator", "devastator", "sonic")
    ] == [4, 1, 2]
    assert [s["cost"] for s in specs if s["kind"] in ("wind", "refinery")] == [300, 400]
    head = "package dune2\n\nvar catalog = []Spec{\n"
    rows = [
        "{" + ", ".join(json.dumps(v, ensure_ascii=False) for v in s.values()) + "},"
        for s in specs
    ]
    (GAME / "server" / "catalog.go").write_text(head + "\n".join(rows) + "\n}\n")
    (GAME / "web" / "catalog-data.ts").write_text(
        "export const specs = " + json.dumps(specs, ensure_ascii=False, indent=2) + "\n"
    )


if __name__ == "__main__":
    main()
