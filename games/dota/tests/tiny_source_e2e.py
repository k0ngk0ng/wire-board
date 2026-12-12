import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/tiny'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from tiny_data import build_tiny
    combat = CombatData(AssetStore(ROOT))
    package = build_tiny(combat)
    hero = build_hero(combat, package['heroSpec'])
    report['mapSha256'] = combat.store.archives[0].sha256
    report['jassSha256'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jassSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert package['heroSpec'] == {'key': 'tiny', 'id': 'Ucrl', 'abilities': ['A0LL', 'A0BZ', 'A19Q', 'A0CY'], 'tavern': 'n01B', 'button': [3, 1]}
    assert hero['model'] == r'units\nightelf\mountaingiant\mountaingiant.mdx'
    assert (hero['castPointMs'], hero['baseAttackPointMs'], hero['baseAttackTimeMs'], hero['moveSpeed'], hero['properName']) == (1, 490, 1700, 285, 'Tiny')
    assert set(package['appearance']['nativeSequences']) >= {'stand', 'attack', 'stand upgrade', 'walk upgrade', 'attack upgrade', 'spell upgrade'}
    report['cases'].append('Ucrl-original-hero-model-tavern-weapon-and-button-order')
    avalanche, toss, exterior, grow = (package['abilities'][ident] for ident in hero['abilities'])
    assert [ability['hotkey'] for ability in (avalanche, toss, exterior, grow)] == ['V', 'T', 'C', 'W']
    assert [ability['nativeFields']['code'] for ability in (avalanche, toss, exterior, grow)] == ['AHbz', 'ANcl', 'AUts', 'AOae']
    assert (avalanche['proxy']['id'], avalanche['rockets']['ability'], avalanche['stomp']['ability']) == ('e00E', 'A10M', 'A10J')
    assert (avalanche['periodUs'], avalanche['evaluations'], avalanche['extraRadius'], avalanche['airborneKey']) == (250000, 7, 299, 4268)
    assert all((rank['mana'], rank['castRange'], rank['cooldownMs'], rank['aoe'], rank['stunMs'], rank['rocketPulses'], rank['rocketPeriodUs']) == (120, 600, 17000, 275, 1000, 4, 250000) for rank in avalanche['levels'])
    assert [rank['damageHundredths'] for rank in avalanche['levels']] == [2500, 4500, 6500, 7500]
    assert [rank['extraHundredths'] for rank in avalanche['levels']] == [2500, 4500, 6500, 7500]
    assert avalanche['rockets']['art']['model'] == r'abilities\spells\orc\earthquake\earthquaketarget.mdx'
    assert not avalanche['stomp']['issued'] and avalanche['rockets']['issued']
    report['cases'].append('I64-I54-I44-active-rockets-and-separate-airborne-evaluations')
    assert toss['target'] == 'unit'
    assert all((rank['mana'], rank['castRange'], rank['cooldownMs'], rank['aoe']) == (120, 1300, 9000, 300) for rank in toss['levels'])
    assert [rank['damageHundredths'] for rank in toss['levels']] == [7500, 15000, 22500, 30000]
    assert (toss['periodUs'], toss['evaluations'], toss['heightPeak'], toss['apex'], toss['followRadius'], toss['grabRadius']) == (20000, 65, 775, 33, 1000, 275)
    assert (toss['airborneKey'], toss['excludedMarker'], toss['buildingDivisor'], toss['treeRadius']) == (4268, 'A04R', 3, 300)
    assert (toss['baseBasisPoints'], toss['growBasisPoints']) == (2000, 1500)
    assert (len(toss['excludedTargets']), len(toss['ancientExceptions']), len(toss['runeIds'])) == (21, 8, 6)
    assert 'item' in toss['nativeFields']['targs1'].split(',')
    assert set(toss['runeIds']) == {'I006', 'I008', 'I00J', 'I00K', 'I007', 'I0RC'}
    assert 'C8O(GetItemTypeId(GetSpellTargetItem()))==false' in combat.function('UL3')
    assert 'set x=GetItemX(GetSpellTargetItem())\nset y=GetItemY(GetSpellTargetItem())\nset P8I=null' in combat.function('UK3')
    assert 'if P8I==null or QNI(x0,y0,x2,y2)>1000 then\nset x2=x0\nset y2=y0' in combat.function('UJ3')
    report['cases'].append('C8O-six-runes-UK3-item-point-UJ3-null-unit-destination')
    assert set(toss['heightExceptions']) == {'H00E', 'H00F', 'H00G', 'O017'}
    assert toss['flight']['model'].endswith(r'flakcannons\flaktarget.mdx') and toss['landing']['model'].endswith(r'warstomp\warstompcaster.mdx')
    assert toss['messages'] == {'rune': 'Must target Rune', 'candidate': 'No valid unit to Toss', 'owner': 'Cannot Toss to your own units'}
    report['cases'].append('JW1-UL3-UX3-UY3-UK3-UJ3-random-selection-flight-and-damage')
    assert exterior['bolt']['ability'] == 'A0BV' and exterior['rangeExclusive'] == 325
    assert [rank['chancePercent'] for rank in exterior['levels']] == [10, 15, 20, 25]
    assert [rank['armorHundredths'] for rank in exterior['levels']] == [200, 300, 400, 500]
    assert [rank['damageHundredths'] for rank in exterior['levels']] == [2500, 3500, 4500, 5500]
    assert [rank['stunMs'] for rank in exterior['levels']] == [1000, 1250, 1500, 1750]
    assert exterior['bolt']['art']['model'].endswith(r'rockboltmissile\rockboltmissile.mdx')
    report['cases'].append('JX1-I34-I24-IO4-AUts-and-attack-start-bolt')
    assert grow['upgrade'] == 'R00E' and grow['proxy']['id'] == 'e01V' and grow['refreshMs'] == 2000
    assert [rank['aura'] for rank in grow['levels']] == ['A10B', 'A10A', 'A0ZS']
    assert [rank['attackSlowBasisPoints'] for rank in grow['levels']] == [2000, 3500, 5000]
    assert [rank['damage'] for rank in grow['levels']] == [50, 100, 150]
    assert [rank['moveSpeed'] for rank in grow['levels']] == [40, 50, 60]
    assert [rank['modelScaleBasisPoints'] for rank in grow['levels']] == [15000, 20000, 25000]
    upgrade = grow['scepter']
    assert (upgrade['nativeInventoryItemId'], upgrade['alternate'], upgrade['upgrade'], upgrade['range']) == ('I0MG', 'U01X', 'R00K', 235)
    assert 'I016' in upgrade['itemIds']
    assert (upgrade['book'], upgrade['cleave'], upgrade['demolish']) == ('A2KK', 'A1W0', 'A1W4')
    assert (upgrade['cleaveBasisPoints'], upgrade['cleaveRadius'], upgrade['structureBasisPoints']) == (5000, 400, 17500)
    report['cases'].append('JZ1-I14-UU3-X8O-R00E-illusion-scale-and-Scepter-upgrade')
    for path in package['resources']:
        assert combat.store.contains(path), path
        combat.read(path)
    for name, digest in package['sourceFunctions'].items():
        assert hashlib.sha256(combat.function(name).encode('latin1')).hexdigest() == digest
    package['hero'] = hero
    report['resources'] = len(package['resources'])
    report['functions'] = package['sourceFunctions']
    report['pendingNativeChecks'] = package['pendingNativeChecks']
    report['cases'].append('archive-model-audio-icons-and-JASS-digests')
    for name, output in [('data', package), ('source-members', combat.members)]:
        (OUT / (name + '.json')).write_text(json.dumps(output, ensure_ascii=False, indent=2) + '\n')
    report['passed'] = True
finally:
    (OUT / 'source.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'groups': len(report['cases']), 'resources': report['resources']}))
