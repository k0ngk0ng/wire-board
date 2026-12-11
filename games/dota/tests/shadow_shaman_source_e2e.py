import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/shadow-shaman'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Rhasta native objects, original YV5/YY5 timers and ten scripted ward definitions', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from shadow_shaman_data import build_shadow_shaman
    combat = CombatData(AssetStore(root))
    data = build_shadow_shaman(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'shadowShaman', 'id': 'Orkn', 'abilities': ['A010', 'A0RX', 'A00P', 'A00H'], 'tavern': 'n0GJ', 'button': [0, 1]}
    assert data['appearance']['properNames'] == ['Rhasta'] and data['appearance']['attachmentAnimationProperties'] == ['medium']
    assert data['appearance']['rawHeroAbilityOrder'] == ['Aamk', 'A00P', 'A0RX', 'A010', 'A00H']
    hero = build_hero(combat, data['heroSpec'])
    assert hero['model'] == r'units\orc\heroshadowhunter\heroshadowhunter.mdx' and hero['modelScale'] == '1' and hero['range'] == 500 and hero['moveSpeed'] == 285
    assert hero['projectile'] == r'abilities\weapons\shadowhuntermissile\shadowhuntermissile.mdx' and hero['attackProjectileSpeed'] == 900 and hero['baseAttackPointMs'] == 300
    assert data['sourceObjects']['unitOverrides'] == {'member': 'war3map.w3u', 'present': False} and data['sourceObjects']['abilityOverrides']['bytes'] == 1031633
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in data['heroSpec']['abilities']] == ['unit', 'unit', 'unit', 'point']
    shock = skills['A010']
    assert shock['nativeFields']['code'] == 'ANfl' and [rank['damage'] for rank in shock['levels']] == [140, 200, 260, 320]
    assert [rank['maximumTargets'] for rank in shock['levels']] == [1, 3, 5, 7] and [rank['mana'] for rank in shock['levels']] == [95, 105, 135, 160]
    assert all(rank['cooldownMs'] == 8000 and rank['castRange'] == 600 and rank['aoe'] == 200 and rank['length'] == 700 and rank['endRadius'] == 300 and rank['durationMs'] == 700 for rank in shock['levels'])
    assert shock['coneMetadata']['Ucs3']['displayName'] == 'WESTRING_AEVAL_UCS3' and shock['coneMetadata']['Ucs4']['displayName'] == 'WESTRING_AEVAL_UCS4'
    assert shock['lightning']['type'] == 'ETHE' and shock['lightning']['color'] == [254, 134, 14, 255] and shock['effect']['model'] == r'war3mapimported\forkedlightningorange.mdx'
    report['cases'].append('native-anfl-four-rank-source-damage-target-count200-700-300-cone-fields-and-original-ethe-orange-impact')
    hex_spell = skills['A0RX']
    assert hex_spell['nativeFields']['code'] == 'AOhx' and hex_spell['maximumCreepLevel'] == 99 and hex_spell['name'] == 'Voodoo'
    assert [rank['durationMs'] for rank in hex_spell['levels']] == [1250, 2000, 2750, 3500] and [rank['mana'] for rank in hex_spell['levels']] == [110, 140, 170, 200]
    assert all(rank['cooldownMs'] == 13000 and rank['castRange'] == 500 for rank in hex_spell['levels'])
    assert hex_spell['forms']['ground'][0]['id'] == 'nech' and hex_spell['forms']['ground'][0]['moveSpeed'] == 100 and hex_spell['forms']['ground'][0]['modelScale'] == '1.55'
    assert [[form['id'] for form in hex_spell['forms'][kind]] for kind in ['air', 'amphibious', 'water']] == [['nalb', 'nvul', 'nsno'], ['nsha', 'npng'], ['nshw', 'npnw']]
    assert hex_spell['buff']['id'] == 'B00H' and hex_spell['effect']['model'] == r'abilities\spells\human\polymorph\polymorphdoneground.mdx'
    report['cases'].append('original-aohx-nech100-chicken-four-rank-rhasta-durations-costs-not-lion140-and-native-form-lists')
    shackles = skills['A00P']
    assert shackles['nativeFields']['code'] == 'Amls' and [rank['durationMs'] for rank in shackles['levels']] == [2750, 3500, 4250, 5000]
    assert [rank['mana'] for rank in shackles['levels']] == [140, 150, 160, 170] and all(rank['cooldownMs'] == 16000 and rank['castRange'] == 400 and rank['damagePerSecondHundredths'] == 4000 for rank in shackles['levels'])
    assert shackles['watcher']['deadlinesMs'] == [3500, 4250, 5000, 5750] and shackles['watcher']['marginMs'] == 750 and shackles['watcher']['onAnyCasterEndcast']
    assert shackles['targetBuff']['id'] == 'B008' and shackles['targetBuff']['attachment'] == 'chest,mount' and shackles['soundBuff']['id'] == 'B090'
    assert shackles['lightning']['type'] == 'LEAS' and shackles['lightning']['width'] == 80 and 'uvScaleBasisPoints' not in shackles['lightning']
    assert shackles['targetBuff']['model'] == r'abilities\spells\human\aerialshackles\aerialshacklestarget.mdx' and shackles['animation'] == 'spell,looping'
    sound = data['explicitSounds']['shadowShamanShackles']
    assert sound['paths'] == [r'abilities\spells\human\aerialshackles\magiclariatloop1.wav'] and sound['source']['looping'] and sound['source']['nativeFields']['MinDistance'] == '600'
    report['cases'].append('native-amls40dps-original-buffs-lightning-loop-and-yw5-yv5-watchdog750ms-after-native-duration-any-owner-endcast')
    wards = skills['A00H']
    assert wards['nativeFields']['code'] == 'AOwd' and wards['scriptCount'] == 10 and wards['nativeSummonCounts'] == [0, 0, 0]
    assert wards['layoutOffsets'] == [[0, 65], [65, 65], [130, 65], [-65, 65], [-130, 65], [-65, 0], [65, 0], [-65, -65], [0, -65], [65, -65]]
    assert [rank['unitId'] for rank in wards['levels']] == ['osp4', 'o008', 'o009'] and [rank['mana'] for rank in wards['levels']] == [200, 350, 600]
    assert all(rank['durationMs'] == 40000 and rank['castRange'] == 550 and rank['cooldownMs'] == 120000 for rank in wards['levels'])
    assert wards['timedLifeBuff'] == 'BTLF' and wards['nativeAbilityBuff'] == 'BOwd' and not wards['removesPreviousWards']
    scepter = wards['scepter']
    assert scepter['ability'] == 'A0A1' and scepter['upgradeAbility'] == 'A0TZ' and scepter['replacementFields']['DataC1'] == 'A00H,A0A1' and scepter['heroItemAlias'] == 'JS0'
    assert [rank['unitId'] for rank in scepter['levels']] == ['o01C', 'o01D', 'o01E'] and all(rank['durationMs'] == 45000 and rank['castRange'] == 600 and rank['cooldownMs'] == 120000 for rank in scepter['levels'])
    units = data['summonedUnits']
    assert set(units) == {'osp4', 'o008', 'o009', 'o01C', 'o01D', 'o01E'}
    assert [units[ident]['attackMin'] for ident in ['osp4', 'o008', 'o009', 'o01C', 'o01D', 'o01E']] == [40, 55, 70, 85, 105, 125]
    assert [units[ident]['attackMax'] for ident in ['osp4', 'o008', 'o009', 'o01C', 'o01D', 'o01E']] == [45, 60, 75, 90, 110, 130]
    for index, ident in enumerate(['osp4', 'o008', 'o009', 'o01C', 'o01D', 'o01E']):
        unit = units[ident]
        assert unit['hp'] == [135, 150, 150][index % 3] and unit['range'] == 600 and unit['moveSpeed'] == 0 and unit['collision'] == 16 and unit['hpRegenHundredths'] == 25
        assert unit['attackTimeMs'] == 1500 and unit['attackPointMs'] == 300 and unit['attackType'] == 'pierce' and unit['weaponType'] == 'msplash' and unit['attackProjectileSpeed'] == 900
        assert unit['nativeAbilityIds'] == ['A04R', 'ACmi'] and unit['sight'] == {'day': 1200, 'night': 800} and unit['deathMs'] == 940
        assert unit['model'] == r'units\orc\serpentward\serpentward.mdx' and unit['projectile'] == r'abilities\weapons\serpentwardmissile\serpentwardmissile.mdx'
        assert unit['splash']['radii'] == [[50, 75, 150], [75, 100, 200], [85, 110, 220]][index % 3] and unit['splash']['factorsBasisPoints'] == [10000, 4000, 2000]
        assert unit['nativeFields']['UnitWeapons']['splashTargs1'] == 'ground,air,structure,enemy'
    report['cases'].append('yy5-ten-exact65-offsets-btlf40-or45-seconds-no-refresh-six-authenticated-physical-splash-ward-definitions')
    for ability in skills.values():
        assert ability['pendingNativeChecks'] and ability['nativeRuntimeObserved'] is False
    report.update({'passed': True, 'sourceFunctions': combat.functions, 'resources': data['resources'], 'hero': hero})
    (out / 'data.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
