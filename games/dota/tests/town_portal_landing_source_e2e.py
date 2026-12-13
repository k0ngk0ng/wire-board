from pathlib import Path
import hashlib
import json
import math
import re
import sys

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
output = base / 'validation/tp-62/landing'
output.mkdir(exist_ok=True, parents=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from destructible_data import cells_for
from pathing import texture_mask


def sha(content):
    return hashlib.sha256(content).hexdigest()


class SourceArchive(Archive):
    def read_range(self, offset, length):
        stem = f'{self.sha256}-{offset}-{length}'
        shared = base / 'cache/mpq'
        body = shared / (stem + '.bin')
        record = shared / (stem + '.json')
        if body.is_file() and record.is_file():
            raw = body.read_bytes()
            meta = json.loads(record.read_bytes())
            if len(raw) == length and sha(raw) == meta['sha256'] and meta.get('evidence_id'):
                self.evidence[stem] = meta['evidence_id']
                return raw
        return super().read_range(offset, length)


store = AssetStore.__new__(AssetStore)
store.root = root
store.sources = {}
store.archives = [SourceArchive(file, output / 'reader') for file in [base / 'provided/DotA v6.83d.w3x', *(base / 'source' / n for n in ('War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'))]]
combat = CombatData(store)
assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
assert sha(combat.read(r'scripts\war3map.j')) == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
scripts = {name: combat.function(name) for name in ('Y1O', 'XRO', 'UPI', 'URI', 'RJI')}
assert '>MS0 then' in scripts['Y1O'] and '<50 then' in scripts['Y1O']
assert 'constant real MS0=575' in combat.jass
for axis, angle in [('X', 'Cos'), ('Y', 'Sin')]:
    assert re.findall(r'GetUnit' + axis + r'\(P8I\)\+(\w+)\*' + angle + r'\(a\)', scripts['Y1O']) == ['MS0', '120', '200']
assert 'call SetUnitX(SFI,x)\ncall SetUnitY(SFI,y)\ncall PauseUnit(SFI,true)\ncall PauseUnit(SFI,false)\ncall UPI(x,y,240)' in scripts['XRO']
assert 'Rect(x-d,y-d,x+d,y+d)' in scripts['UPI'] and 'function URI)' in scripts['UPI']
assert 'RJI(GetEnumDestructable())and IsDestructableAliveBJ(GetEnumDestructable())' in scripts['URI']
data = json.loads((base / 'assets/combat.json').read_bytes())
manifest = json.loads((base / 'assets/manifest.json').read_bytes())
paths = manifest['assets']['dota-pathing.bin']
grid = (base / 'assets' / paths['file']).read_bytes()
assert sha(grid) == paths['sha256'] and grid[:16] == combat.read('war3map.wpm')[:16]
assert data['heroes']['sven']['collision'] == int(combat.tables['UnitBalance']['H001']['collision']) == 24
shapes = {}
units = {}
for unit in data['structures'] + data['fountains']:
    raw = unit['type']
    texture = combat.tables['UnitData'][raw]['pathTex']
    if raw not in shapes:
        shapes[raw] = texture_mask(combat.read(texture))
    cells = cells_for(shapes[raw], *unit['xy'], math.radians(unit['facing']))
    solid = [key for key, value in cells if value & 2]
    assert solid and all(grid[key + 16] & 2 for key in solid)
    units[unit['id']] = {'type': raw, 'xy': unit['xy'], 'texture': texture, 'sha256': combat.members[texture]['sha256'],
                         'solid': solid, 'eastEdge': max(key % 512 * 32 - 8160 for key in solid) - int(unit['xy'][0])}
assert len(units) == 68
assert units['I80']['eastEdge'] == units['C00']['eastEdge'] == 96
assert units['IZ0']['eastEdge'] == units['C80']['eastEdge'] == 128
report = {'passed': True, 'nativeRuntimeObserved': False, 'map': store.archives[0].sha256, 'grid': sha(grid), 'buildings': units,
          'jass': combat.functions, 'evidence': {a.path.name: a.evidence for a in store.archives}}
(output / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': True, 'buildings': len(units), 'templates': len(shapes)}))
