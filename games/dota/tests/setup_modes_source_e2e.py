import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/setup-modes'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData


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
    from setup_modes import build_setup_modes
    data = build_setup_modes(combat)
    assert data['ids'] == {'ap': 1, 'ar': 2, 'easy': 15, 'sd': 29}
    assert all(key in combat.functions for key in ['W82', 'Z91', 'ZE1', 'TVI', 'TWI', 'TYI', 'WM2', 'LX2', 'WS2', 'XI2', 'LD2', 'LF2', 'LC2', 'X42', 'U31', 'QP1', 'ModeSD_Chosen'])
    report['cases'].append('W82 and mode initialization handlers')
    current = json.loads((ROOT / '.local/dota/assets/combat.json').read_bytes())
    heroes = {hero['id']: hero for hero in current['heroes'].values()}
    assert len(heroes) == len(data['heroes']) == len(set(data['heroes'])) == 112 and set(data['heroes']) == set(heroes)
    assert data['sentinelCount'] == 59 and data['heroes'][5] == 'H001'
    for index, ident in enumerate(data['heroes'], 1):
        assert int(combat.tables['UnitData'][ident]['points']) == index
        name = combat.strings[heroes[ident]['tavern']]['Name']
        assert ('Sentinel' if index <= 59 else 'Scourge') in name
    report['cases'].append('all tavern entries match native point values and factions')
    assert data['attributes'] == ['AGI', 'STR', 'INT']
    assert [len(pool) for pool in data['pools']] == [35, 37, 40]
    assert sorted(sum(data['pools'], [])) == sorted(heroes)
    assert data['pools'][2][33] == data['heroes'][96]
    for group, pool in zip(data['attributes'], data['pools'], strict=True):
        assert all(heroes[ident]['primary'] == group for ident in pool)
    assert data['arStepMs'] == 500
    assert data['opening']['stockMs'] == 15000
    assert data['opening']['durationMs'] == {'normal': 91000, 'ar': 91000, 'sd': 121000, 'ap': 151000}
    assert data['opening']['penaltyBelowMs'] == 75000
    assert data['opening']['sight'] == 700
    assert data['opening']['centers'] == [[-6976, 6784], [-6992, 6768]]
    report['cases'].append('three exact source pools including DY0 indirect row and original AR cadence')
    assert data['gold'] == {'team': 4375, 'price': 250, 'normalRefund': 175, 'apDebit': 250}
    assert all(int(combat.tables['UnitBalance'][ident]['goldcost']) == 250 for ident in heroes)
    report['cases'].append('independent faction budgets, manual rate, normal credit and AP net')
    easy = data['easy']
    assert (easy['upgrade'], easy['hpDelta'], easy['attackDelta']) == ('R004', -300, -30)
    towers = [unit for unit in current['structures'] if unit['role'] == 'tower']
    assert len(towers) == 22 and {unit['type'] for unit in towers} == set(easy['towerTypes'])
    assert (easy['experienceBasisPoints'], easy['passive'], easy['periodMs']) == (15000, 2, 600)
    report['cases'].append('R004, twenty-two original towers, U31 and ten X42 player slots')
    if current['rules'].get('setupModes'):
        assert current['rules']['setupModes'] == data
        report['integrated'] = True
    save('data.json', data)
    report['dataSha256'] = sha((OUT / 'data.json').read_bytes())
    report['functions'] = {key: combat.functions[key] for key in data['sourceFunctions']}
    report['passed'] = True
finally:
    save('source.json', report)
    if 'store' in globals():
        save('source-ranges.json', {archive.path.name: archive.evidence for archive in store.archives})
        save('source-members.json', store.sources)
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases']), 'handlers': len(report['functions'])}))
