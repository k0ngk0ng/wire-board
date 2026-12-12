import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/disable-items'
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
    economy = EconomyData(combat)
    economy.registration()
    report['cases'].append('verified user map, script and 313 item registrations')
    from disable_items import build_disable_items
    active = build_disable_items(combat, economy.catalog)
    expected = {
        'I08Z': ('cyclone', 'anyUnit', 'A1T7', 700, 23000, 7500, 2500),
        'I012': ('soulBurn', 'unit', 'A0FD', 900, 18000, 10000, 5000),
        'I0OL': ('cripple', 'unit', 'A2EA', 1200, 10000, 5000, 4000),
        'I0OV': ('disarm', 'unit', 'A2K4', 600, 30000, 10000, 4500),
        'I0N0': ('valor', 'anyUnit', 'A1ZI', 1000, 7000, 0, 7000),
        'I0O3': ('discord', 'point', 'A28D', 1000, 30000, 7500, 25000),
        'I08R': ('purge', 'anyUnit', 'AIpg', 600, 8000, 0, 4000),
        'I0J9': ('purge', 'anyUnit', 'AIpg', 600, 8000, 0, 4000),
    }
    assert set(active) == set(expected)
    files = set()
    for key, values in expected.items():
        item = economy.catalog[key]
        row = active[key]
        assert item['usable'] and row['abilityId'] == item['abilities'][0]
        assert tuple(row[field] for field in ['type', 'target', 'abilityId', 'castRange', 'cooldownMs', 'manaCostHundredths', 'durationMs']) == values
        assert row['effects'] and row['managesVisuals']
        assert set(row['effects']) == {art['model'] for art in row['art'].values()}
        for path in row['effects']:
            assert path in combat.resources and combat.read(path)[:4] == b'MDLX'
            files.add(path)
        for name in row['sourceFunctions']:
            assert name in combat.functions
        report['cases'].append(key + ' ' + row['type'])
    assert (active['I08Z']['cycloneAbility'], active['I08Z']['impactMs'], active['I08Z']['landingHundredths'], active['I08Z']['speeds']) == ('A13V', 2510, 5000, [40, 100, 90, 90, 90, 95, 130, 140])
    assert active['I012']['damageBasisPoints'] == 3000 and active['I012']['thresholdHundredths'] == 100
    assert active['I0OL']['slowBasisPoints'] == 6000 and active['I0OL']['slowAbility'] == 'A2K3'
    assert active['I0OV']['meleeDurationMs'] == 3000 and active['I0OV']['pollMs'] == 100
    assert active['I0OV']['maim']['chanceBasisPoints'] == 1500 and active['I0OV']['maim']['durationMs'] == 4010
    assert active['I0OV']['maim']['movement'] == active['I0OV']['maim']['attack'] == 2000
    assert active['I0N0']['penalty'] == -700 and active['I0N0']['bonus'] == 700 and not active['I0N0']['blockable']
    assert active['I0O3']['radius'] == 625 and active['I0O3']['damageTakenBasisPoints'] == 12500
    for key, empty in [('I08R', 'I0EV'), ('I0J9', 'I0JA')]:
        assert active[key]['empty'] == empty and not economy.catalog[empty]['usable']
        assert active[key]['feedback']['manaHundredths'] == 2500 and active[key]['feedback']['excludedAbility'] == 'A022'
        assert active[key]['summonedDamageHundredths'] == 9999900 and active[key]['divisor'] == 5
        assert active[key]['unitPauseMs'] == 3000 and active[key]['heroPauseMs'] == 0
        assert active[key]['removeIds'] == ['Aetl', 'BHtc', 'A1W3', 'B0DO', 'B02U']
        assert len(active[key]['dynamicIds']) == 40 and active[key]['dynamicBuff'] == 'B0BS'
    report['cases'].append('native proxies, item variants, trigger constants and ability fields')
    save('data.json', active)
    report['dataSha256'] = sha((OUT / 'data.json').read_bytes())
    report['resources'] = {key: sha(combat.read(key)) for key in sorted(files)}
    report['scriptFunctions'] = combat.functions
    report['passed'] = True
finally:
    save('source.json', report)
    if 'store' in globals():
        save('source-ranges.json', {archive.path.name: archive.evidence for archive in store.archives})
        save('source-members.json', store.sources)
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases']), 'resources': len(report['resources'])}))
