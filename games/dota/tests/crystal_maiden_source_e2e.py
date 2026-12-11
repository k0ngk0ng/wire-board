import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/crystal-maiden'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Crystal Maiden native objects, original JASS timers/channel and resource closure', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from crystal_maiden_data import build_crystal_maiden
    combat = CombatData(AssetStore(root))
    data = build_crystal_maiden(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'crystalMaiden', 'id': 'Hjai', 'abilities': ['A1E9', 'A04C', 'AHab', 'A03R'], 'tavern': 'n008', 'button': [0, 0]}
    assert data['appearance']['properNames'] == ['Rylai Crestfall'] and not data['appearance']['nativeButtonPositionPresent']
    hero = build_hero(combat, data['heroSpec'])
    assert hero['model'] == r'units\human\jaina\jaina.mdx' and hero['modelScale'] == '1' and hero['attackProjectileSpeed'] == 900
    assert hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 550 and hero['range'] == 600 and hero['moveSpeed'] == 280
    assert data['sourceObjects']['unitOverrides'] == {'member': 'war3map.w3u', 'present': False}
    assert data['sourceObjects']['abilityOverrides']['bytes'] == 1031633
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in data['heroSpec']['abilities']] == ['point', 'unit', 'passive', 'none']
    nova = skills['A1E9']
    assert nova['nativeFields']['code'] == 'AHbz' and nova['damageAbility'] == 'A01D' and nova['damageFields']['code'] == 'AUfn'
    assert [rank['damage'] for rank in nova['levels']] == [100, 150, 200, 250]
    assert [rank['durationMs'] for rank in nova['levels']] == [3500, 4000, 4500, 5000]
    assert [rank['mana'] for rank in nova['levels']] == [100, 120, 140, 160]
    assert all(rank['castRange'] == 700 and rank['aoe'] == 400 and rank['cooldownMs'] == 15000 and rank['primaryDamage'] == 0 and rank['moveSlowBasisPoints'] == 3000 and rank['attackSlowBasisPoints'] == 2000 for rank in nova['levels'])
    assert nova['effect']['model'] == r'war3mapimported\icenova.mdx' and nova['buff']['id'] == 'Bfro'
    assert nova['proxy']['id'] == 'e038' and nova['proxy']['nativeAbilityIds'] == ['A04R'] and nova['proxy']['addedAbilities'] == ['A01D', 'Aloc']
    assert nova['proxy']['timedLifeMs'] == 2000 and nova['proxy']['deathMs'] == 3000 and nova['proxy']['sight'] == {'day': 1000, 'night': 750}
    assert nova['proxy']['order'] == 'frostnova' and nova['proxy']['orderTargetsSelf']
    report['cases'].append('d73-outer-ahbz-self-proxy-aufn-four-rank-damage-cold400-original-icenova-and-ground-dummy-sight')
    bite = skills['A04C']
    assert bite['nativeFields']['code'] == 'AEer' and bite['buff']['id'] == 'B017'
    assert [rank['mana'] for rank in bite['levels']] == [115, 125, 140, 150]
    assert [rank['cooldownMs'] for rank in bite['levels']] == [10000, 9000, 8000, 7000]
    assert [rank['durationMs'] for rank in bite['levels']] == [1500, 2000, 2500, 3000]
    assert [rank['heroTicks'] for rank in bite['levels']] == [3, 4, 5, 6]
    assert all(rank['castRange'] == 500 and rank['unitDurationMs'] == 10000 and rank['nativeDamage'] == 0 for rank in bite['levels'])
    assert bite['periodMs'] == 500 and bite['damagePerTick'] == 50 and bite['heroTickBase'] == 2 and bite['maximumTicks'] == 20
    assert bite['currentRankAtEachTick'] and bite['scriptIgnoresBuffState'] and bite['scriptDoesNotCheckSpellBlock'] and bite['rootDisablesAttack'] and bite['rootAllowsSpellsItems']
    assert bite['buff']['model'] == r'abilities\spells\undead\freezingbreath\freezingbreathtargetart.mdx'
    report['cases'].append('native-aeer-root-independent-dd3-dc3-current-rank500ms50damage-three-to-six-or-twenty-unconditional-attempts')
    aura = skills['AHab']
    assert aura['name'] == 'Brilliance Aura' and aura['kind'] == 'passive' and not aura['percentageRegeneration']
    assert [rank['manaRegenHundredths'] for rank in aura['levels']] == [100, 150, 200, 250] and all(rank['aoe'] == 99999 for rank in aura['levels'])
    assert aura['selfRegen'] == {'periodMs': 250, 'baseHundredthsPerSecond': 50, 'perRankHundredthsPerSecond': 50, 'realRankOneLearnOnly': True, 'aliveOnly': True, 'continuesAfterAbilityRemoval': True}
    assert aura['buff']['id'] == 'B07M' and aura['effect']['model'] == r'abilities\spells\human\brilliance\brilliance.mdx'
    assert set(aura['targetTypes']) == {'air', 'ground', 'friend', 'self', 'vuln', 'invu'}
    report['cases'].append('original-global-flat-ahab-b07m-and-real-first-learn250ms-current-rank-extra-self-regeneration')
    field = skills['A03R']
    assert field['nativeFields']['code'] == 'ANcl' and field['periodMs'] == 100 and field['slowRadius'] == 860 and field['explosionRadius'] == 325
    assert [rank['damage'] for rank in field['levels']] == [105, 170, 250] and [rank['mana'] for rank in field['levels']] == [200, 400, 600]
    assert [rank['cooldownMs'] for rank in field['levels']] == [150000, 120000, 90000] and all(rank['durationMs'] == 10000 for rank in field['levels'])
    assert field['damages'] == [105, 170, 250, 310] and field['random']['distanceMin'] == 140 and field['random']['distanceMax'] == 860 and field['random']['firstQuadrant'] == 2
    assert field['slow']['normalAbility'] == 'A10T' and field['slow']['scepterAbility'] == 'A2S6' and field['slow']['normalBasisPoints'] == 3000 and field['slow']['scepterBasisPoints'] == 5000 and field['slow']['durationMs'] == 1000 and field['slow']['buff']['id'] == 'B09J'
    assert field['scepter']['ability'] == 'A0AV' and field['scepter']['upgradeAbility'] == 'A0U3' and field['scepter']['replacementFields']['DataC1'] == 'A03R,A0AV'
    assert [rank['damage'] for rank in field['scepter']['levels']] == [170, 250, 310] and len(field['scepter']['itemIds']) > 50
    assert field['endcastSlowAndDrawsBeforeStop'] and field['currentBaseAbilityControlsSlow'] and field['endcastRandomDraws'] == 2 and field['casterSpecificEndcast']
    assert field['casterEffect']['model'] == r'effects\freezing field.mdx' and field['casterEffect']['attachment'] == 'chest' and field['explosionEffect']['model'] == r'effects\snowyblizzardtarget.mdx'
    sound = data['explicitSounds']['crystalMaidenField']
    assert sound['paths'] == [r'abilities\spells\human\blizzard\blizzardloop1.wav'] and sound['source']['looping'] and sound['source']['is3d'] and sound['source']['volume'] == 127 and sound['source']['durationMs'] == 4000 and sound['source']['sharedHandle'] == 'DC'
    report['cases'].append('d53-d33-d23-do3-original-quadrants-endcast-rng-ca1-scepter-slow-captured-damage-models-and-global-dc-loop')
    for ability in skills.values():
        assert ability['pendingNativeChecks'] and ability['nativeRuntimeObserved'] is False
    assert data['nativeRuntimeObserved'] is False and len(data['pendingNativeChecks']) >= 12
    report.update({'passed': True, 'sourceFunctions': combat.functions, 'resources': data['resources'], 'hero': hero})
    (out / 'data.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
