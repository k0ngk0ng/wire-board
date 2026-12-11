import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/shadow-fiend'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated Shadow Fiend auxiliary Shadowrazes, delayed exact-source Necromastery, negative Devotion Aura and original Requiem native projectiles', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from shadow_fiend_data import build_shadow_fiend
    combat = CombatData(AssetStore(root))
    data = build_shadow_fiend(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    auxiliary = [{'command': 5, 'abilityId': 'A0FH', 'rankSlot': 0, 'cooldownSlot': 5}, {'command': 6, 'abilityId': 'A0F0', 'rankSlot': 0, 'cooldownSlot': 6}]
    assert data['heroSpec'] == {'key': 'shadowFiend', 'id': 'Nfir', 'abilities': ['A0EY', 'A0BR', 'A0FU', 'A29J'], 'tavern': 'n005', 'button': [2, 1], 'auxiliaryAbilities': auxiliary}
    hero = build_hero(combat, data['heroSpec'])
    assert hero['auxiliaryAbilities'] == auxiliary and hero['properNames'].count('Nevermore') == 10 and hero['properNames'][-1] == 'YaphetS'
    assert hero['model'] == r'units\creeps\heroflamelord\heroflamelord.mdx' and hero['modelScale'] == '1.15' and hero['range'] == 500 and hero['moveSpeed'] == 305
    assert hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 500 and hero['castPointMs'] == 670 and hero['castBackswingMs'] == 400 and hero['primary'] == 'AGI'
    assert hero['attributeGainHundredths'] == {'STR': 200, 'AGI': 290, 'INT': 200} and hero['attackMin'] == 35 and hero['attackMax'] == 41 and hero['projectile'] == r'war3mapimported\blackdragonmissile.mdx' and hero['attackProjectileSpeed'] == 1200
    assert data['appearance']['rawHeroAbilityOrder'] == ['A0FU', 'A0BR', 'A29J', 'A0EY', 'A0NR'] and data['appearance']['attributeAbility']['id'] == 'A0NR' and data['appearance']['sequences']['spell']['durationMs'] == 1167
    assert data['sourceObjects']['unitOverrides']['present'] is False and data['sourceObjects']['abilityOverrides']['bytes'] == 1031633
    skills = data['abilities']
    for ident, distance, button, hotkey, code in [('A0EY', 200, [0, 2], 'Z', 'Aroa'), ('A0FH', 450, [1, 2], 'X', 'ANht'), ('A0F0', 700, [2, 2], 'C', 'ANbr')]:
        raze = skills[ident]
        assert raze['target'] == 'none' and raze['nativeFields']['code'] == code and raze['distance'] == distance and raze['button'] == button and raze['hotkey'] == hotkey
        assert raze['scriptRadius'] == 275 and raze['excludedMarker'] == 'A04R' and raze['excludedMarkerLevel'] == 1 and not raze['scriptRequiresAlive'] and not raze['scriptRequiresVisibility']
        assert [rank['damageHundredths'] for rank in raze['levels']] == [10000, 17500, 25000, 32500] and all(rank['mana'] == 75 and rank['cooldownMs'] == 10000 for rank in raze['levels'])
        assert raze['nativeDamageProfile'] == {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_DEATH', 'attack': True, 'ranged': False}
        assert raze['proxy']['id'] == 'e006' and raze['proxy']['timedLifeMs'] == 2000 and raze['proxy']['modelScale'] == '1.5' and raze['effect']['model'] == r'abilities\spells\undead\animatedead\animatedeadtarget.mdx'
    assert 'A0EZ' not in skills
    report['cases'].append('three-original-raze-wrapper-ids-independent-auxiliary-commands200-450-700-facing275-radius-exact-marker-and-four-native-death-damages')
    necromastery = skills['A0BR']
    assert necromastery['kind'] == 'passive' and necromastery['target'] == 'passive' and necromastery['button'] == [1, 1] and necromastery['effectAbility'] == 'A0CQ'
    assert [rank['maximumSouls'] for rank in necromastery['levels']] == [15, 22, 29, 36] and necromastery['statsDisplayCaps'] == [12, 20, 28, 36]
    assert necromastery['initialNativeLevel'] == 1 and necromastery['initialSavedLevel'] == 0 and necromastery['savedLevelKey'] == 710 and necromastery['heroSouls'] == 12 and necromastery['unitSouls'] == 1
    assert necromastery['damageBonusesHundredths'] == list(range(0, 7201, 200)) and necromastery['nativeEffectFields']['code'] == 'ANeg' and necromastery['nativeEffectFields']['levels'] == '37'
    assert necromastery['ownerCreditProxyType'] == 'e00C' and necromastery['directVictimIllusionExcluded'] and not necromastery['proxyVictimIllusionExcluded'] and not necromastery['requiresEnemyKill']
    travel = necromastery['travel']
    assert travel['periodUs'] == 30000 and travel['speed'] == 500 and travel['proxy']['id'] == 'h0CR' and travel['proxy']['defaultFlyHeightFixed'] == 65 * 256 and travel['proxy']['modelScale'] == '1.25'
    assert travel['proxy']['model'] == r'abilities\weapons\avengermissile\avengermissile.mdx' and travel['proxyOwnedByVictim'] and not travel['disjointable'] and travel['movesBeforeArrivalCheck'] and travel['readsCurrentRankAtArrival']
    assert travel['effect']['nativeSequences']['stand']['durationMs'] == 1600 and travel['effect']['nativeSequences']['death']['durationMs'] == 2333 and necromastery['deathRetention'] == 'floor-native-level-half-plus-one'
    report['cases'].append('original37-level-necromastery-plus2damage-caps15-22-29-36-delayed30ms500speed-arrival-hero12-and-exact-e00c-owner-credit-with-asymmetric-illusion-filter')
    presence = skills['A0FU']
    assert presence['nativeFields']['code'] == 'AHad' and presence['kind'] == 'passive' and presence['button'] == [2, 1] and all(rank['aoe'] == 900 and rank['heroLingerMs'] == 2000 and rank['unitLingerMs'] == 4000 for rank in presence['levels'])
    assert [rank['armorHundredths'] for rank in presence['levels']] == [-300, -400, -500, -600] and presence['targetTypes'] == ['air', 'enemies', 'ground', 'invulnerable', 'vulnerable']
    assert presence['effect']['model'] == r'abilities\spells\undead\regenerationaura\obsidianregenaura.mdx' and presence['buff']['id'] == 'B03R' and presence['buff']['nativeSequences']['death']['durationMs'] == 334
    report['cases'].append('original-negative-devotion900-aura-armor3through6-native2or4second-duration-fields-and-separate-caster-recipient-models')
    requiem = skills['A29J']
    assert requiem['nativeFields']['code'] == 'AIha' and requiem['target'] == 'none' and requiem['animation'] == 'spell,slam' and all(rank['castTimeMs'] == 1000 for rank in requiem['levels'])
    assert [rank['mana'] for rank in requiem['levels']] == [150, 175, 200] and [rank['cooldownMs'] for rank in requiem['levels']] == [120000, 110000, 100000]
    assert requiem['lineCounterDivisor'] == 2 and requiem['integerAngleNumeratorDegrees'] == 360 and requiem['aimDistance'] == 50 and requiem['projectileAbility'] == 'A0HG' and not requiem['deathAppliesCripple'] and not requiem['scepterAvailable']
    projectile = requiem['projectile']
    assert projectile['nativeFields']['code'] == 'AUcs' and projectile['speed'] == 700 and projectile['distance'] == 900 and projectile['maximumDamageHundredths'] == 9999900 and projectile['targetTypes'] == ['air', 'enemies', 'ground', 'organic']
    assert [rank['damageHundredths'] for rank in projectile['levels']] == [8000, 12000, 16000] and [rank['initialRadius'] for rank in projectile['levels']] == [75, 100, 125] and [rank['finalRadius'] for rank in projectile['levels']] == [400, 425, 450]
    assert projectile['effect']['model'] == r'objects\spawnmodels\undead\undeaddissipate\undeaddissipate.mdx' and projectile['effect']['modelDurationMs'] == 3333 and requiem['proxy']['id'] == 'e00C'
    cripple = requiem['cripple']
    assert cripple['ability'] == 'A0HH' and cripple['groupRadii'] == [700, 400, 200] and cripple['moveSlowBasisPoints'] == 2500 and cripple['damageReductionBasisPoints'] == 5000 and cripple['durationMs'] == 5000
    assert cripple['proxyOwnedByVictim'] and cripple['excludedUnitType'] == 'o003' and cripple['excludedMarkerLevel'] == 1 and cripple['requiresAlive'] and cripple['requiresVisibility'] and cripple['buff']['id'] == 'B04Q'
    assert cripple['buff']['model'] == r'abilities\spells\undead\possession\possessiontarget.mdx' and cripple['buff']['attachment'] == 'overhead' and cripple['targetTypes'] == ['air', 'enemies', 'friend', 'ground']
    assert requiem['soundKey'] == 'shadowFiendRequiem' and data['explicitSounds']['shadowFiendRequiem']['source']['label'] == 'UndeadDissipate' and data['explicitSounds']['shadowFiendRequiem']['paths'] == [r'sound\units\undead\dissipate\undeaddissipate2.wav']
    assert cripple['soundKey'] == 'shadowFiendCripple' and data['explicitSounds']['shadowFiendCripple']['source']['label'] == 'BanishLoop' and data['explicitSounds']['shadowFiendCripple']['paths'] == [r'abilities\spells\human\banish\banishloop1.wav']
    report['cases'].append('original-requiem-aiha1670ms-total-integer-half-counter-angle-native-expanding900swarm-and-three-identical-cripple-casts-without-death-debuff-or-scepter')
    for ability in skills.values():
        assert ability['pendingNativeChecks'] and ability['nativeRuntimeObserved'] is False
    report.update({'passed': True, 'sourceFunctions': combat.functions, 'resources': data['resources'], 'hero': hero})
    (out / 'data.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
