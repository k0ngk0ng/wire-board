import hashlib
import importlib.util
import json
from pathlib import Path
import struct
import zlib

ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/starcraft'
MODULE = importlib.util.spec_from_file_location('compile_classic_maps', ROOT / 'games/starcraft/build/compile_classic_maps.py')
COMPILER = importlib.util.module_from_spec(MODULE)
MODULE.loader.exec_module(COMPILER)
CATALOG = json.loads((ROOT / 'games/starcraft/shared/maps.json').read_text())
INPUTS = json.loads((ROOT / 'games/starcraft/build/classic-map-inputs.json').read_text())
REPORT = {'passed': False, 'cases': []}


def scenario(name, run):
    row = {'name': name, 'passed': False}
    run(row)
    row['passed'] = True
    REPORT['cases'].append(row)


def read_source(entry):
    data = (ROOT / entry['path']).read_bytes()
    assert len(data) == entry['bytes']
    assert hashlib.sha256(data).hexdigest() == entry['sha256']
    return data


def decode_png(data):
    assert data[:8] == b'\x89PNG\r\n\x1a\n'
    width, height, depth, color = struct.unpack_from('>IIBB', data, 16)
    assert (depth, color) == (8, 6)
    encoded = bytearray()
    offset = 8
    while offset + 12 <= len(data):
        size = struct.unpack_from('>I', data, offset)[0]
        tag = data[offset + 4:offset + 8]
        if tag == b'IDAT':
            encoded.extend(data[offset + 8:offset + 8 + size])
        offset += size + 12
    raw = zlib.decompress(encoded)
    stride = width * 4 + 1
    assert len(raw) == stride * height
    assert all(raw[row * stride] == 0 for row in range(height))
    return width, height, b''.join(raw[row * stride + 1:(row + 1) * stride] for row in range(height))


TERRAIN = {key: read_source(value) for key, value in INPUTS['terrain'].items()}
TILESET = COMPILER.create_tileset(TERRAIN)


def terrain_prefix(row):
    source = read_source(INPUTS['maps']['big-game-hunters']['scenario'])
    previous = COMPILER.chunks(source)[0][b'MTXM']
    patch = b'\x81\x80\x02'
    data = source + struct.pack('<4sI', b'MTXM', len(patch)) + patch
    merged = COMPILER.chunks(data)[0][b'MTXM']
    assert merged == patch + previous[len(patch):]
    row['oddPrefixBytes'] = len(patch)
    row['retainedBytes'] = len(previous) - len(patch)


scenario('repeated-terrain-sections-overwrite-an-odd-length-prefix', terrain_prefix)


def existing_map(name, row):
    data = read_source(INPUTS['maps'][name]['scenario'])
    native, pixels, tail = COMPILER.compile_scenario(data, CATALOG[name], TILESET)
    assert native == json.loads((BASE / 'maps' / (name + '.json')).read_text())
    width, height, reference = decode_png((BASE / 'maps' / (name + '.png')).read_bytes())
    assert (width, height) == (native['width'] * 32, native['height'] * 32)
    assert pixels == reference
    previous = json.loads((BASE / 'maps/manifest.json').read_text())['maps'][name]
    assert tail == previous['tail']
    row.update({'tiles': len(native['walk']), 'rgbaBytes': len(pixels), 'unchangedMap': True, 'unchangedPixels': True})


for NAME in ['heartbreak-ridge', 'python', 'hunters']:
    scenario(NAME + '-all-original-terrain-pixels-and-rule-masks', lambda row, name=NAME: existing_map(name, row))


def public_maps(row):
    expected = {
        'big-game-hunters': (8, 204, 26, '7f1ac79989f7b1714de72905e542edbd273097d9bbb78ee7988146ef03b4e98d'),
        'lost-temple': (4, 104, 10, '19cffc59d2b6ff0cb909374b8a2a3b4bfbb5da03f135b26b3ab13f778a6f3f50')
    }
    row['maps'] = {}
    for name, (slots, minerals, geysers, source_hash) in expected.items():
        data = read_source(INPUTS['maps'][name]['scenario'])
        native, pixels, tail = COMPILER.compile_scenario(data, CATALOG[name], TILESET)
        repeated, second_pixels, second_tail = COMPILER.compile_scenario(data, CATALOG[name], TILESET)
        assert native == repeated and pixels == second_pixels and tail == second_tail
        assert native['sourceHash'] == source_hash
        assert len(native['starts']) == slots
        assert len(native['resources']) == minerals and len(native['geysers']) == geysers
        assert (native['width'], native['height'], native['terrain']) == (128, 128, 'jungle')
        oracle = json.loads(read_source(INPUTS['maps'][name]['oracle']))['MapData']
        assert native['starts'] == [{'x': point['X'] * 256, 'y': point['Y'] * 256} for point in sorted(oracle['StartLocations'], key=lambda point: point['SlotID'])]
        for key, target in [('resources', 'MineralFields'), ('geysers', 'Geysers')]:
            assert native[key] == [{'x': point['X'] * 256, 'y': point['Y'] * 256, 'amount': point['Amount']} for point in oracle[target]]
        if name == 'big-game-hunters':
            original = COMPILER.chunks(data)[0][b'MTXM']
            marked = struct.pack('<H', struct.unpack_from('<H', original)[0] | 32768)
            altered = data + struct.pack('<4sI', b'MTXM', 2) + marked
            changed, changed_pixels, changed_tail = COMPILER.compile_scenario(altered, {**CATALOG[name], 'sourceHash': hashlib.sha256(altered).hexdigest()}, TILESET)
            assert changed_pixels == pixels and changed['walk'] == native['walk'] and changed['build'] == native['build']
            assert changed['initialCreep'][0] == 1
        assert pixels and set(native['walk']) == {0, 1} and set(native['build']) == {0, 1}
        assert not any(native['walk'][-128:]) and not any(native['build'][-128:])
        row['maps'][name] = {'slots': slots, 'minerals': minerals, 'geysers': geysers, 'sourceHash': source_hash, 'repeatable': True}
    assert 'iCCup 2.4' in CATALOG['lost-temple']['name']
    assert CATALOG['big-game-hunters']['sourceHash'] != CATALOG['hunters']['sourceHash']


