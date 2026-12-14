import hashlib
import json
from pathlib import Path
import re
import sys
from collections import Counter

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/feedback-64/interface'
tmp = base / 'tmp/feedback-64/interface'
for folder in (out, tmp):
    folder.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from economy_data import EconomyData
from extract import scene_units


def sha(body):
    return hashlib.sha256(body).hexdigest()


class SourceArchive(Archive):
    def read_range(self, offset, length):
        key = f'{self.sha256}-{offset}-{length}'
        shared = base / 'cache/mpq'
        body, record = shared / (key + '.bin'), shared / (key + '.json')
        if body.is_file() and record.is_file():
            payload = body.read_bytes()
            meta = json.loads(record.read_bytes())
            if len(payload) == length and sha(payload) == meta['sha256'] and meta.get('evidence_id'):
                self.evidence[key] = meta['evidence_id']
                return payload
        return super().read_range(offset, length)


store = AssetStore.__new__(AssetStore)
store.root = root
store.sources = {}
store.archives = [SourceArchive(file, tmp / 'reader') for file in [base / 'provided/DotA v6.83d.w3x', *(base / 'source' / n for n in ('War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'))]]
combat = CombatData(store)
assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
assert sha(combat.read(r'scripts\war3map.j')) == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
main = combat.function('main')
handles = Counter(re.findall(r'(?m)^set (\w+(?:\[\d+\])?)=CreateUnit\((?:Player\(\d+\)|\w+(?:\[\d+\])?),\d+,[^,\n]+,[^,\n]+,[^,\n]+\)$', main))
assert len(handles) == 230 and sum(handles.values()) == 231
assert {name: count for name, count in handles.items() if count != 1} == {'u': 2}
removed = set(re.findall(r'(?m)^call RemoveUnit\((\w+)\)$', main))
assert len(removed) == 110 and 'u' not in removed
positions = re.findall(r'(?m)^set u=CreateUnit\(p,1967339316,([\d.-]+),([\d.-]+),270.000\)$', main)
assert positions == [('3200.0', '-64.0'), ('-4544.0', '1152.0')]
units = scene_units(combat.jass, combat.tables['UnitUI'])
shops = [unit for unit in units if unit['type'] == 'uC74']
assert [(u['id'], u['x'], u['y'], u['team']) for u in shops] == [('u', -4544, 1152, 15), ('u-1', 3200, -64, 15)]
assert len(units) == len({u['id'] for u in units}) == 121
assert not removed.intersection(u['id'] for u in units)
assert units[-1]['id'] == 'u-1'
for field in ['model', 'fields', 'facing', 'scale', 'team']:
    assert shops[0][field] == shops[1][field]
assert shops[0]['model'].lower() == r'units\undead\acolyte\acolyte.mdx'
combat.scene = {**combat.scene, 'units': units}
economy = EconomyData(combat)
economy.registration()
catalog = economy.shops()
original_ids = 'WY VY u KZ XY QQ UQ I00 II0 I10 IO0 I20 I30 I40 I50 BY0 BJ0 BK0 BL0 BM0 BN0 BS0 BT0 BR0 BP0'.split()
assert [s['id'] for s in catalog] == original_ids + ['u-1']
assert catalog[2]['offers'] == catalog[25]['offers']
assert len(catalog[25]['offers']) == 12 and catalog[2]['team'] == catalog[25]['team'] == -1
assert sum(len(s['offers']) for s in catalog) == 252
fixture = ['globals', 'endglobals', 'function main takes nothing returns nothing', 'set p=Player(15)']
for i in range(4):
    fixture.append(f'set u=CreateUnit(p,1967339316,{i},0,270.000)')
    fixture.append(f'call SetUnitColor(u,ConvertPlayerColor({i}))')
    if i == 1:
        fixture.append('call RemoveUnit(u)')
fixture.append('endfunction')
rows = scene_units('\n'.join(fixture), combat.tables['UnitUI'])
assert len(rows) == 3 and sorted((int(v['x']), v['color']) for v in rows) == [(0, 0), (2, 2), (3, 3)]
assert len({r['id'] for r in rows}) == 3 and rows[0]['id'] == 'u'
registered = '--registered' in sys.argv
if registered:
    scene = json.loads((base / 'assets/scene.json').read_bytes())
    data = json.loads((base / 'assets/combat.json').read_bytes())
    assert [unit['id'] for unit in scene['units']] == [unit['id'] for unit in units]
    assert data['shopCatalog'] == catalog
    assert all(u['model'].lower() in json.loads((base / 'assets/manifest.json').read_bytes())['assets'] for u in shops)
report = {'passed': True, 'registered': registered, 'map': store.archives[0].sha256, 'main': combat.functions['main'],
          'shopPositions': positions, 'placements': len(units), 'merchants': len(catalog), 'offers': 252, 'orderIds': [20002, 20025],
          'additionalModels': 0, 'buildingPathTexture': combat.tables['UnitData']['uC74'].get('pathTex')}
(out / 'shop-source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
