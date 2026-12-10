import hashlib
import json
import math
from pathlib import Path
import struct

from archive import AssetStore, normalize
from extract import slk

ROOT = Path(__file__).resolve().parents[3]
ASSETS = ROOT / '.local/dota/assets'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def texture_mask(data):
    if len(data) < 18:
        raise ValueError('Incomplete path texture')
    ident, palette, kind = struct.unpack_from('<BBB', data)
    width, height, depth, descriptor = struct.unpack_from('<HHBB', data, 12)
    if palette != 0 or kind != 2 or depth not in (24, 32) or width == 0 or height == 0:
        raise ValueError('Unsupported path texture format')
    start = 18 + ident
    stride = depth // 8
    if start + width * height * stride > len(data):
        raise ValueError('Truncated path texture pixels')
    rows = []
    for y in range(height):
        source_y = height - 1 - y if descriptor & 32 else y
        row = []
        for x in range(width):
            source_x = width - 1 - x if descriptor & 16 else x
            blue, green, red = data[start + (source_y * width + source_x) * stride:start + (source_y * width + source_x) * stride + 3]
            row.append((2 if red > 127 else 0) | (4 if green > 127 else 0) | (8 if blue > 127 else 0))
        rows.append(row)
    return rows


def build(store=None, manifest=None):
    store = store or AssetStore(ROOT)
    source = store.read('war3map.wpm')
    if struct.unpack_from('<4sIII', source) != (b'MP3W', 0, 512, 512) or len(source) != 262160:
        raise ValueError('Unexpected source WPM')
    output = bytearray(source)
    scene = json.loads((ASSETS / 'scene.json').read_bytes())
    unit_rows = slk(store.read(r'Units\UnitData.slk'))
    templates = {}
    placements = []
    missing = []
    doodads = store.read('war3map.doo')
    if struct.unpack_from('<4sII', doodads) != (b'W3do', 7, 11):
        raise ValueError('Unsupported source DOO')
    count = struct.unpack_from('<I', doodads, 12)[0]
    for index in range(count):
        offset = 16 + index * 42
        ident = doodads[offset:offset + 4].decode('ascii')
        x, y, z, angle = struct.unpack_from('<ffff', doodads, offset + 8)
        life = doodads[offset + 37]
        name = scene['doodadTypes'][ident].get('pathTex', '')
        if life > 0 and name.lower() not in ('', '_', 'none'):
            placements.append({'kind': 'doodad', 'id': ident, 'x': x, 'y': y, 'angle': angle, 'template': name})
    for unit in scene['units']:
        name = unit_rows.get(unit['type'], {}).get('pathTex', '')
        if name.lower() not in ('', '_', 'none'):
            placements.append({'kind': 'unit', 'id': unit['type'], 'x': unit['x'], 'y': unit['y'], 'angle': math.radians(unit['facing']), 'template': name})
    for placement in placements:
        name = normalize(placement['template'])
        if name not in templates:
            try:
                data = store.read(name)
            except KeyError:
                missing.append(name)
                continue
            rows = texture_mask(data)
            templates[name] = {'sha256': sha(data), 'bytes': len(data), 'source': store.sources[name], 'width': len(rows[0]), 'height': len(rows), 'rows': rows}
        template = templates[name]
        rows = template['rows']
        width, height = template['width'], template['height']
        quarter = round((placement['angle'] - 3 * math.pi / 2) / (math.pi / 2)) % 4
        for y, row in enumerate(rows):
            for x, flags in enumerate(row):
                if flags == 0:
                    continue
                local_x = 2 * x + 1 - width
                local_y = 2 * y + 1 - height
                for _ in range(quarter):
                    local_x, local_y = -local_y, local_x
                column = math.floor((placement['x'] + local_x * 16 + 8192) / 32)
                line = math.floor((placement['y'] + local_y * 16 + 8192) / 32)
                if 0 <= column < 512 and 0 <= line < 512:
                    output[16 + line * 512 + column] |= flags
    proof = {
        'source_wpm_sha256': sha(source),
        'source_doo_sha256': sha(doodads),
        'source_unit_data_sha256': sha(store.read(r'Units\UnitData.slk')),
        'source_scene_sha256': sha((ASSETS / 'scene.json').read_bytes()),
        'output_sha256': sha(output),
        'new_walk_blocked_cells': sum(not before & 2 and bool(after & 2) for before, after in zip(source[16:], output[16:])),
        'changed_cells': sum(before != after for before, after in zip(source[16:], output[16:])),
        'placements': {'doodads': sum(p['kind'] == 'doodad' for p in placements), 'units': sum(p['kind'] == 'unit' for p in placements)},
        'templates': {name: {key: value for key, value in info.items() if key != 'rows'} for name, info in templates.items()},
        'missing_templates': sorted(set(missing)),
        'placement_rule': 'Template pixels use 32 world units and nearest quarter-turn relative to the Warcraft building default facing 270 degrees. Visual model scale does not enlarge pathing textures.',
        'limitations': ['Initial static obstacles only; later tree destruction and construction require dynamic updates.', 'Template orientation and footprint boundaries still need native collision replay.', 'The hero collision radius is a separate rule from this bitmap.'],
        'evidence': {a.path.name: a.evidence for a in store.archives},
    }
    destination = ROOT / '.local/dota/validation/assets'
    destination.mkdir(parents=True, exist_ok=True)
    (destination / 'pathing-proof.json').write_text(json.dumps(proof, indent=2) + '\n')
    if missing:
        raise ValueError('Some pathing templates are unavailable: ' + ', '.join(sorted(set(missing))))
    (ASSETS / 'pathing.bin').write_bytes(output)
    digest = sha(output)
    filename = digest + '.bin'
    (ASSETS / filename).write_bytes(output)
    manifest_path = ASSETS / 'manifest.json'
    if manifest is None:
        manifest = json.loads(manifest_path.read_bytes())
    manifest['assets']['dota-pathing.bin'] = {'file': filename, 'bytes': len(output), 'sha256': digest, 'source': 'derived:war3map.wpm+original-pathing-textures'}
    if 'dota-pathing.bin' not in manifest['groups']['metadata']:
        manifest['groups']['metadata'].append('dota-pathing.bin')
    manifest['summary'] = {'assets': len(manifest['assets']), 'bytes': sum(row['bytes'] for row in manifest['assets'].values()), 'uniqueBytes': sum(row['bytes'] for row in {row['file']: row for row in manifest['assets'].values()}.values())}
    temporary = ASSETS / 'manifest.next.json'
    temporary.write_text(json.dumps(manifest, indent=2) + '\n')
    temporary.replace(manifest_path)
    print(json.dumps({key: value for key, value in proof.items() if key not in ('evidence', 'templates', 'limitations')}))


if __name__ == '__main__':
    build()
