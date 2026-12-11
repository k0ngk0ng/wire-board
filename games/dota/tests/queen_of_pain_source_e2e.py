import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/queen-of-pain'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Queen of Pain objects, AEsh static binding, exact YC5/IJ1/ID1 and YG5/YH5 source and original resources', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from queen_of_pain_data import build_queen_of_pain
    combat = CombatData(AssetStore(root))
    data = build_queen_of_pain(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'queenOfPain', 'id': 'UC01', 'abilities': ['A0Q7', 'A0ME', 'A04A', 'A306'], 'tavern': 'n01D', 'button': [1, 2]}
    hero = build_hero(combat, data['heroSpec'])
    assert hero['name'] == 'Queen of Pain' and hero['properNames'] == ['Akasha']
    assert hero['model'] == r'units\demon\demonessblue\demonessblue.mdx' and hero['portrait'] == r'units\demon\demonessblue\demonessblue_portrait.mdx' and hero['modelScale'] == '1.3'
    assert hero['projectile'] == r'war3mapimported\knifemissile.mdx' and hero['range'] == 550 and hero['moveSpeed'] == 300
    assert hero['baseAttackTimeMs'] == 1600 and hero['baseAttackPointMs'] == 560 and hero['castPointMs'] == 452
    assert hero['attributesLevel1'] == {'STR': 16, 'AGI': 18, 'INT': 24} and hero['attributeGainHundredths'] == {'STR': 170, 'AGI': 200, 'INT': 250}
    assert data['nativeDefaults']['heroMissileSpeedFieldPresent'] is False and data['nativeDefaults']['heroMissileSpeedResolved'] is False
    abilities = data['abilities']
    shadow = abilities['A0Q7']
    assert shadow['nativeFields']['code'] == 'AEsh' and [rank['initialDamageHundredths'] for rank in shadow['levels']] == [5000, 7500, 10000, 12500]
    assert [rank['damagePerTickHundredths'] for rank in shadow['levels']] == [3000, 4000, 5000, 6000] and [rank['moveSlowBasisPoints'] for rank in shadow['levels']] == [2000, 3000, 4000, 5000]
    assert [rank['cooldownMs'] for rank in shadow['levels']] == [16000, 12000, 8000, 4000] and [rank['castRange'] for rank in shadow['levels']] == [450, 475, 500, 525]
    assert all(rank['mana'] == 110 and rank['periodUs'] == 3000000 and rank['durationMs'] == 15100 and rank['castTimeMs'] == 0 and rank['decayPower'] == 3 and rank['attackSlowBasisPoints'] == 0 for rank in shadow['levels'])
    assert shadow['projectile']['model'] == r'abilities\spells\nightelf\shadowstrike\shadowstrikemissile.mdx' and shadow['projectile']['speed'] == 1200 and shadow['projectile']['homing']
    assert shadow['buff']['id'] == 'BEsh' and shadow['buff']['model'] == r'abilities\spells\nightelf\shadowstrike\shadowstrike.mdx' and shadow['slowRecovery']['periodUs'] == 1000000
    assert shadow['nativeDamageProfile']['damageType'] == 'DAMAGE_TYPE_SHADOW_STRIKE' and shadow['nativeEngine']['staticVerified'] and not shadow['nativeEngine']['nativeRuntimeObserved']
    report['cases'].append('original-uc01-identity-and-four-rank-a0q7-native-aesh-explicit-initial-damage-three-second-dot-and-independent-cubic-slow')
    blink = abilities['A0ME']
    assert blink['nativeFields']['code'] == 'AEbl' and [rank['cooldownMs'] for rank in blink['levels']] == [15000, 12000, 9000, 6000]
    assert all(rank['mana'] == 60 and rank['castRange'] == 99999 and rank['minRange'] == 200 and rank['maxRange'] == 1300 and rank['durationMs'] == 330 for rank in blink['levels'])
    assert blink['sourceEffect']['model'] == blink['targetEffect']['model'] == r'abilities\spells\undead\carrionswarm\carrionswarmdamage.mdx'
    assert blink['disjointMarker'] == {'key': 4422, 'durationUs': 200000, 'activeValue': 1, 'expiredValue': 2}
    report['cases'].append('native-a0me-blink-four-cooldowns200-to1300-source-range-original-dual-art-and-b11-sci-sbi-marker')
    scream = abilities['A04A']
    assert scream['nativeFields']['code'] == 'AEfk' and scream['scriptRadius'] == 500 and scream['periodUs'] == 30000 and scream['speed'] == 700 and scream['stepFixed'] == 21 * 256
    assert [rank['damageHundredths'] for rank in scream['levels']] == [8500, 16500, 22500, 30000] and [rank['mana'] for rank in scream['levels']] == [110, 120, 130, 140]
    assert all(rank['cooldownMs'] == 7000 for rank in scream['levels']) and not scream['disjointable']
    assert scream['projectile']['id'] == 'h0BP' and scream['projectile']['model'] == r'war3mapimported\sonicwave.mdx' and scream['projectile']['defaultFlyHeightFixed'] == 65 * 256
    assert {'birth', 'stand', 'death'} <= scream['projectile']['visual']['nativeSequences'].keys() and set(scream['projectile']['visual']['soundEvents']) == {'AHSL', 'AOSH'}
    assert scream['excludedMarker'] == 'A04R' and len(scream['allowedAncientTypes']) == 8 and scream['nativeDefaults']['damageResolved'] is False
    assert data['explicitSounds']['queenOfPainScream']['paths'] == [r'units\undead\banshee\bansheedeath.wav'] and data['explicitSounds']['queenOfPainScreamNative']['source']['label'] == 'BansheeWarcry'
    report['cases'].append('yc5-yd5-ij1-id1-c51-captured-rank-seven-hundred-speed-nondisjointable-original-h0bp-and-two-declared-banshee-sounds')
    wave = abilities['A306']
    assert wave['nativeFields']['code'] == 'ANcl' and wave['target'] == 'point' and wave['periodUs'] == 20000 and wave['speed'] == 1100 and wave['stepFixed'] == 22 * 256
    assert wave['maximumRelativeDistance'] == 900 and wave['startRadius'] == 100 and wave['radiusGrowth'] == 350 and wave['strictStop'] and wave['usesCurrentCasterPosition'] and wave['usesCurrentRank']
    assert [rank['damageHundredths'] for rank in wave['levels']] == [29000, 39000, 49000] and [rank['mana'] for rank in wave['levels']] == [250, 360, 500]
    assert all(rank['cooldownMs'] == 135000 and rank['castRange'] == 700 for rank in wave['levels'])
    upgraded = wave['scepter']
    assert upgraded['ability'] == 'A307' and upgraded['bookAbility'] == 'A0TX' and upgraded['upgradeAbility'] == 'A0TW' and upgraded['replacementFields']['DataC1'] == 'A306,A307'
    assert [rank['damageHundredths'] for rank in upgraded['levels']] == [32500, 45000, 57500] and all(rank['cooldownMs'] == 40000 for rank in upgraded['levels']) and len(upgraded['itemIds']) > 50
    assert wave['projectile']['id'] == 'h0EW' and wave['projectile']['model'] == r'effects\sonicbreathstream.mdx' and wave['projectile']['visual']['sequence'] == 'attack' and wave['projectile']['visual']['soundEvents'] == ['DBAN']
    assert wave['damageExceptions'] == ['Aetl', 'B01N'] and wave['noAbilityDamageHundredths'] == 20000
    report['cases'].append('yh5-yg5-yf5-ca1-original20ms-moving-circle902endpoint-current-caster-current-rank-p6i7-and-scepter-native-replacement')
    for definition in abilities.values():
        assert definition['pendingNativeChecks'] and definition['nativeRuntimeObserved'] is False
    report.update({'passed': True, 'sourceFunctions': combat.functions, 'resources': data['resources'], 'hero': hero})
    (out / 'data.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