scenario('public-classic-layouts-independent-replay-oracle-and-repeatability', public_maps)


def reject(run):
    try:
        run()
    except (ValueError, KeyError, TypeError):
        return
    raise AssertionError('Invalid input was accepted')


def source_boundaries(row):
    entry = INPUTS['terrain']['cv5']
    reject(lambda: COMPILER.read_source(ROOT, {**entry, 'sha256': '0' * 64}))
    reject(lambda: COMPILER.read_source(ROOT, {**entry, 'bytes': entry['bytes'] + 1}))
    reject(lambda: COMPILER.read_source(ROOT, {**entry, 'path': '../outside.cv5'}))
    reject(lambda: COMPILER.read_source(ROOT, {**entry, 'path': '/tmp/outside.cv5'}))
    for key, body in TERRAIN.items():
        reject(lambda key=key, body=body: COMPILER.create_tileset({**TERRAIN, key: body[:-1]}))
    reject(lambda: COMPILER.create_tileset({**TERRAIN, 'features': b'FAIL' + TERRAIN['features'][4:]}))
    row['rejected'] = 10


scenario('source-digests-paths-and-malformed-public-tilesets-are-rejected', source_boundaries)


def replace_section(data, target, replacement):
    output = bytearray()
    offset = 0
    while offset + 8 <= len(data):
        tag, size = struct.unpack_from('<4sI', data, offset)
        if size > len(data) - offset - 8:
            break
        body = data[offset + 8:offset + 8 + size]
        if tag == target:
            body = replacement(body)
        if body is not None:
            output.extend(struct.pack('<4sI', tag, len(body)) + body)
        offset += size + 8
    return bytes(output)


def malformed_scenarios(row):
    source = read_source(INPUTS['maps']['big-game-hunters']['scenario'])
    expected = CATALOG['big-game-hunters']
    reject(lambda: COMPILER.compile_scenario(source, {**expected, 'sourceHash': '0' * 64}, TILESET))
    invalid = [
        replace_section(source, b'UNIT', lambda body: None),
        replace_section(source, b'UNIT', lambda body: body[:-1]),
        replace_section(source, b'MTXM', lambda body: body[:-2]),
        replace_section(source, b'DIM ', lambda body: struct.pack('<HH', 127, 128)),
        replace_section(source, b'ERA ', lambda body: struct.pack('<H', 0)),
        replace_section(source, b'MTXM', lambda body: b'\xff\xff' + body[2:])
    ]
    units = COMPILER.chunks(source)[0][b'UNIT']
    first = next(units[offset:offset + 36] for offset in range(0, len(units), 36) if struct.unpack_from('<H', units, offset + 8)[0] == 214)
    invalid.append(replace_section(source, b'UNIT', lambda body: body + first))
    invalid.append(replace_section(source, b'UNIT', lambda body: b''.join(body[offset:offset + 36] for offset in range(0, len(body), 36) if struct.unpack_from('<H', body, offset + 8)[0] != 214)))
    invalid.append(replace_section(source, b'UNIT', lambda body: body + first[:4] + struct.pack('<HH', 4096, 0) + first[8:]))
    for data in invalid:
        wanted = {**expected, 'sourceHash': hashlib.sha256(data).hexdigest()}
        reject(lambda data=data, wanted=wanted: COMPILER.compile_scenario(data, wanted, TILESET))
    row['rejected'] = len(invalid) + 1


scenario('invalid-chunks-tiles-start-owners-and-resource-bounds-are-rejected', malformed_scenarios)
REPORT['passed'] = True
print(json.dumps(REPORT, separators=(',', ':')))
