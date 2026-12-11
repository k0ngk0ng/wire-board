import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/venomancer'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated original6.83d Venomancer four skills, source geometry/timers, ward objects, actual Scepter and original MDX/BLP/audio', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from venomancer_data import build_venomancer
    combat = CombatData(AssetStore(root))
    data = build_venomancer(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'venomancer', 'id': 'EC57', 'abilities': ['A173', 'A0MY', 'A0MS', 'A013'], 'tavern': 'n005', 'button': [1, 2]}
    hero = build_hero(combat, data['heroSpec'])
    assert hero['properNames'] == ['Lesale Deathbringer'] and hero['vertexColor'] == [150, 200, 255]
    assert hero['model'] == r'units\critters\hydralisk\hydralisk.mdx' and hero['range'] == 450 and hero['attackProjectileSpeed'] == 900
    assert [data['abilities'][ident]['target'] for ident in data['heroSpec']['abilities']] == ['point', 'passive', 'point', 'none']
    gale, sting, ward, nova = [data['abilities'][ident] for ident in data['heroSpec']['abilities']]
    assert all(level['mana'] == 125 and level['cooldownMs'] == 22000 and level['castRange'] == 800 for level in gale['levels'])
    assert [level['initialDamageHundredths'] for level in gale['levels']] == [2500, 5000, 7500, 10000]
    assert [level['dotDamageHundredths'] for level in gale['levels']] == [0, 3000, 6000, 9000]
    assert gale['proxy']['id'] == 'h07K' and gale['proxy']['modelScale'] == '2' and gale['proxy']['defaultFlyHeightFixed'] == 25600
    assert gale['periodUs'] == 25000 and gale['stepFixed'] == 30 * 256 and gale['maximumMoves'] == 28 and gale['cleanupEvaluation'] == 29
    assert gale['enumRadius'] == 150 and gale['enumeratesBeforeMovement'] and gale['trailEveryEvaluations'] == 3 and gale['trail']['id'] == 'o01W'
    assert gale['mapBounds'] == [-7502, -7886, 7502, 7374]
    assert gale['slow']['ability'] == 'A17N' and gale['slow']['buff']['id'] == 'B0AQ' and gale['slow']['durationMs'] == 15100
    assert gale['slowProxy']['globalEntryProfile']['actions'][-1]['durationMs'] == 20000
    assert gale['slow']['nearZeroFactorMillionths'] == 1000
    assert gale['slow']['moveSlowBasisPoints'] == 5000 and gale['slow']['attackSlowBasisPoints'] == 0 and gale['slow']['decayPower'] == 3 and gale['slow']['recoveryPeriodMs'] == 1000
    assert gale['dotPeriodUs'] == 3000000 and gale['dotExecutions'] == 5 and gale['dotCleanupEvaluation'] == 6
    assert gale['floatingText']['colorRgba'] == [160, 255, 0, 230] and gale['floatingText']['height'] == 64
    sound = data['explicitSounds']['venomancerGale']
    assert sound['paths'] == [r'abilities\spells\nightelf\shadowstrike\shadowstrikebirth1.wav']
    assert sound['source']['pitchMilli'] == 1200 and sound['source']['durationMs'] == 2194 and sound['source']['volume'] == 127
    report['cases'].append('gn5-gj5-25ms28pre-move150captures-30steps-map-clamp-trails-gx5-gw5-native-a17n-cube-slow-text-and-ve-sound')
    assert sting['nativeFields']['code'] == 'Aven' and [level['damagePerSecondHundredths'] for level in sting['levels']] == [300, 700, 1200, 1500]
    assert [level['durationMs'] for level in sting['levels']] == [6000, 9000, 12000, 15000]
    assert [level['moveSlowBasisPoints'] for level in sting['levels']] == [1000, 1100, 1200, 1300]
    assert all(level['attackSlowBasisPoints'] == 0 and level['nativePoisonFlags'] == 8 for level in sting['levels'])
    assert sting['buffs'][0]['id'] == 'Bpoi' and sting['buffs'][1]['id'] == 'Bpsd'
    assert sting['nativeTooltipDamagePerSecond'] == [5, 10, 15, 20] and not sting['simulationProfile']['nativeObserved']
    assert sting['firstDelayUs'] == 10000 and sting['periodUs'] == 1000000
    assert sting['nativeDamageProfile']['damageTypeIndex'] == 11 and sting['nativeDamageProfile']['damageTypeMask'] == 2048
    assert sting['nativeDamageProfile']['attackTypeIndex'] == 0 and sting['nativeBuffFlags'] == 256
    assert sting['nativeTooltipWardDamageBasisPoints'] == 5000 and sting['simulationProfile']['wardDamageBasisPoints'] == 10000
    assert sting['nativeEngine']['staticVerified'] and not sting['nativeEngine']['finalDamageMatrixResolved']
    assert sting['nativeEngine']['refresh']['comparisonObserved']
    assert sting['nativeEngine']['refresh']['unconditionalLatestSourceRankRestartVerified'] is False
    report['cases'].append('original-aven-data-poison11-spells0-first10ms-period1s-bit8-ordinary-buff-and-same-raw-ward-tuple-with-final-matrix-pending')
    assert [level['unitId'] for level in ward['levels']] == ['o00T', 'o00U', 'o00V', 'o00W']
    assert all(level['mana'] == 20 and level['cooldownMs'] == 5000 and level['castRange'] == 850 and level['durationMs'] == 40000 for level in ward['levels'])
    wards = [data['summonedUnits'][level['unitId']] for level in ward['levels']]
    assert [unit['hp'] for unit in wards] == [75, 200, 325, 450] and [unit['attackMin'] for unit in wards] == [9, 17, 26, 34] and [unit['attackMax'] for unit in wards] == [11, 21, 32, 42]
    assert all(unit['moveSpeed'] == 0 and unit['range'] == 600 and unit['attackTimeMs'] == 1500 and unit['attackProjectileSpeed'] == 1900 and unit['attackType'] == 'pierce' for unit in wards)
    assert all(unit['nativeAbilityIds'] == ['A12G', 'A04R', 'ACmi'] and unit['sight'] == {'day': 1200, 'night': 800} for unit in wards)
    assert ward['stingCopiedOnlyOnSummon'] and ward['stingAbility'] == 'A0MY'
    report['cases'].append('original-aowd-four-real-ward-objects-hp-dice-1900snap-missile-immunity-zero-speed40s-and-ho5-rank-copy')
    assert [level['damagePerTickHundredths'] for level in nova['levels']] == [3600, 5800, 8100]
    assert [level['damageExecutions'] for level in nova['levels']] == [12, 14, 15]
    assert [level['damagePerTickHundredths'] for level in nova['scepter']['levels']] == [5800, 8100, 10800]
    assert [level['damageExecutions'] for level in nova['scepter']['levels']] == [14, 15, 16]
    assert [level['cooldownMs'] for level in nova['levels']] == [140000, 120000, 100000] and [level['cooldownMs'] for level in nova['scepter']['levels']] == [140000, 120000, 60000]
    assert nova['scepter']['bookAbility'] == 'A0UB' and nova['scepter']['upgradeAbility'] == 'A0UA' and nova['scepter']['ability'] == 'A0A6' and nova['scepter']['nativeItem']['id'] == 'I016'
    assert nova['rayCount'] == 18 and nova['angleStepDegrees'] == 20 and nova['destinationDistance'] == 675 and nova['waveLifetimeUs'] == 1150000
    assert nova['proxy']['id'] == 'e017' and nova['proxy']['moveSpeed'] == 500 and nova['capturePeriodUs'] == 30000 and nova['captureRadius'] == 281
    assert nova['immediateEvaluate'] and nova['damagePeriodUs'] == 1000000 and nova['markerAbility'] == 'A1W5' and nova['buff']['id'] == 'B028'
    assert nova['heroLifeFactorBasisPoints'] == 7500 and nova['otherLifeFactorBasisPoints'] == 10000 and nova['rawLifePaddingHundredths'] == 200
    assert nova['nativeSummon']['unit']['id'] == 'e00E' and not nova['nativeSummon']['durationResolved']
    assert nova['nativeSummon']['unit']['globalEntryProfile']['unitTypes'] == ['e00E', 'e022']
    report['cases'].append('h05-gu5-gq5-18moving-original-e017-ray-captures-gr5-immediate-gt5-original-nonlethal-cap-real-i016-scepter-and-implicit-anSG-profile')
    for name in ['GN5', 'GJ5', 'GY5', 'GX5', 'GW5', 'GS5', 'M91', 'H05', 'H15', 'GU5', 'GQ5', 'GP5', 'GR5', 'GT5', 'MA1', 'HO5', 'H25', 'MB1', 'CH1', 'CA1', 'CI1', 'IC1', 'P6I', 'UYI', 'IO1', 'PTI', 'PUI', 'EF1', 'ED1', 'EH1', 'IA1', 'main']:
        assert name in combat.functions
    for ability in data['abilities'].values():
        assert ability['pendingNativeChecks'] and ability['nativeRuntimeObserved'] is False
    for path in data['resources']:
        assert combat.store.contains(path)
        combat.read(path)
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (out / 'source-members.json').write_text(json.dumps({'functions': combat.functions, 'members': combat.members}, indent=2) + '\n')
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
