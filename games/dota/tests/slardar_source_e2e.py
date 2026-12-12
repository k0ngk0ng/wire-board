import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/slardar'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated original Slardar hero, four abilities, exact C75-CG5 supplement and original resource closure', 'nativeRuntimeObserved': False, 'releaseReady': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from slardar_data import build_slardar
    combat = CombatData(AssetStore(ROOT))
    data = build_slardar(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'slardar', 'id': 'UC91', 'abilities': ['A05C', 'A29K', 'A0JJ', 'A034'], 'tavern': 'n0GK', 'button': [2, 2]}
    hero = build_hero(combat, data['heroSpec'])
    assert hero['properNames'] == ['Slardar'] and hero['model'] == r'units\naga\nagaroyalguard\nagaroyalguard.mdx'
    assert hero['vertexColor'] == [175, 75, 200] and hero['range'] == 128 and hero['weaponType'] == 'normal'
    assert hero['attackProjectileSpeed'] == 0 and hero['nativeAttackProjectileSpeed'] == 1500
    assert hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 360 and hero['castPointMs'] == 350
    report['cases'].append('original112-UC91-tavern-four-skill-order-naga-tint-melee-and-native-profile-default')
    sprint, crush, bash, amplify = (data['abilities'][ident] for ident in data['heroSpec']['abilities'])
    assert sprint['nativeFields']['code'] == 'Absk' and sprint['buff']['id'] == 'B013'
    assert [rank['moveBasisPoints'] for rank in sprint['levels']] == [2000, 2800, 3600, 4400]
    assert all(rank['damageTakenBasisPoints'] == 11500 and rank['durationMs'] == 16000 and rank['cooldownMs'] == 23000 and rank['mana'] == 0 and rank['attackSpeedFieldPresent'] is False and rank['attackBasisPoints'] == 0 for rank in sprint['levels'])
    assert sprint['nativeDefaults']['attackSpeedResolved'] is False
    report['cases'].append('four-Absk-ranks-source-speed-vulnerability16seconds-absent-DataB-explicit-profile')
    assert crush['nativeFields']['code'] == 'Aroa' and crush['scriptRadius'] == 375 and crush['nativeRadius'] == 350
    assert crush['proxy']['id'] == 'e00E' and crush['proxy']['globalEntryProfile']['unitTypes']
    assert crush['nativeCastOrders'] == [{'ability': 'A0M9', 'order': 'thunderclap'}, {'ability': 'A01W', 'order': 'stomp'}]
    assert [rank['damageHundredths'] for rank in crush['levels']] == [5000, 10000, 15000, 20000]
    assert [rank['stunMs'] for rank in crush['levels']] == [1600, 1900, 2200, 2500]
    assert [rank['slowDurationMs'] for rank in crush['levels']] == [3000, 3500, 4000, 4500]
    assert [rank['mana'] for rank in crush['levels']] == [80, 95, 105, 115]
    assert all(rank['moveSlowBasisPoints'] == rank['attackSlowBasisPoints'] == 2000 and rank['cooldownMs'] == 8000 for rank in crush['levels'])
    assert crush['slowBuff']['id'] == 'B063' and crush['stunBuff']['id'] == 'BPSE' and crush['damageProfile']['p6iMode'] == 2
    assert crush['nativeDefaults']['damageResolved'] is False and crush['nativeDefaults']['slowDamageFieldsPresent'] == [False] * 4 and crush['nativeDefaults']['stunDamageFieldsPresent'] == [False] * 4
    report['cases'].append('C85-two-ranked-native-orders350radius-and-independent-C51-C75-375physical-damage')
    assert bash['nativeFields']['code'] == 'AHbh' and bash['buff']['id'] == 'B0GG'
    assert [rank['chanceBasisPoints'] for rank in bash['levels']] == [1000, 1500, 2000, 2500]
    assert all(rank['nativeDamageMillionths'] == 10000 and rank['heroStunMs'] == 1000 and rank['unitStunMs'] == 2000 for rank in bash['levels'])
    assert all(rank['nativeDamageBits'] == 0x3c23d70a for rank in bash['levels'])
    assert bash['eventDamageUpperBits'] == 0x3ca3d70a
    assert bash['nativeProducer']['staticConsumerVerified'] is True and bash['nativeProducer']['runtimeIntegrated'] is True
    assert bash['nativeProducer']['nativeRuntimeObserved'] is False
    assert data['nativeContracts']['nativeEventDamageBits']['runtimeIntegrated'] is True
    assert data['nativeContracts']['amplifyAutocast']['runtimeIntegrated'] is True
    assert bash['nativeProducer']['proofSha256'] == '839d144b70266b15c5b595f4c95f2e8fb8def0de36ef17f4857e3d86e7f418ed'
    assert bash['nativeProducer']['lifeProofSha256'] == '90cfc25cf4085999fa46bee5e37a5bbd7b154fe53230ee48bb7365e7a2c0d98a'
    assert bash['nativeProducer']['coefficientBits'] == [0x3c70d845, 0x3d03126f, 0x3d600d1c, 0x3da7bb30]
    assert bash['watchDurationUs'] == 1000000 and bash['deduplicationDurationUs'] == 100000 and bash['deduplicationKey'] == 4274
    assert bash['deduplicationActiveValue'] == 1 and bash['deduplicationExpiredValue'] == 2
    assert bash['eventDamageMaximumMillionths'] == 20000 and bash['bonusBaseHundredths'] == 4000 and bash['bonusPerRankHundredths'] == 2000
    assert bash['nativeProducer']['resolved'] is False and data['nativeContracts']['nativeEventDamageBits']['required'] is True
    assert 'eventDamageMillionths' not in data['nativeContracts']
    assert data['nativeContracts']['nativeEventDamageBits']['fallbackAllowed'] is False
    assert data['nativeContracts']['nativeEventDamageBits']['eventValueIsRawPacketOrLifeDelta'] is False
    assert 'GetUnitAbilityLevel(P7I,1093683786)' in combat.function('CA5') and 'GetEventDamage()<=0.02' in combat.function('CB5')
    assert 'IsUnitIllusion(GetTriggerUnit())==false' in combat.function('CG5')
    report['cases'].append('AHbh-tiny-marker-first-learn-attacked-watch100ms-one-second-uint32-positive-native02-live-rank-physical-supplement')
    assert amplify['nativeFields']['code'] == 'Afae' and amplify['buff']['id'] == 'B00T'
    assert [rank['armorReductionHundredths'] for rank in amplify['levels']] == [1000, 1500, 2000]
    assert all(rank['heroDurationMs'] == 25000 and rank['unitDurationMs'] == 120000 and rank['mana'] == 25 and rank['cooldownMs'] == 5000 and rank['castRange'] == 700 for rank in amplify['levels'])
    assert amplify['autocast']['defaultEnabled'] is False and amplify['autocast']['onOrder'] == 'faeriefireon' and amplify['autocast']['offOrder'] == 'faeriefireoff'
    report['cases'].append('Afae-original-armor-three-ranks-hero-unit-duration-orders-and-explicit-native-reveal-profile')
    for resource in data['resources']:
        assert combat.store.contains(resource), resource
        combat.read(resource)
    assert not [missing for record in data['modelSoundEvents'].values() for missing in record['missingFiles']]
    data['hero'] = hero
    (OUT / 'data.json').write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
    (OUT / 'source-members.json').write_text(json.dumps(combat.members, ensure_ascii=False, indent=2) + '\n')
    report['resources'] = len(data['resources'])
    report['functions'] = combat.functions
    report['cases'].append('all-original-model-buff-icon-and-model-SND-variant-resource-members-authenticated')
    report['passed'] = True
finally:
    (OUT / 'source.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(report, ensure_ascii=False))
