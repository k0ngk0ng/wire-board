from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import re
import struct
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/dota'
OUT = BASE / 'validation/terrain-gaps'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive


def digest(data):
    return hashlib.sha256(data).hexdigest()


class TerrainArchive(Archive):
    def read_range(self, offset, length):
        prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
        cache = BASE / 'cache/mpq'
        body, meta = cache / (prefix + '.bin'), cache / (prefix + '.json')
        if body.exists() and meta.exists():
            raw, evidence = body.read_bytes(), json.loads(meta.read_bytes())
            if len(raw) == length and digest(raw) == evidence['sha256']:
                self.evidence[prefix] = evidence['evidence_id']
                return raw
        return super().read_range(offset, length)


def geoset(data):
    assert data[:4] == b'MDLX'
    pos = 4
    while pos < len(data):
        name, size = struct.unpack_from('<4sI', data, pos)
        if name == b'GEOS':
            length, code, count = struct.unpack_from('<I4sI', data, pos + 8)
            assert length == size and code == b'VRTX'
            return [(y, -x, z) for x, y, z in struct.iter_unpack('<fff', data[pos + 20:pos + 20 + count * 12])]
        pos += 8 + size
    raise ValueError('Original terrain MDX has no geoset')


def add_profiles(key, points, profiles):
    levels = [ord(c) - ord('a') for c in key]
    for axis, limit, start, finish in [(0, 0, 3, 0), (0, 128, 2, 1), (1, 0, 3, 2), (1, 128, 0, 1)]:
        low, high = levels[start], levels[finish]
        vertices = set()
        for p in points:
            if round(p[axis]) != limit:
                continue
            along = p[1-axis] if low <= high else 128 - p[1-axis]
            vertices.add((round(along, 2), round(p[2] - min(low, high)*128, 2)))
        contour = tuple(sorted(vertices))
        profiles[abs(low - high)][contour].append(key)


report = {'passed': False, 'nativeRuntimeObserved': False, 'assets': {}, 'profiles': {}}
try:
    stores = [TerrainArchive(path, OUT) for path in [BASE / 'provided/DotA v6.83d.w3x', *(BASE / 'source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]]
    scene = TerrainArchive(BASE / 'assets/scene.w3x', OUT)
    report['map'] = stores[0].sha256
    assert report['map'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    ground = stores[0].read('war3map.w3e')
    assert ground == scene.read('war3map.w3e')
    report['w3e'] = digest(ground)
    offset = 17 + 4 * struct.unpack_from('<I', ground, 13)[0]
    offset += 4 + struct.unpack_from('<I', ground, offset)[0] * 4
    width, height, left, bottom = struct.unpack_from('<IIff', ground, offset)
    assert [width, height, left, bottom] == [129, 129, -8192, -8192]
    offset += 16
    layers = [ground[offset+i*7+6] & 15 for i in range(width*height)]
    western, southern = [], []
    for y in range(height - 1):
        for x in range(width - 1):
            if x and y:
                continue
            k = x + y*width
            elevations = [layers[k+i] for i in [width, width+1, 1, 0]]
            if len(set(elevations)) > 1:
                (western if not x else southern).append([x, y, elevations])
    assert len(western) + len(southern) == 115
    report['boundary'] = {'westIncludingCorner': western, 'south': southern}
    profiles = [defaultdict(list) for _ in range(3)]
    transitions = json.loads((BASE / 'assets/scene.json').read_bytes())['ramps']['transitions']
    sizes = {item[5]: (item[2], item[3]) for item in transitions}
    distances = [[], []]
    manifest = json.loads((BASE / 'assets/manifest.json').read_bytes())
    for name in manifest['groups']['terrain']:
        if not (name.startswith('doodads\\terrain\\cliff') and name.endswith('.mdx') or name.endswith(('c_cliff0.blp', 'c_cliff1.blp'))):
            continue
        store = next(archive for archive in stores if archive.contains(name))
        raw = store.read(name)
        entry = manifest['assets'][name]
        assert digest(raw) == entry['sha256'] and raw == (BASE / 'assets' / entry['file']).read_bytes()
        report['assets'][name] = {'sha256': entry['sha256'], 'archive': store.path.name}
        if not name.endswith('.mdx'):
            continue
        points = geoset(raw)
        w, h = sizes.get(name, (1, 1))
        for x, y, z in points:
            d = min(abs(x), abs(y), abs(x-w*128), abs(y-h*128))
            is_anchor = round(x) in [0, w*128] or round(y) in [0, h*128]
            distances[int(is_anchor)].append(d)
        match = re.search(r'cliffs([abc]{4})(\d)\.mdx$', name)
        if match:
            add_profiles(match[1], points, profiles)
    report['anchorDistance'] = {'largestBorderDeviation': max(distances[1]), 'smallestInteriorSeparation': min(distances[0]), 'borderVertices': len(distances[1]), 'interiorVertices': len(distances[0])}
    assert max(distances[1]) < 0.01 and min(distances[0]) > 12
    for i, profile in enumerate(profiles):
        counts = Counter({key: len(value) for key, value in profile.items()})
        report['profiles'][i] = [{'points': key, 'edges': count, 'tags': sorted(set(profile[key]))} for key, count in counts.most_common()]
    assert [report['profiles'][i][0]['edges'] for i in range(3)] == [124, 147, 100]
    assert report['profiles'][1][0]['points'] == ((0, 0), (64, 17), (81, 110), (128, 128))
    assert report['profiles'][2][0]['points'] == ((0, 0), (64, 17), (64, 128), (81, 238), (128, 256))
    assert len(report['assets']) == 112
    report['evidence'] = {archive.path.name: archive.evidence for archive in [scene, *stores]}
    report['passed'] = True
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2)+'\n')
print(json.dumps({'passed': report['passed'], 'verifiedAssets': len(report['assets']), 'west': len(western), 'south': len(southern)}))
