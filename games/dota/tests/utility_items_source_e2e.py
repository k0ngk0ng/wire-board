import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/utility-items'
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
    shops = economy.shops()
    stock = {offer['itemId'] for shop in shops for offer in shop['offers']}
    assert not stock.intersection(['I0QF', 'I0QH', 'I0GF', 'I0Q6', 'I0HP']) and {'I05C', 'I0HR'} <= stock
    recipes = economy.recipes()
    assert recipes[-1]['result'] == 'I0QH' and recipes[-1]['components'] == ['I0QF'] * 6
    economy.consumables()
    economy.active_items()
    sticks = ['I0GC', 'I0HB']
    originals = {key: json.dumps(economy.catalog[key]['active'], sort_keys=True) for key in sticks}
    report['cases'].append('original shops and raw peach recipe')
    from utility_items import build_utility_items
    active = build_utility_items(combat, economy.catalog)
    extras = {}
    for key, limit in zip(sticks, [10, 17], strict=True):
        row = economy.catalog[key]
        assert json.dumps(row['active'], sort_keys=True) == originals[key]
        assert row['active']['type'] == 'chargedRestore' and row['active']['hpHundredthsPerCharge'] == 1500
        assert row['chargeListener']['limit'] == limit
        extras[key] = {'chargeListener': row['chargeListener']}
    rule = extras['I0GC']['chargeListener']
    assert rule['radius'] == 1225 and rule['marker'] == 'A04R'
    assert len(rule['excluded']) == 110 and 'A190' not in rule['excluded']
    assert all(ident in rule['excluded'] for ident in ['A0H6', 'A0JY', 'A0FO', 'Aeat', 'A2N1'])
    assert rule['chargeKey'] == 750 and rule['transferKey'] == 751
    assert rule['art']['model'] in combat.resources and combat.read(rule['art']['model'])[:4] == b'MDLX'
    report['cases'].append('JKO JJO JYO exclusions and limits preserve native chargedRestore')
    for key in ['I0AP', 'I0AO', 'I0AN', 'I05D', 'I05F']:
        row = economy.catalog[key]['active']
        assert row['contactRange'] and row['castRange'] == 0 and row['target'] == 'ally'
        assert row['type'] == 'regenerate' and row['nativeRangePresent'] is False
        extras[key] = {'contactRange': row['contactRange'], 'nativeRangePresent': row['nativeRangePresent']}
    assert economy.catalog['I0AV']['purchaseTransform'] == 'I0AP'
    report['cases'].append('preserved AIrg absent range and organic self plus contact targets')
    save('supplement.json', extras)
    report['supplementSha256'] = sha((OUT / 'supplement.json').read_bytes())
    assert set(active) == {'I0HR', 'I0HP', 'I05C', 'I0Q6', 'I0QF', 'I0QH', 'I0GF'}
    for key, row in active.items():
        assert row['family'] == 'utility'
        for field in ['manaCostHundredths', 'castRange', 'cooldownMs']:
            assert type(row[field]) is int and row[field] >= 0
        for name in row['sourceFunctions']:
            assert name in combat.functions
        if key in ['I0QF', 'I0QH', 'I0GF']:
            assert row['unavailable'] and not row['effects']
            if key == 'I0GF':
                assert row['abilityId'] == 'A12F' and row['castRange'] == 1200 and row['cooldownMs'] == 30000
                assert '1093743174' not in combat.jass and economy.catalog[key]['initialCharges'] == 2
            else:
                assert row['abilityId'] == '' and not economy.catalog[key]['abilities']
                assert economy.catalog[key]['cooldownGroup'] == 'A2N1' and economy.catalog['I0PB']['abilities'][0] == 'A2N1'
        else:
            assert row['effects'] == [r'abilities\spells\nightelf\eattree\eattreesprite.mdx']
            assert row['effects'][0] in combat.resources and combat.read(row['effects'][0])[:4] == b'MDLX'
            assert row['art']['attachment'] == 'eattree' and row['managesVisuals']
        report['cases'].append(key + ' ' + row['type'])
    for key, bonus in [('I0HR', 13200), ('I0HP', 11200)]:
        row = active[key]
        assert row['abilityId'] == 'A1FD' and row['target'] == 'point' and row['castRange'] == 350 and row['cooldownMs'] == 5000
        assert row['attackBasisPoints'] == bonus and row['wardDamageHundredths'] == 10000
        assert row['wards'] == ['o004', 'oeye'] and row['restrictedHero'] == 'H06S'
    for key, ability, target, cooldown in [('I05C', 'Aeat', 'treeOrAlly', 0), ('I0Q6', 'A2VG', 'point', 60000)]:
        row = active[key]
        assert (row['abilityId'], row['target'], row['castRange'], row['cooldownMs']) == (ability, target, 100, cooldown)
        assert (row['tickMs'], row['ticks'], row['hpNumerator'], row['hpDenominator'], row['tickHundredths']) == (1000, 16, 115, 16, 700)
        assert row['immediateEvaluation'] and row['refreshAbility'] == 'Aeat'
        assert (row['buff'], row['aura'], row['sharedId']) == ('B07L', 'A0PV', 'I0Q6')
    report['cases'].append('MFO and MEO ward damage, ERO forms, XGO sharing and XFO timer')
    save('data.json', active)
    report['dataSha256'] = sha((OUT / 'data.json').read_bytes())
    report['resources'] = {path: sha(combat.read(path)) for path in active['I05C']['effects'] + [rule['art']['model']]}
    report['functions'] = combat.functions
    report['passed'] = True
finally:
    save('source.json', report)
    if 'store' in globals():
        save('source-ranges.json', {archive.path.name: archive.evidence for archive in store.archives})
        save('source-members.json', store.sources)
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases']), 'resources': len(report['resources'])}))
