import hashlib
import json
from pathlib import Path
import struct
import sys
import zlib

ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/starcraft'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_source(root, entry):
    name = entry.get('path')
    if not isinstance(name, str) or not name.startswith('.local/starcraft/') or '..' in Path(name).parts:
        raise ValueError('Map input path is outside the game workspace')
    path = (root / name).resolve(strict=True)
    if not path.is_relative_to((root / '.local/starcraft').resolve(strict=True)):
        raise ValueError('Map input path escapes the game workspace')
    data = path.read_bytes()
    if len(data) != entry.get('bytes') or digest(data) != entry.get('sha256'):
        raise ValueError('Map input identity differs')
    return data


def create_tileset(data):
    if set(data) != {'cv5', 'vx4', 'vr4', 'wpe', 'features'}:
        raise ValueError('Plain terrain inputs are incomplete')
    for key, width in [('cv5', 52), ('vx4', 32), ('vr4', 64)]:
        if not data[key] or len(data[key]) % width:
            raise ValueError('Plain terrain table size differs')
    features = data['features']
    if len(data['wpe']) != 1024 or len(features) < 8 or features[:4] != b'SMF1':
        raise ValueError('Plain terrain palette or features differ')
    count = struct.unpack_from('<I', features, 4)[0]
    if not count or len(features) != 8 + count * 8 or count != len(data['cv5']) // 52 * 16:
        raise ValueError('Plain terrain feature count differs')
    return {**data, 'tileCount': count, 'cache': {}}


def chunks(data):
    sections, offset, tail = {}, 0, None
    while offset + 8 <= len(data):
        key, size = struct.unpack_from('<4sI', data, offset)
        if size > len(data) - offset - 8:
            tail = {'offset': offset, 'tag': key.hex(), 'declared': size, 'available': len(data) - offset - 8}
            break
        body = data[offset + 8:offset + 8 + size]
        if key == b'UNIT':
            sections[key] = sections.get(key, b'') + body
        elif key == b'MTXM':
            sections[key] = body + sections.get(key, b'')[len(body):]
        else:
            sections[key] = body
        offset += size + 8
    if any(key not in sections for key in [b'DIM ', b'ERA ', b'UNIT', b'MTXM', b'OWNR']):
        raise ValueError('Classic map required section is absent')
    return sections, tail


