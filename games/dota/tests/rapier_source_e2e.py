import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/rapier-research'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from economy_data import EconomyData


def sha(data):
    return hashlib.sha256(data).hexdigest()


def save(name, value):
    (OUT / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


class InputArchive(Archive):
    def read_range(self, offset, length):
        shared = ROOT / '.local/dota/cache/mpq'
        stem = f'{self.sha256}-{offset}-{length}'
        body = shared / (stem + '.bin')
        record = shared / (stem + '.json')
        if body.is_file() and record.is_file():
            value = body.read_bytes()
            metadata = json.loads(record.read_bytes())
            if len(value) == length and sha(value) == metadata['sha256']:
                self.evidence[stem] = metadata['evidence_id']
                return value
        self.cache = OUT / 'cache/mpq'
        self.cache.mkdir(parents=True, exist_ok=True)
        return super().read_range(offset, length)


class Inputs(AssetStore):
    def __init__(self):
        self.root = ROOT
        names = ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq']
        provided = ROOT / '.local/dota/provided/DotA v6.83d.w3x'
        paths = [provided if provided.is_file() else ROOT / '.local/dota/research/DotA v6.83d.w3x', *(ROOT / '.local/dota/source' / name for name in names)]
        self.archives = [InputArchive(path, OUT) for path in paths]
        self.sources = {}


report = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
try:
    store = Inputs()
    combat = CombatData(store)
    report['map'] = str(store.archives[0].path.relative_to(ROOT))
    report['mapSha256'] = store.archives[0].sha256
    report['scriptSha256'] = sha(combat.read(r'scripts\war3map.j'))
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['scriptSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    combat_file = ROOT / '.local/dota/assets/combat.json'
    current = json.loads(combat_file.read_bytes())
    report['combatSha256'] = sha(combat_file.read_bytes())
    report['effectMismatches'] = []
    original = combat.tables['ItemData']
    native = combat.tables['AbilityData']
    catalog = current['itemCatalog']
    assert len(original) == 1020 and len(catalog) == 313
    expected = {'I04M': ('AItc', 2, 24), 'I04X': ('AItx', 3, 60), 'I052': ('AIx5', 2, 10), 'I0A1': ('A04O', 4, 300), 'I0LJ': ('A04O', 4, 300)}
    lists = {key: [code for code in row.get('abilList', '').split(',') if code and code != '_'] for key, row in original.items()}
    repeated = {key for key, ids in lists.items() if len(set(ids)) < len(ids)}
    assert repeated == {*expected, 'I0LK'}
    assert lists['I0LK'] == lists['I0LJ'] and lists['I0BP'] == []
    report['effects'] = {}
    for key, (ident, count, bonus) in expected.items():
        row = native[ident]
        assert lists[key] == [ident] * count and catalog[key]['abilities'] == lists[key]
        assert row['code'] in ['AIat', 'AIab']
        fields = [('damage', 'DataA1')] if row['code'] == 'AIat' else [('agility', 'DataA1'), ('intelligence', 'DataB1'), ('strength', 'DataC1')]
        effects = {name: int(row[field]) * count for name, field in fields}
        description = combat.items[key]['Ubertip']
        assert set(effects.values()) == {bonus} and '+' + str(bonus) in description
        actual = catalog[key]['effects']
        report['effects'][key] = {'ability': ident, 'code': row['code'], 'occurrences': count, 'tooltip': description,
                                  'expected': effects, 'observed': actual, 'passed': actual == effects}
        if effects != actual:
            report['effectMismatches'].append(key)
        else:
            report['cases'].append('native ' + key + ' repeated ability effect')
    save('effects-' + report['combatSha256'][:12] + '.json', report['effects'])
    from rapier_data import build_rapier
    rapier = build_rapier(combat, current)
    assert rapier['components'] == ['I049', 'I04X'] and rapier['price'] == 6200
    assert rapier['componentPrices'] == [2400, 3800] and rapier['recipeIndex'] == 43
    assert rapier['damage'] == 300 and rapier['message'] == 'has purchased Divine Rapier'
    report['cases'].append('recipe, source prices and team message')
    for group, expected_ids in [('original', ['I0A1', 'I0A2', 'I0BP']), ('captured', ['I0LJ', 'I0LI', 'I0LK'])]:
        profile = rapier[group]
        assert [profile[name] for name in ['inventoryId', 'groundId', 'sharedId']] == expected_ids
        for ident in expected_ids:
            form = rapier['forms'][ident]
            ground = ident == profile['groundId']
            assert form['damage'] == (0 if ground or ident == 'I0BP' else 300)
            assert form['deathDrop'] != ground
            assert form['droppable'] == (ground or group == 'original')
            assert form['pawnable'] == ground
            assert form['abilities'] == lists[ident] and combat.read(form['icon'])[:3] == b'BLP'
            if ground:
                assert form['model'] == r'war3mapimported\treasurechest_standonly.mdx'
        report['cases'].append(group + ' stock, ground and campaign forms')
    assert rapier['forms']['I0BP']['icon'].endswith('btndivine_borrowed.blp')
    assert rapier['combineArt']['model'] == r'abilities\spells\items\aiem\aiemtarget.mdx'
    assert rapier['combineArt']['attachment'] == 'origin' and rapier['combineArt']['sequence'] == 'birth'
    assert all(path in combat.resources and combat.read(path) for path in rapier['resources'])
    assert set(rapier['rules']['bearTypes']) == {'n004', 'n018', 'n01C', 'n01G'}
    assert rapier['rules']['bearSearchSize'] == 400
    assert rapier['rules']['doubleType'] == 'N0MM' and rapier['rules']['noDeathDropCopies'] == ['I0A1', 'I0LJ']
    assert rapier['rules']['preserveItemPlayer'] and rapier['rules']['firstEnemyUnlocks']
    assert len(rapier['rules']['courierTypes']) == 21
    report['cases'].append('pickup, owner, bear, courier, double and original visual resources')
    save('data.json', rapier)
    report['dataSha256'] = sha((OUT / 'data.json').read_bytes())
    report['integrated'] = 'rapier' in current
    if report['integrated']:
        assert current['rapier'] == rapier
        assert set(rapier['resources']) <= set(current['resources'])
        report['cases'].append('integrated combat metadata and resource references')
    assert not report['effectMismatches'], report['effectMismatches']
    report['passed'] = True
finally:
    save('result.json', report)
    if 'store' in globals():
        save('source-ranges.json', {archive.path.name: archive.evidence for archive in store.archives})
        save('source-members.json', store.sources)
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases']), 'effectMismatches': report['effectMismatches']}))
