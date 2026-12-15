import hashlib
import json
from pathlib import Path
import sys
import struct

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/alchemist'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from alchemist_data import build_alchemist
    combat = CombatData(AssetStore(ROOT))
    package = build_alchemist(combat)
    hero = build_hero(combat, package['heroSpec'])
    report['mapSha256'] = combat.store.archives[0].sha256
    report['jassSha256'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jassSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert hero['id'] == 'N01I' and hero['key'] == 'alchemist' and hero['tavern'] == 'n01B' and hero['button'] == [3, 2]
    assert hero['abilities'] == ['A0IL', 'A1NI', 'A0O3', 'ANcr']
    assert hero['auxiliaryAbilities'] == [{'abilityId': 'A1NH', 'command': 5, 'rankSlot': 1, 'cooldownSlot': 4, 'fixedRank': 1}]
    assert hero['model'] == r'units\creeps\herogoblinalchemist\herogoblinalchemist.mdx'
    assert (hero['properName'], hero['castPointMs'], hero['baseAttackPointMs'], hero['moveSpeed']) == ('Razzil Darkbrew', 200, 350, 295)
    assert set(package['appearance']['nativeSequences']) >= {'morph', 'morph alternate', 'alternate stand', 'alternate walk', 'death alternate'}
    report['cases'].append('N01I-tavern-model-animation-roles-and-original-order')
    skills = [package['abilities'][key] for key in hero['abilities']]
    acid, brew, greed, rage = skills
    assert [skill['target'] for skill in skills] == ['point', 'none', 'passive', 'none']
    assert (acid['proxy']['id'], acid['effectAbility'], acid['buff']['id']) == ('e01E', 'A0J4', 'B070')
    assert acid['proxy']['model'] == r'effects\radioactivecloud_2c.mdx'
    assert (acid['periodMs'], acid['damageRadius'], acid['lastCounter'], acid['initialCounter']) == (1000, 650, 16, 0)
    assert (acid['excludedType'], acid['excludedMarker']) == ('n0F5', 'A04R')
    assert [level['damageHundredths'] for level in acid['levels']] == [1200, 1600, 2000, 2400]
    assert [level['armorHundredths'] for level in acid['levels']] == [-400, -500, -600, -700]
    assert all((level['armorRadius'], level['lingerMs'], level['castRange'], level['cooldownMs']) == (625, 2000, 900, 22000) for level in acid['levels'])
    report['cases'].append('QY2-QW2-zero-indexed-17-pulses-and-native-AHad')
    throw = package['abilities']['A1NH']
    assert throw['target'] == 'unit' and throw['levels'][0]['castRange'] == 775
    assert (brew['throw'], brew['periodMs'], brew['maximumMs'], brew['graceMs'], brew['immediate']) == ('A1NH', 500, 5000, 500, True)
    assert (brew['projectile']['id'], brew['projectile']['defaultFlyHeight'], brew['motionUs'], brew['step'], brew['arrival'], brew['radius']) == ('h0BD', 120, 20000, 18, 18, 200)
    assert brew['marker']['model'].endswith('unstableconcoctionrangedisplay3.mdx')
    marker = combat.read(brew['marker']['model'])
    assert hashlib.sha256(marker).hexdigest() == 'd5f01c0bffab14e0f5453dcc05837dc43951464da4353632f4abe85dcb073502'
    assert struct.unpack_from('<III', marker, marker.index(b'GEOA') + 8) == (92, 0, 2)
    assert b'KGAC' in marker and b'KGAO' not in marker and br'UI\MiniMap\ping4.blp' in marker
    assert 'if GetLocalPlayer()!=GetOwningPlayer(P7I)then\nset s=""' in combat.function('Q62')
    assert 'AddSpecialEffectTarget(s,P7I,"origin")' in combat.function('Q62')
    assert (brew['proxy']['id'], brew['stun']['ability'], len(brew['stun']['tiers'])) == ('e00E', 'A0X6', 24)
    assert [row['minimumMs'] for row in brew['stun']['tiers'][:4]] == [4000, 3750, 3500, 3250]
    assert brew['stun']['tiers'][4]['durationMs'] == 3000 and not brew['stun']['tiers'][4]['heroDurationPresent']
    assert [level['damageHundredths'] for level in brew['levels']] == [15000, 22000, 29000, 36000]
    assert [level['stunMs'] for level in brew['levels']] == [1750, 2500, 3250, 4000]
    assert brew['text']['colorRgba'] == [255, 0, 0, 255] and brew['text']['lifetimeMs'] == 650
    report['cases'].append('Q62-Q52-Q22-Q12-QI2-Q02-DB1-DD1-fuse-and-literal-throw')
    assert (greed['durationMs'], greed['extraGold'], greed['key']) == (30000, 3, 27)
    assert [level['baseGold'] for level in greed['levels']] == [6, 8, 10, 12]
    assert [level['maximumGold'] for level in greed['levels']] == [12, 20, 28, 36]
    assert greed['text']['colorRgba'] == [255, 220, 0, 255] and greed['text']['fadeMs'] == 2000
    report['cases'].append('N91-Q82-QA2-Q92-rolling-gold-and-text')
    assert [row['id'] for row in rage['forms']] == ['N01H', 'N01T', 'N01J']
    assert [row['attackTimeMs'] for row in rage['forms']] == [1400, 1200, 1000]
    assert [row['moveSpeed'] for row in rage['forms']] == [325, 335, 355]
    assert [row['hpRegenHundredths'] for row in rage['forms']] == [5000, 7500, 10000]
    assert [row['manaRegenHundredths'] for row in rage['forms']] == [300, 750, 1200]
    assert all(row['morphMs'] == 350 and row['durationMs'] == 25000 for row in rage['levels'])
    assert rage['buff']['id'] == 'BNcr'
    report['cases'].append('ANcr-original-three-alternate-forms-and-mana')
    for path in package['resources']:
        assert combat.store.contains(path), path
        combat.read(path)
    for name, digest in package['sourceFunctions'].items():
        assert hashlib.sha256(combat.function(name).encode('latin1')).hexdigest() == digest
    package['hero'] = hero
    report.update({'resources': len(package['resources']), 'functions': package['sourceFunctions'], 'pendingNativeChecks': package['pendingNativeChecks']})
    report['cases'].append('original-map-resources-and-JASS-digests')
    for name, output in [('data', package), ('source-members', combat.members)]:
        (OUT / (name + '.json')).write_text(json.dumps(output, ensure_ascii=False, indent=2) + '\n')
    report['passed'] = True
finally:
    (OUT / 'source.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'groups': len(report['cases']), 'resources': report['resources']}))
