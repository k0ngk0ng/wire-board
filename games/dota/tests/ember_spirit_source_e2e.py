import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/ember-spirit'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from extract import model_dependencies
    from hero_data import build_hero
    from ember_spirit_data import build_ember_spirit
    combat = CombatData(AssetStore(ROOT))
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    original = set(combat.ability_func)
    data = build_ember_spirit(combat)
    assert set(combat.ability_func) == original
    spec = data['heroSpec']
    assert [spec[key] for key in ['id', 'key', 'tavern', 'button']] == ['N0M0', 'emberSpirit', 'n007', [1, 1]]
    assert spec['abilities'] == ['A2H3', 'A2H0', 'A2HS', 'A2JK']
    assert spec['auxiliaryAbilities'] == [{'command': 5, 'abilityId': 'A2JL', 'rankSlot': 3, 'cooldownSlot': 4}]
    assert data['registrationOrder'] == ['PB1', 'PC1', 'PD1', 'PE1']
    hero = build_hero(combat, spec)
    assert hero['model'] == r'units\creeps\firepandarenbrewmaster\firepandarenbrewmaster.mdx'
    assert [hero[k] for k in ['range', 'castPointMs', 'baseAttackPointMs', 'attackMin', 'attackMax', 'moveSpeed']] == [128, 0, 400, 52, 56, 310]
    skills = [data['abilities'][key] for key in [*hero['abilities'], 'A2JL']]
    assert [v['hotkey'] for v in skills] == ['C', 'T', 'E', 'F', 'R']
    assert [v['target'] for v in skills] == ['none', 'point', 'none', 'point', 'point']
    chains, fist, guard, remnant, dash = skills
    report['cases'].append('N0M0 selection and five real commands including A2JL')
    assert [v['cooldownMs'] for v in chains['levels']] == [14000, 12000, 10000, 8000]
    assert all(v['mana'] == 110 for v in chains['levels'])
    assert [v['durationMs'] for v in chains['levels']] == [1000, 2000, 2000, 3000]
    assert [v['damageHundredths'] for v in chains['levels']] == [8000, 6000, 12000, 10000]
    assert [chains[k] for k in ['radius', 'maximum', 'proxy', 'flightMs', 'speed', 'ensnare', 'caster', 'damageMs']] == [425, 2, 'h0E0', 30, 9000, 'A2H4', 'e00E', 1000]
    assert chains['buff']['id'] == 'B0FN' and chains['buff']['model'].endswith('burning_cage_1.mdx')
    assert data['summonedUnits']['h0E0']['model'].endswith('lordofflamemissile.mdx')
    report['cases'].append('Q05 random pair, IJ1, native Aens cage and PQ5 repeated damage')
    assert [v['cooldownMs'] for v in fist['levels']] == [30000, 22000, 14000, 6000]
    assert all(v['mana'] == 50 and v['castRange'] == 700 for v in fist['levels'])
    assert [v['aoe'] for v in fist['levels']] == [250, 350, 450, 550]
    assert [v['radius'] for v in fist['levels']] == [275, 375, 475, 575]
    assert [v['bonus'] for v in fist['levels']] == [20, 40, 60, 80]
    assert [v['bonusAbility'] for v in fist['levels']] == ['A2JH', 'A2JG', 'A2JJ', 'A2JI']
    assert [fist[k] for k in ['nonheroFactor', 'periodMs', 'offset', 'vision', 'origin', 'activeKey', 'dashKey', 'opacityByte', 'timeScaleMilli']] == [5000, 200, 50, 600, 'h0E7', 4318, 4319, 125, 3000]
    assert fist['form']['id'] == 'N0MH' and fist['form']['attackPointMs'] == 200
    assert 'B0FN' in fist['cleanse'] and 'B00H' in fist['cleanse']
    assert fist['effect']['model'].endswith('fire_blink_2.mdx')
    report['cases'].append('PT5 immediate entry, PS5, PM5 bonuses, PN5 real attack and N0MH')
    assert [v['mana'] for v in guard['levels']] == [80, 90, 100, 110]
    assert [v['capacity'] for v in guard['levels']] == [5000, 20000, 35000, 50000]
    assert [v['durationMs'] for v in guard['levels']] == [8000, 12000, 16000, 20000]
    assert [v['damageHundredths'] for v in guard['levels']] == [600, 800, 1000, 1200]
    assert guard['periodMs'] == 200 and guard['radius'] == 425 and guard['shell'] == 'A2H5'
    assert guard['markers'] == ['B0FP', 'B0FQ'] and guard['effect']['model'].endswith('flameguard.mdx')
    assert guard['burn']['model'].endswith('immolationreddamage.mdx')
    report['cases'].append('PW5 Aams capacity and duration, PV5 and PZ5 real damage polling')
    assert [v['id'] for v in remnant['variants']] == ['A2JO', 'A2JQ', 'A2JP', 'A2JR']
    for i, variant in enumerate(remnant['variants']):
        assert variant['icon'].endswith('btnfireremnant_' + str(i) + '-3.blp')
    assert [remnant[k] for k in ['proxy', 'initial', 'firstTicks', 'refillTicks', 'pollMs', 'periodMs', 'moveBasisPoints', 'durationMs', 'chargeKey', 'countKey']] == ['h0E8', 3, 30, 35, 1000, 20, 25000, 45000, 747, 746]
    assert all(v['mana'] == 0 and v['cooldownMs'] == 0 and v['castRange'] == 1500 for v in remnant['levels'])
    assert dash['button'] == [2, 1] and all(v['mana'] == 150 and v['castRange'] == 99999 for v in dash['levels'])
    assert [v['damageHundredths'] for v in dash['levels']] == [10000, 15000, 20000]
    assert [dash[k] for k in ['radius', 'speed', 'maxMs', 'periodMs', 'refund', 'treeRadius', 'marker']] == [475, 1300, 400, 20, 150, 100, 'A04R']
    assert [v['attachment'] for v in remnant['effects']] == ['hand right alternate', 'hand left alternate', 'origin']
    assert dash['explosion']['model'].endswith('firaga_2.mdx')
    assert data['summonedUnits']['h0E8']['sight'] == {'day': 450, 'night': 450}
    report['cases'].append('QN5, QM5 charge icons and intervals, QF5, QX5, QV5, QY5 route and Q95 explosion')
    resources = set(data['resources'])
    for path in resources:
        assert combat.read(path)
        if path.endswith('.mdx'):
            assert all(combat.resource(child) in resources for child in model_dependencies(combat.read(path)))
    for key in ['emberSpiritSelect', 'emberSpiritMove', 'emberSpiritAttack', 'emberSpiritReady']:
        paths = data['explicitSounds'][key]['paths']
        assert paths and set(paths) <= resources
    for value in (chains['buff'], fist['effect'], guard['effect'], guard['burn'], dash['explosion'], *remnant['effects']):
        assert value['model'] in resources
    report['cases'].append('Authenticated original voice, model, icon and nested dependencies')
    data['hero'] = hero
    (OUT / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (OUT / 'source-members.json').write_text(json.dumps(combat.members, indent=2, sort_keys=True) + '\n')
    report.update({'passed': True, 'resources': len(resources), 'functions': combat.functions, 'map': combat.store.archives[0].path.name, 'mapSha256': combat.store.archives[0].sha256, 'pendingNativeChecks': data['pendingNativeChecks'], 'archiveEvidence': {a.path.name: a.evidence for a in combat.store.archives}})
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({key: report[key] for key in ['passed', 'resources', 'cases']}))
