import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/omniknight'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated Omniknight AUfa script healing, Aams immunity, AOae negative aura and ANbr armor regeneration with direct ANeg upgrade', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from omniknight_data import build_omniknight
    combat = CombatData(AssetStore(root))
    data = build_omniknight(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'omniknight', 'id': 'Harf', 'abilities': ['A08N', 'A08V', 'A06A', 'A0ER'], 'tavern': 'n01B', 'button': [0, 1]}
    assert data['appearance']['properNames'] == ['Purist Thunderwrath'] and data['appearance']['rawHeroAbilityOrder'] == ['A08N', 'A08V', 'A0ER', 'A06A', 'Aamk']
    hero = build_hero(combat, data['heroSpec'])
    assert hero['model'] == r'units\human\arthas\arthas.mdx' and hero['modelScale'] == '1.1' and hero['vertexColor'] == [255, 255, 255] and hero['range'] == 128 and hero['moveSpeed'] == 305
    assert hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 433 and hero['castPointMs'] == 500 and hero['castBackswingMs'] == 1670 and hero['primary'] == 'STR'
    assert hero['attributesLevel1'] == {'STR': 20, 'AGI': 15, 'INT': 17} and hero['attributeGainHundredths'] == {'STR': 265, 'AGI': 175, 'INT': 180} and hero['attackMin'] == 51 and hero['attackMax'] == 61
    assert data['appearance']['sequences']['spell']['durationMs'] == 2167 and data['appearance']['sequences']['walk']['durationMs'] == 766 and 'spell slam' not in data['appearance']['sequences']
    assert data['sourceObjects']['unitOverrides'] == {'member': 'war3map.w3u', 'present': False} and data['sourceObjects']['abilityOverrides']['bytes'] == 1031633
    skills = data['abilities']
    purification = skills['A08N']
    assert purification['nativeFields']['code'] == 'AUfa' and purification['targetTypes'] == ['air', 'ground', 'friend', 'self', 'neutral'] and purification['animation'] == 'spell'
    assert [rank['mana'] for rank in purification['levels']] == [100, 120, 140, 160] and all(rank['cooldownMs'] == 10000 and rank['castRange'] == 700 for rank in purification['levels'])
    assert [rank['healHundredths'] for rank in purification['levels']] == [9000, 18000, 27000, 36000] and [rank['damageHundredths'] for rank in purification['levels']] == [9000, 18000, 27000, 36000]
    assert purification['healingLifeThresholdHundredths'] == 100 and purification['healingComparison'] == 'strictlyGreater' and purification['scriptRadius'] == 285
    assert purification['excludedMarker'] == 'A04R' and purification['excludedMarkerLevel'] == 1 and not purification['scriptRequiresAlive'] and not purification['scriptRequiresVisibility']
    assert purification['nativeDamageProfile'] == {'p6iMode': 3, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': True}
    assert purification['nativeArmorDurationMs'] == 20 and not purification['nativeArmorBonusFieldPresent'] and purification['nativeArmorBonusHundredths'] == 0 and purification['buff']['id'] == 'BUfa'
    assert 'AUfa' in purification['nativeMetadata']['Ufa1']['useSpecific'] and purification['nativeMetadata']['Ufa1']['data'] == '1' and purification['nativeMetadata']['Ufa2']['data'] == '2'
    assert purification['effect']['model'] == r'abilities\spells\human\resurrect\resurrecttarget.mdx' and purification['effect']['nativeSequences']['stand']['durationMs'] == 2367 and purification['buff']['attachment'] == 'chest'
    report['cases'].append('original-purification-strict-one-hp285-radius-exact-marker-level-one-p6i3-pure-and20ms-armor-duration-not-armor-bonus')
    repel = skills['A08V']
    assert repel['nativeFields']['code'] == 'Aams' and repel['targetTypes'] == ['air', 'ground', 'vuln', 'invu'] and repel['order'] == 'antimagicshell'
    assert [rank['durationMs'] for rank in repel['levels']] == [6000, 8000, 10000, 12000] and all(rank['mana'] == 50 and rank['cooldownMs'] == 14000 and rank['castRange'] == 500 for rank in repel['levels'])
    assert repel['buff']['id'] == 'B014' and repel['alternateBuff']['id'] == 'Bam2' and all('Data' + key + '1' not in repel['nativeFields'] for key in ['A', 'B', 'C', 'D'])
    assert repel['buff']['model'] == r'abilities\spells\human\divineshield\divineshieldtarget.mdx' and repel['buff']['attachment'] == 'origin' and repel['buff']['nativeSequences']['birth']['durationMs'] == 900 and repel['buff']['nativeSequences']['death']['durationMs'] == 700
    assert repel['alternateBuff']['model'] == r'abilities\spells\undead\antimagicshell\antimagicshell.mdx' and repel['alternateBuff']['attachment'] == 'overhead' and repel['simulationProfile']['cleansesPrivateState'] is False
    report['cases'].append('original-repel-six-through-twelve-seconds-b014-and-alternate-bam2-with-absent-native-ams-data-and-no-invented-cleanse')
    degen = skills['A06A']
    assert degen['nativeFields']['code'] == 'AOae' and degen['kind'] == 'passive' and degen['target'] == 'passive' and degen['targetTypes'] == ['air', 'enemies', 'ground', 'invulnerable', 'vulnerable']
    assert all(rank['aoe'] == 350 for rank in degen['levels']) and [rank['moveSlowBasisPoints'] for rank in degen['levels']] == [1000, 1800, 2600, 3400] and [rank['attackSlowBasisPoints'] for rank in degen['levels']] == [1000, 1800, 2600, 3400]
    assert degen['effect']['model'] == r'war3mapimported\degenaura.mdx' and degen['effect']['nativeSequences']['birth']['durationMs'] == 33 and degen['effect']['nativeSequences']['death']['durationMs'] == 500
    assert degen['buff']['id'] == 'B01B' and degen['buff']['model'] == r'abilities\spells\other\generalauratarget\generalauratarget.mdx' and degen['buff']['nativeSequences']['death']['durationMs'] == 334
    report['cases'].append('original-degen-native-negative-endurance350-radius-two-speed-reductions-and-separate-caster-recipient-models')
    guardian = skills['A0ER']
    assert guardian['nativeFields']['code'] == 'ANbr' and guardian['target'] == 'none' and guardian['animation'] == 'spell,slam'
    assert [rank['durationMs'] for rank in guardian['levels']] == [6000, 7000, 8000] and [rank['mana'] for rank in guardian['levels']] == [125, 175, 250]
    assert all(rank['aoe'] == 600 and rank['cooldownMs'] == 150000 and rank['armorHundredths'] == 100000 and rank['hpRegenHundredths'] == 2500 for rank in guardian['levels'])
    assert guardian['targetTypes'] == ['air', 'friend', 'ground', 'neutral', 'self'] and guardian['buff']['id'] == 'B00G' and all('DataA' + str(rank) not in guardian['nativeFields'] for rank in range(1, 4))
    assert guardian['casterEffect']['model'] == r'war3mapimported\divinering.mdx' and guardian['casterEffect']['modelDurationMs'] == 267 and guardian['buff']['model'] == r'abilities\spells\human\resurrect\resurrectcaster.mdx' and guardian['buff']['nativeSequences']['birth']['durationMs'] == 4567
    scepter = guardian['scepter']
    assert scepter['ability'] == 'A2S8' and scepter['upgradeAbility'] == 'A2S7' and scepter['heroItemAlias'] == 'KU0' and scepter['replacementFields']['code'] == 'ANeg' and 'DataA1' not in scepter['replacementFields']
    assert all(scepter['replacementFields'][key + '1'] == 'A0ER,A2S8' for key in ['DataC', 'DataD', 'DataE', 'DataF']) and scepter['itemIds']
    assert [rank['durationMs'] for rank in scepter['levels']] == [8000, 9000, 10000] and all(rank['aoe'] == 99999 and rank['armorHundredths'] == 100000 and rank['hpRegenHundredths'] == 2500 for rank in scepter['levels'])
    assert scepter['targetTypes'] == ['air', 'friend', 'ground', 'invulnerable', 'neutral', 'self', 'structure', 'vulnerable'] and guardian['simulationProfile']['statMechanism'] == 'native-plus1000armor-plus25hp-per-second' and 'A05B' not in skills
    report['cases'].append('original-guardian-native1000armor25regen-six-durations-global-structure-invulnerable-scepter-direct-aneg-not-obsolete-a05b')
    for ability in skills.values():
        assert ability['pendingNativeChecks'] and ability['nativeRuntimeObserved'] is False
    report.update({'passed': True, 'sourceFunctions': combat.functions, 'resources': data['resources'], 'hero': hero})
    (out / 'data.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
