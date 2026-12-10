import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/skeleton-king'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Original classic 6.83d object fields and authenticated JASS supplements', 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from skeleton_king_data import build_skeleton_king
    combat = CombatData(AssetStore(root))
    data = build_skeleton_king(combat)
    hero = data['heroSpec']
    assert hero['id'] == 'NC00'
    assert hero['abilities'] == ['AHtb', 'AUav', 'AOcr', 'A01Y']
    assert hero['tavern'] == 'n0GK' and hero['button'] == [1, 2]
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    jass = combat.read(r'scripts\war3map.j')
    assert hashlib.sha256(jass).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    skills = data['abilities']
    assert set(skills) == {'AHtb', 'AUav', 'AOcr', 'A01Y'}
    assert [skills[hero['abilities'][slot]]['button'] for slot in range(4)] == [[slot, 2] for slot in range(4)]
    assert [skills[hero['abilities'][slot]]['researchButton'] for slot in range(4)] == [[slot, 0] for slot in range(4)]
    report['cases'].append('source-identity-and-original-command-slots')
    blast = skills['AHtb']
    assert blast['target'] == 'unit' and blast['kind'] == 'active'
    assert blast['projectile'] == r'abilities\weapons\lordofflamemissile\lordofflamemissile.mdx'
    assert blast['projectileSpeed'] == 1000 and blast['homing']
    assert blast['fireEffect']['attachment'] == 'chest'
    assert blast['fireEffect']['model'] == r'environment\largebuildingfire\largebuildingfire1.mdx'
    assert [effect['attachment'] for effect in blast['castEffects']] == ['weapon', 'hand']
    assert all(effect['model'] == r'abilities\spells\items\aifb\aifbspecialart.mdx' for effect in blast['castEffects'])
    assert blast['slowAbility'] == 'A1VT' and blast['slowBuff']['id'] == 'B0DN'
    assert blast['stunBuff'] == 'BPSE'
    for index, level in enumerate(blast['levels']):
        assert level['mana'] == 140 and level['cooldownMs'] == 8000 and level['castRange'] == 525
        assert level['damage'] == [50, 100, 150, 200][index] and level['stunMs'] == 2000
        assert level['damagePerSecond'] == [15, 30, 40, 50][index]
        assert level['damagePulseMs'] == [3000, 4000]
        assert level['moveSlowBasisPoints'] == 2000 and level['slowEndMs'] == 4000
    report['cases'].append('hellfire-native-damage-and-complete-jass-fire-supplement')
    aura = skills['AUav']
    assert aura['kind'] == aura['target'] == 'passive'
    assert [level['lifestealBasisPoints'] for level in aura['levels']] == [1500, 2000, 2500, 3000]
    assert [level['aoe'] for level in aura['levels']] == [900] * 4
    supplement = aura['rangedSupplement']
    assert supplement['periodMs'] == 200 and supplement['illusionPeriodMs'] == 1000
    assert supplement['acquisitionRadius'] == 925 and supplement['retentionRadius'] == 900
    assert supplement['durationMs'] == 3000
    assert supplement['watchMs'] == 2500 and supplement['guardMs'] == 250
    assert supplement['items'] == ['I0QA', 'I0QB', 'I0QC', 'I0QD']
    assert supplement['abilities'] == ['A2VH', 'A2VI', 'A2VJ', 'A2VK']
    assert supplement['specialUnitTypes'] == ['E005', 'H00E', 'H00G', 'H08D', 'H08C', 'H084', 'H08B', 'E02O']
    assert supplement['excludedMarker'] == 'A04R'
    assert len(supplement['allowedAncientTypes']) == 8
    report['cases'].append('four-rank-aura-and-two-original-ranged-paths')
    critical = skills['AOcr']
    assert critical['kind'] == critical['target'] == 'passive'
    assert [level['chanceBasisPoints'] for level in critical['levels']] == [1500] * 4
    assert [level['multiplierBasisPoints'] for level in critical['levels']] == [15000, 20000, 25000, 30000]
    assert critical['nativeRandomDistributionObserved'] is False
    report['cases'].append('original-critical-fields-and-explicit-native-rng-limit')
    revive = skills['A01Y']
    assert revive['kind'] == revive['target'] == 'passive'
    assert revive['minHeroLevel'] == 6 and revive['levelSkip'] == 5
    assert [level['mana'] for level in revive['levels']] == [160] * 3
    assert [level['scriptSlowManaThreshold'] for level in revive['levels']] == [140] * 3
    assert [level['cooldownMs'] for level in revive['levels']] == [260000, 160000, 60000]
    assert [level['reviveMs'] for level in revive['levels']] == [3000] * 3
    assert revive['selectionDelayMs'] == 3010
    slow = revive['deathSlow']
    assert slow['ability'] == 'A274' and slow['aoe'] == 900
    assert slow['durationMs'] == 5000 and slow['heroDurationMs'] == 5000
    assert slow['moveSlowBasisPoints'] == slow['attackSlowBasisPoints'] == 7500
    assert slow['targetTypes'] == ['ground', 'neutral', 'organic']
    assert slow['buff']['id'] == 'B0EP'
    report['cases'].append('native-revive-and-independent-script-threshold')
    names = {'K34', 'K44', 'K54', 'K64', 'K74', 'K84', 'K94', 'KA4', 'KB4', 'KJ4', 'KK4', 'KL4', 'KM4', 'KN4', 'KS4', 'KV4', 'KW4', 'KX4', 'KY4', 'KZ4', 'CT1', 'CI1', 'NNI', 'P6I', 'TB1'}
    assert names <= combat.functions.keys()
    assert all(path in combat.resources for path in data['resources'])
    assert all(combat.store.contains(path) for path in data['resources'])
    assert not any('sven' in path or 'sniper' in path for path in data['resources'])
    report['cases'].append('complete-supplement-function-and-resource-registration')
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    report.update(passed=True, hero=hero, resources=sorted(combat.resources), source={'members': combat.members, 'functions': combat.functions})
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources'])}))
