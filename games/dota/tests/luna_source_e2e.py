import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/luna'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated 6.83d Luna object tables, native weapon/research facts and complete Eclipse JASS', 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from luna_data import build_luna
    combat = CombatData(AssetStore(root))
    data = build_luna(combat)
    assert data['heroSpec'] == {'key': 'luna', 'id': 'E005', 'abilities': ['A042', 'A041', 'A062', 'A054'], 'tavern': 'n01N', 'button': [0, 1]}
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    skills = data['abilities']
    assert set(skills) == {'A042', 'A041', 'A062', 'A054'}
    assert [skills[ident]['button'] for ident in data['heroSpec']['abilities']] == [[slot, 2] for slot in range(4)]
    assert [skills[ident]['target'] for ident in data['heroSpec']['abilities']] == ['unit', 'passive', 'passive', 'none']
    beam = skills['A042']
    assert [level['damage'] for level in beam['levels']] == [75, 150, 225, 300]
    assert [level['mana'] for level in beam['levels']] == [90, 100, 110, 120]
    assert all(level['castRange'] == 800 and level['cooldownMs'] == 6000 and level['stunMs'] == 600 for level in beam['levels'])
    assert beam['projectileSpeed'] == 0 and beam['effect']['model'] == r'effects\eclipse.mdx'
    assert beam['effect']['attachment'] == 'origin' and beam['soundLabel'] == 'ScoutDeath'
    report['cases'].append('original-command-slots-and-four-rank-native-lucent-beam')
    glaive = skills['A041']
    assert [level['additionalTargets'] for level in glaive['levels']] == [1, 2, 3, 6]
    assert [level['totalTargets'] for level in glaive['levels']] == [2, 3, 4, 7]
    assert glaive['upgrade'] == 'Remg' and glaive['nativeUpgrade']['effect1'] == 'ratc'
    assert glaive['weaponType'] == 'mbounce' and glaive['radius'] == 500 and glaive['speed'] == 900
    assert glaive['damageLossBasisPoints'] == 3500 and glaive['retainedDamageBasisPoints'] == 6500
    assert glaive['projectile'] == r'abilities\weapons\sentinelmissile\sentinelmissile.mdx'
    assert not glaive['nativeBounceSelectionObserved']
    report['cases'].append('native-mbounce-research-target-count-speed-and-loss')
    blessing = skills['A062']
    assert [level['damageBonus'] for level in blessing['levels']] == [14, 22, 30, 38]
    assert all(level['aoe'] == 900 for level in blessing['levels'])
    assert blessing['affectsMelee'] and blessing['affectsRanged'] and blessing['flatBonus']
    assert 'hero' in blessing['targetTypes']
    assert blessing['sightUpgrade']['id'] == 'R00I' and blessing['sightUpgrade']['bonus'] == 1000
    assert blessing['sightUpgrade']['eligibleUnitTypes'] == ['E005']
    assert blessing['buff']['id'] == 'B01W' and blessing['ownerEffect']['model'] == r'abilities\spells\nightelf\trueshotaura\trueshotaura.mdx'
    report['cases'].append('flat-hero-only-blessing-and-self-only-sight-research')
    eclipse = skills['A054']
    assert [level['beams'] for level in eclipse['levels']] == [5, 8, 11]
    assert [level['mana'] for level in eclipse['levels']] == [150, 200, 250]
    assert [level['cooldownMs'] for level in eclipse['levels']] == [160000, 150000, 140000]
    assert eclipse['periodMs'] == 600 and eclipse['initialEvaluation']
    assert eclipse['perTargetLimit'] == 4 and eclipse['radius'] == 700
    assert eclipse['unitEffectMs'] == 3000 and eclipse['groundEffectMs'] == 1500
    assert eclipse['effect']['sequence'] == 'birth' and eclipse['effect']['releaseSequence'] == 'death' and eclipse['effect']['releaseMs'] == 2000
    assert eclipse['ignoredUnitType'] == 'u009' and eclipse['beamDamagePerRank'] == 75
    assert eclipse['unusedRandomRanges'] == [[200, 350], [200, 350], [1, 2]]
    assert eclipse['night']['ability'] == 'A1T6' and eclipse['night']['nativeCode'] == 'AIct' and eclipse['night']['durationMs'] == 10000
    assert eclipse['scepter']['ability'] == 'A00U' and eclipse['scepter']['upgradeAbility'] == 'A0UF'
    assert [level['beams'] for level in eclipse['scepter']['levels']] == [6, 10, 14]
    assert eclipse['scepter']['perTargetLimit'] == 60 and 'I002' in eclipse['scepter']['itemIds']
    assert not eclipse['nativeEvaluationCountObserved']
    assert eclipse['evaluationCounterProfile']['observed'] is False
    assert eclipse['evaluationCounterProfile']['incrementOnExplicitEvaluation'] is False
    assert eclipse['evaluationCounterProfile']['incrementBeforeCondition'] is True
    assert eclipse['evaluationCounterProfile']['staticVerified'] is True
    assert 'ev_d7744670cba5c78f3ecb8b2f931096e893a764c50341d3b990a45d9127d77311' in eclipse['evaluationCounterProfile']['evidenceIds']
    report['cases'].append('complete-eclipse-pulses-filters-random-draws-night-and-scepter')
    expected = {'XG3', 'XH3', 'XX3', 'XY3', 'XZ3', 'RKI', 'CI1', 'P6I', 'U4I', 'U5I', 'U6I', 'U7I', 'ED1', 'EF1', 'EH1', 'F9O', 'main'}
    assert expected <= combat.functions.keys()
    assert all(path in combat.resources and combat.store.contains(path) for path in data['resources'])
    assert not data['nativeRuntimeObserved']
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    report.update(passed=True, resources=data['resources'], source={'members': combat.members, 'functions': combat.functions}, pendingNativeChecks=data['pendingNativeChecks'])
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources'])}))
