import json
import struct

from technology import GAME, MOBILE, read


def generate():
    rom = read()

    def word(a):
        return struct.unpack_from(">H", rom, a)[0]

    def series(values):
        return "{" + ",".join(str(v) for v in values) + "}"

    rows = [
        "package dune2",
        "",
        "var motorOrder=[]string{" + ",".join(json.dumps(k) for k in MOBILE) + "}",
        "var motors=map[string]motor{",
    ]
    for i, k in enumerate(
        MOBILE
        + [
            "missile",
            "rocket",
            "airRocket",
            "gasRocket",
            "smallRocket",
            "bullet",
            "wave",
        ]
    ):
        p = 0x6BC00 + i * 92
        flags = word(p + 56)
        values = [
            word(p + 62),
            word(p + 66),
            word(p + 68),
            word(p + 80),
            word(p + 82),
            word(p + 84),
            word(p + 88),
            str(bool(flags & 0x400)).lower(),
        ]
        rows.append(json.dumps(k) + ":" + series(values) + ",")
    rows.extend(
        [
            "}",
            "var directionsTable=[16]int"
            + series(struct.unpack_from(">16h", rom, 0x115A2)),
            "var slopes=[32]int" + series(struct.unpack_from(">32I", rom, 0x198B8)),
            "var vectors=[256]int" + series(struct.unpack_from(">256b", rom, 0x6CFA4)),
            "var bends=[8]int" + series(struct.unpack_from(">8b", rom, 0x6C748)),
        ]
    )
    assert all(
        v == rom[0x6CFA4 + ((i + 64) % 256)] for i, v in enumerate(rom[0x6D0A4:0x6D1A4])
    )
    rows.append("var surfaces=[14][6]int{")
    for i in range(14):
        rows.append(series(rom[0x6CCAE + 28 * i : 0x6CCAE + 28 * i + 6]) + ",")
    rows.append("}")
    rows.append(
        "var susceptibility=map[string]int{"
        + ",".join(
            json.dumps(house) + ":" + str(word(0x6C756 + i * 30))
            for i, house in enumerate(["harkonnen", "atreides", "ordos"])
        )
        + "}"
    )
    rows.append("var perimeters=map[int][8]int{")
    for kind, size in [(0, 1), (3, 4), (5, 6), (6, 9)]:
        rows.append(
            str(size)
            + ":"
            + series(struct.unpack_from(">8h", rom, 0x6B7B6 + kind * 16))
            + ","
        )
    rows.append("}")
    rows.append("var strikes=[17]Point{")
    for i in range(17):
        rows.append(series(struct.unpack_from(">hh", rom, 0xFEE28 + i * 4)) + ",")
    rows.append("}")
    rows.append(
        "var musicFrames=map[int]int{"
        + ",".join(
            str(word(0x6A8B8 + k * 4)) + ":" + str(word(0x6A8BA + k * 4))
            for k in range(8, 13)
        )
        + "}"
    )
    rows.append(
        "var palaceClocks=map[string][2]int{"
        + ",".join(
            json.dumps(house) + ":" + series([word(address), word(0x6C75E + i * 30)])
            for i, (house, address) in enumerate(
                [("harkonnen", 0x22D96), ("atreides", 0x2301A), ("ordos", 0x230B2)]
            )
        )
        + "}"
    )
    rows.append(
        "var palaceExits=[16]int"
        + series(struct.unpack_from(">16h", rom, 0x6B834 + 6 * 32))
    )
    rows.append(
        "var reinforcements=[4]string{"
        + ",".join(json.dumps(MOBILE[word(0x95CD0 + i * 2)]) for i in range(4))
        + "}"
    )
    (GAME / "server/mechanics.go").write_text("\n".join(rows) + "\n")


if __name__ == "__main__":
    generate()
