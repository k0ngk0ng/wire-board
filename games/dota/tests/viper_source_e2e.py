import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/viper'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Viper four skills, original Scepter replacement, native objects and original MDX/BLP/SND evidence', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from viper_data import build_viper
    combat = CombatData(AssetStore(root))
    data = build_viper(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec']['key'] == 'viper' and data['heroSpec']['id'] == 'EC77'
    assert data['heroSpec']['abilities'] == ['A09V', 'A1A3', 'A0MM', 'A080']
    hero = build_hero(combat, data['heroSpec'])
    assert hero['attackProjectileSpeed'] == 1200 and hero['attackPointMs'] == 330 and hero['range'] == 575
    assert hero['projectile'] == r'abilities\spells\items\orbvenom\orbvenommissile.mdx'
    assert hero['model'] == r'units\creeps\netherdragon\netherdragon.mdx'
    assert hero['vertexColor'] == [75, 255, 25] and hero['movementType'] == 'hover'
    skills = data['abilities']
    assert [skills[i]['target'] for i in data['heroSpec']['abilities']] == ['unit', 'passive', 'passive', 'unit']
    poison = skills['A09V']
    assert poison['nativeFields']['code'] == 'AEpa'
    assert poison['orderOn'] == 'poisonarrows' and poison['orderOff'] == 'unpoisonarrows' and poison['order'] == 'poisonarrowstarg'
    assert [r['damagePerSecondHundredths'] for r in poison['levels']] == [1000, 1600, 2200, 2800]
    assert [r['moveSlowBasisPoints'] for r in poison['levels']] == [1000, 2000, 3000, 4000]
    assert [r['attackSlowBasisPoints'] for r in poison['levels']] == [1000, 2000, 3000, 4000]
    assert all(r['mana'] == 20 and r['cooldownMs'] == 0 and r['durationMs'] == 2000 and r['castRange'] == 600 and r['periodMs'] == 1000 for r in poison['levels'])
    assert poison['projectile']['speed'] == 1500 and poison['projectile']['model'] == r'abilities\spells\nightelf\corrosivebreath\corrosivebreathmissile.mdx'
    assert poison['buff']['id'] == 'B06D' and poison['projectile']['soundEvents'] == ['ACRH', 'ACRL']
    report['cases'].append('original-aepa-four-rank-poison-20mana-native-autocast-orders1500missile-and-b06d')
    toxin = skills['A1A3']
    assert toxin['thresholdPercentages'] == [80, 60, 40, 20] and toxin['strictGreaterThan']
    assert toxin['temporaryMs'] == 350 and toxin['guardNativeKey'] == 4277
    assert toxin['captureEvents'] == ['EVENT_PLAYER_UNIT_ATTACKED', 'EVENT_PLAYER_UNIT_SPELL_CAST']
    assert toxin['nonHeroDivisor'] == 2 and toxin['nativeRounding'] == 'R2I-towards-zero'
    assert [r['baseDamageQuarters'] for r in toxin['levels']] == [10, 20, 30, 40]
    assert [b['damage'] for b in toxin['damageBits']] == [1, 2, 4, 8, 16, 32, 64, 128, 256]
    report['cases'].append('h45-start-captured-strict-life-segments-r2i-half-nonhero350ms-g21-bits-and4277guard')
    skin = skills['A0MM']
    assert [r['damageTakenBasisPoints'] for r in skin['levels']] == [9000, 8500, 8000, 7500]
    assert [r['damagePerTickHundredths'] for r in skin['levels']] == [1000, 1500, 2000, 2500]
    assert [r['moveSlowBasisPoints'] for r in skin['levels']] == [1000, 1500, 2000, 2500]
    assert skin['durationMs'] == 4000 and skin['periodMs'] == 1000 and skin['radius'] == 1400 and skin['strictRadius']
    assert skin['expiryNativeKey'] == 684 and skin['strictExpiration'] and skin['preservesFirstSourceAndRankOnRefresh']
    assert skin['doomExclusion'] == 'BNdo' and skin['proxyMarker'] == 'A04R' and skin['buff']['id'] == 'B0EA'
    assert [r['container'] for r in skin['levels']] == ['A23W', 'A23U', 'A23V', 'A23X']
    assert skin['effect']['attachment'] == 'chest' and skin['effect']['model'] == r'abilities\weapons\poisonsting\poisonstingtarget.mdx'
    report['cases'].append('ha5-first-real-learn-h85-any-damage-strict1400-h75shared684-h65captured-rank-strict-expiry-w3iguard-aidd')
    strike = skills['A080']
    assert [r['damagePerTickHundredths'] for r in strike['levels']] == [6000, 10000, 14500]
    assert [r['moveSlowBasisPoints'] for r in strike['levels']] == [4000, 6000, 8000]
    assert [r['mana'] for r in strike['levels']] == [125, 175, 250]
    assert [r['cooldownMs'] for r in strike['levels']] == [80000, 50000, 30000]
    assert all(r['castRange'] == 500 and r['periodMs'] == 1000 and r['durationMs'] == 5100 and r['castTimeMs'] == 0 and r['nativeCastFieldMs'] == 1000 for r in strike['levels'])
    assert strike['scepter']['bookAbility'] == 'A1V1' and strike['scepter']['upgradeAbility'] == 'A1V0' and strike['scepter']['ability'] == 'A1UZ'
    assert all(r['mana'] == 125 and r['cooldownMs'] == 12000 and r['castRange'] == 900 for r in strike['scepter']['levels'])
    assert strike['scepter']['nativeItem']['id'] == 'I0M7' and strike['scepter']['nativeItem']['nativeFields']['abilList'] == 'A0TK'
    assert strike['scepter']['nativeItem']['nativeFields']['goldcost'] == '4200' and strike['scepter']['nativeItem']['name'] == "Aghanim's Scepter (Viper)"
    assert strike['buff']['id'] == 'B001' and strike['buff']['attachment'] == 'overhead'
    assert strike['removedBuffsOnEffect'] == ['BEsh', 'B0AQ']
    assert strike['projectile']['soundEvents'] == ['AESM'] and strike['nativeDefaults']['initialDamageFieldPresent'] is False
    assert strike['nativeDefaults']['initialDamageResolved'] is False
    assert strike['nativeDefaults']['profile'] == 'zero-custom-field-profile-pending-native-base-fallback'
    assert strike['nativeDefaults']['baseInitialDamageHundredths'] == [5000, 7000, 7000]
    assert strike['slowRecovery']['periodMs'] == 1000 and strike['slowRecovery']['staticVerified'] is True
    assert strike['slowRecovery']['formula'] == 'abs(elapsed-duration)^DataD/duration^DataD'
    assert strike['nativeDamageProfile']['attackTypeIndex'] == 0 and strike['nativeDamageProfile']['damageTypeIndex'] == 25
    assert strike['nativeDamageProfile']['damageType'] == 'DAMAGE_TYPE_SHADOW_STRIKE'
    assert strike['nativeEngine']['engineSha256'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
    assert len(strike['nativeEngine']['evidenceIds']) >= 8 and strike['nativeEngine']['nativeRuntimeObserved'] is False
    report['cases'].append('native-aesh-three-rank-strike-real-a1v1-a1v0-a1uz-scepter-all125mana12seconds900range-hb5effects')
    for n in ['H35', 'H45', 'H55', 'MC1', 'H65', 'H75', 'H85', 'H95', 'HA5', 'MD1', 'HB5', 'HC5', 'ME1', 'G21', 'G2O', 'RLI', 'RKI', 'BJ1', 'P6I', 'EF1', 'EH1', 'main']:
        assert n in combat.functions
    for ability in skills.values():
        assert ability['pendingNativeChecks'] and ability['nativeRuntimeObserved'] is False
    assert data['nativeRuntimeObserved'] is False
    for path in data['resources']:
        assert combat.store.contains(path)
        combat.read(path)
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (out / 'source-members.json').write_text(json.dumps({'functions': combat.functions, 'members': combat.members}, indent=2) + '\n')
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
