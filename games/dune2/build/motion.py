import hashlib
import json

from art import b, house, screen, unpack
from PIL import Image
from technology import LOCAL, MOBILE

FACING = [
    (0, False, False),
    (2, False, False),
    (0, False, True),
    (2, True, False),
    (1, False, False),
    (1, False, True),
    (1, True, True),
    (1, True, False),
]


def poses(index, team):
    table = 0x60E84 + index * 8
    addr = int.from_bytes(b[table + 1 : table + 4], "big")
    info = int.from_bytes(b[table + 5 : table + 8], "big")
    n = int.from_bytes(b[info + 2 : info + 4], "big") // 8
    stream = b[addr : addr + 9 * n * n * 32] if index in (289, 301) else unpack(addr)[0]
    return [
        house(
            screen(
                stream, [j * n * n + x * n + y for y in range(n) for x in range(n)], n
            ),
            team,
        )
        for j in range(len(stream) // (n * n * 32))
    ]


def make_frames(atlas):
    stats = {}
    for team in range(3):
        for i, k in enumerate(MOBILE):
            p = 0x6BC02 + i * 92 + 68
            index = int.from_bytes(b[p : p + 2], "big")
            alt = int.from_bytes(b[p + 2 : p + 4], "big", signed=True)
            crowd = k in ("infantry", "troopers")
            if crowd:
                index = 311 if k == "infantry" else 320
            frames = poses(index, team)
            body = poses(alt, team) if alt > 0 else []
            distinct = set()
            for facing, (angle, flip, reverse) in enumerate(FACING):
                if len(frames) == 5:
                    angle *= 2
                for step in range(3):
                    sprite = Image.new("RGBA", (32, 32))
                    offsets = [(-4, -4), (4, -4), (0, 3)] if crowd else [(0, 0)]
                    for j, (x, y) in enumerate(offsets):
                        n = angle * 3 + (step + j) % 3 if len(frames) == 9 else angle
                        layer = frames[n]
                        if body:
                            hull = body[angle]
                            if flip:
                                hull = hull.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
                            if reverse:
                                hull = hull.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
                            atlas.paste(
                                hull,
                                (
                                    768 + 32 * facing + (32 - hull.width) // 2,
                                    1248
                                    + (team * 18 + i) * 32
                                    + (32 - hull.height) // 2,
                                ),
                            )
                        if flip:
                            layer = layer.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
                        if reverse:
                            layer = layer.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
                        sprite.alpha_composite(
                            layer,
                            (x + 16 - layer.width // 2, y + 16 - layer.height // 2),
                        )
                    if not sprite.getbbox():
                        raise ValueError(k)
                    atlas.paste(
                        sprite, ((3 * facing + step) * 32, 1248 + (team * 18 + i) * 32)
                    )
                    distinct.add(hashlib.sha256(sprite.tobytes()).hexdigest())
            stats[k] = {
                "index": index,
                "chassis": alt,
                "sourceFrames": len(frames),
                "distinct": len(distinct),
            }
    evidence = LOCAL / "campaign/evidence"
    evidence.mkdir(parents=True, exist_ok=True)
    (evidence / "motion.json").write_text(json.dumps(stats, indent=2) + "\n")
