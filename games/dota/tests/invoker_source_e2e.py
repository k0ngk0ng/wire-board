from pathlib import Path
import hashlib
import json
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/invoker'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from hero_data import build_hero
from extract import model_dependencies


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write(name, data):
    (OUT / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')


class InvokerArchive(Archive):
    def read_range(self, offset, length):
        key = self.sha256 + '-' + str(offset) + '-' + str(length)
        cache = ROOT / '.local/dota/cache/mpq'
        body = cache / (key + '.bin')
        record = cache / (key + '.json')
        if body.is_file() and record.is_file():
            data = body.read_bytes()
            metadata = json.loads(record.read_bytes())
            if len(data) == length and digest(data) == metadata['sha256']:
                self.evidence[key] = metadata['evidence_id']
                return data
        self.cache = OUT / 'cache/mpq'
        self.cache.mkdir(parents=True, exist_ok=True)
        return super().read_range(offset, length)


class InvokerStore(AssetStore):
    def __init__(self):
        self.root = ROOT
        base = ROOT / '.local/dota'
        supplied = base / 'provided/DotA v6.83d.w3x'
        english = supplied if supplied.is_file() else base / 'research/DotA v6.83d.w3x'
        paths = [english, *(base / 'source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
        self.archives = [InvokerArchive(path, ROOT) for path in paths]
        self.sources = {}


report = {'passed': False, 'nativeRuntimeObserved': False, 'checks': []}
try:
    store = InvokerStore()
    combat = CombatData(store)
    report['map'] = str(store.archives[0].path.relative_to(ROOT))
    report['script'] = digest(combat.read(r'scripts\war3map.j'))
    assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['script'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    for name, expression in [('JT4', 'set JP4=JQ4'), ('JB4', 'if HLI[JC4]==JH4 then'), ('JV4', 'EP1(SFI,K70)'), ('K04', 'GetHeroStr(GetTriggerUnit(),false)+2'), ('XS4', 'SetUnitAbilityLevel'), ('X34', 'NPI>(X54/0.05)'), ('XF4', '200+25,Condition(function CA1)'), ('XY4', '9,false'), ('XL4', 'GetUnitAbilityLevel(SFI,'), ('XQ4', 'MKO=XB4*25/3'), ('Y84', 'NPI=GetTriggerEvalCount(t)-26'), ('YY4', 'XB4>3 and X24>3'), ('YT4', '105,Condition(function CE1)'), ('JI4', '*62.5+12.5+25'), ('J34', '0.8-SUI*0.0285')]:
        assert expression in combat.function(name)
    report['checks'].append('verified supplied map and invocation dispatch')
    from invoker_data import build_invoker
    kit = build_invoker(combat)
    hero = build_hero(combat, kit['heroSpec'])
    assert hero['key'] == 'invoker' and hero['id'] == 'H00U' and hero['attributeAbility'] is None
    assert hero['tavern'] == 'n0LH' and hero['button'] == [2, 0] and hero['castPointMs'] == 0
    assert hero['abilities'] == ['A21W', 'A21X', 'A21V', 'A21Y']
    defs = kit['abilities']
    quas, wex, exort, invoke = [defs[key] for key in hero['abilities']]
    assert [defs[key]['hotkey'] for key in hero['abilities']] == list('QWER')
    assert [(a['minHeroLevel'], a['levelSkip'], len(a['levels'])) for a in [quas, wex, exort, invoke]] == [(1, 2, 7)] * 3 + [(2, 5, 4)]
    assert [a['stat'] for a in [quas, wex, exort]] == ['STR', 'AGI', 'INT']
    assert [a['statBonus'] for a in [quas, wex, exort]] == [2, 2, 2]
    assert quas['periodMs'] == 1000 and quas['healHundredths'] == 100
    assert wex['moveBasisPoints'] == list(range(100, 2101, 100))
    assert wex['attackBasisPoints'] == list(range(200, 4201, 200))
    assert exort['damageHundredths'] == list(range(300, 6301, 300))
    assert [a['cooldownMs'] for a in invoke['levels']] == [22000, 17000, 12000, 5000]
    assert [a['mana'] for a in invoke['levels']] == [20, 40, 60, 80]
    assert invoke['scepter']['ability'] == 'A1GU' and 'I0LV' in invoke['scepter']['itemIds']
    assert [a['cooldownMs'] for a in defs['A1GU']['levels']] == [16000, 8000, 4000, 2000]
    assert all(a['mana'] == 0 for a in defs['A1GU']['levels'])
    assert len(invoke['orbVisuals']) == 18 and len(invoke['orbSets']) == 19
    assert [v['attachment'] for v in [invoke['orbVisuals'][raw] for raw in invoke['orbSets']['111']['normal']]] == ['sprite,first', 'sprite,second', 'sprite,third']
    report['checks'].append('QWER, 25 original ranks, permanent attributes, JT4/JA4 and all original normal and Scepter visuals')
    expected = ['A0VS', 'A0VK', 'A0VQ', 'A0XL', 'A0VM', 'A0VN', 'A0VO', 'A0VP', 'A0VG', 'A0VZ']
    assert invoke['ordered'] == expected
    assert invoke['recipes'] == dict(zip(['WWW', 'QWW', 'WWE', 'QQW', 'QWE', 'WEE', 'QEE', 'QQE', 'EEE', 'QQQ'], expected, strict=True))
    assert [a['abilityId'] for a in hero['auxiliaryAbilities']] == expected
    assert [a['command'] for a in hero['auxiliaryAbilities']] == list(range(5, 15))
    assert [a['cooldownSlot'] for a in hero['auxiliaryAbilities']] == list(range(5, 15))
    assert [defs[key]['hotkey'] for key in expected] == list('CXZVBDFGTY')
    assert all(defs[key]['button'] == [1, 1] for key in expected)
    assert [defs[key]['target'] for key in expected] == ['point', 'point', 'unit', 'none', 'point', 'point', 'none', 'none', 'point', 'unit']
    report['checks'].append('all ten JB4 recipes, fixed native hotkeys, unique command and cooldown identity')
    emp, tornado, alacrity, ghost, blast, meteor, forge, wall, sun, snap = [defs[key] for key in expected]
    assert emp['proxy'] == 'e01M' and emp['burstProxy'] == 'e01O' and emp['radius'] == 700
    assert emp['periodMs'] == 50 and emp['limit'] == 58 and emp['maximumScaleMilli'] == 4000
    assert emp['manaHundredths'] == [10000, 17500, 25000, 32500, 40000, 47500, 55000]
    assert tornado['proxy'] == 'n01U' and tornado['radius'] == 225 and tornado['stepFixed'] == 25 * 256
    assert tornado['periodUs'] == 25000 and tornado['distances'] == list(range(800, 3201, 400))
    assert tornado['liftMs'] == [800, 1100, 1400, 1700, 2000, 2300, 2500]
    assert tornado['damageHundredths'] == list(range(11500, 38501, 4500))
    assert tornado['heightTrack'] and max(value['z'] for value in tornado['heightTrack']) > 400 * 256
    assert tornado['heightTrack'][0]['outZ'] == 1396 and tornado['heightTrack'][1]['inZ'] == 83967
    assert alacrity['durationMs'] == 9000 and alacrity['attackBasisPoints'] == alacrity['damageHundredths'] == list(range(2000, 8001, 1000))
    assert ghost['proxy'] == 'e01V' and ghost['radius'] == 400 and ghost['selfBuff'] == 'B08X'
    assert ghost['moveBasisPoints'] == list(range(-3000, 3001, 1000))
    assert ghost['slowBasisPoints'] == list(range(2000, 5001, 500))
    report['checks'].append('EMP, Tornado with native CycloneTarget height, Alacrity and Ghost Walk')
    assert blast['proxy'] == 'n01X' and blast['periodUs'] == 30000 and blast['radius'] == 200 and blast['endRadius'] == 250
    assert blast['pushSteps'] == [8, 16, 25, 33, 41, 50, 58] and blast['pushScaleBasisPoints'] == 9800
    assert blast['disarmMs'] == list(range(1000, 4001, 500)) and blast['disarmFlags'] == 3
    assert meteor['fallProxy'] == 'e01K' and meteor['rollProxy'] == 'e01L' and meteor['fallTicks'] == 26
    assert meteor['stepFixed'] == 15 * 256 and meteor['radius'] == 300
    assert meteor['damageHundredths'] == list(range(5750, 16251, 1750))
    assert meteor['burnPeriodMs'] == 1000 and meteor['burnCount'] == 3
    assert forge['unit'] == 'n027' and forge['melt'] == 'A0VV' and forge['armor'] == 'A0VW'
    assert forge['armorHundredths'] == list(range(-100, -1001, -100))
    assert forge['armorMs'] == 5000 and forge['doubleAbove'] == 3
    assert [v['hp'] for v in forge['exortUpgrades']] == list(range(100, 701, 100))
    assert [v['range'] for v in forge['quasUpgrades']] == list(range(65, 456, 65))
    assert all(level['mana'] == 40 for level in defs['A0VV']['levels'])
    report['checks'].append('Blast, Meteor, S00H, Forge Spirit upgrade levels and native autocast')
    assert wall['proxy'] == 'u00O' and wall['pairs'] == 7 and wall['distance'] == 225 and wall['spacing'] == 80
    assert wall['radius'] == 105 and wall['lingerMs'] == 2010 and wall['periodMs'] == 100
    assert wall['durationMs'] == list(range(3000, 12001, 1500)) and wall['damageHundredths'] == list(range(600, 4201, 600))
    assert wall['slowBasisPoints'] == list(range(2000, 14001, 2000))
    assert sun['delayMs'] == 1700 and sun['radius'] == 200 and sun['visionMs'] == 5700 and sun['visionRadius'] == 400
    assert sun['damageHundredths'] == list(range(10000, 47501, 6250))
    assert snap['durationMs'] == list(range(3000, 6001, 500)) and snap['stunMs'] == 350
    assert snap['damageHundredths'] == list(range(700, 4901, 700))
    assert snap['cooldownUs'] == [800000 - 28500 * n for n in range(1, 8)] and snap['thresholdHundredths'] == 1000
    report['checks'].append('Ice Wall geometry, Sun Strike vision, pure split and Cold Snap source lock')
    resources = set(kit['resources'])
    assert all(path in resources for path in [hero['icon'], hero['model'], hero['portrait'], hero['projectile'], tornado['cyclone']['model'], forge['projectile']['model'], sun['marker']['model'], snap['effect']['model']])
    assert all(unit['model'] in resources for unit in kit['summonedUnits'].values())
    for resource in resources:
        content = combat.read(resource)
        if resource.endswith('.mdx'):
            assert {combat.resource(dep) for dep in model_dependencies(content)} - {None} <= resources
    report.update(resources=len(resources), models=len(kit['resourceModels']), sources=combat.functions, pendingNativeChecks=kit['pendingNativeChecks'])
    report['checks'].append('model, effect, texture and sound dependency closure')
    write('data.json', {'hero': hero, **kit})
    write('sources.json', {'members': combat.members, 'evidence': {archive.path.name: archive.evidence for archive in store.archives}})
    report['passed'] = True
finally:
    write('source.json', report)
print(json.dumps({'passed': report['passed'], 'checks': report['checks'], 'resources': report['resources']}))
