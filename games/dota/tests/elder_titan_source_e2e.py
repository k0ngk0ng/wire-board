import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/elder-titan'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from elder_titan_data import build_elder_titan
    combat = CombatData(AssetStore(ROOT))
    package = build_elder_titan(combat)
    hero = build_hero(combat, package['heroSpec'])
    report['mapSha256'] = combat.store.archives[0].sha256
    report['jassSha256'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jassSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert hero['key'] == 'elderTitan' and hero['id'] == 'O015' and hero['tavern'] == 'n01B' and hero['button'] == [0, 2]
    assert hero['abilities'] == ['A1AA', 'A1A8', 'A1CD', 'A1A1']
    assert hero['model'] == r'units\orc\herotaurenchieftain\herotaurenchieftain.mdx'
    assert (hero['castPointMs'], hero['baseAttackPointMs'], hero['moveSpeed']) == (400, 350, 315)
    assert set(package['appearance']['nativeSequences']) >= {'spell slam', 'attack slam', 'walk', 'dissipate'}
    assert hero['auxiliaryAbilities'] == [{'abilityId': 'A2NI', 'command': 5, 'rankSlot': 1, 'cooldownSlot': 4, 'fixedRank': 1, 'immediateOrder': True}]
    report['cases'].append('O015-hero-tavern-order-portrait-auxiliary-recall')
    skills = [package['abilities'][key] for key in hero['abilities']]
    stomp, spirit, aura, crack = skills
    assert [skill['hotkey'] for skill in skills] == ['T', 'C', 'N', 'E']
    assert [skill['target'] for skill in skills] == ['none', 'point', 'passive', 'point']
    assert (stomp['dummy']['id'], stomp['explosion']['id'], stomp['sleep']['ability'], stomp['sleep']['buff']['id']) == ('e00E', 'h07Z', 'A1A9', 'B0BM')
    assert [row['sleepMs'] for row in stomp['levels']] == [2000, 3000, 4000, 5000]
    assert [row['damageHundredths'] for row in stomp['levels']] == [8000, 9000, 10000, 11000]
    assert all((row['mana'], row['cooldownMs'], row['channelMs'], row['sleepRadius']) == (100, 15000, 1400, 475) for row in stomp['levels'])
    assert (stomp['damageRadius'], stomp['wakeDelayMs'], stomp['wakeRadius'], stomp['channelKey']) == (500, 650, 1000, 4269)
    report['cases'].append('TU1-RB3-R93-R83-R73-R63-R33-native-and-script-stomp')
    assert (spirit['image']['id'], spirit['sight']['id'], spirit['spiritStomp'], spirit['recall']) == ('h07U', 'o02D', 'A2LK', 'A2NI')
    assert spirit['sight']['sight'] == {'day': 450, 'night': 450}
    assert (spirit['distanceMinimum'], spirit['radius'], spirit['arrivalExclusive'], spirit['activeKey']) == (300, 300, 100, 4270)
    assert (spirit['periodUs'], spirit['returnAfter'], spirit['returnStep'], spirit['attackMs']) == (20000, 400, 12, 9100)
    assert [level['damageHundredths'] for level in spirit['levels']] == [6000, 9000, 12000, 15000]
    assert [level['heroDamage'] for level in spirit['levels']] == [10, 20, 30, 40]
    assert [level['creepDamage'] for level in spirit['levels']] == [3, 6, 9, 12]
    assert [row['amount'] for row in spirit['damageBits']] == [2 ** n for n in range(9)]
    assert (spirit['heroSpeed'], spirit['creepSpeed'], len(spirit['speedLevels'])) == (5, 1, 30)
    assert all(level['durationMs'] == 9000 and level['basisPoints'] == level['rank'] * 100 for level in spirit['speedLevels'])
    report['cases'].append('TP1-Q13-Q03-PA3-P63-G21-spirit-motion-recall-and-bonus')
    assert (aura['periodMs'], aura['radius'], aura['aura']['model']) == (300, 300, r'war3mapimported\naturalorderaura.mdx')
    assert [row['book'] for row in aura['levels']] == ['A1CA', 'A1C9', 'A1CB', 'A1CC']
    assert [row['damageTakenBasisPoints'] for row in aura['levels']] == [11200, 11900, 12600, 13300]
    assert [row['armorReductionBasisPoints'] for row in aura['levels']] == [4000, 6000, 8000, 10000]
    assert [row['amount'] for row in aura['armorBits']] == [-2 ** n for n in range(6)]
    assert len(aura['exclusions']) == 13 and aura['buff']['id'] == 'B0BP'
    report['cases'].append('TQ1-RF3-RE3-RD3-GA1-natural-order-spellbooks')
    assert (crack['periodUs'], crack['step'], crack['count'], crack['implosionDelayUs']) == (220000, 200, 12, 500000)
    assert (crack['radius'], crack['visionRadius'], crack['visionMs'], crack['treeRadius']) == (325, 500, 4000, 300)
    assert crack['ubersplat']['id'] == 'THNE' and crack['ubersplat']['texture'].endswith('thunderclapubersplat.blp')
    assert (crack['scepter']['ability'], crack['scepter']['nativeInventoryItemId'], crack['scepter']['book']) == ('A2ZH', 'I0RA', 'A2ZG')
    assert 'I016' in crack['scepter']['itemIds']
    assert (crack['partBasisPoints'], crack['slow'], crack['scepter']['slow'], crack['disarm']) == (1750, 'A1CE', 'A2ZI', 'Abun')
    assert [row['slowBasisPoints'] for row in crack['levels']] == [3000, 4000, 5000]
    assert [row['slowMs'] for row in crack['levels']] == [3000, 4000, 5000]
    assert [row['slowMs'] for row in crack['scepter']['levels']] == [4000, 5000, 6000]
    assert [row['disarmMs'] for row in crack['scepter']['levels']] == [4000, 5000, 6000]
    report['cases'].append('TR1-PO3-RK3-RY3-RW3-BT1-Earth-Splitter-count-and-damage')
    for path in package['resources']:
        assert combat.store.contains(path), path
        combat.read(path)
    for name, digest in package['sourceFunctions'].items():
        assert hashlib.sha256(combat.function(name).encode('latin1')).hexdigest() == digest
    package['hero'] = hero
    report.update({'resources': len(package['resources']), 'functions': package['sourceFunctions'], 'pendingNativeChecks': package['pendingNativeChecks']})
    report['cases'].append('archive-member-and-original-JASS-hashes')
    for name, value in [('data', package), ('source-members', combat.members)]:
        (OUT / (name + '.json')).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
    report['passed'] = True
finally:
    (OUT / 'source.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'groups': len(report['cases']), 'resources': report['resources']}))
