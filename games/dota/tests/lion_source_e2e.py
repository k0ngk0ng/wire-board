import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/lion'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Demon Witch native objects, exact SS4/DS1/DE1 JASS and original resources', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from lion_data import build_lion
    combat = CombatData(AssetStore(root))
    data = build_lion(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'lion', 'id': 'UC18', 'abilities': ['A0X5', 'A0MN', 'A02N', 'A095'], 'tavern': 'n01D', 'button': [3, 0]}
    assert data['appearance']['properNames'] == ['Lion'] and data['appearance']['vertexColor'] == [50, 100, 255]
    hero = build_hero(combat, data['heroSpec'])
    assert hero['name'] == 'Demon Witch' and hero['model'] == r'units\demon\chaoswarlock\chaoswarlock.mdx' and hero['modelScale'] == '1.3'
    assert hero['projectile'] == r'war3mapimported\warlock_projectile.mdx' and hero['attackProjectileSpeed'] == 900 and hero['range'] == 600 and hero['moveSpeed'] == 290
    assert hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 430
    assert data['sourceObjects']['unitOverrides'] == {'member': 'war3map.w3u', 'present': False} and data['sourceObjects']['abilityOverrides']['bytes'] == 1031633
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in data['heroSpec']['abilities']] == ['unit-or-point', 'unit', 'unit', 'unit']
    impale = skills['A0X5']
    assert impale['nativeFields']['code'] == 'ANcl' and impale['length'] == 700 and impale['radius'] == 150 and impale['speed'] == 1600 and impale['periodUs'] == 62500 and impale['stepFixed'] == 25600
    assert impale['visualRoundUnit'] == 150 and impale['visualSpacing'] == 140 and not impale['firstSampleAtOrigin']
    assert [rank['damage'] for rank in impale['levels']] == [80, 140, 200, 260] and [rank['stunMs'] for rank in impale['levels']] == [500, 1000, 1500, 2000]
    assert [rank['mana'] for rank in impale['levels']] == [100, 120, 145, 170] and all(rank['cooldownMs'] == 12000 and rank['castRange'] == 500 for rank in impale['levels'])
    assert impale['preExcludeOnlyRealPrimary'] and impale['excludedMarker'] == 'A04R' and impale['excludedNativeIntegerKey'] == 4253 and len(impale['allowedAncientTypes']) == 8 and len(impale['spellBlockBuffs']) == 3
    assert impale['lift']['periodUs'] == 20000 and impale['lift']['landingEvaluation'] == 26 and impale['lift']['heightBase'] == 375 and impale['lift']['apexEvaluation'] == 13 and len(impale['lift']['noFlyUnitTypes']) == 4 and impale['lift']['flightEnabler'] == 'Amrf'
    assert impale['stun']['ability'] == 'A0X6' and [rank['nativeRank'] for rank in impale['stun']['levels']] == [2, 4, 8, 12] and impale['stun']['buff']['id'] == 'BPSE'
    assert impale['trailEffect']['model'] == r'abilities\spells\undead\impale\impalemisstarget.mdx' and impale['hitEffect']['model'] == r'abilities\spells\undead\impale\impalehittarget.mdx'
    report['cases'].append('ss4-ds1-dw1-dv1-ca1-exact-wave-samples-nni-real-primary-and-dg1-de1-pause-lift-land-dd1-stun')
    hex_spell = skills['A0MN']
    assert hex_spell['name'] == 'Voodoo' and hex_spell['nativeFields']['code'] == 'AOhx' and hex_spell['maximumCreepLevel'] == 99
    assert [rank['mana'] for rank in hex_spell['levels']] == [125, 150, 175, 200] and [rank['cooldownMs'] for rank in hex_spell['levels']] == [30000, 24000, 18000, 12000]
    assert [rank['durationMs'] for rank in hex_spell['levels']] == [2500, 3000, 3500, 4000] and all(rank['castRange'] == 500 for rank in hex_spell['levels'])
    assert [[form['id'] for form in hex_spell['forms'][kind]] for kind in ['ground', 'air', 'amphibious', 'water']] == [['n0NZ'], ['nalb', 'nvul', 'nsno'], ['nsha', 'npng'], ['nshw', 'npnw']]
    assert hex_spell['forms']['ground'][0]['moveSpeed'] == 140 and hex_spell['forms']['ground'][0]['model'] == r'units\critters\easterchicken\easterchicken.mdx' and hex_spell['forms']['ground'][0]['modelScale'] == '1.55'
    assert hex_spell['buff']['id'] == 'B00H' and hex_spell['effect']['model'] == r'abilities\spells\human\polymorph\polymorphdoneground.mdx'
    assert hex_spell['formMetadata']['Ply1']['displayName'] == 'WESTRING_AEVAL_PLY1' and hex_spell['formMetadata']['Ply2']['type'] == 'unitList'
    report['cases'].append('native-aohx-voodoo-four-durations-costs-and-metadata-authenticated-ground140-chicken-air-amphibious-water-forms')
    drain = skills['A02N']
    assert drain['nativeFields']['code'] == 'AHdr' and drain['periodMs'] == 100 and drain['breakRange'] == 1200
    assert [rank['manaPerTickHundredths'] for rank in drain['levels']] == [200, 400, 600, 1200] and [rank['manaPerSecondHundredths'] for rank in drain['levels']] == [2000, 4000, 6000, 12000]
    assert [rank['cooldownMs'] for rank in drain['levels']] == [20000, 15000, 10000, 5000] and all(rank['mana'] == 10 and rank['castRange'] == 850 and rank['durationMs'] == 5000 for rank in drain['levels'])
    assert len(drain['nativeBuffs']) == 9 and drain['casterBuff']['id'] == 'Bdcm' and drain['targetBuff']['id'] == 'Bdtm' and drain['manaBuff']['id'] == 'Bdbm'
    assert drain['casterBuff']['model'] == r'abilities\spells\other\drain\manadraincaster.mdx' and drain['targetBuff']['attachment'] == 'chest'
    assert drain['lightning']['type'] == 'DRAM' and set(drain['lightnings']) == {'DRAB', 'DRAL', 'DRAM'} and drain['lightning']['width'] == 40
    sound = data['explicitSounds']['lionManaDrain']
    assert sound['paths'] == [r'abilities\spells\other\drain\siphonmanaloop.wav'] and sound['source']['looping'] and sound['source']['nativeFields']['MinDistance'] == '600' and sound['source']['nativeFields']['DistanceCutoff'] == '2000'
    assert drain['nativeBonusManaFactorBasisPoints'] == 10000 and drain['nativeBonusManaDecayHundredths'] == 300
    report['cases'].append('native-ahdr-five-second-channel100ms-data-fields-original-mana-buffs-lightnings-and-siphon-loop')
    finger = skills['A095']
    assert finger['nativeFields']['code'] == 'AOcl' and [rank['damage'] for rank in finger['levels']] == [600, 725, 850]
    assert [rank['mana'] for rank in finger['levels']] == [200, 420, 650] and [rank['cooldownMs'] for rank in finger['levels']] == [160000, 100000, 40000] and all(rank['castRange'] == 900 and rank['maximumTargets'] == 1 for rank in finger['levels'])
    scepter = finger['scepter']
    assert scepter['ability'] == 'A09W' and scepter['upgradeAbility'] == 'A0TR' and scepter['replacementFields']['DataC1'] == 'A095,A09W' and scepter['heroItemAlias'] == 'JV0'
    assert [rank['damage'] for rank in scepter['levels']] == [725, 875, 1025] and [rank['cooldownMs'] for rank in scepter['levels']] == [100000, 60000, 20000]
    assert all(rank['maximumTargets'] == 16 and rank['aoe'] == 200 and rank['damageReductionBasisPoints'] == 0 for rank in scepter['levels']) and len(scepter['itemIds']) > 50
    assert finger['lightning']['type'] == 'AFOD' and finger['lightning']['width'] == 50 and finger['effect']['model'] == r'abilities\spells\demon\demonboltimpact\demonboltimpact.mdx'
    assert finger['castStartError']['ownerOnly'] and not finger['castStartError']['normalAbilityOnly'] and finger['castStartError']['sound'] == 'lionMagicImmune'
    assert data['explicitSounds']['lionMagicImmune']['source']['label'] == 'InterfaceError'
    report['cases'].append('native-aocl-finger-source-sr4-immune-cancel-and-original-scepter16-target200-chain-afod-impact')
    for ability in skills.values():
        assert ability['pendingNativeChecks'] and ability['nativeRuntimeObserved'] is False
    report.update({'passed': True, 'sourceFunctions': combat.functions, 'resources': data['resources'], 'hero': hero})
    (out / 'data.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
