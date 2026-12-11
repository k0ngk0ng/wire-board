import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/dragon-knight'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Classic English6.83d Dragon Knight native objects, original JASS watches and three exact form resources', 'cases': [], 'nativeRuntimeObserved': False, 'releaseReady': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from dragon_knight_data import build_dragon_knight
    from hero_data import build_hero
    combat = CombatData(AssetStore(root))
    data = build_dragon_knight(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'dragonKnight', 'id': 'Hlgr', 'abilities': ['A03F', 'A2AI', 'A0CL', 'A03G'], 'tavern': 'n01P', 'button': [1, 0]}
    hero = build_hero(combat, data['heroSpec'])
    assert hero['attributesLevel1'] == {'STR': 19, 'AGI': 19, 'INT': 15}
    assert hero['attributeGainHundredths'] == {'STR': 280, 'AGI': 220, 'INT': 170}
    assert hero['model'] == r'units\human\thecaptain\thecaptain.mdx' and hero['range'] == 128
    assert data['sourceObjects']['unitOverrides'] == {'member': 'war3map.w3u', 'present': False}
    assert data['sourceObjects']['upgradeOverrides'] == {'member': 'war3map.w3q', 'present': False}
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in data['heroSpec']['abilities']] == ['point', 'unit', 'passive', 'none']
    fire = skills['A03F']
    assert [rank['damageHundredths'] for rank in fire['levels']] == [9000, 17000, 24000, 30000]
    assert [rank['mana'] for rank in fire['levels']] == [100, 110, 120, 130]
    assert fire['distance'] == 500 and fire['initialRadius'] == 150 and fire['finalRadius'] == 250 and fire['speed'] == 1050
    assert all(rank['cooldownMs'] == 12000 for rank in fire['levels'])
    assert fire['nativeFields']['code'] == 'ANbf' and fire['nativeFields']['targs1'] == 'air,enemies,friend,ground'
    assert fire['projectile']['model'] == r'abilities\spells\other\breathoffire\breathoffiremissile.mdx'
    assert fire['simulationProfile']['nativeObserved'] is False and fire['simulationProfile']['omittedDataE'] == 'no-dot-until-native-default-observed'
    report['cases'].append('native-anbf-four-rank-fire500-150to2501050-and-explicit-defaults-without-modern-damage-reduction')
    tail = skills['A2AI']
    assert tail['nativeFields']['code'] == 'ANcl' and tail['castAbility'] == 'A0AR' and tail['hotkey'] == 'T'
    assert [rank['damageHundredths'] for rank in tail['levels']] == [2500, 5000, 7500, 10000]
    assert [rank['stunMs'] for rank in tail['levels']] == [2500, 2750, 3000, 3250]
    assert [rank['cooldownMs'] for rank in tail['levels']] == [12000, 11000, 10000, 9000]
    assert all(rank['mana'] == 100 and rank['castRange'] == 150 for rank in tail['levels'])
    assert all(rank['castRange'] == 400 for rank in tail['dragonLevels']) and tail['projectileSpeed'] == 9999
    assert tail['stunBuff']['id'] == 'BPSE' and tail['effect']['attachment'] == 'origin' and tail['dragonAttachment'] == 'head'
    assert len(tail['nativeCastLevels']) == 8 and tail['nativeCastFields']['Cool8'] is None
    assert tail['simulationProfile']['missingCool8'] == 'retain-rank4-nine-seconds-native-default-pending'
    assert skills['A0AR']['target'] == 'unit' and skills['A0AR']['projectile'] == tail['projectile'] and skills['A0AR']['projectileSpeed'] == 9999
    assert skills['A0AR']['animation'] == '' and skills['A0AR']['nativeFunctions']['Animnames'] == ''
    report['cases'].append('eb3-ea3-hidden-a0ar-eight-ranks-human150-dragon400-damage-stun-mana-cooldown-and-original-defend-art')
    blood = skills['A0CL']
    assert [rank['hpRegenHundredths'] for rank in blood['levels']] == [200, 300, 400, 500]
    assert [rank['armorHundredths'] for rank in blood['levels']] == [300, 600, 900, 1200]
    assert blood['armorUpgrade'] == 'R006' and blood['nativeUpgrade']['effect1'] == 'rarm' and blood['nativeUpgrade']['base1'] == '150'
    assert blood['nativeUpgrade']['effect2'] == 'rarm' and blood['nativeUpgrade']['effect3'] == 'rarm'
    assert blood['simulationProfile']['armor'] == 'original-tooltip-three-per-learn-pending-native-rarm-defaults'
    report['cases'].append('native-self-auau-regeneration-eg3-player-r006-research-and-preserved-anomalous-upgrade-defaults')
    dragon = skills['A03G']
    assert dragon['scepter']['supported'] is False and dragon['nativeFields']['levels'] == '3'
    assert [rank['unitId'] for rank in dragon['levels']] == ['H00F', 'H00E', 'H00G']
    assert all(rank['mana'] == 50 and rank['cooldownMs'] == 115000 and rank['durationMs'] == 60000 for rank in dragon['levels'])
    forms = dragon['forms']
    assert [form['attackProjectileSpeed'] for form in forms] == [1500, 900, 800]
    assert [form['weaponType'] for form in forms] == ['missile', 'msplash', 'msplash']
    assert [form['model'] for form in forms] == [r'units\creeps\greendragon\greendragon.mdx', r'units\creeps\reddragon\reddragon.mdx', r'units\creeps\azuredragon\azuredragon.mdx']
    assert all(form['range'] == 500 and form['moveSpeed'] == 315 and form['baseAttackTimeMs'] == 1700 and form['baseAttackPointMs'] == 500 and form['movementType'] == 'hover' and form['targetTypes'] == ['ground'] for form in forms)
    assert all(form['nativePrototypeAttributes'] == {'STR': 21, 'AGI': 17, 'INT': 15} for form in forms)
    assert forms[1]['splash']['radii'] == [100, 200, 250] and forms[1]['splash']['factorsBasisPoints'] == [10000, 7500, 5000]
    assert forms[0]['nativeAbilityIds'] == ['A0O4', 'AInv'] and forms[2]['nativeAbilityIds'] == ['A0O4', 'Afrb', 'AInv']
    assert dragon['corrosion']['ability'] == 'A0O4' and dragon['corrosion']['targetExpiryKey'] == 805
    assert dragon['corrosion']['durationUs'] == 5000000 and dragon['corrosion']['periodUs'] == 1000000 and dragon['corrosion']['watchUs'] == 2500000
    assert dragon['corrosion']['damageHundredths'] == 2000 and dragon['corrosion']['heroDivisorBasisPoints'] == 7500
    assert dragon['corrosion']['nativeFields']['targs1'] == 'none' and dragon['corrosion']['refreshRetainsOriginalSource']
    assert dragon['frost']['ability'] == 'Afrb' and dragon['frost']['durationMs'] == 3000 and dragon['frost']['moveSlowBasisPoints'] == 3000 and dragon['frost']['attackSlowBasisPoints'] == 2000
    assert dragon['frost']['buff']['id'] == 'Bfro'
    report['cases'].append('three-native-aeme-form-model-portrait-weapons-hover-ground-splash-corrosion-watch-nonlethal-ticks-and-frost-misc')
    required = {'EA3', 'EB3', 'EC3', 'ED3', 'EE3', 'N71', 'EF3', 'EG3', 'N61', 'EH3', 'EZ3', 'EV3', 'EW3', 'EX3', 'EY3', 'EJ3', 'EK3', 'EL3', 'EM3', 'N81', 'VT1', 'P6I', 'EF1', 'main'}
    assert required <= set(combat.functions)
    assert data['nativeRuntimeObserved'] is False and len(data['pendingNativeChecks']) >= 10
    for resource in data['resources']:
        assert combat.store.contains(resource)
    assert len(data['resources']) >= 20
    report.update({'passed': True, 'hero': hero['id'], 'functions': combat.functions, 'resources': data['resources'], 'pendingNativeChecks': data['pendingNativeChecks'], 'sourceMembers': combat.members})
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'nativeRuntimeObserved': False}))
