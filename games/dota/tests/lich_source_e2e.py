import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/lich'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic 6.83d object data and complete Lich JASS supplements', 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from lich_data import build_lich
    combat = CombatData(AssetStore(root))
    data = build_lich(combat)
    assert data['heroSpec'] == {'key': 'lich', 'id': 'Ulic', 'abilities': ['A07F', 'A08R', 'A053', 'A05T'], 'tavern': 'n01D', 'button': [1, 1]}
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    skills = data['abilities']
    assert len(skills) == 4
    assert all(skills[ident]['target'] == 'unit' for ident in data['heroSpec']['abilities'])
    assert [skills[ident]['button'] for ident in data['heroSpec']['abilities']] == [[slot, 2] for slot in range(4)]
    report['cases'].append('source-identity-original-slots-and-target-kinds')
    nova = skills['A07F']
    assert [level['targetDamage'] for level in nova['levels']] == [50, 100, 150, 200]
    assert [level['novaDamage'] for level in nova['levels']] == [75, 100, 125, 150]
    assert [level['mana'] for level in nova['levels']] == [125, 150, 170, 190]
    assert all(level['aoe'] == 200 and level['castRange'] == 600 and level['cooldownMs'] == 8000 for level in nova['levels'])
    assert all(level['durationMs'] == 4000 and level['moveSlowBasisPoints'] == 3000 and level['attackSlowBasisPoints'] == 2000 for level in nova['levels'])
    assert nova['coldBuff']['id'] == 'Bfro'
    assert nova['coldBuff']['model'] == r'abilities\spells\other\frostdamage\frostdamage.mdx'
    assert nova['effect']['model'] == r'abilities\spells\undead\frostnova\frostnovatarget.mdx'
    report['cases'].append('four-rank-native-target-plus-area-nova-and-cold-misc')
    armor = skills['A08R']
    assert all(level['mana'] == 50 and level['cooldownMs'] == 5000 and level['castRange'] == 800 for level in armor['levels'])
    assert [level['armorHundredths'] for level in armor['levels']] == [300, 500, 700, 900]
    assert all(level['nativeBuffMs'] == 20 and level['shieldMs'] == 40000 for level in armor['levels'])
    assert armor['pollMs'] == 1000 and armor['pollComparison'] == 'strictlyAfter'
    assert armor['autocast']['onOrder'] == 'frostarmoron' and armor['autocast']['offOrder'] == 'frostarmoroff'
    assert armor['autocast']['offIcon'] == r'replaceabletextures\commandbuttons\btnfrostarmoroff.blp'
    assert armor['autocast']['defaultEnabled'] is False
    slow = armor['retaliation']
    assert slow['ability'] == 'A2U1' and slow['buff']['id'] == 'B0GV'
    assert slow['moveSlowBasisPoints'] == 3000 and slow['attackSlowBasisPoints'] == 2000
    assert slow['heroDurationMs'] == 2000 and slow['unitDurationMs'] == 3000 and slow['expiryStampLeadMs'] == 100
    assert armor['unusedRangedSlow']['ability'] == 'A2U2'
    report['cases'].append('script-armor-poll-and-unconditional-full-strength-retaliation')
    ritual = skills['A053']
    assert [level['manaConversionBasisPoints'] for level in ritual['levels']] == [2500, 4000, 5500, 7000]
    assert [level['cooldownMs'] for level in ritual['levels']] == [44000, 36000, 28000, 20000]
    assert all(level['mana'] == 25 and level['castRange'] == 400 for level in ritual['levels'])
    assert ritual['autocast']['onOrder'] == 'innerfireon' and ritual['autocast']['offOrder'] == 'innerfireoff'
    assert ritual['experience']['radius'] == 1325 and ritual['experience']['summonedDenominator'] == 2
    assert len(ritual['excludedUnitTypes']) == 21
    assert ritual['experience']['excludedCountHeroTypes'] == ['N00M', 'H07G', 'H00Y', 'H0B8']
    assert ritual['experience']['levelValues'][:6] == [25, 41, 62, 88, 119, 155]
    assert ritual['experience']['unitOverrides']['n004'] == 300
    report['cases'].append('current-health-sacrifice-mana-and-two-sided-original-xp')
    chain = skills['A05T']
    assert [level['damage'] for level in chain['levels']] == [280, 370, 460]
    assert [level['mana'] for level in chain['levels']] == [200, 325, 500]
    assert [level['cooldownMs'] for level in chain['levels']] == [120000, 90000, 60000]
    assert all(level['castRange'] == 750 and level['nativeInterruptMs'] == 10 for level in chain['levels'])
    assert chain['stepMs'] == 20 and chain['stepDistanceFixed'] == 3456 and chain['arrivalDistanceFixed'] == 5120
    assert chain['pauseTicks'] == 10 and chain['bounceRadius'] == 600
    assert chain['bounceLimit'] == 10 and chain['maximumImpacts'] == 11
    assert chain['counterInitial'] == 1 and chain['limitComparison'] == 'strictlyGreaterAfterImpact'
    assert chain['projectile']['type'] == 'e009'
    assert chain['projectile']['model'] == r'abilities\weapons\frostwyrmmissile\frostwyrmmissile.mdx'
    assert chain['projectile']['height'] == 30
    upgraded = chain['scepter']
    assert upgraded['ability'] == 'A08H' and upgraded['upgradeAbility'] == 'A0U5'
    assert upgraded['bounceLimit'] == 100000 and upgraded['maximumImpacts'] == 100001
    assert [level['damage'] for level in upgraded['levels']] == [370, 460, 550]
    assert all(level['castRange'] == 850 for level in upgraded['levels'])
    assert 'I005' in upgraded['itemIds'] and 'I0AY' in upgraded['itemIds'] and 'I00B' not in upgraded['itemIds']
    report['cases'].append('complete-scripted-flight-counter-pause-and-source-backed-scepter')
    expected = {'SA4', 'SB4', 'SE4', 'SF4', 'SG4', 'SJ4', 'SL4', 'SM4', 'SN4', 'SX4', 'SY4', 'SH4', 'SV4', 'SW4', 'C81', 'CI1', 'CU1', 'DO1', 'ALO', 'AKO', 'SQI', 'B81', 'RWI', 'RXI', 'RYI', 'ED1', 'EF1', 'EH1', 'F9O', 'main'}
    assert expected <= combat.functions.keys()
    assert all(path in combat.resources and combat.store.contains(path) for path in data['resources'])
    assert not data['nativeRuntimeObserved']
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    report.update(passed=True, resources=data['resources'], source={'members': combat.members, 'functions': combat.functions}, pendingNativeChecks=data['pendingNativeChecks'])
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources'])}))
