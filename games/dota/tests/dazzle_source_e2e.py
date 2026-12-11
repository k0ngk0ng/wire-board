import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/dazzle'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Dazzle objects and Poison Touch/Grave/Wave/Weave original JASS', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from dazzle_data import build_dazzle
    combat = CombatData(AssetStore(root))
    data = build_dazzle(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'dazzle', 'id': 'N01W', 'abilities': ['A2X6', 'A10L', 'A0OR', 'A10Q'], 'tavern': 'n0LH', 'button': [1, 0]}
    assert data['appearance']['properNames'] == ['Dazzle'] and data['appearance']['rawHeroAbilityOrder'] == ['A10L', 'A0OR', 'A10Q', 'Aamk', 'A2X6']
    assert data['appearance']['vertexColor'] == [190, 255, 255]
    hero = build_hero(combat, data['heroSpec'])
    assert hero['model'] == r'units\creeps\darktrollshadowpriest\darktrollshadowpriest.mdx' and hero['modelScale'] == '1.2' and hero['range'] == 550 and hero['moveSpeed'] == 305
    assert hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 300 and hero['primary'] == 'INT'
    assert hero['projectile'] == r'abilities\weapons\wingedserpentmissile\wingedserpentmissile.mdx' and hero['attackProjectileSpeed'] == 1200
    assert data['sourceObjects']['unitOverrides'] == {'member': 'war3map.w3u', 'present': False} and data['sourceObjects']['abilityOverrides']['bytes'] == 1031633
    skills = data['abilities']
    assert [skills[ident]['animation'] for ident in data['heroSpec']['abilities']] == ['spell,throw', 'spell,channel', 'spell,channel', 'spell']
    poison = skills['A2X6']
    assert poison['nativeFields']['code'] == 'ANcl' and [rank['mana'] for rank in poison['levels']] == [100, 115, 130, 145]
    assert [rank['cooldownMs'] for rank in poison['levels']] == [15000, 13000, 11000, 9000] and all(rank['castRange'] == 600 for rank in poison['levels'])
    assert [rank['damagePerTickHundredths'] for rank in poison['levels']] == [1400, 2000, 2600, 3200]
    assert poison['periodMs'] == 1000 and poison['damageAfterExecution'] == 2 and poison['cleanupExecution'] == 8 and poison['initialSlowRank'] == 1 and poison['readsCurrentRank'] and not poison['immediateExecution']
    assert poison['slowSchedule'] == [[1, 1], [1, 2], [2, 3], [2, 0]] and poison['stun']['ability'] == 'A0X6' and poison['stun']['durationMs'] == 1000
    assert poison['slow']['ability'] == 'A0NJ' and poison['slow']['nativeFields']['code'] == 'Aslo' and [rank['moveSlowBasisPoints'] for rank in poison['slow']['levels']] == [3300, 6600, 10000]
    assert all(rank['attackSlowBasisPoints'] == 0 and rank['durationMs'] == 1000 for rank in poison['slow']['levels'])
    assert poison['slow']['buff']['id'] == 'B07E' and poison['hidden']['ability'] == 'A0OW' and poison['hidden']['buff']['id'] == 'B07I'
    projectile = poison['projectile']
    assert projectile['unit']['id'] == 'h0EQ' and projectile['unit']['model'] == r'abilities\weapons\gargoylemissile\gargoylemissile.mdx' and projectile['unit']['defaultFlyHeightFixed'] == 65 * 256
    assert projectile['speed'] == 1300 and projectile['periodUs'] == 30000 and projectile['stepFixed'] == 39 * 256 and projectile['moveBeforeArrivalCheck'] and projectile['arrivalWithinOneStep'] and projectile['disjointKey'] == 4422
    assert poison['damageProxy']['id'] == 'e00E' and poison['nativeDamageProfile'] == {'p6iMode': 2, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}
    assert poison['simulationProfile']['damageExecutions'] == [3, 4, 5, 6, 7, 8] and poison['executionCounterProfile']['initial'] == 0 and poison['executionCounterProfile']['incrementBeforeAction'] and not poison['executionCounterProfile']['observed']
    assert poison['executionCounterProfile']['staticVerified'] and not poison['executionCounterProfile']['phasePending'] and poison['executionCounterProfile']['counterOffset'] == 92
    assert poison['executionCounterProfile']['engineSha256'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c' and poison['executionCounterProfile']['evidenceIds'] == ['ev_138590a1b647a3549629d12aabeb82e312619d390c8016c2c94b08b68f052de1', 'ev_4bf245ced26387be610c85c19deb1c935bc246f82e76b12cb5e06034709db964', 'ev_abafc4cfc5a97a794e6268aa042f30fa7488e08409fa38bd581d17a15dbdf4d9']
    report['cases'].append('original-poison-object9second-rank4-cooldown-nni1300homing30ms-current-rank-e00e-physical-six-executions-and-native-slow-stun-schedule')
    grave = skills['A10L']
    assert [rank['mana'] for rank in grave['levels']] == [140, 130, 120, 110] and [rank['cooldownMs'] for rank in grave['levels']] == [60000, 45000, 30000, 15000]
    assert [rank['castRange'] for rank in grave['levels']] == [550, 700, 850, 1000] and grave['durationMs'] == 5000
    assert grave['markerAbility'] == 'A21I' and grave['buff']['id'] == 'B07D' and grave['nativeIntegerKey'] == 2485 and grave['pendingDamageKey'] == 243 and grave['sameTimeKeys'] == [389, 390] and grave['minimumLifeHundredths'] == 100
    assert grave['effect']['model'] == r'war3mapimported\darkhands.mdx' and grave['effect']['attachment'] == 'overhead' and grave['effect']['nativeSequences']['birth']['durationMs'] == 1034
    text = grave['countdown']
    assert text['periodMs'] == 500 and text['firstTimerMs'] == 0 and text['cleanupAfterEvaluation'] == 11 and text['colorRgba'] == [160, 0, 255, 255]
    assert text['height'] == 64 and text['fontSizeBasisPoints'] == 330 and text['lifetimeMs'] == 650 and text['fadeMs'] == 150 and text['velocityHundredThousandths'] == 3550 and text['alliesAndObserversOnly']
    assert text['fontSizeMillionths'] == 33000 and text['velocityMillionths'] == [0, 35500]
    assert grave['lifeFlow']['preservesFullDamageEvent'] and grave['lifeFlow']['stage'] == 'before-life-subtraction' and grave['lifeFlow']['deferredMinimumLifeHundredths'] == 100 and not grave['lifeFlow']['nativeObserved']
    assert grave['lifeFlow']['prePaddingLifeCap'] == 'maximum-life' and grave['lifeFlow']['prePaddingLifeCapStaticVerified'] and grave['lifeFlow']['zeroTimer'] == 'next50ms-frame' and not grave['lifeFlow']['zeroTimerNativeOrderObserved']
    assert grave['lifeFlow']['prePaddingLifeCapEvidence'] == 'ev_60990e2eda3b4301505a9d149b0476a5c1f2bd2a4dee03b60ec2dba87956781f'
    report['cases'].append('original-grave-five-second-a21i2485-gf5-prepadding243pending389390same-time-full-event-ge5gb5-defer-and-independent-purple-countdown')
    wave = skills['A0OR']
    assert [rank['mana'] for rank in wave['levels']] == [80, 90, 100, 110] and [rank['cooldownMs'] for rank in wave['levels']] == [12000, 10000, 8000, 6000]
    assert all(rank['castRange'] == 900 for rank in wave['levels']) and [rank['healHundredths'] for rank in wave['levels']] == [8000, 10000, 12000, 14000]
    assert [rank['additionalTargets'] for rank in wave['levels']] == [3, 4, 5, 6] and wave['casterFirst'] and wave['allowsFullHpCandidates'] and wave['bounceRadius'] == 500 and wave['burstRadius'] == 210
    assert wave['selection'] == 'first-candidate-injured-hero-priority-absolute-current-life' and wave['nativeDamageProfile'] == poison['nativeDamageProfile']
    assert wave['healEffect']['model'] == r'abilities\spells\undead\replenishmana\replenishmanacaster.mdx' and wave['healEffectDurationMs'] == 2000
    assert wave['lightning']['type'] == 'SPLK' and wave['lightning']['scriptColorBasisPoints'] == [3000, 5000, 9000, 10000] and wave['lightning']['scriptDurationMs'] == 700
    report['cases'].append('original-wave-caster-plus3through6recipients-full-hp500absolute-life-priority-and-stacking210physical-bursts-original-splk-art')
    weave = skills['A10Q']
    assert all(rank['mana'] == 100 and rank['cooldownMs'] == 40000 and rank['castRange'] == 2000 and rank['aoe'] == 575 for rank in weave['levels'])
    assert [rank['armorRateHundredths'] for rank in weave['levels']] == [75, 100, 125] and weave['captureRadius'] == 600 and weave['durationMs'] == 24000 and weave['periodMs'] == 1000
    assert weave['excludedUnitType'] == 'H0ES' and weave['excludedMarker'] == 'A04R' and len(weave['allowedAncientTypes']) == 8 and weave['deadCleanupDelayMs'] == 5100
    for key, sign in [('positive', 1), ('negative', -1)]:
        armor = weave['armorAbilities'][key]
        assert armor['id'] == ('A0NW' if sign == 1 else 'A0NU') and armor['nativeFields']['code'] == 'AIde' and armor['values'] == [sign * rank for rank in range(1, 41)]
    counter = weave['evaluationCounterProfile']
    assert counter['initial'] == 0 and counter['incrementBeforeCondition'] and not counter['incrementOnExplicitEvaluation'] and counter['staticVerified'] and not counter['observed'] and not counter['initializationPending']
    assert counter['engineSha256'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c' and counter['counterOffset'] == 88 and len(counter['evidenceIds']) >= 4
    assert weave['attachments'] == ['chest', 'chest', 'right hand', 'left hand'] and weave['effectDurationMs'] == 3000 and weave['effect']['model'] == r'abilities\weapons\avengermissile\avengermissile.mdx'
    assert weave['proxy']['id'] == 'h007' and weave['proxy']['model'] == r'effects\unholystrikex2c.mdx' and weave['proxy']['modelScale'] == '3' and weave['proxy']['defaultFlyHeightFixed'] == 50 * 256 and weave['proxy']['sight'] == {'day': 800, 'night': 800} and weave['proxyDurationMs'] == 5000
    assert weave['proxyEffect']['model'] == weave['proxy']['model'] and weave['proxyEffect']['nativeSequences']['birth']['durationMs'] == 1500 and weave['proxyEffect']['nativeSequences']['death']['durationMs'] == 150
    scepter = weave['scepter']
    assert scepter['ability'] == 'A1DB' and scepter['upgradeAbility'] == 'A1D4' and scepter['replacementFields']['alias'] == 'A1DF' and scepter['replacementFields']['DataC1'] == 'A10Q,A1DB' and scepter['heroItemAlias'] == 'KF0'
    assert scepter['captureRadius'] == 800 and [rank['armorRateHundredths'] for rank in scepter['levels']] == [125, 150, 175] and all(rank['aoe'] == 775 for rank in scepter['levels'])
    report['cases'].append('original-weave-fixed600800hero-group-counter0-immediate-one-armor-integer40level-cap24second-cleanup-dead5100ms-and-original-scepter-proxy-attachments')
    for ability in skills.values():
        assert ability['pendingNativeChecks'] and ability['nativeRuntimeObserved'] is False
    report.update({'passed': True, 'sourceFunctions': combat.functions, 'resources': data['resources'], 'hero': hero})
    (out / 'data.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
