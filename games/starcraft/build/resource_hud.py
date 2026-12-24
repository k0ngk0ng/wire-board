import argparse
import hashlib
import json
from pathlib import Path
import struct
import zlib
from construction_graphics import indexed_png, source
from compile_classic_maps import encode_png

ROOT = Path(__file__).resolve().parents[3]


def rgba_png(body):
    at, chunks = 8, {}
    if body[:8] != b'\x89PNG\r\n\x1a\n':
        raise ValueError('Native font PNG signature differs')
    while at + 12 <= len(body):
        size = struct.unpack_from('>I', body, at)[0]
        kind, value = body[at + 4:at + 8], body[at + 8:at + 8 + size]
        if at + size + 12 > len(body) or zlib.crc32(kind + value) != struct.unpack_from('>I', body, at + 8 + size)[0]:
            raise ValueError('Native font PNG integrity differs')
        chunks.setdefault(kind, []).append(value)
        at += size + 12
    if at != len(body) or len(chunks.get(b'IHDR', [])) != 1 or b'IEND' not in chunks:
        raise ValueError('Native font PNG envelope differs')
    width, height, depth, colors, compression, filtering, interlace = struct.unpack('>IIBBBBB', chunks[b'IHDR'][0])
    if not 0 < width <= 4096 or not 0 < height <= 4096 or (depth, colors, compression, filtering, interlace) != (8, 6, 0, 0, 0):
        raise ValueError('Native font PNG format differs')
    maximum = (width * 4 + 1) * height
    decoder = zlib.decompressobj()
    raw = decoder.decompress(b''.join(chunks.get(b'IDAT', [])), maximum + 1)
    if len(raw) != maximum or not decoder.eof or any(raw[row * (width * 4 + 1)] for row in range(height)):
        raise ValueError('Native font PNG scanlines differ')
    pixels = b''.join(raw[row * (width * 4 + 1) + 1:(row + 1) * (width * 4 + 1)] for row in range(height))
    return width, height, pixels


def compile_resources(path, check):
    body = path.read_bytes()
    value = json.loads(body)
    if set(value['glyphs']) != set('0123456789/'):
        raise ValueError('Native resource glyph set differs')
    icon_width, icon_height, raw, palette = indexed_png(source(value['iconSource']))
    font_width, font_height, font = rgba_png(source(value['fontSource']))
    pixels = bytearray(256 * 40 * 4)
    for y in range(14):
        for x in range(98):
            index = raw[y * (icon_width + 1) + x + 1]
            pixels[(y * 256 + x) * 4:(y * 256 + x + 1) * 4] = palette[index]
    glyphs = {}
    for name, entry in [*value['glyphs'].items(), ('menu', value['menu'])]:
        x, y, width, height = entry['source']
        if any(type(number) is not int for number in [x, y, width, height]) or min(x, y) < 0 or min(width, height) < 1 or x + width > font_width or y + height > font_height:
            raise ValueError('Native glyph crop leaves source')
        visible = set()
        for row in range(height):
            for col in range(width):
                offset = ((y + row) * font_width + x + col) * 4
                red, green, blue, alpha = font[offset:offset + 4]
                if alpha and (red >= 160 and green >= 140 and blue <= 80 if name == 'menu' else red <= 40 and green >= 200 and blue <= 40):
                    visible.add((col, row))
        if not visible:
            raise ValueError('Native glyph has no original foreground')
        for row in range(height):
            for col in range(width):
                origin = ((y + row) * font_width + x + col) * 4
                color = font[origin:origin + 4]
                if (col, row) in visible or color == b'\0\0\0\xff' and (col - 1, row - 1) in visible:
                    offset = ((20 + row) * 256 + x + col) * 4
                    pixels[offset:offset + 4] = color
        glyphs[name] = {'rect': [x, 20, width, height], **({'advance': entry['advance']} if name != 'menu' else {})}
    image = encode_png(256, 40, pixels)
    metadata = {'version': 1, 'image': 'resource-hud.png', 'originalFrameParityVerified': False, 'provenance': value['provenance'], 'font': {'glyphs': {key: glyphs[key] for key in sorted(value['glyphs'])}, 'menu': glyphs['menu']}, 'icons': {'mineral': [0, 0, 14, 14], 'gas': {'zerg': [14, 0, 14, 14], 'terran': [28, 0, 14, 14], 'protoss': [42, 0, 14, 14]}, 'supply': {'zerg': [56, 0, 14, 14], 'terran': [70, 0, 14, 14], 'protoss': [84, 0, 14, 14]}}, 'layout': {'columns': [0, 68, 136], 'valueX': 16, 'iconY': 3, 'textY': 6, 'width': 204, 'height': 20}}
    pending = {'resource-hud.png': image, 'resource-hud.json': (json.dumps(metadata, separators=(',', ':')) + '\n').encode()}
    manifest = {'version': 1, 'inputsSHA256': hashlib.sha256(body).hexdigest(), 'files': [{'path': name, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()} for name, data in sorted(pending.items())]}
    pending['manifest.json'] = (json.dumps(manifest, separators=(',', ':')) + '\n').encode()
    output = ROOT / '.local/starcraft/layers/resources'
    output.mkdir(parents=True, exist_ok=True)
    for name, data in pending.items():
        path = output / name
        if check:
            if not path.is_file() or path.read_bytes() != data:
                raise ValueError('Native resource output differs: ' + name)
        else:
            path.write_bytes(data)
    print(json.dumps({'passed': True, 'glyphs': len(value['glyphs']), 'files': len(manifest['files']), 'checkedOnly': check}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--inputs', type=Path, default=ROOT / 'games/starcraft/build/resource-inputs.json')
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    if not args.inputs.resolve().is_relative_to(ROOT):
        raise ValueError('Native resource input leaves workspace')
    compile_resources(args.inputs, args.check)