def tile_pixels(tileset, tile):
    if not 0 <= tile < tileset['tileCount']:
        raise ValueError('Classic terrain tile is absent')
    cache = tileset['cache']
    if tile in cache:
        return cache[tile]
    mega = struct.unpack_from('<H', tileset['cv5'], (tile >> 4) * 52 + 20 + (tile & 15) * 2)[0]
    if mega * 32 + 32 > len(tileset['vx4']):
        raise ValueError('Classic terrain megatile is absent')
    image = bytearray(4096)
    for cell, reference in enumerate(struct.unpack_from('<16H', tileset['vx4'], mega * 32)):
        if (reference >> 1) * 64 + 64 > len(tileset['vr4']):
            raise ValueError('Classic terrain minitile is absent')
        for y in range(8):
            for x in range(8):
                color = tileset['vr4'][(reference >> 1) * 64 + y * 8 + (7 - x if reference & 1 else x)]
                at = ((cell // 4 * 8 + y) * 32 + cell % 4 * 8 + x) * 4
                image[at:at + 4] = tileset['wpe'][color * 4:color * 4 + 3] + b'\xff'
    cache[tile] = image
    return image


def compile_scenario(data, expected, tileset):
    if digest(data) != expected['sourceHash']:
        raise ValueError('Classic scenario identity differs')
    sections, tail = chunks(data)
    if len(sections[b'DIM ']) != 4 or len(sections[b'ERA ']) < 2 or len(sections[b'UNIT']) % 36:
        raise ValueError('Classic map dimensions or unit records differ')
    width, height = struct.unpack('<HH', sections[b'DIM '])
    terrain = struct.unpack_from('<H', sections[b'ERA '])[0] & 7
    if (width, height, terrain) != (expected['width'], expected['height'], 4) or expected['terrain'] != 'jungle' or not 32 <= width <= 256 or not 32 <= height <= 256 or len(sections[b'MTXM']) != width * height * 2:
        raise ValueError('Classic map terrain or dimensions differ')
    tiles = struct.unpack('<' + str(width * height) + 'H', sections[b'MTXM'])
    walk, build, flags = [], [], []
    pixels = bytearray(width * height * 4096)
    for index, tile in enumerate(tiles):
        terrain_tile = tile & 32767
        image = tile_pixels(tileset, terrain_tile)
        mini = tileset['features'][8 + terrain_tile * 8:8 + terrain_tile * 8 + 8]
        count = sum(bool(value & 1) + bool(value & 16) for value in mini)
        native = struct.unpack_from('<H', tileset['cv5'], (terrain_tile >> 4) * 52 + 2)[0] & ~(1 | 4 | 256 | 512 | 1024 | 8192)
        if tile & 32768:
            native |= 64
        if 0 < count < 16:
            native |= 8192
        bottom = index // width == height - 1 or index // width == height - 2 and (index % width < 5 or index % width >= width - 5)
        if bottom:
            native = (native & ~(64 | 8192)) | 128
        flags.append(native)
        walk.append(int(count > 12 and not bottom))
        build.append(int(not native & (128 | 8192)))
        for row in range(32):
            at = ((index // width * 32 + row) * width * 32 + index % width * 32) * 4
            pixels[at:at + 128] = image[row * 128:(row + 1) * 128]
    starts, resources, geysers = {}, [], []
    units = sections[b'UNIT']
    for offset in range(0, len(units), 36):
        x, y, kind = struct.unpack_from('<HHH', units, offset + 4)
        if kind not in [176, 177, 178, 188, 214]:
            continue
        if x >= width * 32 or y >= height * 32:
            raise ValueError('Classic start or resource is outside the map')
        point = {'x': x * 256, 'y': y * 256}
        if kind == 214:
            owner = units[offset + 16]
            if owner >= expected['slots'] or owner in starts:
                raise ValueError('Classic start ownership differs')
            starts[owner] = point
        else:
            point['amount'] = struct.unpack_from('<I', units, offset + 20)[0] or (5000 if kind == 188 else 1500)
            (geysers if kind == 188 else resources).append(point)
    if sorted(starts) != list(range(expected['slots'])):
        raise ValueError('Classic playable slots differ')
    creep = [int(bool(build[index]) and (index + width >= len(tiles) or not flags[index + width] & 128)) for index in range(len(tiles))]
    native = {'name': expected['name'], 'sourceHash': digest(data), 'width': width, 'height': height, 'terrain': expected['terrain'], 'terrainTiles': len(tiles), 'walk': walk, 'build': build, 'creepEligible': creep, 'initialCreep': [int(bool(value & 64)) for value in flags], 'starts': [starts[owner] for owner in sorted(starts)], 'resources': resources, 'geysers': geysers}
    return native, pixels, tail


def encode_png(width, height, pixels):
    def block(name, body):
        return struct.pack('>I', len(body)) + name + body + struct.pack('>I', zlib.crc32(name + body) & 0xffffffff)
    rows = b''.join(b'\0' + pixels[row * width * 4:(row + 1) * width * 4] for row in range(height))
    return b'\x89PNG\r\n\x1a\n' + block(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 6, 0, 0, 0)) + block(b'IDAT', zlib.compress(rows, 8)) + block(b'IEND', b'')


def compile_maps(check=False):
    inputs = json.loads((ROOT / 'games/starcraft/build/classic-map-inputs.json').read_text())
    catalog = json.loads((ROOT / 'games/starcraft/shared/maps.json').read_text())
    if inputs['version'] != 1 or set(inputs['maps']) != set(catalog):
        raise ValueError('Classic map input catalog differs')
    tileset = create_tileset({key: read_source(ROOT, entry) for key, entry in inputs['terrain'].items()})
    directory = BASE / 'maps'
    previous = json.loads((directory / 'manifest.json').read_text())
    manifest = {**previous, 'maps': {}, 'publicTerrain': inputs['provenance']}
    pending = {}
    for name, expected in catalog.items():
        native, pixels, tail = compile_scenario(read_source(ROOT, inputs['maps'][name]['scenario']), expected, tileset)
        body = (json.dumps(native, separators=(',', ':')) + '\n').encode()
        image = encode_png(native['width'] * 32, native['height'] * 32, pixels)
        pending[name + '.json'], pending[name + '.png'] = body, image
        manifest['maps'][name] = {**expected, 'terrainName': expected['terrain'], 'map': {'path': name + '.json', 'bytes': len(body), 'sha256': digest(body)}, 'terrain': {'path': name + '.png', 'bytes': len(image), 'sha256': digest(image)}, 'tail': tail}
    pending['manifest.json'] = (json.dumps(manifest, separators=(',', ':')) + '\n').encode()
    directory.mkdir(parents=True, exist_ok=True)
    for name, body in pending.items():
        path = directory / name
        if check:
            if not path.is_file() or path.read_bytes() != body:
                raise ValueError('Compiled classic map differs: ' + name)
        elif not path.is_file() or path.read_bytes() != body:
            path.write_bytes(body)
    print(json.dumps({'maps': {name: {'slots': entry['slots'], 'sourceHash': entry['sourceHash']} for name, entry in catalog.items()}, 'verified': check}, separators=(',', ':')))


if __name__ == '__main__':
    compile_maps('--check' in sys.argv)
