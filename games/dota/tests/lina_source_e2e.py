import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/lina'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic 6.83d Lina objects, complete JASS and original resources', 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from lina_data import build_lina
    combat = CombatData(AssetStore(root))
    data = build_lina(combat)
    assert data['heroSpec'] == {'key': 'lina', 'id': 'H004', 'abilities': ['A01F', 'A027', 'A18X', 'A01P'], 'tavern': 'n008', 'button': [0, 2]}
    assert data['appearance']['properNames'] == ['Lina Inverse']
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in data['heroSpec']['abilities']] == ['point', 'point', 'passive', 'unit']
    dragon = skills['A01F']
    assert [rank['damage'] for rank in dragon['levels']] == [110, 180, 250, 320]
    assert [rank['mana'] for rank in dragon['levels']] == [100, 115, 130, 145]
    assert all(rank['cooldownMs'] == 8500 and rank['castRange'] == 800 for rank in dragon['levels'])
    assert dragon['speed'] == 1200 and dragon['distance'] == 800 and dragon['initialRadius'] == 275 and dragon['finalRadius'] == 200 and dragon['maximumDamage'] == 99999
    assert dragon['projectile']['model'] == r'units\human\phoenix\phoenix.mdx' and not dragon['simulationProfile']['nativeObserved']
    assert dragon['fieldDefinitions']['Osh3']['label'] == '距离' and dragon['fieldDefinitions']['Osh4']['label'] == '最终区域'
    report['cases'].append('original-aosh-damage-speed-distance-width-budget-and-explicit-native-geometry-profile')
    array = skills['A027']
    assert [rank['damage'] for rank in array['levels']] == [120, 160, 200, 240]
    assert [rank['stunMs'] for rank in array['levels']] == [1600, 1900, 2200, 2500]
    assert [rank['mana'] for rank in array['levels']] == [100, 110, 120, 130]
    assert all(rank['castRange'] == 625 and rank['cooldownMs'] == 7000 and rank['aoe'] == 225 for rank in array['levels'])
    assert array['impactDelayMs'] == 500 and array['summonDurationMs'] == 2000
    assert array['proxy']['id'] == 'e00T' and array['proxy']['hp'] == 100 and array['proxy']['nativeAbilityIds'] == ['A04R', 'Aloc']
    assert array['proxy']['sight'] == {'day': 0, 'night': 0} and array['effect']['model'].endswith('flamestrike1.mdx')
    assert array['stunBuff']['id'] == 'BPSE' and not array['nativeTimingObserved']
    report['cases'].append('native-inferno500ms-ground225-stun-and-original-two-second-invisible-proxy')
    soul = skills['A18X']
    assert soul['triggerAbilityIds'] == ['A01F', 'A027', 'A01P', 'A09Z'] and soul['registeredOnRealFirstLearnOnly']
    assert soul['nativeEvasionBasisPoints'] == [0, 0, 0, 0]
    expected = [['A18Y', 'A18Z', 'A19J'], ['A19I', 'A19H', 'A19G'], ['A19K', 'A19E', 'A19D'], ['A19L', 'A196', 'A195']]
    for rank, definition in enumerate(soul['ranks']):
        assert [stage['ability'] for stage in definition['stages']] == expected[rank]
        assert [stage['attackBasisPoints'] for stage in definition['stages']] == [(rank * 15 + 40) * 100 * stack for stack in [1, 2, 3]]
        assert [stage['moveBasisPoints'] for stage in definition['stages']] == [(rank + 5) * 100 * stack for stack in [1, 2, 3]]
        assert all(stage['durationMs'] == 10000 and stage['buff']['attachments'] == ['hand,left', 'hand,right'] for stage in definition['stages'])
        assert definition['transitions'][-1]['ability'] == definition['stages'][2]['ability']
    assert not soul['simulationProfile']['nativeBloodlustStackingObserved']
    report['cases'].append('twelve-original-bloodlust-stages-x53-transition-graph-ten-second-refresh-and-dual-hands')
    laguna = skills['A01P']
    assert [rank['damage'] for rank in laguna['levels']] == [450, 675, 950]
    assert [rank['mana'] for rank in laguna['levels']] == [280, 420, 680]
    assert [rank['cooldownMs'] for rank in laguna['levels']] == [70000, 60000, 50000]
    assert all(rank['castRange'] == 600 for rank in laguna['levels'])
    upgraded = laguna['scepter']
    assert upgraded['ability'] == 'A09Z' and upgraded['upgradeAbility'] == 'A0TP'
    assert [rank['damage'] for rank in upgraded['levels']] == [450, 675, 950]
    assert [rank['mana'] for rank in upgraded['levels']] == [280, 420, 640]
    assert all(rank['castRange'] == 900 for rank in upgraded['levels']) and upgraded['nativeDamage'] == 0
    assert upgraded['scriptDamageImmediate'] and upgraded['etherealAbilities'] == ['Aetl', 'B01N']
    assert upgraded['nativeDamageProfile']['damageType'] == 'DAMAGE_TYPE_UNIVERSAL' and upgraded['etherealDamageProfile']['damageType'] == 'DAMAGE_TYPE_MAGIC'
    assert {'I00O', 'I0AY'} <= set(upgraded['itemIds'])
    assert laguna['castStartError']['text'] == 'Target is magic immune' and laguna['castStartError']['normalAbilityOnly']
    assert laguna['castStartError']['nativeText'] == {'xBasisPoints': 5000, 'yBasisPoints': -10000, 'durationMs': 2000, 'prefix': '|cffffcc00', 'suffix': '|r', 'clearExisting': True}
    assert laguna['spellBlockBuffs'] == ['B0BI', 'BNss', 'B0EV'] and laguna['lightning']['type'] == 'CLPB'
    assert data['explicitSounds']['linaMagicImmune']['paths'] == [r'sound\interface\error.wav']
    report['cases'].append('normal-rki-start-cancel-versus-zero-native-damage-immediate-scepter-p6i7-and-original-rank-three640mana')
    expected_functions = {'X53', 'X83', 'XA3', 'XB3', 'XC3', 'XD3', 'XE3', 'XF3', 'TK1', 'TL1', 'WF1', 'P6I', 'NNI', 'RKI', 'PJI', 'PZI', 'EF1', 'ED1', 'EH1', 'F9O', 'main'}
    assert expected_functions <= combat.functions.keys()
    assert all(path in combat.resources and combat.store.contains(path) for path in data['resources'])
    assert not data['nativeRuntimeObserved'] and data['pendingNativeChecks']
    report['cases'].append('authenticated-functions-original-art-audio-manifest-and-explicit-native-limits')
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    report.update(passed=True, resources=data['resources'], source={'members': combat.members, 'functions': combat.functions}, pendingNativeChecks=data['pendingNativeChecks'])
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources'])}))
