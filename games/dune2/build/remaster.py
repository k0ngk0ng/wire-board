import colorsys
import hashlib
import json

from PIL import Image, ImageFilter, ImageOps
from technology import GAME, LOCAL, catalog, read

ART = LOCAL / "remaster"
OUT = GAME / "assets/public/dune2"
RESAMPLE = Image.Resampling.LANCZOS


def crop_cell(image, columns, rows, index, margin=0):
    x, y = index % columns, index // columns
    sx, sy = image.width / columns, image.height / rows
    return image.crop(
        (
            round(x * sx) + margin,
            round(y * sy) + margin,
            round((x + 1) * sx) - margin,
            round((y + 1) * sy) - margin,
        )
    )


def remove_matte(image):
    pixels = []
    for r, g, b in image.get_flattened_data():
        distance = min(r, b) - g
        if distance > 95 and min(r, b) > 112:
            pixels.append((0, 0, 0, 0))
        elif distance > 29 and r > g + 36 and b > g + 65:
            pixels.append(
                (min(r, g + 26), g, min(b, g + 55), max(0, 255 - 2 * distance))
            )
        else:
            pixels.append((r, g, b, 255))
    result = Image.new("RGBA", image.size)
    result.putdata(pixels)
    mask = result.getchannel("A").filter(ImageFilter.MedianFilter(3))
    result.putalpha(mask)
    box = mask.point(lambda k: 255 if k > 175 else 0).getbbox()
    if not box or min(box[2] - box[0], box[3] - box[1]) < 45:
        raise ValueError("缺少可分离的图像主体")
    return result.crop(box)


def team_variant(image, team):
    if not team:
        return image
    pixels = []
    for red, green, blue, alpha in image.get_flattened_data():
        if blue > red + 22 and blue >= green - 3 and blue > 40 and alpha:
            hue, sat, value = colorsys.rgb_to_hsv(red / 255, green / 255, blue / 255)
            if 0.46 < hue < 0.76:
                rgb = colorsys.hsv_to_rgb(
                    0.015 if team == 1 else 0.32, min(1, sat * 1.16), value
                )
                red, green, blue = [round(v * 255) for v in rgb]
        pixels.append((red, green, blue, alpha))
    out = Image.new("RGBA", image.size)
    out.putdata(pixels)
    return out


def ground(image, index):
    tile = crop_cell(image, 2, 2, index, 5).resize((640, 640), RESAMPLE)
    ramp = Image.linear_gradient("L").resize((640, 64))
    for _ in range(2):
        patch = Image.composite(
            tile.crop((0, 0, 640, 64)), tile.crop((0, 576, 640, 640)), ramp
        )
        tile.paste(patch, (0, 0))
        tile = tile.transpose(Image.Transpose.TRANSPOSE)
    return tile.crop((0, 0, 576, 576))


def fingerprint(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    (OUT / "remastered").mkdir(parents=True, exist_ok=True)
    (ART / "checks").mkdir(parents=True, exist_ok=True)
    sheets = {}
    metadata = {
        "model": "gpt-image-2.5",
        "quality": "high",
        "operation": "edit",
        "images": {},
    }
    for name in ["buildings", "units", "terrain", "console", "previews", "cover"]:
        path = ART / "output" / (name + ".png")
        sheets[name] = Image.open(path).convert("RGB")
        metadata["images"][name] = {
            "dimensions": sheets[name].size,
            "source": fingerprint(ART / "source" / (name + ".png")),
            "output": fingerprint(path),
            "prompt": fingerprint(ART / "prompts" / (name + ".txt")),
        }
    atlas = Image.new("RGBA", (2304, 2496))
    preview = Image.new("RGB", (1536, 2048))
    preview.paste(sheets["console"].resize((1536, 1024), RESAMPLE))
    uv = []
    for idx, spec in enumerate(catalog(read())):
        tile = crop_cell(sheets["previews"], 6, 6, idx, 4)
        preview.paste(
            tile.resize((256, 171), RESAMPLE),
            (idx % 6 * 256, 1024 + round(idx // 6 * 1024 / 6)),
        )
        if idx < 2:
            unit = (
                tile.crop((48, 48, 155, 139))
                .resize((192, 192), RESAMPLE)
                .convert("RGBA")
            )
        elif idx < 18:
            unit = remove_matte(crop_cell(sheets["buildings"], 4, 4, idx - 2, 4))
            unit = unit.resize((192, 192), RESAMPLE)
        else:
            unit = remove_matte(crop_cell(sheets["units"], 6, 3, idx - 18, 4))
            span = {
                "soldier": 59,
                "trooper": 64,
                "saboteur": 80,
                "infantry": 96,
                "troopers": 105,
                "trike": 92,
                "raider": 92,
                "quad": 98,
                "harvester": 178,
                "carryall": 184,
                "mcv": 153,
            }.get(spec["kind"], 136)
            unit.thumbnail((span, span), RESAMPLE)
        for team in range(3):
            variant = team_variant(unit, team)
            x = idx % 12 * 192 + (192 - variant.width) // 2
            y = (idx // 12 + team * 3) * 192 + (192 - variant.height) // 2
            atlas.alpha_composite(variant, (x, y))
        uv.append({"kind": spec["kind"], "size": unit.size})
    for n in range(4):
        atlas.paste(ground(sheets["terrain"], n), (n * 576, 1728))
    atlas.save(OUT / "remastered/atlas.webp", method=6, quality=95)
    preview.save(OUT / "remastered/console.webp", method=6, quality=95)
    ImageOps.fit(sheets["cover"], (480, 285), method=RESAMPLE).save(
        OUT / "cover-remastered.png", optimize=True
    )
    metadata["slots"] = uv
    metadata["assets"] = {
        n: fingerprint(OUT / n)
        for n in [
            "remastered/atlas.webp",
            "remastered/console.webp",
            "cover-remastered.png",
        ]
    }
    (ART / "checks/manifest.json").write_text(json.dumps(metadata, indent=2) + "\n")


if __name__ == "__main__":
    main()
