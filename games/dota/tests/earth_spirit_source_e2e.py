import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/earth-spirit'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from extract import model_dependencies
    from hero_data import build_hero
    from earth_spirit_data import build_earth_spirit
    combat = CombatData(AssetStore(ROOT))
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    original = set(combat.ability_func)
    data = build_earth_spirit(combat)
    assert set(combat.ability_func) == original
    spec = data['heroSpec']
    assert [spec[k] for k in ['id', 'key', 'tavern', 'button']] == ['N0MU', 'earthSpirit', 'n01P', [0, 2]]
    assert spec['abilities'] == ['A2UU', 'A2TJ', 'A2QI', 'A2TI']
    assert [(v['command'], v['abilityId'], v['fixedRank']) for v in spec['auxiliaryAbilities']] == [(5, 'A31K', 1), (6, 'A2S9', 1)]
    assert data['registrationOrder'] == ['Q71', 'Q81', 'Q91', 'QA1', 'QB1', 'QC1', 'QD1']
    hero = build_hero(combat, spec)
    assert hero['model'] == r'units\creeps\earthpandarenbrewmaster\earthpandarenbrewmaster.mdx'
    assert [hero[k] for k in ['range', 'castPointMs', 'baseAttackPointMs', 'attackMin', 'attackMax', 'moveSpeed']] == [128, 10, 350, 46, 56, 305]
    assert hero['attributeAbility']['id'] == 'A0NR'
    spells = [data['abilities'][k] for k in [*hero['abilities'], 'A31K', 'A2S9']]
    assert [v['hotkey'] for v in spells] == ['D', 'F', 'R', 'T', 'E', 'X']
    assert [v['target'] for v in spells] == ['unit-or-point', 'point', 'unit-or-point', 'none', 'point', 'unit']
    smash, roll, grip, magnet, stone, petrify = spells
    report['cases'].append('N0MU original selection, A0NR and six commands')
    assert [v['id'] for v in stone['variants']] == ['A31H', 'A31J', 'A31G', 'A2TH', 'A31L', 'A31I', 'A31K']
    assert [stone[k] for k in ['unit', 'maximum', 'chargeKey', 'countKey', 'pollMs', 'rechargeMs', 'durationMs']] == ['o01X', 6, 800, 279, 200, 30000, 120000]
    assert stone['button'] == [1, 1] and stone['levels'][0]['castRange'] == 1100
    assert '6' in stone['variants'][6]['description']
    for i in range(1, 7):
        assert stone['variants'][i]['icon'].endswith('btnsoulassumption_' + str(i) + '.blp')
    rock = data['summonedUnits']['o01X']
    assert rock['sight'] == {'day': 0, 'night': 0} and rock['model'].endswith('stonerock.mdx')
    report['cases'].append('QA1 L7I native variants, EA6 recharge, EG6 timed rocks')
    assert [v['cooldownMs'] for v in smash['levels']] == [22000, 18000, 14000, 10000]
    assert all(v['castRange'] == 150 and v['mana'] == 100 for v in smash['levels'])
    assert [v['stunMs'] for v in smash['levels']] == [750, 1250, 1750, 2250]
    assert [v['distance'] for v in smash['levels']] == [500, 600, 700, 800]
    assert [smash[k] for k in ['periodMs', 'speed', 'stoneDistance', 'damageHundredths', 'searchRadius', 'radius', 'markerKey', 'treeRadius', 'blockedTarget']] == [30, 1200, 2000, 12500, 205, 225, 4335, 150, 'n00L']
    assert len(smash['blockedRects']) == 95
    assert smash['stunBuff'] == 'BPSE' and smash['error'] == 'Invalid Target'
    report['cases'].append('EJ6 validation, EY6 landing, EW6 and EV6 damage, DD1 stun')
    assert [v['cooldownMs'] for v in roll['levels']] == [16000, 12000, 8000, 4000]
    assert all(v['castRange'] == 3000 and v['mana'] == 50 for v in roll['levels'])
    assert [roll[k] for k in ['formId', 'proxy', 'periodMs', 'waitSteps', 'lastStep', 'speed', 'distance', 'extendedDistance', 'radius', 'damageHundredths', 'slowMs', 'slowBasisPoints']] == ['N0MW', 'o01P', 20, 30, 130, 800, 800, 1600, 175, 10000, 2000, 8000]
    assert roll['form']['model'].endswith('rollingboulder.mdx')
    assert data['summonedUnits']['o01P']['model'] is None and data['summonedUnits']['o01P']['sight']['day'] == 1800
    report['cases'].append('E66 rolling form, E26 windup and collision, E16 and EI6 propagation')
    assert [grip[k] for k in ['periodMs', 'speed', 'searchRadius', 'radius', 'offset', 'markerKey', 'silence']] == [30, 600, 265, 205, 100, 4336, 'A2TG']
    assert all(v['castRange'] == 1100 and v['mana'] == 75 and v['cooldownMs'] == 13000 for v in grip['levels'])
    assert [v['silenceMs'] for v in grip['levels']] == [2500, 3000, 3500, 4000]
    assert [v['damageHundredths'] for v in grip['levels']] == [5000, 12500, 20000, 27500]
    assert grip['buff']['id'] == 'BNsi' and grip['error'] == 'No nearby Rock found'
    report['cases'].append('DT6 and DK6, DX6 rock-only damage and A2TG silence')
    assert [magnet[k] for k in ['radius', 'stoneRadius', 'detectRadius', 'periodMs', 'durationMs', 'stoneMs', 'tickEvery', 'markerKey', 'stoneKey']] == [325, 625, 425, 100, 6000, 8000, 5, 809, 4340]
    assert [v['damageHundredths'] for v in magnet['levels']] == [2500, 3750, 5000]
    assert all(v['mana'] == 100 and v['cooldownMs'] == 80000 for v in magnet['levels'])
    assert magnet['effect']['model'].endswith('magnetizecastaoe.mdx')
    assert magnet['marker']['model'].endswith('magnetizetargetoverhead.mdx')
    assert [petrify[k] for k in ['stone', 'vision', 'durationMs', 'radius', 'damageHundredths', 'disableHelpKey', 'nativeItem']] == ['o020', 'o021', 3000, 325, 30000, 139, 'I0RN']
    assert petrify['nativeItem'] in petrify['itemIds'] and len(petrify['itemIds']) > 50
    assert petrify['levels'][0]['cooldownMs'] == 45000 and petrify['levels'][0]['mana'] == 150
    report['cases'].append('F26, F16, FI6 refresh, Scepter acquisition X8O/XCO and EM6 release')
    resources = set(data['resources'])
    for path in resources:
        assert combat.read(path)
        if path.endswith('.mdx'):
            assert all(combat.resource(child) in resources for child in model_dependencies(combat.read(path)))
    for key in ['earthSpiritSelect', 'earthSpiritMove', 'earthSpiritAttack', 'earthSpiritReady']:
        paths = data['explicitSounds'][key]['paths']
        assert paths and set(paths) <= resources
    for value in (smash['effect'], grip['effect'], grip['buff'], magnet['effect'], magnet['marker'], roll['form']):
        assert value['model'] in resources
    report['cases'].append('Authentic rock, alternate model, spell, icon and audio closure')
    data['hero'] = hero
    (OUT / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (OUT / 'source-members.json').write_text(json.dumps(combat.members, indent=2, sort_keys=True) + '\n')
    report.update({'passed': True, 'resources': len(resources), 'functions': combat.functions, 'map': combat.store.archives[0].path.name, 'mapSha256': combat.store.archives[0].sha256, 'pendingNativeChecks': data['pendingNativeChecks'], 'archiveEvidence': {a.path.name: a.evidence for a in combat.store.archives}})
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({key: report[key] for key in ['passed', 'resources', 'cases']}))
