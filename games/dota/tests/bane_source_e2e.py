import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/bane'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Bane original native objects, E44-EH4/K61-K81 scripts and resources', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from bane_data import build_bane
    combat = CombatData(AssetStore(root))
    data = build_bane(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    specification = data['heroSpec']
    assert {key: specification[key] for key in ['key', 'id', 'abilities', 'tavern', 'button']} == {'key': 'bane', 'id': 'Oshd', 'abilities': ['A2OI', 'A0GK', 'A04Y', 'A02Q'], 'tavern': 'n01D', 'button': [0, 0]}
    assert specification['auxiliaryAbilities'] == [{'command': 5, 'abilityId': 'A2O9', 'rankSlot': 2, 'cooldownSlot': 5, 'fixedRank': 1, 'immediateOrder': True, 'usableWhileSleeping': True}]
    hero = build_hero(combat, specification)
    assert hero['name'] == 'Bane Elemental' and hero['properNames'] == ['Atropos']
    assert hero['model'] == r'units\creeps\voidwalker\voidwalker.mdx' and hero['modelScale'] == '1.5' and hero['vertexColor'] == [150, 255, 150]
    assert hero['projectile'] == r'abilities\weapons\voidwalkermissile\voidwalkermissile.mdx' and hero['range'] == 400 and hero['moveSpeed'] == 315 and hero['attackProjectileSpeed'] == 900
    assert hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 300 and hero['defaultFlyHeightFixed'] == 30 * 256
    assert hero['attributesLevel1'] == {'STR': 22, 'AGI': 22, 'INT': 22} and hero['attributeGainHundredths'] == {'STR': 210, 'AGI': 210, 'INT': 210}
    report['cases'].append('original-oshd-atropos-scourge-tavern-voidwalker-body-color-projectile-and-equal-source-attributes')
    abilities = data['abilities']
    enfeeble = abilities['A2OI']
    assert enfeeble['nativeFields']['code'] == 'ANcl' and [rank['mana'] for rank in enfeeble['levels']] == [95, 105, 115, 125]
    assert all(rank['castRange'] == 1000 and rank['cooldownMs'] == 10000 and rank['durationMs'] == 20000 for rank in enfeeble['levels'])
    assert [rank['damageReductionHundredths'] for rank in enfeeble['levels']] == [3000, 6000, 9000, 12000]
    assert [rank['container'] for rank in enfeeble['levels']] == ['A2OG', 'A2OA', 'A2OF', 'A2OH']
    assert [rank['reductionAbility'] for rank in enfeeble['levels']] == ['A2OD', 'A2OE', 'A2OC', 'A2OB']
    assert enfeeble['expiryTimerUs'] == 20000000 and enfeeble['storedExpiryOffsetUs'] == 19900000 and enfeeble['expiryComparison'] == 'strict-less-than'
    assert all(value['code'] == 'AOac' and value['DataB1'] == '1' and value['DataD1'] == '1' for value in enfeeble['reductionFields'].values())
    assert enfeeble['buff']['id'] == 'B0GE' and enfeeble['effect']['model'] == r'abilities\spells\undead\curse\cursetarget.mdx' and enfeeble['effect']['attachment'] == 'overhead'
    report['cases'].append('eg4-ef4-spellbook-self-aoac-flat-reduction-four-ranks-and19900ms-strict-refresh-timestamp')
    sap = abilities['A0GK']
    assert sap['nativeFields']['code'] == 'AOcl' and [rank['damageHundredths'] for rank in sap['levels']] == [9000, 16000, 23000, 30000]
    assert [rank['mana'] for rank in sap['levels']] == [125, 150, 175, 200] and all(rank['castRange'] == 600 and rank['cooldownMs'] == 14000 for rank in sap['levels'])
    assert sap['healingLifeThresholdHundredths'] == 100 and sap['nativeDamageProfile'] == {'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': False}
    assert sap['effect']['model'] == r'abilities\spells\items\aiil\aiiltarget.mdx' and sap['effect']['attachment'] == 'origin'
    assert sap['projectile']['model'] == r'abilities\spells\undead\absorbmana\absorbmanabirthmissile.mdx' and sap['projectile']['speed'] == 1500
    assert len(sap['spellBlockBuffs']) == 3
    report['cases'].append('e44-e54-immediate-hero-magic-damage-separate-full-heal-threshold-and-original-aiil-native-missile')
    nightmare = abilities['A04Y']
    assert nightmare['nativeFields']['code'] == 'AUsl' and [rank['durationMs'] for rank in nightmare['levels']] == [4000, 5000, 6000, 7000]
    assert [rank['castRange'] for rank in nightmare['levels']] == [500, 550, 600, 650] and [rank['cooldownMs'] for rank in nightmare['levels']] == [16000, 15000, 14000, 13000]
    assert all(rank['mana'] == 165 and rank['invulnerabilityUs'] == 1000000 for rank in nightmare['levels'])
    assert nightmare['periodUs'] == 1000000 and nightmare['lifeThresholdHundredths'] == 2100 and nightmare['lifeLossHundredths'] == 2000 and nightmare['lethalDamageHundredths'] == 5000
    assert nightmare['buff']['id'] == 'B02F' and nightmare['buff']['model'] == r'abilities\spells\undead\sleep\sleeptarget.mdx' and nightmare['pauseBuff']['id'] == 'BUsp'
    assert nightmare['proxy']['id'] == 'e00E' and len(nightmare['excludedScriptUnitTypes']) == 21
    assert nightmare['endAbility'] == 'A2O9' and abilities['A2O9']['nativeFields']['code'] == 'ANms' and abilities['A2O9']['nativeOrder'] == 'manashieldon'
    assert abilities['A2O9']['button'] == [2, 2] and abilities['A2O9']['hotkey'] == 'T' and abilities['A2O9']['target'] == 'none' and abilities['A2O9']['levels'][0]['mana'] == 0
    assert data['explicitSounds']['baneNightmare']['source']['label'] == 'CreepSleepSnoreLoop'
    report['cases'].append('e64-e74-native-sleep-one-second-protection-direct-life-loss-transfer-captured-owner-and-actual-anms-self-end')
    grip = abilities['A02Q']
    assert grip['nativeFields']['code'] == 'Amls' and [rank['damagePerSecondHundredths'] for rank in grip['levels']] == [10000, 15500, 21500]
    assert grip['nativeDamageProfile'] == {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_MAGIC'}
    assert grip['staticNativeDamageEvidence']['gameDllSha256'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
    assert grip['nativeFirstDamageUs'] == 10000 and grip['nativeDamagePeriodUs'] == 1000000
    assert grip['magicImmuneTargetsAllowed'] is True and grip['nativeTargetRules']['MagicImmunesResistUltimates'] == '0'
    assert hashlib.sha256(combat.read(r'Units\MiscGame.txt')).hexdigest() == '2228cf869991d6ec5133e6115c3457903c2f0da9f0d70acc3d2518fe91e5f5bf'
    assert [rank['mana'] for rank in grip['levels']] == [200, 300, 400] and all(rank['castRange'] == 625 and rank['cooldownMs'] == 100000 and rank['durationMs'] == 5000 for rank in grip['levels'])
    assert grip['periodUs'] == 1000000 and grip['manaDrainBasisPoints'] == 500 and grip['fogRadius'] == 350 and grip['watchdogMaximumTicks'] == 6
    assert grip['removedBuffs'] == ['B02F', 'BUsp', 'Bust'] and grip['channelBooleanKey'] == 4344
    assert grip['targetBuff']['id'] == 'B04B' and grip['targetBuff']['model'] == r'abilities\spells\undead\possession\possessiontarget.mdx' and grip['targetBuff']['attachment'] == 'overhead'
    upgraded = grip['scepter']
    assert upgraded['ability'] == 'A1D9' and upgraded['upgradeAbility'] == 'A1D0' and upgraded['replacementFields']['DataC1'] == 'A02Q,A1D9' and upgraded['heroItemAlias'] == 'KD0'
    assert [rank['damagePerSecondHundredths'] for rank in upgraded['levels']] == [15500, 21500, 27000] and all(rank['durationMs'] == 7000 for rank in upgraded['levels'])
    assert upgraded['manaDrainBasisPoints'] == 1000 and upgraded['watchdogMaximumTicks'] == 8 and len(upgraded['itemIds']) > 50
    assert 'EVENT_PLAYER_UNIT_ATTACKED' in combat.function('EC4') and 'GetUnitAbilityLevel(P7I,1093678169)' in combat.function('EC4')
    report['cases'].append('ed4-ec4-native-amls-channel-frozen350fog-five-ten-percent-maxmana-live-scepter-and-retaliatory-native-nightmare')
    for definition in abilities.values():
        assert definition['pendingNativeChecks'] and definition['nativeRuntimeObserved'] is False
    report.update({'passed': True, 'sourceFunctions': combat.functions, 'resources': data['resources'], 'hero': hero})
    (out / 'data.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
