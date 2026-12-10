import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/zeus'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated 6.83d Zeus native objects, full JASS and original LightningData', 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from zeus_data import build_zeus
    combat = CombatData(AssetStore(root))
    data = build_zeus(combat)
    spec = data['heroSpec']
    assert spec['key'] == 'zeus' and spec['id'] == 'Hmbr'
    assert spec['abilities'] == ['A020', 'A2WQ', 'A0N5', 'A29G'] and spec['tavern'] == 'n008' and spec['button'] == [1, 1]
    assert data['appearance']['animationProperties'] == ['alternate']
    assert data['appearance']['properNames'] == ['Merlini', 'Zeus', 'Zeus', 'Zeus', 'Zeus', 'Zeus', 'Zeus', 'Zeus']
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in spec['abilities']] == ['unit', 'unit-or-point', 'passive', 'none']
    arc = skills['A020']
    assert [level['damage'] for level in arc['levels']] == [85, 100, 115, 145]
    assert [level['targets'] for level in arc['levels']] == [5, 7, 9, 15]
    assert [level['mana'] for level in arc['levels']] == [65, 70, 75, 80]
    assert all(level['cooldownMs'] == 1750 and level['castRange'] == 850 and level['aoe'] == 500 for level in arc['levels'])
    assert arc['nativeDamageAbility'] == 'A1FM' and arc['outerNativeTargets'] == 1 and arc['outerNativeDamage'] == 0
    assert arc['speed'] == 1500 and arc['damageLossBasisPoints'] == 0
    assert arc['proxy']['type'] == 'e02C' and arc['proxy']['followPeriodMs'] == 50 and arc['proxy']['followMs'] == 4050 and arc['proxy']['lifetimeMs'] == 10000
    assert arc['nativeTimingPending']
    report['cases'].append('outer-carrier-real-native-aocl-damage-count-radius-and-proxy-follow')
    bolt = skills['A2WQ']
    assert [level['damage'] for level in bolt['levels']] == [100, 175, 275, 350]
    assert [level['mana'] for level in bolt['levels']] == [75, 95, 115, 135]
    assert all(level['castRange'] == 700 and level['cooldownMs'] == 6000 and level['castTimeMs'] == 200 for level in bolt['levels'])
    assert bolt['groundSearchRadius'] == 350 and bolt['damageDelayMs'] == 250
    assert bolt['stun']['ability'] == 'A0R9' and bolt['stun']['durationMs'] == 10 and bolt['stun']['buff']['id'] == 'BSTN'
    assert bolt['reveal']['type'] == 'e000' and bolt['reveal']['durationMs'] == 4500
    assert bolt['reveal']['radius'] == bolt['reveal']['trueSightRadius'] == 750 and bolt['reveal']['height'] == 1000 and bolt['reveal']['fly']
    report['cases'].append('unit-or-point-source350-selection10ms-stun250ms-damage-and-original-reveal')
    field = skills['A0N5']
    assert [level['currentHealthBasisPoints'] for level in field['levels']] == [500, 700, 900, 1100]
    assert field['radius'] == 1225 and field['currentHealth'] and not field['nonlethalClamp']
    assert field['nativeDamageProfile'] == {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': True}
    assert field['effect']['attachment'] == 'overhead' and field['effect']['model'] == r'abilities\spells\other\forkedlightning\forkedlightningtarget.mdx'
    assert field['effect']['sequence'] == 'birth' and field['effect']['modelDurationMs'] == 934
    assert arc['impactEffect']['sequence'] == 'stand' and arc['impactEffect']['modelDurationMs'] == 800
    assert field['triggerAbilityIds'] == ['A2WQ', 'A020', 'A29G', 'A29H']
    assert field['registrationOrder'] == ['JT1', 'JR1', 'JP1', 'JQ1']
    report['cases'].append('current-health-field-rank1225-filter-and-source-damage-profile')
    wrath = skills['A29G']
    assert [level['damage'] for level in wrath['levels']] == [225, 350, 475]
    assert [level['mana'] for level in wrath['levels']] == [225, 325, 450]
    assert all(level['cooldownMs'] == 90000 and level['castTimeMs'] == 200 for level in wrath['levels'])
    assert wrath['excludedHeroTypes'] == ['H00J', 'N0MM'] and wrath['enumeratesDeadHeroes']
    assert wrath['reveal']['type'] == 'e039' and wrath['reveal']['radius'] == 1000 and wrath['reveal']['trueSightRadius'] == 900 and wrath['reveal']['durationMs'] == 3000
    assert wrath['reveal']['height'] == 1000 and wrath['reveal']['fly']
    assert wrath['scepter']['ability'] == 'A29H'
    assert [level['damage'] for level in wrath['scepter']['levels']] == [440, 540, 640]
    assert 'I00O' in wrath['scepter']['itemIds'] and 'I0AY' in wrath['scepter']['itemIds']
    assert not wrath['nativeDetectionTimingObserved']
    report['cases'].append('global-enumeration-native-damage-levels-scepter-and-separate-vision-detection')
    lightning = data['lightning']
    for ident, width in [('CLPB', 50), ('CLSB', 30)]:
        row = lightning[ident]
        assert row['texture'] == r'replaceabletextures\weather\lightning.blp'
        assert row['width'] == width and row['segmentLength'] == 100 and row['durationMs'] == 2000
        assert row['noiseBasisPoints'] == 500 and row['uvScaleBasisPoints'] == 5000 and row['color'] == [255, 255, 255, 255]
    expected = {'CH4', 'CX4', 'CY4', 'CZ4', 'CM4', 'CN4', 'CS4', 'CJ4', 'CK4', 'CL4', 'CD4', 'CE4', 'CF4', 'CG4', 'JT1', 'JR1', 'JP1', 'JQ1', 'WF1', 'UUI', 'PDI', 'PBI', 'AU1', 'AQ1', 'V51', 'RKI', 'NNI', 'StaticField_RawCode', 'StaticField_ArcLightningCode', 'StaticField_LightningCode', 'StaticField_WrathOfGodCode', 'StaticField_WrathOfGod2Code'}
    assert expected <= combat.functions.keys()
    assert all(path in combat.resources and combat.store.contains(path) for path in data['resources'])
    assert not data['nativeRuntimeObserved']
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    report.update(passed=True, resources=data['resources'], source={'members': combat.members, 'functions': combat.functions}, pendingNativeChecks=data['pendingNativeChecks'])
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources'])}))
