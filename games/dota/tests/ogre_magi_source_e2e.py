import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/ogre-magi'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated Ogre Magi ANeg variants, original uniform Multicast, independent Unrefined Fireblast, native Acid Bomb and Bloodlust autocast', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from ogre_magi_data import build_ogre_magi
    combat = CombatData(AssetStore(root))
    data = build_ogre_magi(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    auxiliary = [{'command': 5, 'abilityId': 'A2KQ', 'rankSlot': 0, 'cooldownSlot': 5, 'fixedRank': 1}]
    assert data['heroSpec'] == {'key': 'ogreMagi', 'id': 'Hmkg', 'abilities': ['A04W', 'A011', 'A083', 'A088'], 'tavern': 'n0GJ', 'button': [0, 0], 'auxiliaryAbilities': auxiliary}
    hero = build_hero(combat, data['heroSpec'])
    assert hero['auxiliaryAbilities'] == auxiliary and hero['properNames'] == ['Aggron Stonebreaker'] and hero['model'] == r'units\creeps\ogremagi\ogremagi.mdx' and hero['modelScale'] == '1.4'
    assert hero['moveSpeed'] == 295 and hero['range'] == 128 and hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 300 and hero['castPointMs'] == 450 and hero['castBackswingMs'] == 510
    assert hero['primary'] == 'INT' and hero['attributesLevel1'] == {'STR': 23, 'AGI': 14, 'INT': 17} and hero['attributeGainHundredths'] == {'STR': 320, 'AGI': 155, 'INT': 240} and hero['attackMin'] == 58 and hero['attackMax'] == 64
    assert data['appearance']['rawHeroAbilityOrder'] == ['A011', 'A04W', 'A083', 'A088', 'Aamk'] and data['appearance']['sequences']['spell - ogremagi only']['durationMs'] == 1167
    assert data['sourceObjects']['unitOverrides']['present'] is False and data['sourceObjects']['abilityOverrides']['bytes'] == 1031633
    fire = data['abilities']['A04W']
    assert [variant['id'] for variant in fire['variants']] == ['A04W', 'A089', 'A08A', 'A08D']
    for multi, variant in enumerate(fire['variants']):
        assert variant['nativeFields']['code'] == 'AHtb' and all(rank['castRange'] == 475 and rank['stunMs'] == 1500 and rank['cooldownMs'] == 12000 - multi * 2000 for rank in variant['levels'])
        assert [rank['damageHundredths'] for rank in variant['levels']] == [5500, 11000, 16500, 22000] and [rank['mana'] for rank in variant['levels']] == [75 + multi * 20, 85 + multi * 20, 95 + multi * 20, 105 + multi * 20]
    assert fire['nativeSpeed'] == 5000 and fire['nativeFunctions']['Missileart'] == '' and fire['effect']['model'] == r'abilities\spells\other\incinerate\firelorddeathexplode.mdx' and fire['effect']['modelDurationMs'] == 4834
    assert fire['stunBuff']['id'] == 'BPSE' and fire['repeatPeriodUs'] == 400000 and fire['repeatCountOffset'] == -1 and not fire['repeatRequiresCasterAlive'] and not fire['repeatRequiresScriptVisibility']
    report['cases'].append('original-four-fireblast-variants-four-ranks-native55through220475range1500stun-and-plus20mana-minus2second-per-multicast-level')
    ignite = data['abilities']['A011']
    assert [variant['id'] for variant in ignite['variants']] == ['A011', 'A007', 'A01T', 'A00F']
    for multi, variant in enumerate(ignite['variants']):
        assert variant['nativeFields']['code'] == 'ANab' and all(rank['aoe'] == multi * 150 and rank['castRange'] == 700 + multi * 150 and rank['cooldownMs'] == 15000 for rank in variant['levels'])
        assert [rank['mana'] for rank in variant['levels']] == [95, 105, 115, 125] and [rank['durationMs'] for rank in variant['levels']] == [5000, 6000, 7000, 8000]
        assert [rank['primaryDamageHundredths'] for rank in variant['levels']] == [2600, 3400, 4200, 5000] and [rank['secondaryDamageHundredths'] for rank in variant['levels']] == [2600, 3400, 4200, 5000]
        assert [rank['moveSlowBasisPoints'] for rank in variant['levels']] == [2000, 2200, 2400, 2600] and all(rank['damagePeriodUs'] == 1000000 for rank in variant['levels'])
    assert ignite['projectile']['model'] == r'abilities\weapons\battrollmissile\battrollmissile.mdx' and ignite['nativeSpeed'] == 1000 and ignite['nativeArcBasisPoints'] == 4000
    assert ignite['projectile']['nativeSequences']['death']['durationMs'] == 1334 and ignite['buff']['models'][0]['model'] == r'environment\largebuildingfire\largebuildingfire1.mdx'
    assert ignite['buff']['attachments'] == ['hand,left', 'hand,right', 'foot,left', 'foot,right', 'chest', 'mount'] and ignite['buff']['models'][0]['nativeSequences']['death']['durationMs'] == 7767
    assert ignite['repeatPeriodUs'] == 400000 and ignite['repeatSearchRadius'] == 1425 and ignite['preferredExcludedBuff'] == 'B03J' and ignite['preferredExcludesPreviousTarget'] and ignite['terminalSelectsBeforeCleanup']
    report['cases'].append('original-acid-bomb-four-rank-damage-duration-slow-and-four-multicast-area-range-variants-with-terminal1425random-selection-and-six-original-flame-anchors')
    bloodlust = data['abilities']['A083']
    assert [variant['id'] for variant in bloodlust['variants']] == ['A083', 'A08F', 'A08G', 'A08I']
    for multi, variant in enumerate(bloodlust['variants']):
        assert variant['nativeFields']['code'] == 'Ablo' and all(rank['castRange'] == 600 and rank['mana'] == 75 and rank['durationMs'] == 30000 and rank['cooldownMs'] == 20000 - multi * 5000 for rank in variant['levels'])
        assert [rank['attackSpeedBasisPoints'] for rank in variant['levels']] == [2000, 3000, 4000, 5000] and [rank['moveSpeedBasisPoints'] for rank in variant['levels']] == [1000, 1200, 1400, 1600] and [rank['modelScaleBasisPoints'] for rank in variant['levels']] == [11000, 11500, 12000, 12500]
    assert bloodlust['targetTypes'] == ['air', 'friend', 'ground', 'mechanical', 'neutral', 'organic', 'self'] and bloodlust['extraRequestsUseTotalProcCount'] and len(bloodlust['factionComputerUnitWhitelist']) == 8
    assert bloodlust['buff']['attachments'] == ['hand,left', 'hand,right'] and [art['model'] for art in bloodlust['buff']['models']] == [r'abilities\spells\orc\bloodlust\bloodlusttarget.mdx', r'abilities\spells\orc\bloodlust\bloodlustspecial.mdx']
    assert bloodlust['autocast']['defaultEnabled'] is False and bloodlust['autocast']['onOrder'] == 'bloodluston' and bloodlust['autocast']['offOrder'] == 'bloodlustoff'
    assert bloodlust['autocast']['activateIcon'] == r'replaceabletextures\commandbuttons\btnbloodluston.blp' and bloodlust['autocast']['deactivateIcon'] == r'replaceabletextures\commandbuttons\btnbloodlustoff.blp'
    assert bloodlust['extraProxy']['id'] == 'e00C' and bloodlust['extraProxy']['timedLifeMs'] == 1000 and bloodlust['extraProxyExplicitInvulnerable'] and bloodlust['extraProxyExplicitLocust']
    report['cases'].append('original-four-bloodlust-speed-and-size-ranks-four-cooldowns-native-ordered-autocast-two-model-two-hand-art-and-r-extra-source-owned-proxies')
    multicast = data['abilities']['A088']
    assert multicast['nativeFields']['code'] == 'ANeg' and multicast['kind'] == 'passive' and multicast['forcedScepterChanceBranchFalse']
    assert multicast['thresholdsMillionths'] == [[{'lessThan': 400000, 'casts': 2}], [{'lessThan': 200000, 'casts': 3}, {'lessThan': 500000, 'casts': 2}], [{'lessThan': 125000, 'casts': 4}, {'lessThan': 250000, 'casts': 3}, {'lessThan': 600000, 'casts': 2}]]
    assert multicast['rollRangeMillionths'] == [0, 1000000] and not multicast['usesPrd'] and multicast['repeatSuppressIntegerKey'] == 4322
    assert multicast['floatingText']['fontSizeMillionths'] == 30000 and multicast['floatingText']['height'] == 64 and multicast['floatingText']['velocityMillionths'] == [0, 35500] and multicast['floatingText']['lifetimeMs'] == 5000 and multicast['floatingText']['fadeMs'] == 2000 and multicast['floatingText']['colorRgba'] == [255, 0, 0, 255]
    assert multicast['labels']['2'] == '2x MULTICAST!' and multicast['labels']['3'] == '3x MULTICAST!' and multicast['labels']['4'] == '4x MULTICAST!!'
    assert multicast['evaluationCounterProfile']['initial'] == 0 and multicast['evaluationCounterProfile']['incrementBeforeCondition'] and multicast['evaluationCounterProfile']['staticVerified'] and not multicast['evaluationCounterProfile']['observed']
    report['cases'].append('original-uniform-strict40-20-50-125-25-60thresholds-disabled-old-scepter-branch-no-prd-and-red-native-five-second-text')
    unrefined = data['abilities']['A2KQ']
    assert unrefined['nativeFields']['code'] == 'ANcl' and unrefined['name'] == 'Unrefined Fireblast' and '275 damage' in unrefined['description'] and '60%' in unrefined['description'] and 'Fissure' not in unrefined['description']
    assert unrefined['button'] == [2, 1] and unrefined['hotkey'] == 'D' and len(unrefined['levels']) == 1 and unrefined['levels'][0]['mana'] == 0 and unrefined['levels'][0]['cooldownMs'] == 6000 and unrefined['levels'][0]['castRange'] == 475
    assert unrefined['damageAbility']['id'] == 'A2KR' and unrefined['damageAbility']['nativeFields']['code'] == 'AHtb' and unrefined['damageAbility']['damageHundredths'] == 27500 and unrefined['damageAbility']['stunMs'] == 1500
    assert unrefined['manaRemainingBasisPoints'] == 4000 and unrefined['manaOnlyWhenNotSpellBlocked'] and unrefined['grantRequiresLearnedSkill'] is False and unrefined['hiddenOnScepterLossWithoutRemoval']
    assert unrefined['scepter']['upgradeAbility'] == 'A2KT' and unrefined['scepter']['nativeFields']['code'] == 'Aspb' and unrefined['scepter']['nativeFields']['DataA1'] == '_' and unrefined['scepter']['heroItemAlias'] == 'JJ0' and unrefined['scepter']['itemIds']
    assert data['proxy']['id'] == 'e00E' and data['proxy']['nativeAbilityIds'] == ['A04R', 'Aloc'] and data['modelSoundEvents'][fire['effect']['model']] == ['AFDE']
    assert data['proxy']['globalEntryProfile']['actions'] == [{'kind': 'hidden', 'value': True}, {'kind': 'pathing', 'value': False}, {'kind': 'invulnerable', 'value': True}, {'kind': 'timedLife', 'durationMs': 20000, 'buff': 'BTLF'}]
    assert data['proxy']['globalEntryProfile']['rect']['boundsFixed256'] == [-7552 * 256, -7936 * 256, 7552 * 256, 7424 * 256]
    report['cases'].append('original-e00e-af2-ag2-post-registration-playable-rect-hidden-unpathable-invulnerable-btlf20second-lifecycle')
    assert data['modelSoundEvents'][bloodlust['buff']['models'][1]['model']] == ['ABLO']
    report['cases'].append('original-unconditional-fixed-rank-scepter-d-command-native275blast-only-unblocked40percent-mana-remains-and-hide-without-removal')
    for ability in data['abilities'].values():
        assert ability['pendingNativeChecks'] and ability['nativeRuntimeObserved'] is False
    report.update({'passed': True, 'sourceFunctions': combat.functions, 'resources': data['resources'], 'hero': hero})
    (out / 'data.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
