import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/magnus'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from magnus_data import build_magnus
    combat = CombatData(AssetStore(ROOT))
    package = build_magnus(combat)
    hero = build_hero(combat, package['heroSpec'])
    report['mapSha256'] = combat.store.archives[0].sha256
    report['jassSha256'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jassSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert package['heroSpec'] == {'key': 'magnus', 'id': 'UC11', 'abilities': ['A02S', 'A037', 'A1RD', 'A29L'], 'tavern': 'n0LJ', 'button': [1, 0]}
    assert hero['model'] == r'units\creeps\magnataurblue\magnataurblue.mdx' and hero['portrait'].endswith('magnataurblue_portrait.mdx')
    assert (hero['castPointMs'], hero['baseAttackPointMs'], hero['baseAttackTimeMs'], hero['moveSpeed'], hero['properName']) == (300, 500, 1700, 315, 'Magnus')
    assert hero['vertexColor'] == [150, 150, 100]
    assert set(package['appearance']['nativeSequences']) >= {'walk fast', 'attack', 'spell slam', 'dissipate'}
    report['cases'].append('UC11-tavern-portrait-model-tint-and-combat')
    skills = [package['abilities'][key] for key in hero['abilities']]
    wave, empower, skewer, reverse = skills
    assert [ability['hotkey'] for ability in skills] == ['W', 'E', 'D', 'V']
    assert [ability['nativeFields']['code'] for ability in skills] == ['AOsh', 'Ainf', 'AUcs', 'Aroa']
    assert [ability['target'] for ability in skills] == ['point', 'unit', 'point', 'none']
    assert wave['speed'] == 1050 and wave['projectile']['model'].endswith('shockwavemissile.mdx')
    assert [(r['damageHundredths'], r['cooldownMs']) for r in wave['levels']] == [(7500, 10000), (15000, 9000), (22500, 8000), (30000, 7000)]
    assert all((r['mana'], r['castRange'], r['aoe'], r['distance'], r['finalRadius']) == (90, 1000, 150, 1000, 150) for r in wave['levels'])
    report['cases'].append('A02S-native-AOsh-speed-distance-radius-damage-and-cooldown')
    assert empower['buff']['id'] == 'B00U' and empower['pollMs'] == 1000
    assert empower['attachments'] == ['hand,left', 'hand,right']
    assert [r['book'] for r in empower['levels']] == ['A1Q0', 'A1Q1', 'A1Q2', 'A1Q3']
    assert [r['cleave'] for r in empower['levels']] == ['A1PZ', 'A1PI', 'A1PY', 'A1PX']
    assert [r['bonus'] for r in empower['levels']] == ['A2ZA', 'A2ZB', 'A2ZC', 'A2ZD']
    assert all(r['cleaveBasisPoints'] == r['bonusBasisPoints'] == 1000 * (1 + r['rank']) and r['cleaveRadius'] == 200 and r['durationMs'] == 40000 for r in empower['levels'])
    assert [r['cooldownMs'] for r in empower['levels']] == [12000, 12000, 12000, 10000]
    assert package['explicitSounds'][empower['sound']]['source']['label'] == 'InnerFireCast'
    report['cases'].append('L11-A037-B00U-RO4-R24-spellbooks-and-sound')
    assert [level['maximumDistance'] for level in skewer['levels']] == [775, 925, 1075, 1225]
    assert [level['damageHundredths'] for level in skewer['levels']] == [7000, 14000, 21000, 28000]
    assert (skewer['periodUs'], skewer['step'], skewer['radius'], skewer['limit'], skewer['speedMilli']) == (20000, 19, 150, 7, 1500)
    assert (skewer['markerKey'], skewer['markerMs'], skewer['slowMs'], skewer['slowBasisPoints']) == (4404, 5000, 2500, 4000)
    assert (skewer['slowBook'], skewer['slowAbility'], skewer['slowBuff']['id']) == ('A1Q6', 'A1Q5', 'B0CX')
    assert (skewer['castAnimation'], skewer['flightAnimation'], skewer['releaseAnimation']) == ('attack', 'walk fast', 'stand - 3')
    assert skewer['tusk']['model'] == r'war3mapimported\skewertuskglow_1.mdx' and skewer['tusk']['attachment'] == 'head'
    assert skewer['boulder']['model'].endswith('ancientprotectormissile.mdx') and skewer['blood']['attachment'] == 'chest'
    assert len(skewer['regions']) == 95 and len(skewer['ancientExceptions']) == 8
    assert (skewer['margin'], skewer['searchStep'], skewer['searchCount']) == (75, 20, 40)
    assert (skewer['boulderEvery'], skewer['treesEvery'], skewer['treeRadius'], skewer['passengerTrees'], skewer['finalTrees']) == (4, 3, 200, 300, 375)
    report['cases'].append('LO1-RH4-RF4-R64-D21-R54-R44-BN1-source-motion-occupancy-and-attachments')
    assert (reverse['radius'], reverse['offset'], reverse['minimum'], reverse['maximum']) == (434, 100, 20, 70)
    assert (reverse['proxy']['id'], reverse['stomp']['ability'], reverse['stomp']['buff']['id']) == ('e00E', 'A06F', 'BPSE')
    assert [level['stunMs'] for level in reverse['levels']] == [2250, 3000, 3750]
    assert [level['damageHundredths'] for level in reverse['levels']] == [5000, 12500, 20000]
    assert [level['cooldownMs'] for level in reverse['levels']] == [120000, 110000, 100000]
    assert all(level['aoe'] == 410 for level in reverse['levels'])
    report['cases'].append('LI1-R14-RI4-R04-pull-before-native-A06F')
    for path in package['resources']:
        assert combat.store.contains(path), path
        combat.read(path)
    for name, digest in package['sourceFunctions'].items():
        assert hashlib.sha256(combat.function(name).encode('latin1')).hexdigest() == digest
    report['cases'].append('original-archives-resources-models-and-script-hashes')
    package['hero'] = hero
    report.update({'resources': len(package['resources']), 'functions': package['sourceFunctions'], 'pendingNativeChecks': package['pendingNativeChecks']})
    for name, value in [('data', package), ('source-members', combat.members)]:
        (OUT / (name + '.json')).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
    report['passed'] = True
finally:
    (OUT / 'source.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'groups': len(report['cases']), 'resources': report['resources']}))
