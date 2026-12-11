import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/witch-doctor'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Witch Doctor cask clocks, restoration toggle, Maledict life snapshots and four native Death Ward weapons', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from witch_doctor_data import build_witch_doctor
    combat = CombatData(AssetStore(root))
    data = build_witch_doctor(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'witchDoctor', 'id': 'E01A', 'abilities': ['A0NM', 'A0NE', 'A0NO', 'A0NT'], 'tavern': 'n0LH', 'button': [1, 1]}
    assert data['appearance']['properNames'].count("Vol'Jin") == 9 and data['appearance']['properNames'][-1] == 'Moose'
    assert data['appearance']['rawHeroAbilityOrder'] == ['A0NO', 'A0NM', 'A0NT', 'A0NE', 'Aamk']
    hero = build_hero(combat, data['heroSpec'])
    assert hero['model'] == r'units\orc\witchdoctor\witchdoctor.mdx' and hero['modelScale'] == '1.25' and hero['range'] == 600 and hero['moveSpeed'] == 305
    assert hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 400 and hero['castPointMs'] == 350 and hero['primary'] == 'INT'
    assert hero['projectile'] == r'abilities\weapons\witchdoctormissile\witchdoctormissile.mdx' and hero['attackProjectileSpeed'] == 1200
    assert data['sourceObjects']['unitOverrides'] == {'member': 'war3map.w3u', 'present': False} and data['sourceObjects']['abilityOverrides']['bytes'] == 1031633
    skills = data['abilities']
    cask = skills['A0NM']
    assert cask['nativeFields']['code'] == 'AOcl' and [rank['mana'] for rank in cask['levels']] == [110, 120, 130, 140]
    assert [rank['cooldownMs'] for rank in cask['levels']] == [20000, 18000, 16000, 14000] and all(rank['castRange'] == 700 and rank['aoe'] == 500 for rank in cask['levels'])
    assert [rank['maximumApplications'] for rank in cask['levels']] == [3, 5, 7, 9] and [rank['nonHeroDamageHundredths'] for rank in cask['levels']] == [7500, 10000, 12500, 15000]
    assert cask['heroDamageHundredths'] == 5000 and cask['damageDelayUs'] == 400000 and cask['bounceRadius'] == 600 and cask['initialApplication'] == 1 and cask['capturesRank']
    assert cask['initialCallbackDistanceSquaredDivisor'] == 1000000 and cask['laterCallbackDistanceSquaredDivisor'] == 360000 and cask['laterCallbackExtraUs'] == 400000
    assert cask['proxyOwnedByVictim'] and cask['proxy']['id'] == 'e00E' and cask['nativeDamageProfile']['p6iMode'] == 1 and cask['primarySpellBlockOnly']
    assert len(cask['invisibilityIndicators']) == 30 and cask['requiresVisibilityOnlyForIndicators']
    for key, ident, speed in [('initialBolt', 'A0WY', 1000), ('laterBolt', 'A0NL', 600)]:
        bolt = cask[key]
        assert bolt['ability'] == ident and bolt['nativeFields']['code'] == 'AHtb' and bolt['speed'] == speed and bolt['heroStunMs'] == 1000 and bolt['unitStunMs'] == 5000
        assert bolt['projectile']['model'] == r'abilities\spells\other\acidbomb\bottlemissile.mdx' and not bolt['nativeDamageFieldPresent'] and bolt['buff']['id'] == 'BPSE'
        assert bolt['projectile']['nativeSequences']['death']['durationMs'] == 966
    report['cases'].append('original-cask-captured-rank3through9-applications-square-distance-callbacks-independent400ms-magic-and-victim-owned1000or600-native-bolt')
    restoration = skills['A0NE']
    assert restoration['nativeFields']['code'] == 'AEim' and [rank['mana'] for rank in restoration['levels']] == [10, 20, 30, 40]
    assert all(rank['aoe'] == 500 and rank['cooldownMs'] == 0 for rank in restoration['levels'])
    assert [rank['healingNumeratorHundredths'] for rank in restoration['levels']] == [1600, 2400, 3200, 4000] and [rank['manaNumeratorHundredths'] for rank in restoration['levels']] == [800, 1200, 1600, 2000]
    assert restoration['pulseDivisor'] == 3 and restoration['periodUs'] == 330000 and restoration['scriptRadius'] == 525 and restoration['nativeManaBuffer'] == 10 and not restoration['immediateEvaluate'] and restoration['readsCurrentRank']
    assert restoration['offOrderId'] == 852178 and restoration['resetDelayUs'] == 0 and restoration['resetReadsCurrentRank'] and restoration['noScriptDeathGuard']
    assert restoration['suppressionGate'] == {'key': 4265, 'durationMs': 8000, 'activeValue': 1, 'inactiveValue': 2, 'independentTimer': True}
    assert restoration['buff']['id'] == 'B06J' and restoration['buff']['model'] == r'abilities\spells\orc\voodoo\voodooaura.mdx' and restoration['buff']['attachment'] == 'origin'
    assert restoration['buff']['nativeSequences']['stand']['durationMs'] == 1067 and restoration['buff']['nativeSequences']['death']['durationMs'] == 333
    toggle = restoration['toggle']
    assert toggle['deactivateIcon'] == r'replaceabletextures\commandbuttons\btncancel.blp' and toggle['deactivateName'] == 'Deactivate Voodoo Restoration' and toggle['deactivateDescription'] == 'Deactivate Voodoo Restoration to stop draining mana.'
    assert toggle['offMana'] == 0 and set(toggle['nativeFields']) == {'Unart', 'Untip', 'Unubertip'}
    report['cases'].append('original-restoration-aeim10through40activation330ms-current-rank-rational-thirds525heal-native500buff-off-reset-and-independent4265gate')
    maledict = skills['A0NO']
    assert maledict['nativeFields']['code'] == 'AHbz' and all(rank['mana'] == 120 and rank['cooldownMs'] == 20000 and rank['castRange'] == 525 and rank['aoe'] == 180 for rank in maledict['levels'])
    assert [rank['baseDamageHundredths'] for rank in maledict['levels']] == [500, 1000, 1500, 2000] and [rank['bonusBasisPoints'] for rank in maledict['levels']] == [1600, 2400, 3200, 4000]
    assert maledict['periodUs'] == 1000000 and maledict['scriptRadius'] == 205 and maledict['burstEvaluations'] == [4, 8, 12] and maledict['initialLifeKey'] == 392 and maledict['readsCurrentRank']
    assert maledict['burstBeforeCurrentBaseDamage'] and maledict['finalDamageAfterCleanup'] and maledict['targetDeathCleanup'] and not maledict['immediateEvaluate']
    assert maledict['effect']['model'] == r'effects\netherinferno.mdx' and maledict['effect']['attachment'] == 'origin' and maledict['effect']['nativeSequences']['stand']['durationMs'] == 999 and maledict['effect']['nativeSequences']['death']['durationMs'] == 5000
    assert maledict['nativeDamageProfile']['p6iMode'] == 1 and maledict['evaluationCounterProfile']['initial'] == 0 and maledict['evaluationCounterProfile']['incrementBeforeCondition'] and not maledict['evaluationCounterProfile']['incrementOnExplicitEvaluation'] and maledict['evaluationCounterProfile']['staticVerified']
    text = maledict['floatingText']
    assert text['fontSizeMillionths'] == 23000 and text['height'] == 64 and text['colorRgba'] == [68, 0, 187, 216] and text['velocityMillionths'] == [0, 35500] and text['lifetimeMs'] == 2000 and text['fadeMs'] == 2000 and text['visibility'] == 'source-visible-to-local-or-observer'
    report['cases'].append('original-maledict205hero-capture-initial-current-life-snapshot-current-rank-one-second4-8-12pre-base-bursts-final-damage-and-netherinferno-text')
    ward = skills['A0NT']
    assert ward['nativeFields']['code'] == 'ANto' and all(rank['mana'] == 200 and rank['cooldownMs'] == 80000 and rank['castRange'] == 600 and rank['durationMs'] == 8000 for rank in ward['levels'])
    assert [rank['unitId'] for rank in ward['levels']] == ['o000', 'o001', 'o00A'] and ward['fallbackStopMs'] == 10000 and ward['anyCasterEndcastStops'] and ward['fallbackSavesCasterBeforeFlush']
    assert ward['animation'] == 'victory' and ward['casterEffect']['model'] == r'abilities\spells\undead\undeadmine\undeadminecircle.mdx' and ward['casterEffect']['nativeSequences']['death']['durationMs'] == 1233
    units = data['summonedUnits']
    assert set(units) == {'o000', 'o001', 'o00A', 'o00X'}
    for ident, damage in [('o000', 60), ('o001', 90), ('o00A', 120), ('o00X', 150)]:
        unit = units[ident]
        assert unit['hp'] == 200 and unit['moveSpeed'] == 0 and unit['range'] == 700 and unit['attackMin'] == unit['attackMax'] == damage and unit['attackType'] == 'chaos'
        assert unit['attackTimeMs'] == 0 and unit['attackPointMs'] == 220 and unit['attackTargetTypes'] == ['enemies', 'hero'] and unit['weaponVisual']['launchZ'] == 225
        assert unit['model'] == r'units\orc\stasistotem\stasistotem.mdx' and unit['targetTypes'] == ['ward'] and unit['nativeAbilityIds'] == ['A04R', 'ACmi']
        assert unit['sight'] == {'day': 1200, 'night': 800} and unit['projectile'] == r'abilities\weapons\serpentwardmissile\serpentwardmissile.mdx' and unit['attackProjectileSpeed'] == 1000
        assert unit['deathMs'] == 10000 and unit['nativeSequences']['birth']['durationMs'] == 1867 and unit['nativeSequences']['stand']['durationMs'] == 1500 and unit['nativeSequences']['death']['durationMs'] == 1666 and unit['nativeSequences']['death alternate']['durationMs'] == 1367 and 'attack' not in unit['nativeSequences']
        assert 'cool1' not in ward['unitNativeWeapons'][ident] and 'damageLoss1' not in ward['unitNativeWeapons'][ident]
        if ident in ['o000', 'o001']:
            assert unit['weaponType'] == 'missile' and unit['weaponBounce'] is None
        else:
            bounce = unit['weaponBounce']
            assert unit['weaponType'] == 'mbounce' and bounce['maximumTargets'] == (2 if ident == 'o00A' else 5) and bounce['radius'] == 650 and bounce['targetTypes'] == ['enemies', 'hero'] and not bounce['damageLossFieldPresent'] and bounce['retainedDamageBasisPoints'] == 10000
    scepter = ward['scepter']
    assert scepter['ability'] == 'A0NX' and scepter['upgradeAbility'] == 'A0UH' and scepter['replacementFields']['alias'] == 'A0UG' and scepter['replacementFields']['DataC1'] == 'A0NT,A0NX' and scepter['heroItemAlias'] == 'JP0'
    assert [rank['unitId'] for rank in scepter['levels']] == ['o001', 'o00A', 'o00X']
    report['cases'].append('original-death-ward-four-real-hero-only-chaos-weapons-220ms-point-mbounce650-max2or5-missing-loss8second-native-channel-and-shifted-scepter')
    for ability in skills.values():
        assert ability['pendingNativeChecks'] and ability['nativeRuntimeObserved'] is False
    report.update({'passed': True, 'sourceFunctions': combat.functions, 'resources': data['resources'], 'hero': hero})
    (out / 'foreign-summon.json').write_text(json.dumps({'mapSha256': combat.store.archives[0].sha256, 'unit': combat.unit('n00U')}, sort_keys=True, indent=2) + '\n')
    (out / 'data.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
