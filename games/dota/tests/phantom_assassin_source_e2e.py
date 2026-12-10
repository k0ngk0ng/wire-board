import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/phantom-assassin'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Phantom Assassin objects, complete skill JASS, pure-damage flags and original resources', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from phantom_assassin_data import build_phantom_assassin
    combat = CombatData(AssetStore(root))
    data = build_phantom_assassin(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'phantomAssassin', 'id': 'Ewar', 'abilities': ['A0YM', 'A0PL', 'A03P', 'A03Q'], 'tavern': 'n005', 'button': [1, 1]}
    assert data['appearance']['properNames'] == ['Mortred']
    assert build_hero(combat, data['heroSpec'])['attackProjectileSpeed'] == 0
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in data['heroSpec']['abilities']] == ['unit', 'unit', 'passive', 'passive']
    dagger = skills['A0YM']
    assert [rank['damage'] for rank in dagger['levels']] == [60, 100, 140, 180]
    assert [rank['heroDamage'] for rank in dagger['levels']] == [30, 50, 70, 90]
    assert [rank['mana'] for rank in dagger['levels']] == [30, 25, 20, 15]
    assert all(rank['castRange'] == 1200 and rank['cooldownMs'] == 6000 and rank['moveSlowBasisPoints'] == 5000 and rank['attackSlowBasisPoints'] == 0 and rank['slowMs'] == rank['rank'] * 1000 for rank in dagger['levels'])
    assert dagger['damageProfile'] == {'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': True, 'p6iMode': 3}
    assert dagger['simulationProfile']['damage'] == 'pure-with-native-p6i3-flags' and 'pure damage' in dagger['nativeTooltip']
    assert dagger['critical']['chanceBasisPoints'] == 1500 and dagger['critical']['comparison'] == 'strict-less-than' and dagger['critical']['rankReadAt'] == 'impact'
    assert dagger['critical']['distribution'] == 'independent-uniform-jass-getrandomreal' and dagger['critical']['doesNotUseAttackPrd']
    flight = dagger['projectile']
    assert flight['id'] == 'h010' and flight['model'] == r'abilities\weapons\wardenmissile\wardenmissile.mdx'
    assert flight['height'] == 65 and flight['sight'] == {'day': 600, 'night': 600} and flight['nativeAbilityIds'] == ['A04R', 'Arav', 'Aloc']
    assert flight['speed'] == 1200 and flight['periodMs'] == 30 and flight['stepWorld'] == 36 and flight['deathMs'] == 3340
    assert flight['disjointNativeInteger'] == 4422 and flight['disjointable'] and flight['moveBeforeArrivalTest'] and not flight['continuesAfterTargetDeath']
    assert dagger['slow']['ability'] == 'A0YL' and dagger['slow']['buff']['id'] == 'B092' and dagger['slow']['proxy']['id'] == 'e00E'
    assert dagger['floatingText'] == {'textExpression': 'I2S(R2I(PAI))+"!"', 'anchor': 'target', 'height': 64, 'fontSizeMillionths': 20000, 'velocityMillionths': [0, 35500], 'fadeMs': 2000, 'lifetimeMs': 3000, 'colorRgba': [255, 0, 0, 255], 'visibility': 'target-visible-to-local-or-observer', 'permanent': False}
    report['cases'].append('source-ul4-captured-dagger-rank-impact-coup-independent15-pure-p6i3-slow-and-h010-native-flight')
    strike = skills['A0PL']
    assert [rank['cooldownMs'] for rank in strike['levels']] == [14000, 11000, 8000, 5000]
    assert all(rank['mana'] == 50 and rank['castRange'] == 1000 for rank in strike['levels'])
    assert strike['targetTypes'] == ['air', 'ground', 'notself', 'organic']
    assert strike['speedAbility'] == 'A1CO' and strike['attackBasisPoints'] == 13000 and strike['durationMs'] == 3000 and strike['attackLimit'] == 4
    assert strike['positioning'] == 'exact-target-setunitx-setunity' and not strike['scriptSpellBlockCheck'] and not strike['scriptDisjoint']
    assert strike['effect']['model'] == r'war3mapimported\phantomstrike.mdx'
    report['cases'].append('source-ur4-friendly-enemy-exact-transport-a1co130ias-ut4-four-starts-switch-death-or-three-seconds')
    blur = skills['A03P']
    assert [rank['evasionBasisPoints'] for rank in blur['levels']] == [2000, 3000, 4000, 5000]
    assert blur['periodMs'] == 100 and blur['radius'] == 1625 and blur['transitionEvaluations'] == 8
    assert blur['registeredOnRealFirstLearnOnly'] and blur['auraAbility'] == 'A13F' and blur['buff']['id'] == 'B0A2'
    assert blur['opacityByte'] == 63 and blur['transparencyPercent'] == 75 and blur['nativeInteger'] == 4302
    assert blur['smokeContainer'] == 'A20S' and blur['doesNotApplyInvisibility']
    stacking = blur['stacking']
    assert stacking['function'] == 'GT1' and stacking['container'] == 'A2V2' and stacking['ability'] == 'A2V3' and stacking['quantumBasisPoints'] == 500
    assert [entry['remainingBasisPoints'] for entry in stacking['items']] == [7500, 6500, 7500]
    assert [entry['inventoryIds'] for entry in stacking['items']] == [['I0J7', 'I0J6'], ['I0AH', 'I0AI'], ['I0OU', 'I0OV']]
    assert stacking['otherAbility'] == 'A0MX' and stacking['dropRefresh'] == 'GU1-zero-timer-GQ1'
    assert stacking['arithmetic'] == 'float32-each-operation-then-R2I-level' and stacking['refreshOnRelevantInventoryOnly']
    assert blur['evasionRandom']['source'] == 'native-static-cabilityevasion-uniform'
    assert blur['evasionRandom']['scope'] == 'game-channel-2' and not blur['evasionRandom']['nativeObserved']
    assert blur['evasionRandom']['drawScale'] == 8388608 and blur['evasionRandom']['staticVerified']
    assert 'simulationEvasionPrd' not in blur
    report['cases'].append('source-uu4-eight-poll-blur-cb1-hidden-hero-proximity-alt-icon-and-float32-gt1-item-quantization')
    coup = skills['A03Q']
    assert [rank['chanceBasisPoints'] for rank in coup['levels']] == [1500, 1500, 1500]
    assert [rank['criticalBasisPoints'] for rank in coup['levels']] == [23000, 34000, 45000]
    assert coup['nativeFields']['code'] == 'AOcr' and coup['scepter'] == {'supported': False, 'source': 'EF1', 'hero': 'Ewar'}
    assert coup['simulationPrd']['coefficientBasisPoints'] == 320 and not coup['simulationPrd']['nativeObserved']
    assert coup['simulationPrd']['source'] == 'native-static-critical-coefficient-table' and coup['simulationPrd']['drawScale'] == 8388608
    assert coup['simulationPrd']['staticVerified'] and coup['simulationPrd']['comparison'] == 'less-than-or-equal'
    report['cases'].append('native-aocr15-and-three-multipliers-original-static-prd-table-without-scepter')
    for name in ['UL4', 'UN4', 'US4', 'LZ1', 'IJ1', 'ID1', 'UR4', 'UT4', 'UP4', 'LV1', 'UQ4', 'UU4', 'II5', 'I15', 'LH1', 'CB1', 'CI1', 'GT1', 'GU1', 'GQ1', 'H01', 'F01', 'UYI', 'P6I', 'NNI', 'EF1', 'main']:
        assert name in combat.functions
    for ability in skills.values():
        assert ability['pendingNativeChecks'] and not ability['nativeRuntimeObserved']
    for path in data['resources']:
        assert combat.store.contains(path)
        combat.read(path)
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (out / 'source-members.json').write_text(json.dumps({'functions': combat.functions, 'members': combat.members}, indent=2) + '\n')
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
