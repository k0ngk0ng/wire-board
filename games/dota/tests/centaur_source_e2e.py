import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/centaur'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated original Centaur hero, AOws object data, A33/A43 return, A73 double edge and AC3 stampede script', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from centaur_data import build_centaur
    combat = CombatData(AssetStore(root))
    data = build_centaur(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'centaur', 'id': 'H000', 'abilities': ['A00S', 'A2ON', 'A00V', 'A2O6'], 'tavern': 'n01B', 'button': [2, 0]}
    hero = build_hero(combat, data['heroSpec'])
    assert hero['properName'] == 'Bradwarden' and hero['model'] == r'units\creeps\centaurkhan\centaurkhan.mdx' and hero['modelScale'] == '1.75'
    assert hero['attributesLevel1'] == {'STR': 23, 'AGI': 15, 'INT': 15} and hero['attributeGainHundredths'] == {'STR': 380, 'AGI': 200, 'INT': 160}
    assert hero['castPointMs'] == 500 and hero['castBackswingMs'] == 510 and hero['baseAttackPointMs'] == 300
    report['cases'].append('original-H000-Bradwarden-tavern-buttons-model-primary-attributes-and-cast-timing')
    stomp = data['abilities']['A00S']
    assert stomp['nativeFields']['code'] == 'AOws' and stomp['target'] == 'none' and stomp['hotkey'] == 'F' and stomp['button'] == [0, 2]
    assert [value['damageHundredths'] for value in stomp['levels']] == [10000, 15000, 20000, 25000]
    assert [value['durationMs'] for value in stomp['levels']] == [2000, 2250, 2500, 2750] and all(value['mana'] == 130 and value['cooldownMs'] == 13000 and value['aoe'] == 315 for value in stomp['levels'])
    assert stomp['targetTypes'] == ['ground', 'organic'] and stomp['buff']['id'] == 'BPSE' and stomp['effect']['model'] == r'abilities\spells\orc\warstomp\warstompcaster.mdx' and stomp['animation'] == 'spell,slam'
    report['cases'].append('four-original-hoof-stomp-ranks315-radius-ground-organic-bpse-and-native-art')
    edge = data['abilities']['A2ON']
    assert edge['target'] == 'unit' and edge['hotkey'] == 'D' and edge['animation'] == 'spell,throw' and edge['scriptRadius'] == 215
    assert [value['damageHundredths'] for value in edge['levels']] == [17500, 25000, 32500, 40000]
    assert all(value['mana'] == 0 and value['cooldownMs'] == 8000 and value['castRange'] == 150 for value in edge['levels'])
    assert edge['selfDamageThresholdBasisPoints'] == 7500 and edge['selfDamageAdjustmentHundredths'] == 1000
    assert edge['casterEffect']['model'] == r'war3mapimported\doubleedgecaster.mdx' and edge['casterEffect']['attachment'] == 'hand,right' and edge['effect']['model'] == r'war3mapimported\doubleedgetarget.mdx'
    assert edge['simulationProfile']['nonpositiveTransformedDamage'] == 'zero-native-negative-admission-pending'
    report['cases'].append('literal-A73-target-centered215-splash-threefourths-self-transform-and-independent-original-models')
    returned = data['abilities']['A00V']
    assert returned['target'] == 'passive' and returned['kind'] == 'passive' and returned['nativeFields']['code'] == 'AEah'
    assert [value['baseDamageHundredths'] for value in returned['levels']] == [1600, 1800, 2000, 2200] and [value['strengthDamageBasisPoints'] for value in returned['levels']] == [2600, 3400, 4200, 5000]
    assert returned['excludedAttackerType'] == 'n0F5' and returned['excludedMarker'] == 'A04R' and returned['excludedMarkerLevel'] == 1
    assert returned['attackPhase'] == 'EVENT_PLAYER_UNIT_ATTACKED' and returned['damageProfile']['p6iMode'] == 2
    report['cases'].append('A33-A43-return-attack-start-exact-marker-and-current-strength-physical-profile')
    ultimate = data['abilities']['A2O6']
    assert ultimate['target'] == 'none' and ultimate['hotkey'] == 'T' and [value['cooldownMs'] for value in ultimate['levels']] == [90000, 75000, 60000]
    assert all(value['mana'] == 100 and value['strengthMultiplier'] == value['rank'] for value in ultimate['levels'])
    assert ultimate['durationMs'] == 3750 and ultimate['tickMs'] == 50 and ultimate['terminalEvaluation'] == 75 and ultimate['collisionRadius'] == 130
    assert ultimate['speedAbility'] == 'A2O4' and ultimate['speedBasisPoints'] == 100000 and ultimate['buff'] == 'B0GB'
    assert ultimate['slowAbility'] == 'A2OL' and ultimate['slowSpellbook'] == 'A2OK' and ultimate['slowBuff'] == 'B0GF' and ultimate['slowDurationMs'] == 1500 and ultimate['slowBasisPoints'] == 10000
    assert ultimate['impactMarker'] == 4332 and ultimate['impactMarkerDurationMs'] == 3750 and ultimate['initialDelayMs'] == 0 and ultimate['footEffects'][0]['attachment'] == 'foot,left' and ultimate['footEffects'][1]['attachment'] == 'foot,right'
    assert all(isinstance(path, str) for definition in data['abilities'].values() for path in definition['effects'])
    assert ultimate['sound'] in data['explicitSounds'] and data['explicitSounds'][ultimate['sound']]['paths'] == [r'abilities\spells\other\stampede\stampedecaster1.wav'] and len(ultimate['ancientExceptions']) == 8
    report['cases'].append('AE3-CN1-AD3-AC3-AA3-original-captured-allies75-evaluations-twofeet-marker-and-native-slow')
    for definition in data['abilities'].values():
        assert definition['nativeRuntimeObserved'] is False and definition['pendingNativeChecks']
    report.update(passed=True, resources=data['resources'], sourceFunctions=combat.functions, hero=hero)
    (out / 'data.json').write_text(json.dumps(data, sort_keys=True, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, sort_keys=True, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
