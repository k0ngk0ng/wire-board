import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/faceless-void'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Original EC45 catalog, four original abilities, V/W4 scripts and declared original resources; independent preparation only', 'nativeRuntimeObserved': False, 'releaseReady': False, 'selectableReady': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from faceless_void_data import build_faceless_void
    combat = CombatData(AssetStore(ROOT))
    data = build_faceless_void(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    catalog = json.loads((ROOT / '.local/dota/research/hero-catalog.json').read_bytes())
    assert len(catalog['heroes']) == 112 and catalog['heroes']['EC45']['index'] == 69
    assert catalog['source']['mapSha256'] == combat.store.archives[0].sha256
    assert catalog['heroes']['EC45']['abilities'] == ['A0LK', 'A0CZ', 'A081', 'A0J1']
    assert catalog['heroes']['EC45']['registration']['sourceFunction'] == 'ZE1'
    assert data['heroSpec'] == {'key': 'facelessVoid', 'id': 'EC45', 'abilities': ['A0LK', 'A0CZ', 'A081', 'A0J1'], 'tavern': 'n0LI', 'button': [2, 0]}
    hero = build_hero(combat, data['heroSpec'])
    assert hero['properNames'] == ['Gorzerk', 'Darkterror', 'Darkterror', 'Darkterror', 'Darkterror', 'Darkterror', 'Darkterror', 'Darkterror']
    assert hero['model'] == r'units\creeps\facelessone\facelessone.mdx' and hero['vertexColor'] == [255, 255, 150]
    assert hero['range'] == 128 and hero['weaponType'] == 'normal' and hero['baseAttackTimeMs'] == 1700 and hero['baseAttackPointMs'] == 500 and hero['castPointMs'] == 350
    assert data['appearance']['rawHeroAbilityOrder'] == ['A081', 'Aamk', 'A0CZ', 'A0LK', 'A0J1']
    report['cases'].append('original112-EC45-index69-tavern-four-button-sorted-skills-proper-name-pool-model-tint-and-native-melee')
    walk, backtrack, lock, sphere = (data['abilities'][ident] for ident in data['heroSpec']['abilities'])
    assert walk['nativeFields']['code'] == 'AUcs' and walk['target'] == 'unit-or-point'
    assert [level['castRange'] for level in walk['levels']] == [700, 900, 1100, 1300]
    assert [level['cooldownMs'] for level in walk['levels']] == [19000, 17000, 15000, 13000]
    assert all(level['mana'] == 90 for level in walk['levels'])
    assert walk['periodUs'] == 25000 and walk['stepFixed'] == 65 * 256 and walk['arrivalFixed'] == 55 * 256 and walk['enumRadius'] == 325
    assert walk['slowBookIds'] == ['A29A', 'A299', 'A29B', 'A298'] and walk['slowAbilityIds'] == ['A294', 'A295', 'A296', 'A297']
    assert [level['moveSlowBasisPoints'] for level in walk['levels']] == [2000, 3000, 4000, 5000] and walk['slowDurationUs'] == 3000000 and walk['liveSlowRank'] is True
    assert walk['proxy']['id'] == 'e00E' and walk['proxyAbility']['id'] == 'A0LA' and walk['slowBuff']['id'] == 'B05Q'
    assert walk['enumeratesBeforeSetPosition'] is True and walk['endColorRgba'] == [0, 255, 150, 255]
    report['cases'].append('TimeWalk-native-carrier-only-25ms65step55arrival325path-live-rank-three-second-Aspb-Aasl-slow-no-modern-health-rewind')
    assert backtrack['nativeFields']['code'] == 'AUts' and backtrack['registration'] == 'first-real-learn-rank1-damaged-action'
    assert [level['chancePercent'] for level in backtrack['levels']] == [10, 15, 20, 25]
    assert backtrack['random'] == {'minimum': 1, 'maximum': 100, 'comparison': 'inclusive'}
    assert backtrack['excludedBuff'] == 'BNdo' and backtrack['minimumLifeExclusiveHundredths'] == 100
    assert backtrack['lifeWrite'] == 'SetUnitState(LIFE, current LIFE + GetEventDamage())'
    assert data['nativeContracts']['damagedAction']['runtimeIntegrated'] is True
    report['cases'].append('Backtrack-W14-real-damaged-action-live-rank-inclusive1to100-life-strictly-over1-no-Doom-life-add-phase-explicit-pending')
    assert lock['nativeFields']['code'] == 'AHbh' and lock['buff']['id'] == 'B0C2'
    assert [level['nativeDamageHundredths'] for level in lock['levels']] == [4000, 5000, 6000, 7000]
    assert [level['nativeDamageBits'] for level in lock['levels']] == [0x42200000, 0x42480000, 0x42700000, 0x428c0000]
    assert lock['nativeProducer']['coefficientBits'] == [0x3c70d845, 0x3d03126f, 0x3d600d1c, 0x3da7bb30]
    assert lock['nativeProducer']['lifeProofSha256'] == '90cfc25cf4085999fa46bee5e37a5bbd7b154fe53230ee48bb7365e7a2c0d98a'
    assert [level['chanceBasisPoints'] for level in lock['levels']] == [1000, 1500, 2000, 2500]
    assert all(level['heroStunMs'] == 1000 and level['unitStunMs'] == 2000 for level in lock['levels'])
    assert lock['nativeProducer']['packet'] == {'attackTypeIndex': 0, 'damageTypeIndex': 17, 'damageMask': 0x20000, 'nativeDamageFlags': 0}
    assert lock['nativeProducer']['runtimeIntegrated'] is True and lock['nativeProducer']['staticConsumerVerified'] is True
    assert lock['nativeProducer']['nativeRuntimeObserved'] is False
    assert lock['scanPeriodUs'] == lock['effectPeriodUs'] == 100000 and lock['scanRadius'] == 450
    assert lock['activeFlag'] == 4280 and lock['sphereFlag'] == 4306 and lock['supplementProfile']['p6iMode'] == 1
    assert lock['supplementBaseHundredths'] == 3000 and lock['supplementPerRankHundredths'] == 1000
    report['cases'].append('TimeLock-real-A081-40to70-FORCE-AHbh-B0C2-fields100ms450scan-and-Chronosphere-flagged-P6I1-supplement-not-Slardar-watch')
    assert sphere['nativeFields']['code'] == 'ANcs' and sphere['proxy']['id'] == 'u00L'
    assert sphere['proxy']['missingUnusedIcon']['path'] == r'ReplaceableTextures\CommandButtons\BTNTimeStop.blp'
    assert combat.store.contains(sphere['proxy']['missingUnusedIcon']['path']) is False
    assert 'Aloc' in sphere['proxy']['nativeAbilityIds'] and sphere['proxy']['model'] == r'effects\chronospher_fx_mediumq.mdx'
    assert sphere['scriptRadius'] == 450 and sphere['periodUs'] == 100000
    assert [level['cleanupCount'] for level in sphere['levels']] == [41, 46, 51]
    assert sphere['sameOwnerExcluded'] is True and sphere['unpausedUnitType'] == 'EC45' and sphere['excludedMarker'] == 'A04R'
    assert sphere['scepter']['ability'] == 'A1D7' and sphere['scepter']['nativeInventoryItemId'] == 'I0JU'
    assert all(ident in sphere['scepter']['itemIds'] for ident in ['I0AY', 'I0JU', 'I016'])
    assert all(combat.tables['ItemData'][ident]['class'] == 'Permanent' and "Aghanim's Scepter" in combat.items[ident]['Name'] for ident in sphere['scepter']['itemIds'])
    assert all(level['cooldownMs'] == 60000 for level in sphere['scepter']['levels'])
    assert [level['cleanupCount'] for level in sphere['scepter']['levels']] == [41, 51, 61]
    assert sphere['liveScepterDurationBranch'] is True and sphere['capturesRank'] is True
    assert sphere['follower']['periodUs'] == 5000 and sphere['follower']['radiusExclusive'] == 450 and sphere['follower']['desiredSpeed'] == 1000
    assert sphere['sleepBuffsRemoved'] == ['BUsl', 'BUsp', 'BUst'] and data['nativeContracts']['movementSubstep']['runtimeIntegrated'] is True
    assert all(contract['runtimeIntegrated'] for contract in data['nativeContracts'].values())
    assert sphere['proxy']['sight'] == {'day': 425, 'night': 425}
    assert sphere['proxy']['trueSightRadius'] == int(sphere['proxy']['nativeAbilityDefinitions']['A21K']['Rng1']) == 450
    assert data['explicitSounds']['facelessVoidSphere']['source']['label'] == 'PossessionMissileHit'
    assert data['explicitSounds']['facelessVoidSphere']['paths'] == [r'abilities\spells\undead\possession\possessionmissilehit1.wav']
    report['cases'].append('Chronosphere-original-same-owner-summon-exemption-all-EC45-exception100ms-unpause-repause-count-plus1-live-Scepter-branch-and5ms-H61-contract')
    for name, expected in data['sourceFunctions'].items():
        assert hashlib.sha256(combat.function(name).encode('latin1')).hexdigest() == expected
    for resource in data['resources']:
        assert combat.store.contains(resource), resource
        combat.read(resource)
    assert not [missing for row in data['modelSoundEvents'].values() for missing in row['missingFiles']]
    data['hero'] = hero
    (OUT / 'data.json').write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
    (OUT / 'source-members.json').write_text(json.dumps(combat.members, ensure_ascii=False, indent=2) + '\n')
    report['resources'] = len(data['resources'])
    report['pendingNativeChecks'] = data['pendingNativeChecks']
    report['cases'].append('original-JASS-function-digests-declared-models-buffs-icons-SND-events-and-members-authenticated-no-registration-or-assets-written')
    report['passed'] = True
finally:
    (OUT / 'source.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(report, ensure_ascii=False))
