import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/weaver'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from extract import model_dependencies
    from hero_data import build_hero
    from weaver_data import build_weaver
    combat = CombatData(AssetStore(ROOT))
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    original = set(combat.ability_func)
    data = build_weaver(combat)
    assert set(combat.ability_func) == original
    assert data['heroSpec'] == {'id': 'Ubal', 'key': 'weaver', 'tavern': 'n005', 'button': [0, 1], 'abilities': ['A1QW', 'A0CA', 'A0CG', 'A0CT']}
    assert data['registrationOrder'] == ['MV1', 'MW1', 'MX1', 'MY1']
    hero = build_hero(combat, data['heroSpec'])
    assert hero['model'] == r'units\creeps\nerubianqueen\nerubianqueen.mdx'
    assert [hero[k] for k in ['range', 'castPointMs', 'attackProjectileSpeed', 'attackMin', 'attackMax']] == [425, 300, 900, 50, 60]
    swarm, wind, gem, lapse = [data['abilities'][i] for i in hero['abilities']]
    assert [v['hotkey'] for v in (swarm, wind, gem, lapse)] == ['R', 'C', 'K', 'T']
    assert [v['nativeFields']['code'] for v in (swarm, wind, gem, lapse)] == ['ANcl', 'AOwk', 'AIsb', 'ANcl']
    assert [v['target'] for v in (swarm, wind, gem, lapse)] == ['point', 'none', 'passive', 'none']
    report['cases'].append('Ubal selection, original commands and WF1')
    assert [v['parasite'] for v in swarm['levels']] == ['u01K', 'u01H', 'u01J', 'u01L']
    assert [v['lifetimeMs'] for v in swarm['levels']] == [14000, 16000, 18000, 20000]
    assert [v['cooldownMs'] for v in swarm['levels']] == [36000, 33000, 30000, 27000]
    assert all(v['castRange'] == 3000 and v['mana'] == 100 for v in swarm['levels'])
    assert [swarm[k] for k in ['count', 'spread', 'periodMs', 'step', 'radius', 'steps', 'followMs', 'offset', 'orderPeriod']] == [12, 300, 30, 18, 400, 166, 50, 40, 5]
    assert [swarm['attachmentKey'], swarm['invulnerableId'], swarm['excludeId'], swarm['lifeBuff']] == [4290, 'Avul', 'A04R', 'BTLF']
    assert swarm['mapBounds'] == [-7502, -7886, 7502, 7374]
    assert swarm['armorId'] == 'A1QZ' and swarm['armorRanks'] == [-100 * i for i in range(15)]
    assert swarm['damageBlock']['hero']['minimum'] == 100 and swarm['damageBlock']['other']['minimum'] == 50
    assert swarm['strike']['attachment'] == 'chest'
    for index, row in enumerate(swarm['levels']):
        unit = data['summonedUnits'][row['parasite']]
        assert unit['model'] == hero['projectile']
        assert unit['attackMin'] == unit['attackMax'] == 15 + 5 * index
        assert unit['attackTimeMs'] == 1350 and unit['hp'] == 4 and unit['sight'] == {'day': 321, 'night': 321}
        assert unit['targetTypes'] == ['ward'] and {'Avul', 'A1RE', 'A1QX'} <= set(unit['nativeAbilityIds'])
    report['cases'].append('VP5, VR5, VN5, VM5 and four authentic ward definitions')
    assert wind['buff']['id'] == 'BHfs' and wind['pulseId'] == 'A0C9' and wind['marker']['id'] == 'Bcmg'
    assert wind['pollMs'] == 200 and wind['projectile']['speed'] == 10000
    assert [v['cooldownMs'] for v in wind['levels']] == [12000, 10000, 8000, 6000]
    assert [v['damageHundredths'] for v in wind['levels']] == [7500, 10000, 12500, 15000]
    for rank in wind['levels']:
        assert [rank[k] for k in ['mana', 'fadeMs', 'durationMs', 'markerMs', 'pulseMs', 'radius', 'speedBasisPoints']] == [60, 250, 4000, 4500, 40, 175, 100000]
    assert [row['id'] for row in gem['variants']] == ['A0CN', 'A0CR', 'A0CS', 'A0CM']
    assert [row['cooldownMs'] for row in gem['levels']] == [6000, 5000, 4000, 3000]
    assert gem['kind'] == 'passive' and all(v['nativeFields']['code'] == 'AHfa' and v['projectile']['speed'] == 1500 for v in gem['variants'])
    assert 'ordered attack' in gem['description']
    report['cases'].append('VC5 and VB5, Apxf pulse, AIsb item table and four AHfa children')
    assert lapse['intervalMs'] == 500 and lapse['historySlots'] == 10 and lapse['recordSlot'] == 1
    assert lapse['minimumLife'] == 100 and lapse['minimumMana'] == 100 and lapse['manaDelayMs'] == 0
    assert [v['mana'] for v in lapse['levels']] == [150, 75, 0]
    assert [v['cooldownMs'] for v in lapse['levels']] == [60000, 50000, 40000]
    assert 'B02U' in lapse['removeAbilities'] and 'BPSE' in lapse['removeAbilities']
    assert 'TriggerRegisterEnterRegion(t,S5O,Condition(function N1I))' in combat.function('main')
    assert 'GetUnitTypeId(GetTriggerUnit())==1432510828' in combat.function('K14')
    assert 'ExecuteFunc("KO4")' in combat.function('K14')
    assert lapse['effect']['model'] == r'abilities\spells\nightelf\blink\blinktarget.mdx'
    report['cases'].append('World entry K14, KO4 half-second history, VV5, VZ5 and VE5 mana correction')
    resources = set(data['resources'])
    assert len(resources) == len(data['resources'])
    for path in resources:
        assert combat.read(path)
        if path.endswith('.mdx'):
            assert all(combat.resource(child) in resources for child in model_dependencies(combat.read(path)))
    for key in ['weaverWindWalk', 'weaverSelect', 'weaverMove', 'weaverAttack', 'weaverReady']:
        paths = data['explicitSounds'][key]['paths']
        assert paths and set(paths) <= resources
    for key in ['model', 'portrait', 'icon', 'projectile']:
        assert hero[key] in resources
    for value in (wind['projectile'], swarm['strike'], lapse['effect']):
        assert value['model'] in resources
    report['cases'].append('Weapon, unit, icon, sound and nested model closure')
    data['hero'] = hero
    (OUT / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (OUT / 'source-members.json').write_text(json.dumps(combat.members, indent=2, sort_keys=True) + '\n')
    report.update({'passed': True, 'resources': len(resources), 'functions': combat.functions, 'map': combat.store.archives[0].path.name, 'mapSha256': combat.store.archives[0].sha256, 'pendingNativeChecks': data['pendingNativeChecks'], 'archiveEvidence': {a.path.name: a.evidence for a in combat.store.archives}})
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({key: report[key] for key in ['passed', 'resources', 'cases']}))
