import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/warlock'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Warlock objects, Fatal Bonds life branches, Shadow Word/Upheaval timers and six original infernals', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from warlock_data import build_warlock
    combat = CombatData(AssetStore(root))
    data = build_warlock(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'warlock', 'id': 'E01C', 'abilities': ['A0J5', 'A0AS', 'A06P', 'S008'], 'tavern': 'n01D', 'button': [2, 2]}
    assert data['appearance']['properNames'] == ['Demnok Lannik'] and data['appearance']['rawHeroAbilityOrder'] == ['A0J5', 'A0AS', 'A06P', 'S008', 'Aamk']
    hero = build_hero(combat, data['heroSpec'])
    assert hero['model'] == r'units\orc\orcwarlockguldan\orcwarlockguldan.mdx' and hero['modelScale'] == '1.5' and hero['range'] == 600 and hero['moveSpeed'] == 295
    assert hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 300 and hero['castPointMs'] == 500 and hero['primary'] == 'INT'
    assert hero['projectile'] == r'abilities\weapons\vengeancemissile\vengeancemissile.mdx' and hero['attackProjectileSpeed'] == 1200
    assert data['sourceObjects']['unitOverrides'] == {'member': 'war3map.w3u', 'present': False} and data['sourceObjects']['abilityOverrides']['bytes'] == 1031633
    skills = data['abilities']
    bonds = skills['A0J5']
    assert bonds['nativeFields']['code'] == 'ANcl' and all(rank['mana'] == 120 and rank['cooldownMs'] == 25000 and rank['castRange'] == 900 for rank in bonds['levels'])
    assert [rank['maximumTargets'] for rank in bonds['levels']] == [3, 4, 5, 6] and bonds['durationMs'] == 25000 and bonds['captureRadius'] == 725
    assert bonds['selection'] == 'nearest-to-original-primary' and bonds['damageShareBasisPoints'] == 2500 and bonds['eventDamageExclusiveHundredths'] == [1000, 600000]
    assert bonds['recipientLifeExclusiveHundredths'] == 100 and bonds['minimumLifeHundredths'] == 100 and bonds['samplesVictimLifePerRecipient'] and bonds['lethalBranchStrictLess'] and bonds['suppressesOwnTriggerOnly']
    assert bonds['normalBranch'] == 'direct-life-subtract-floor-one' and not bonds['scriptHasSpellBlockGuard'] and bonds['markerAbility'] == 'A0P2' and bonds['buff']['id'] == 'B048'
    assert bonds['lethalDamageProfile'] == {'p6iMode': 3, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': True}
    assert bonds['effect']['model'] == r'abilities\spells\undead\curse\cursetarget.mdx' and bonds['effect']['attachment'] == 'overhead'
    assert bonds['lightning']['type'] == 'CLPB' and bonds['lightning']['scriptColorBasisPoints'] == [7000, 1000, 9000, 10000] and bonds['lightning']['scriptDurationMs'] == 300
    report['cases'].append('original-bonds-fixed725-nearest-primary-three-through-six-full-event-strict-thresholds-per-recipient-prelife-cap-direct-life-floor-and-real-lethal-branch')
    word = skills['A0AS']
    assert [rank['mana'] for rank in word['levels']] == [90, 110, 130, 150] and all(rank['cooldownMs'] == 16000 and rank['castRange'] == 500 for rank in word['levels'])
    assert [rank['amountHundredths'] for rank in word['levels']] == [1500, 2500, 3500, 4500] and word['periodMs'] == 1000 and word['cleanupAfterEvaluation'] == 11 and word['readsCurrentRank'] and not word['immediateEvaluate']
    assert word['branchCapturedAtEffect'] and word['enemySpellBlockOnly'] and word['targetDeathCleanup'] and word['rankZeroAmountHundredths'] == 500
    assert word['heal']['markerAbility'] == 'A0P0' and word['heal']['buff']['id'] == 'B073' and word['damage']['markerAbility'] == 'A17K' and word['damage']['buff']['id'] == 'B0AP'
    assert word['heal']['effect']['model'] == r'abilities\spells\items\staffofsanctuary\staff_sanctuary_target.mdx' and word['heal']['effect']['attachment'] == 'chest'
    assert word['damage']['effect']['model'] == r'abilities\spells\orc\voodoo\voodooauratarget.mdx' and word['damage']['effect']['attachment'] == 'overhead'
    assert word['nativeDamageProfile']['p6iMode'] == 1 and word['nativeDamageProfile']['damageType'] == 'DAMAGE_TYPE_FIRE'
    report['cases'].append('original-word-current-rank-one-second-eleven-heal-or-magic-pulses-twelve-second-cleanup-target-death-initial-relation-and-native-markers-art')
    upheaval = skills['A06P']
    assert [rank['mana'] for rank in upheaval['levels']] == [100, 110, 120, 130] and [rank['cooldownMs'] for rank in upheaval['levels']] == [50000, 46000, 42000, 38000]
    assert all(rank['castRange'] == 1200 and rank['aoe'] == 650 and rank['castTimeMs'] == 1000 for rank in upheaval['levels'])
    assert upheaval['periodMs'] == 500 and upheaval['scriptRadius'] == 675 and upheaval['cleanupAfterEvaluation'] == 32 and upheaval['channelDurationMs'] == 16000 and upheaval['readsCurrentRank'] and not upheaval['immediateExecution']
    assert upheaval['slow']['ability'] == 'A0JE' and upheaval['slow']['nativeFields']['code'] == 'Aslo' and upheaval['slow']['buff']['id'] == 'B071'
    assert [rank['moveSlowBasisPoints'] for rank in upheaval['slow']['levels']] == [700 * rank for rank in range(1, 13)] and all(rank['attackSlowBasisPoints'] == 0 and rank['durationMs'] == 3000 for rank in upheaval['slow']['levels'])
    assert upheaval['proxy']['id'] == 'e01G' and upheaval['proxy']['model'] == r'abilities\spells\orc\etherealform\spiritwalkerchange.mdx' and upheaval['proxy']['modelScale'] == '10' and upheaval['proxy']['sight'] == {'day': 0, 'night': 0}
    assert upheaval['proxyEffect']['nativeSequences']['birth']['durationMs'] == 934 and upheaval['proxyEffect']['nativeSequences']['death']['durationMs'] == 100
    assert upheaval['evaluationCounterProfile']['initial'] == 0 and upheaval['evaluationCounterProfile']['incrementBeforeCondition'] and not upheaval['evaluationCounterProfile']['incrementOnExplicitEvaluation'] and upheaval['evaluationCounterProfile']['staticVerified']
    assert upheaval['executionCounterProfile']['initial'] == 0 and upheaval['executionCounterProfile']['incrementBeforeAction'] and upheaval['executionCounterProfile']['staticVerified'] and upheaval['executionCounterProfile']['counterOffset'] == 92
    assert upheaval['anyCasterEndcastStops']
    assert upheaval['fallbackCasterReadAfterFlush']
    report['cases'].append('original-upheaval500ms-eval-exec-current-rank-integer-half12level675slow-three-second-linger-any-endcast-and-spiritwalker934ms-birth-restart')
    rain = skills['S008']
    assert rain['nativeFields']['code'] == 'AUin' and [rank['mana'] for rank in rain['levels']] == [200, 300, 400] and all(rank['cooldownMs'] == 165000 and rank['castRange'] == 1200 and rank['aoe'] == 600 and rank['durationMs'] == 1000 for rank in rain['levels'])
    assert [rank['unitId'] for rank in rain['levels']] == ['n00U', 'n00Y', 'n00Z'] and all(rank['summonDurationMs'] == 60000 and rank['impactDelayMs'] == 1000 and rank['nativeImpactDamageFieldPresent'] is False for rank in rain['levels'])
    assert rain['birthEffect']['model'] == r'units\demon\infernal\infernalbirth.mdx' and rain['birthEffect']['nativeSequences']['birth']['durationMs'] == 3133
    assert rain['immolation']['periodMs'] == 1000 and rain['immolation']['radius'] == 325 and rain['immolation']['damageHundredths'] == [3000, 4000, 5000] and rain['immolation']['nativeDamageProfile']['p6iMode'] == 1
    assert rain['immolation']['registrationScope'] == 'all-six-original-unit-types-entering-world'
    assert rain['immolation']['effect']['model'] == r'abilities\spells\nightelf\immolation\immolationdamage.mdx' and rain['immolation']['effect']['attachment'] == 'head'
    fists = rain['flamingFists']
    assert [row['ability'] for row in fists['levels']] == ['A0IM', 'A0IQ', 'A0IS'] and all(row['chanceBasisPoints'] == 4000 and row['fullRadius'] == 300 and row['halfRadius'] == 300 and row['nativeFields']['code'] == 'Awar' for row in fists['levels'])
    assert [row['damageHundredths'] for row in fists['levels']] == [10000, 15000, 20000] and not fists['nativeRuntimeObserved']
    random = fists['nativeRandom']
    assert random['nativeClass'] == 'CAbilityWarStomp' and random['coefficientBasisPoints'] == 1815 and random['drawScale'] == 8388608 and random['channel'] == 40 and random['comparison'] == 'less-than-or-equal'
    assert random['counterOffset'] == 136 and random['constructorCounterInitial'] == 0 and random['initializedCounterInitial'] == 1 and random['counterResetOnSuccess'] == 1 and random['counterIncrementOnFailure'] == 1 and random['staticVerified'] and random['installationLifecyclePending']
    assert random['engineSha256'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c' and len(random['evidenceIds']) == 4 and not random['nativeObserved']
    assert rain['spellResistance']['ability'] == 'A03A' and rain['spellResistance']['nativeFields']['code'] == 'AIsr' and rain['spellResistance']['resistanceBasisPoints'] == 3300
    units = data['summonedUnits']
    normal = ['n00U', 'n00Y', 'n00Z']
    upgraded = ['n0KU', 'n0KV', 'n0KW']
    assert set(units) == set(normal + upgraded)
    for index, ident in enumerate(normal + upgraded):
        unit = units[ident]
        rank = index % 3
        assert unit['hp'] == ([900, 1200, 1500] if index < 3 else [675, 900, 1125])[rank]
        assert unit['attackMin'] == unit['attackMax'] == ([75, 100, 125] if index < 3 else [56, 75, 94])[rank]
        assert unit['armorHundredths'] == [600, 900, 1200][rank] and unit['moveSpeed'] == [320, 340, 360][rank] and unit['hpRegenHundredths'] == [1500, 3000, 4500][rank]
        assert unit['attackTimeMs'] == 1200 and unit['attackPointMs'] == 260 and unit['range'] == 225 and unit['attackType'] == 'chaos' and unit['collision'] == 24 and unit['unitTypes'] == ['ancient']
        assert unit['model'] == r'units\demon\infernal\infernal.mdx' and unit['modelScale'] == ('1' if index < 3 else '0.95') and unit['sight'] == {'day': 1800, 'night': 1800}
        assert all(value in unit['nativeAbilityIds'] for value in ['A12G', 'A03A', 'ACrk']) and 'ACmi' not in unit['nativeAbilityIds']
        assert unit['spellResistances'] == [{'ability': 'A03A', 'damageTakenBasisPoints': 6700}]
    scepter = rain['scepter']
    assert scepter['ability'] == 'S00U' and scepter['upgradeAbility'] == 'A1UT' and scepter['replacementFields']['alias'] == 'A1US' and scepter['replacementFields']['DataC1'] == 'S008,S00U' and scepter['heroItemAlias'] == 'KW0'
    assert [rank['unitId'] for rank in scepter['levels']] == upgraded and scepter['secondCastDelayMs'] == 300 and scepter['secondCastReadsCurrentRank'] and scepter['secondCastHeroOnly'] and scepter['proxy']['id'] == 'e00E'
    report['cases'].append('original-rain600-one-second-native-delay-six-real60second-infernals-scripted325immolation-awar40percent-resistance-and300ms-current-rank-scepter-cast')
    for ability in skills.values():
        assert ability['pendingNativeChecks'] and ability['nativeRuntimeObserved'] is False
    report.update({'passed': True, 'sourceFunctions': combat.functions, 'resources': data['resources'], 'hero': hero})
    (out / 'data.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
