import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/juggernaut'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Yurnero native objects, original Fury/Healing Ward/Omnislash JASS and static AOcr table', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from juggernaut_data import build_juggernaut
    combat = CombatData(AssetStore(root))
    data = build_juggernaut(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'juggernaut', 'id': 'Nbbc', 'abilities': ['A05G', 'A047', 'A00K', 'A0M1'], 'tavern': 'n01N', 'button': [2, 0]}
    assert data['appearance']['properNames'] == ['Yurnero'] and data['appearance']['rawHeroAbilityOrder'] == ['Aamk', 'A047', 'A05G', 'A00K', 'A0M1']
    assert data['appearance']['sequences'][4]['name'] == 'Stand - 4'
    hero = build_hero(combat, data['heroSpec'])
    assert hero['model'] == r'units\demon\herochaosblademaster\herochaosblademaster.mdx' and hero['modelScale'] == '1' and hero['moveSpeed'] == 305 and hero['range'] == 128
    assert hero['baseAttackTimeMs'] == 1400 and hero['baseAttackPointMs'] == 330 and hero['primary'] == 'AGI'
    assert data['sourceObjects']['unitOverrides'] == {'member': 'war3map.w3u', 'present': False} and data['sourceObjects']['abilityOverrides']['bytes'] == 1031633
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in data['heroSpec']['abilities']] == ['none', 'point', 'passive', 'unit']
    fury = skills['A05G']
    assert fury['nativeFields']['code'] == 'AOww' and [rank['mana'] for rank in fury['levels']] == [120, 110, 100, 90]
    assert [rank['cooldownMs'] for rank in fury['levels']] == [30000, 26000, 22000, 18000]
    assert [rank['damagePerPulseHundredths'] for rank in fury['levels']] == [2000, 2500, 3000, 3500] and all(rank['nativeDamage'] == 0 and rank['durationMs'] == 5000 and rank['aoe'] == 250 and rank['castTimeMs'] == 10 for rank in fury['levels'])
    assert fury['periodMs'] == 250 and fury['scriptRadius'] == 275 and fury['cleanupEvaluation'] == 20 and fury['immediateEvaluate'] and fury['readsCurrentRank']
    assert fury['damageBaseHundredthsPerSecond'] == 6000 and fury['damagePerRankHundredthsPerSecond'] == 2000
    assert fury['magicImmunity'] == {'key': 4252, 'durationMs': 5000, 'activeValue': 1, 'inactiveValue': 2, 'independentDeathTimer': True}
    assert fury['bodySequence']['name'] == 'Attack Walk Stand Spin' and fury['bodySequence']['durationMs'] == 266
    assert fury['evaluationCounterProfile'] == {'initial': 0, 'incrementBeforeCondition': True, 'incrementOnExplicitEvaluation': False, 'observed': False, 'staticVerified': True, 'initializationPending': False, 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'counterOffset': 88, 'evidenceIds': ['ev_d3a8dcb33e6aedc3e129efc1eb6ed094dd4eb9577c73c6349bb5992e423f1ad9', 'ev_08522d8a30b7e3b2d3811e65b4bddeba894bcbececea569b2c335c6c017fff60', 'ev_e785d193e19c6e93052d187df08abfe6fbaaa2aa4cb273dc3f9428589540816d', 'ev_57e952a8f1792753ee6dcb2041ecb0cf5225e24e570443b959de51c49c93ed06']}
    assert fury['simulationProfile']['damageEvaluations'] == 20 and fury['simulationProfile']['scriptEndMs'] == 5000 and not fury['simulationProfile']['nativeObserved']
    assert fury['excludedMarker'] == 'A04R' and len(fury['allowedAncientTypes']) == 8
    report['cases'].append('original-zero-native-aoww-vq3-immediate-vp3-current-rank275-radius-quarter-second-script-and-independent4252-immunity')
    healing = skills['A047']
    assert healing['nativeFields']['code'] == 'Ahwd' and [rank['unitId'] for rank in healing['levels']] == ['o00C', 'o01G', 'o01H', 'o01I']
    assert [rank['mana'] for rank in healing['levels']] == [120, 125, 130, 135] and all(rank['cooldownMs'] == 60000 and rank['durationMs'] == 25000 and rank['castRange'] == 350 for rank in healing['levels'])
    assert healing['aura']['ability'] == 'A058' and healing['aura']['nativeFields']['code'] == 'Aoar' and healing['aura']['radius'] == 500 and healing['aura']['percentage']
    assert healing['aura']['percentBasisPoints'] == [200, 300, 400, 500] and healing['aura']['buff']['id'] == 'Boar' and healing['aura']['buff']['model'] == r'abilities\spells\other\anrm\anrmtarget.mdx'
    assert healing['summonHandler']['function'] == 'WI3' and healing['summonHandler']['readsCasterAbility'] == 'A047' and healing['summonHandler']['setsWardAbility'] == 'A058' and healing['summonHandler']['currentAtSummon']
    units = data['summonedUnits']
    assert set(units) == {'o00C', 'o01G', 'o01H', 'o01I'}
    for unit in units.values():
        assert unit['hp'] == 5 and unit['moveSpeed'] == 450 and unit['collision'] == 16 and unit['range'] == 0 and unit['attackMax'] == 0 and unit['deathMs'] == 940
        assert unit['nativeAbilityIds'] == ['A04R', 'A058'] and 'ACmi' not in unit['nativeAbilityIds'] and unit['targetTypes'] == ['ward'] and unit['sight'] == {'day': 600, 'night': 600}
        assert unit['model'] == r'units\orc\healingward\healingward.mdx'
    sound = data['explicitSounds']['juggernautHealingWard']
    assert sound['paths'] == [r'abilities\spells\other\anrl\fountainoflifeloop1.wav'] and sound['source']['label'] == 'FountainOfLifeLoop' and sound['source']['recipientAnchored']
    report['cases'].append('native-ahwd-four-real-hp5-speed450-nonimmune-wards-wi3-current-a058-rank-percent-max-life-aura-and-original-recipient-art-sound')
    dance = skills['A00K']
    assert dance['nativeFields']['code'] == 'AOcr' and dance['kind'] == 'passive'
    assert [rank['chanceBasisPoints'] for rank in dance['levels']] == [2000, 2500, 3000, 3500] and all(rank['criticalBasisPoints'] == 20000 for rank in dance['levels'])
    assert [rank['coefficientBasisPoints'] for rank in dance['levels']] == [547, 819, 1126, 1461]
    profile = dance['nativeCritical']
    assert profile['drawScale'] == 8388608 and profile['channel'] == 3 and profile['comparison'] == 'less-than-or-equal' and profile['counterInitial'] == 1 and profile['counterResetOnSuccess'] == 1 and profile['staticVerified']
    assert profile['engineSha256'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c' and not profile['nativeObserved']
    report['cases'].append('native-aocr-blade-dance20-25-30-35-double-damage-and-original-static-547-819-1126-1461-coefficients')
    omni = skills['A0M1']
    assert omni['nativeFields']['code'] == 'AHtb' and [rank['slashes'] for rank in omni['levels']] == [3, 6, 9]
    assert [rank['mana'] for rank in omni['levels']] == [200, 275, 350] and [rank['cooldownMs'] for rank in omni['levels']] == [130000, 120000, 110000]
    assert all(rank['castRange'] == 350 and rank['nativeDamage'] == 0 and rank['durationMs'] == 10 for rank in omni['levels'])
    assert omni['firstJumpDelayMs'] == 0 and omni['periodMs'] == 400 and omni['initialCounter'] == 2 and omni['searchRadius'] == 450 and omni['jumpDistance'] == 50
    assert omni['damageRangeHundredths'] == [20000, 22500] and omni['nonPlayerDamageHundredths'] == 9999900 and omni['excludedUnitType'] == 'n0F5'
    assert omni['nativeDamageProfile']['p6iMode'] == 2 and omni['nativeDamageProfile']['damageType'] == 'DAMAGE_TYPE_NORMAL' and omni['scriptHasNoSpellBlockGuard']
    assert omni['disabledAbility'] == 'A05G' and omni['opacityByte'] == 125 and omni['nativeIntegerKey'] == 4253 and omni['rawPositionIntegerKey'] == 4256
    assert omni['castStartPose'] == {'delayMs': 10, 'animationIndex': 4, 'sequenceName': 'Stand - 4'}
    assert omni['weaponEffect']['model'] == r'abilities\weapons\phoenixmissile\phoenix_missile_mini.mdx' and omni['weaponEffect']['attachment'] == 'weapon'
    assert omni['jumpEffect']['model'] == r'abilities\spells\nightelf\blink\blinkcaster.mdx' and omni['jumpEffect']['attachment'] == 'chest'
    proxy = omni['proxy']
    assert proxy['id'] == 'o00D' and proxy['model'] is None and proxy['declaredModel'] == '_' and proxy['hp'] == 200 and proxy['sight'] == {'day': 200, 'night': 200} and proxy['movementType'] == 'fly'
    assert proxy['nativeAbilityIds'] == ['A04R', 'Aloc']
    upgraded = omni['scepter']
    assert upgraded['ability'] == 'A1AX' and upgraded['upgradeAbility'] == 'A1BB' and upgraded['replacementFields']['DataC1'] == 'A0M1,A1AX' and upgraded['heroItemAlias'] == 'K10'
    assert [rank['slashes'] for rank in upgraded['levels']] == [6, 9, 12] and all(rank['cooldownMs'] == 70000 for rank in upgraded['levels'])
    report['cases'].append('vl3-vv3-vx3-vh3-original-physical-slashes-450-visible-selection-owner-dependent-kill-raw-position-opacity-proxy-and70second-scepter')
    for ability in skills.values():
        assert ability['pendingNativeChecks'] and ability['nativeRuntimeObserved'] is False
    report.update({'passed': True, 'sourceFunctions': combat.functions, 'resources': data['resources'], 'hero': hero})
    (out / 'data.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
