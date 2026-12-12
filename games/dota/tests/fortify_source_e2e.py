import hashlib
import json
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/dota'
OUT = BASE / 'validation/fortify'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from extract import model_dependencies


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write(name, data):
    (OUT / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')


class ScopedArchive(Archive):
    def read_range(self, offset, length):
        key = f'{self.sha256}-{offset}-{length}'
        cache = BASE / 'cache/mpq'
        body, record = cache / (key + '.bin'), cache / (key + '.json')
        if body.exists() and record.exists():
            data, meta = body.read_bytes(), json.loads(record.read_bytes())
            if len(data) == length and digest(data) == meta['sha256']:
                self.evidence[key] = meta['evidence_id']
                return data
        self.cache = OUT / 'cache/mpq'
        self.cache.mkdir(parents=True, exist_ok=True)
        return super().read_range(offset, length)


class ScopedStore(AssetStore):
    def __init__(self):
        self.root = ROOT
        paths = [BASE / 'provided/DotA v6.83d.w3x', *(BASE / 'source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
        self.archives = [ScopedArchive(path, OUT) for path in paths]
        self.sources = {}


report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    store = ScopedStore()
    c = CombatData(store)
    report['mapSha256'] = store.archives[0].sha256
    report['scriptSha256'] = digest(c.read(r'scripts\war3map.j'))
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['scriptSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    cn = ScopedArchive(BASE / 'provided/DotA v6.83d CN.w3x', OUT)
    assert cn.sha256 == 'c06547206849f7931ad61509e21b76d22d63ae38d05fe7f35dab48c3dff56ddf'
    chinese = cn.read(r'Units\CampaignAbilityStrings.txt').decode('utf-8')
    for key in ['A141', 'A1WI']:
        section = chinese.split('[' + key + ']')[1].split('\n[')[0]
        assert 'Tip=激活 防御符文(|cffffcc00F|r)' in section and 'Hotkey=F' in section
        assert '5秒' in section and '5分钟' in section
    report['chineseMapSha256'] = cn.sha256
    report['cases'].append('Authenticated 6.83d map, script and original Chinese command strings')
    names = 'HD1 ULI UMI NAO JQO JPO JTO TII JNO JSO JLO AX2 AY2 AZ2 AL2 AJ2 AS2 CC3 main'.split()
    script = {name: c.function(name) for name in names}
    assert 'call UMI(t,EVENT_PLAYER_UNIT_SPELL_EFFECT)\ncall TriggerAddCondition(t,Condition(function NAO))' in script['main']
    assert 'call JQO()' in script['NAO'] and 'call JPO()' in script['JQO']
    assert 'GroupEnumUnitsInRange(g,0,0,12000,Condition(function JNO))' in script['JPO']
    assert script['JTO'].count('IssueImmediateOrder(D30[i],"coldarrows")') == 10
    assert re.findall(r'set i=(\d+)', script['JTO']) == list('12345789') + ['10', '11']
    circles = [unit for unit in c.scene['units'] if unit['type'] == 'ncop']
    assert len(circles) == 10
    sellers = [{'id': unit['type'], 'seat': unit['team'], 'team': int(unit['team'] > 6), 'x': unit['x'], 'y': unit['y']} for unit in circles]
    write('sellers.json', sorted(sellers, key=lambda v: v['seat']))
    report['cases'].append('Original spell-effect registration, 10 distinct ncop and JTO team orders')
    from fortify_data import build_fortify
    before = set(c.resources)
    rules = build_fortify(c)
    assert rules['unitId'] == 'ncop' and rules['order'] == 'coldarrows'
    assert rules['cooldownMs'] == 300000 and rules['durationMs'] == 5000
    assert rules['center'] == [0, 0] and rules['radius'] == 12000
    assert rules['minLifeExclusiveHundredths'] == 50 and rules['excludedOwner'] == 15
    assert rules['excludedTypes'] == ['ncop', 'n0FJ', 'n0FI', 'n0F6', 'n0FH']
    assert rules['armorAbility'] == 'A17R' and rules['armorHundredths'] == 999900
    assert rules['resistanceAbility'] == 'A24F' and rules['damageTakenBasisPoints'] == 0
    assert 'u00S' in rules['dynamicStructures'] and not {'h06Z', 'u00W'}.intersection(rules['dynamicStructures'])
    assert all(c.tables['UnitBalance'][key]['isbldg'] == '1' for key in rules['dynamicStructures'])
    assert set(names).issubset(rules['sourceFunctions'])
    assert all(c.function(name) for name in rules['sourceFunctions'])
    assert 'GetTriggerEventId()!=EVENT_UNIT_DEATH' in script['JLO']
    assert 'call DestroyEffect' in script['JLO']
    report['cases'].append('JNO strict life and owner filters, CC3 building type, independent AIde and AIsr markers, JLO cleanup')
    resources = {}
    for team, record in enumerate(rules['teams']):
        ability = ['A141', 'A1WI'][team]
        assert record['abilityId'] == ability and record['button'] == [3, 0] and record['hotkey'] == 'F'
        assert record['seats'] == (list(range(7, 12)) if team else list(range(1, 6)))
        assert record['name'] == 'Glyph of Fortification ' + ['Sentinel', 'Scourge'][team]
        assert record['tip'] == c.ability_strings[ability]['Tip'].strip('"')
        assert record['ubertip'] == c.ability_strings[ability]['Ubertip'].strip('"')
        assert record['icon'] == 'replaceabletextures\\commandbuttons\\' + ['btnglyph.blp', 'btnglyphscourge.blp'][team]
        assert record['disabledIcon'] == record['icon'].replace('commandbuttons\\', 'commandbuttonsdisabled\\dis')
        assert c.read(record['disabledIcon'])[:4] == b'BLP1'
        assert c.read(record['icon'])[:4] == b'BLP1'
        assert record['resetTowers'] == [['I70', 'I80', 'I90'], ['BU0', 'C00', 'CI0']][team]
        assert len(record['buildings']) == 34
        actual = {u['id']: [u['x'], u['y']] for u in c.scene['units'] if u['team'] == team * 6}
        assert {entry['id']: [entry['x'], entry['y']] for entry in record['buildings']} == actual
        assert all(k in actual for k in record['resetTowers'])
        effect = record['effect']
        assert effect['model'] == ['effects\\glyphsent.mdx', 'effects\\glyphscourge.mdx'][team]
        assert effect['attachment'] == 'origin' and effect['sequence'] == 'stand'
        assert effect['nativeSequences']['stand']['durationMs'] == [1967, 2000][team]
        assert effect['nativeSequences']['death']['durationMs'] == 3000
        assert c.read(effect['model'])[:4] == b'MDLX'
        paths = [record['icon'], record['disabledIcon'], effect['model'], *(name.lower() for name in model_dependencies(c.read(effect['model'])))]
        for path in paths:
            assert path in c.resources
            payload = c.read(path)
            resources[path] = {'bytes': len(payload), 'sha256': digest(payload)}
    assert len(resources) == 10 and not (c.resources - before - set(resources))
    report['resources'] = resources
    report['cases'].append('A141 and A1WI buttons, MDX stand/death sequences, icons and exactly four distinct texture dependencies')
    assert script['AJ2'].count('call AY2(') == script['AS2'].count('call AY2(') == 3
    assert 'IsPlayerAlly(GetOwningPlayer(GetFilterUnit()),JK)' in script['AX2']
    assert script['AY2'].count('call UnitRemoveAbility(') == script['AY2'].count('call UnitAddAbility(') == 2
    report['cases'].append('AJ2/AS2 first-tier handles and AY2 remove/add for allied circles on owner tower loss')
    write('data.json', rules)
    write('members.json', c.members)
    report.update({'passed': True, 'sourceFunctions': c.functions, 'evidence': {a.path.name: len(a.evidence) for a in [*store.archives, cn]}})
finally:
    write('source.json', report)
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
