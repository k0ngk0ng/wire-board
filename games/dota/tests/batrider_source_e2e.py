import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/batrider'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from extract import model_dependencies
    from hero_data import build_hero
    from batrider_data import build_batrider
    combat = CombatData(AssetStore(ROOT))
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    original = set(combat.ability_func)
    data = build_batrider(combat)
    assert set(combat.ability_func) == original
    assert data['heroSpec'] == {'id': 'O016', 'key': 'batrider', 'tavern': 'n0LH', 'button': [0, 0], 'abilities': ['A1EL', 'A19V', 'A19Z', 'A19O']}
    assert data['registrationOrder'] == ['TM1', 'TN1', 'TS1', 'TT1']
    hero = build_hero(combat, data['heroSpec'])
    assert hero['model'] == r'units\orc\battroll\battroll.mdx'
    assert hero['projectile'] == r'abilities\weapons\battrollmissile\battrollmissile.mdx'
    assert hero['attributeAbility']['id'] == 'A0NR'
    assert [hero[k] for k in ['range', 'castPointMs', 'baseAttackPointMs', 'attackMin', 'attackMax', 'attackProjectileSpeed']] == [375, 200, 300, 38, 42, 900]
    assert [hero[k] for k in ['movementType', 'defaultFlyHeightFixed', 'moveSpeed']] == ['hover', 170 * 256, 290]
    abilities = [data['abilities'][i] for i in hero['abilities']]
    assert [v['hotkey'] for v in abilities] == ['C', 'R', 'E', 'F']
    assert [v['nativeFields']['code'] for v in abilities] == ['AHbz', 'ANcl', 'AEme', 'AOcl']
    assert [v['target'] for v in abilities] == ['point', 'point', 'none', 'unit']
    assert all(v['kind'] == 'active' for v in abilities)
    report['cases'].append('O016, WF1, attribute ability and command buttons')
    oil, blast, flight, lasso = abilities
    assert all(v['castRange'] == 700 and v['aoe'] == 375 and v['cooldownMs'] == 3000 and v['mana'] == 20 for v in oil['levels'])
    assert [v['damageHundredths'] for v in oil['levels']] == [1000, 1500, 2000, 2500]
    assert len({v['id'] for row in oil['levels'] for v in row['stacks']}) == 40
    for index, level in enumerate(oil['levels']):
        assert [v['slowBasisPoints'] for v in level['stacks']] == [(300 + 200 * index) * n for n in range(1, 11)]
    assert [oil[k] for k in ['radius', 'stackLimit', 'durationMs', 'visionRadius', 'visionMs', 'turnRateBasisPoints', 'stackKey', 'minimumExclusive']] == [400, 10, 8000, 500, 2000, 3000, 281, 1200]
    assert [oil[k] for k in ['fireflyFactor', 'nonHeroFactor', 'excludeId']] == [5000, 5000, 'A04R']
    assert oil['buff']['id'] == 'B0BS' and oil['buff']['attachment'] == 'overhead'
    assert oil['floatingText']['colorRgba'] == [50, 0, 255, 216]
    assert oil['effect']['model'].endswith('undeadbloodgargoyle.mdx')
    assert sorted(oil['offsets']) == [[x, y] for x in [-130, 0, 130] for y in [-130, 0, 130]]
    assert oil['burn']['model'].endswith('lordofflamemissile.mdx') and oil['burn']['attachment'] == 'chest'
    report['cases'].append('TM1 stack tables, DU1 slow, EY4 vision and splash, EZ4 damage thresholds')
    assert all(v['castRange'] == 1500 and v['aoe'] == 375 and v['cooldownMs'] == 14000 and v['mana'] == 140 for v in blast['levels'])
    assert [v['damageHundredths'] for v in blast['levels']] == [7500, 15000, 22500, 30000]
    assert [blast[k] for k in ['radius', 'periodMs', 'step', 'finishBelow', 'lastStep', 'pushMs', 'pushCount', 'minimumPush', 'treeRadius']] == [400, 40, 36, 40, 100, 30, 10, 10, 200]
    assert len(blast['blockedRects']) == 95 and blast['mapBounds'] == [-7502, -7886, 7502, 7374]
    assert blast['missile'] == 'h0ED'
    missile = data['summonedUnits'][blast['missile']]
    assert missile['model'] == r'war3mapimported\flamebreakmissile.mdx'
    assert missile['defaultFlyHeightFixed'] == 120 * 256 and missile['sight'] == {'day': 300, 'night': 300}
    assert 'death' in missile['nativeSequences']
    report['cases'].append('ET4 projectile, EM4 endpoint, CE1, EL4 push and EK4 native boundaries')
    assert all(v['durationMs'] == 18000 and v['cooldownMs'] == 40000 and v['mana'] == 100 for v in flight['levels'])
    assert [v['damageHundredths'] for v in flight['levels']] == [1000, 2000, 3000, 4000]
    assert [flight[k] for k in ['heightPollMs', 'periodMs', 'lastStep', 'newFireAbove', 'pulseEvery', 'radius', 'treeRadius']] == [2000, 50, 360, 125, 10, 225, 100]
    assert flight['buff']['id'] == 'B0BG'
    assert flight['form']['id'] == 'O017' and flight['form']['model'] == hero['model']
    assert flight['form']['movementType'] == 'fly' and flight['form']['defaultFlyHeightFixed'] == 220 * 256
    assert flight['form']['targetTypes'] == hero['targetTypes']
    assert flight['trail']['model'] == r'environment\largebuildingfire\largebuildingfire1.mdx'
    assert flight['helperAbility'] == 'A19U' and flight['proxy'] == 'e00E'
    assert 'IssueTargetOrder' not in combat.function('F04')
    assert 'EVENT_UNIT_DEATH' not in combat.function('F14')
    report['cases'].append('O017 form, FO4 height, FI4 trail spacing, F04 union and EU4 pulses')
    assert all(v['castRange'] == 100 and v['mana'] == 225 for v in lasso['levels'])
    assert [v['durationMs'] for v in lasso['levels']] == [3000, 3500, 4000]
    assert [v['cooldownMs'] for v in lasso['levels']] == [90000, 75000, 60000]
    assert [lasso[k] for k in ['periodMs', 'dragAbove', 'breakAbove', 'treeRadius', 'disarmKey']] == [50, 300, 400, 175, 790]
    assert [lasso[k] for k in ['disarmId', 'blockedTarget', 'proxy', 'leash', 'soundBuff', 'targetBuff']] == ['Abun', 'n00L', 'u00Y', 'A19N', 'B0BF', 'B0BE']
    assert lasso['lightning']['type'] == 'LEAS' and lasso['lightning']['width'] == 80
    assert lasso['effect']['model'].endswith('aerialshacklestarget.mdx') and lasso['effect']['attachment'] == 'chest'
    assert lasso['stolenAbility'] == 'A1MV' and 'A1MV' not in hero['abilities']
    report['cases'].append('F84 NNI, F74 magic leash, F64 movement thresholds, BT1 and BP1')
    resources = set(data['resources'])
    assert len(resources) == len(data['resources'])
    for path in resources:
        assert combat.read(path)
        if path.endswith('.mdx'):
            assert all(combat.resource(child) in resources for child in model_dependencies(combat.read(path)))
    for key in ['batriderLasso', 'batriderSelect', 'batriderMove', 'batriderAttack', 'batriderReady']:
        paths = data['explicitSounds'][key]['paths']
        assert paths and set(paths) <= resources
    assert data['explicitSounds']['batriderLasso']['source']['label'] == 'AerialShacklesLoop'
    for key in ['model', 'portrait', 'icon', 'projectile']:
        assert hero[key] in resources
    assert lasso['lightning']['texture'] in resources
    for value in (oil['effect'], oil['burn'], missile, flight['trail'], lasso['effect']):
        assert value['model'] in resources
    report['cases'].append('Native sounds, projectile, four original skills and model resource closure')
    data['hero'] = hero
    (OUT / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (OUT / 'source-members.json').write_text(json.dumps(combat.members, indent=2, sort_keys=True) + '\n')
    report.update({'passed': True, 'resources': len(resources), 'functions': combat.functions, 'map': combat.store.archives[0].path.name, 'mapSha256': combat.store.archives[0].sha256, 'pendingNativeChecks': data['pendingNativeChecks'], 'archiveEvidence': {a.path.name: a.evidence for a in combat.store.archives}})
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({key: report[key] for key in ['passed', 'resources', 'cases']}))
