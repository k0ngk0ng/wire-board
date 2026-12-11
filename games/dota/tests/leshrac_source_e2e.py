import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/leshrac'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated Leshrac inferno delay and deformation,40physical Edict events, independent Lightning Storm slow chain and Absk Nova toggle', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from leshrac_data import build_leshrac
    combat = CombatData(AssetStore(root))
    data = build_leshrac(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'leshrac', 'id': 'Ekee', 'abilities': ['A06W', 'A20T', 'A06V', 'A21F'], 'tavern': 'n0LH', 'button': [0, 1]}
    hero = build_hero(combat, data['heroSpec'])
    assert hero['properNames'] == ['Leshrac the Malicious'] and hero['model'] == r'units\nightelf\herokeeperofthegroveghost\herokeeperofthegroveghost.mdx' and hero['modelScale'] == '1'
    assert hero['range'] == 600 and hero['moveSpeed'] == 315 and hero['castPointMs'] == 700 and hero['castBackswingMs'] == 800 and hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 400
    assert hero['attackMin'] == 45 and hero['attackMax'] == 49 and hero['primary'] == 'INT' and hero['attributeGainHundredths'] == {'STR': 150, 'AGI': 170, 'INT': 300}
    assert hero['attackProjectileSpeed'] == 900 and hero['projectile'] == r'abilities\weapons\keepergrovemissile\keepergrovemissile.mdx' and hero['unitTypes'] == ['undead']
    assert data['appearance']['rawHeroAbilityOrder'] == ['Aamk', 'A20T', 'A06W', 'A06V', 'A21F'] and data['appearance']['sequences']['spell']['durationMs'] == 1500
    assert data['sourceObjects']['unitOverrides']['present'] is False and data['sourceObjects']['abilityOverrides']['bytes'] == 1031633
    skills = data['abilities']
    split = skills['A06W']
    assert split['nativeFields']['code'] == 'AUin' and split['target'] == 'point' and split['targetTypes'] == ['enemies', 'ground', 'neutral', 'organic']
    assert [rank['damageHundredths'] for rank in split['levels']] == [12000, 18000, 24000, 30000] and [rank['aoe'] for rank in split['levels']] == [150, 175, 200, 225]
    assert [rank['mana'] for rank in split['levels']] == [100, 125, 140, 160] and all(rank['castRange'] == 750 and rank['cooldownMs'] == 9000 and rank['stunMs'] == 2000 for rank in split['levels'])
    assert split['impactDelayUs'] == 350000 and split['proxy']['id'] == 'e00T' and split['proxy']['timedLifeMs'] == 2000 and not split['proxy']['weaponMaskFieldPresent']
    assert split['groundEffectDurationMs'] == 2000 and split['effect']['model'] == r'abilities\spells\orc\earthquake\earthquaketarget.mdx' and split['effect']['nativeSequences']['death']['durationMs'] == 967 and split['stunBuff']['id'] == 'BPSE'
    assert split['ripple'] == {'durationMs': 300, 'limitNegative': False, 'startRadius': 0, 'radius': 300, 'depth': 100, 'wavePeriodUs': 400000, 'waveWidth': 20, 'spaceWaveMillionths': 30000000, 'timeWaveMillionths': 1500000, 'radiusRatioMillionths': 0, 'nativeCount': 1, 'nativeRuntimeObserved': False}
    assert data['modelSoundEvents'][split['effect']['model']] == ['AEQK']
    report['cases'].append('original-auin350ms-delayed120through300-ground-organic-stun-two-second-quake-and300ms-original-library-ripple')
    edict = skills['A20T']
    assert edict['nativeFields']['code'] == 'AEfk' and edict['target'] == 'none' and all(rank['castTimeMs'] == 500 and rank['cooldownMs'] == 22000 for rank in edict['levels'])
    assert [rank['mana'] for rank in edict['levels']] == [95, 120, 135, 155] and [rank['damageHundredths'] for rank in edict['levels']] == [900, 1800, 2700, 3600]
    assert edict['periodUs'] == 250000 and edict['maximumPulses'] == 40 and edict['cleanupEvaluation'] == 41 and not edict['immediateEvaluate'] and edict['capturesRank'] and edict['scriptRadius'] == 500 and edict['structureDamageBasisPoints'] == 14000
    assert edict['requiredMarkerLevel'] == 0 and edict['invulnerabilityBooleanKey'] == 509 and edict['invulnerabilityAbility'] == 'Avul' and not edict['requiresVisibility']
    assert edict['nativeDamageProfile'] == {'p6iMode': 2, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True} and edict['normalizedDamageOptions']['attackType'] == 'hero'
    assert edict['proxy']['id'] == 'e00E' and edict['proxyLifetimeMs'] == 20000 and edict['scriptProxyLifetimeMs'] is None and not edict['proxyRemovedOnCleanup'] and edict['keepsRunningAfterCasterDeath']
    assert edict['proxy']['globalEntryProfile']['unitTypes'] == ['e00E', 'e022'] and edict['proxy']['globalEntryProfile']['actions'] == [{'kind': 'hidden', 'value': True}, {'kind': 'pathing', 'value': False}, {'kind': 'invulnerable', 'value': True}, {'kind': 'timedLife', 'durationMs': 20000, 'buff': 'BTLF'}]
    assert edict['emptyRandom'] == {'distanceMinFixed': 175 * 256, 'distanceMaxFixed': 400 * 256, 'angleMinMillionths': 0, 'angleMaxMillionths': 6000000, 'angleUnit': 'radians'}
    assert edict['effect']['model'] == r'abilities\weapons\steamtank\steamtankimpact.mdx' and edict['effect']['modelDurationMs'] == 1600 and edict['castEffect']['model'] == r'abilities\weapons\rocketmissile\rocketmissile.mdx' and edict['castEffect']['attachment'] == 'hand right' and edict['castEffect']['nativeSequences']['death']['durationMs'] == 6267
    assert edict['evaluationCounterProfile']['initial'] == 0 and edict['evaluationCounterProfile']['incrementBeforeCondition'] and edict['evaluationCounterProfile']['staticVerified'] and not edict['evaluationCounterProfile']['observed']
    report['cases'].append('original-fan-of-knives-wrapper40quarter-second-captured-rank-physical-hero-edict-structure140percent-empty0through6radians-and-source-global-af2-ag2-hidden20second-e00e')
    storm = skills['A06V']
    assert storm['nativeFields']['code'] == 'AOcl' and storm['target'] == 'unit' and storm['targetTypes'] == ['air', 'ground', 'enemy', 'neutral', 'organic']
    assert [rank['damageHundredths'] for rank in storm['levels']] == [8000, 14000, 20000, 26000] and [rank['maximumDamageTargets'] for rank in storm['levels']] == [4, 5, 6, 7]
    assert [rank['maximumSlowEvents'] for rank in storm['levels']] == [5, 6, 7, 8] and all(rank['castRange'] == 800 and rank['aoe'] == 650 and rank['cooldownMs'] == 4000 for rank in storm['levels'])
    assert [rank['mana'] for rank in storm['levels']] == [90, 100, 110, 120] and storm['nativeSpeed'] == 1500 and not storm['nativeDamageLossFieldPresent'] and storm['retainedDamageBasisPoints'] == 10000
    assert storm['slowPeriodUs'] == 250000 and storm['slowSearchRadius'] == 675 and storm['readsCurrentRankForSlow'] and storm['slowBeforeTerminationCheck'] and storm['requiredMarkerLevel'] == 0 and storm['slowRequiresVisibility'] and len(storm['allowedAncientTypes']) == 8
    assert storm['impactEffect']['model'] == r'abilities\spells\other\monsoon\monsoonbolttarget.mdx' and storm['impactEffect']['modelDurationMs'] == 4000 and not storm['nativeFunctions']['LightningEffect'] and not storm['nativeFunctions']['Missileart']
    slow = storm['slow']
    assert slow['ability'] == 'A2WZ' and slow['nativeFields']['code'] == 'Aasl' and slow['moveSlowBasisPoints'] == 7500 and slow['durationUs'] == 750000 and slow['failedRemovalRetryUs'] == 1000000 and slow['buff']['id'] == 'B0H6' and 'model' not in slow['buff']
    assert slow['independentRemovalTimers'] and not slow['latestApplicationProtectsEarlierTimer'] and slow['retryLoadsBuffIdFromAbilityKey']
    report['cases'].append('original-native4through7damage-path-independent250ms5through8slow-path675closest-cf1-and750ms-nonrefreshing-self-aura-removal-retries')
    nova = skills['A21F']
    assert nova['nativeFields']['code'] == 'Absk' and nova['target'] == 'none' and [rank['mana'] for rank in nova['levels']] == [70, 90, 110] and all(rank['cooldownMs'] == 1000 for rank in nova['levels'])
    assert [rank['damageHundredths'] for rank in nova['levels']] == [10000, 13000, 16000] and [rank['upkeepHundredths'] for rank in nova['levels']] == [2000, 4000, 6000]
    assert nova['periodUs'] == 1000000 and nova['scriptRadius'] == 475 and nova['immediateEvaluate'] and nova['availabilityIntegerKey'] == 704 and nova['availabilityStopValue'] == -1
    assert nova['eventConstants'] == {'playerUnitSpellEffect': 274, 'unitSpellEffect': 291} and nova['simulationProfile']['initialContextObserved'] is False
    assert nova['off']['ability'] == 'A21H' and nova['off']['nativeFields']['levels'] == '1' and nova['off']['mana'] == 0 and nova['off']['cooldownMs'] == 1000 and nova['off']['icon'] == r'replaceabletextures\commandbuttons\btncancel.blp'
    assert nova['off']['name'] == 'Deactivate Pulse Nova' and nova['off']['description'] == 'Deactivate Pulse Nova to stop draining mana.' and nova['legacyOffAbility'] == 'A27H' and nova['independentToggleCooldowns']
    assert nova['effect']['model'] == r'abilities\spells\other\doom\doomdeath.mdx' and nova['effect']['modelDurationMs'] == 4534 and nova['zeroRankFallbackDamageHundredths'] == 22000 and data['modelSoundEvents'][nova['effect']['model']] == ['AFDE']
    scepter = nova['scepter']
    assert scepter['ability'] == 'A21G' and scepter['upgradeAbility'] == 'A0U7' and scepter['replacementFields']['alias'] == 'A0U6' and scepter['heroItemAlias'] == 'JG0' and scepter['itemIds']
    assert all(scepter['replacementFields'][key + '1'] == 'A21F,A21G' for key in ['DataC', 'DataD', 'DataE', 'DataF']) and [rank['damageHundredths'] for rank in scepter['levels']] == [16000, 19000, 22000]
    assert all(ident not in skills for ident in ['A035', 'A06X', 'A0AQ'])
    report['cases'].append('original-absk-nova475-current-rank-normal-or-scepter-mana-gate-distinct-event-contexts-and-independent-free-off-instance')
    for ability in skills.values():
        assert ability['pendingNativeChecks'] and ability['nativeRuntimeObserved'] is False
    report.update({'passed': True, 'sourceFunctions': combat.functions, 'resources': data['resources'], 'hero': hero})
    (out / 'data.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
