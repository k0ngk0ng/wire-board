import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/veil-items'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from economy_data import EconomyData
    from extract import model_dependencies
    from veil_items import build_veil_items
    combat = CombatData(AssetStore(ROOT))
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    economy = EconomyData(combat)
    economy.registration()
    items = build_veil_items(combat, economy.catalog)
    assert set(items) == {'I09H', 'I0PB', 'I0PM', 'I0JI', 'I0HN', 'I0LT'}
    wind, amulet, cape, scepter, potion, blade = [items[key] for key in ['I09H', 'I0PB', 'I0PM', 'I0JI', 'I0HN', 'I0LT']]
    for key, active in items.items():
        original = economy.catalog[key]
        assert active['type'] == 'veil' and active['managesVisuals']
        assert active['abilityId'] == original['abilities'][0]
        assert all(isinstance(active[field], int) for field in ['castRange', 'cooldownMs', 'manaCostHundredths'])
        assert active['target'] == ('anyUnit' if key == 'I0LT' else 'self')
        assert isinstance(active['effects'], list) and len(set(active['effects'])) == len(active['effects'])
        assert original['usable'] and original['icon']
        if key != 'I09H':
            assert active['sourceFunctions']
            for name in active['sourceFunctions']:
                assert combat.function(name)
    assert [wind[k] for k in ['abilityId', 'manaCostHundredths', 'cooldownMs', 'durationMs', 'fadeMs', 'moveBasisPoints', 'backstab', 'buff']] == ['A017', 7500, 28000, 14000, 300, 2000, 17500, 'B07T']
    assert wind['soundLabel'] == 'WindWalk'
    report['cases'].append('A017 real Wind Walk fields and original sound label')
    assert [amulet[k] for k in ['abilityId', 'fadeMs', 'pollMs', 'holdMs', 'cooldownMs', 'hide', 'buff', 'gateKey']] == ['A2N1', 1500, 50, 10, 0, 'A2N5', 'B0G8', 4330]
    assert [cape[k] for k in ['abilityId', 'fadeMs', 'pollMs', 'holdMs', 'cooldownMs', 'hide', 'buff', 'gateKey']] == ['A2R1', 300, 50, 10, 10000, 'A2R2', 'B0GM', 4337]
    assert cape['limitMs'] == 4000 and cape['resistAbility'] == 'A2R3'
    assert cape['passiveResistance'] == 1500 and cape['activeResistance'] == 6600
    assert cape['passiveAbility'] == 'A0K8'
    assert all(combat.tables['AbilityData'][key]['code'] == 'AIsr' for key in ['A0K8', 'A2R3'])
    assert cape['passiveAbility'] not in economy.catalog['I0PM']['unresolvedAbilities']
    assert amulet['durationMs'] == 3600000 and cape['durationMs'] == 4000
    assert all(v['mounts'] == ['chest', 'hand left', 'hand right'] for v in [cape, amulet])
    assert all(v['proxy'] == 'e00E' and v['revealEffect']['model'].endswith('invisibilitytarget.mdx') for v in [cape, amulet])
    assert economy.catalog['I0PM']['cooldownGroup'] == economy.catalog['I0PB']['cooldownGroup'] == 'A2N1'
    report['cases'].append('LQO, LRO, LTO, MXO, MWO, MVO and both Aivs spells')
    assert economy.catalog['I0HN']['initialCharges'] == 2 and economy.catalog['I0HN']['perishable']
    assert '60' in economy.catalog['I0HN']['description']
    for entry in [scepter, potion]:
        assert [entry[k] for k in ['abilityId', 'cooldownMs', 'marker', 'damageBasisPoints', 'pollMs', 'lastPoll', 'cancelKey']] == ['A1AC', 30000, 'Aetl', 14000, 100, 40, 4256]
        assert len(entry['excludedTypes']) == 21
    assert all(economy.catalog[key]['cooldownGroup'] == 'A1AC' for key in ['I0JI', 'I0HN', 'I0LT'])
    report['cases'].append('Shared cooldown and RYI, KFO, KEO physical immunity, strict poll 41')
    assert [blade[k] for k in ['abilityId', 'castRange', 'cooldownMs', 'manaCostHundredths', 'speed', 'stepMs', 'baseDamage', 'attributeFactor']] == ['A1QD', 800, 30000, 15000, 1000, 30, 75, 2]
    assert [blade[k] for k in ['enemyMs', 'allyMs', 'slowBasisPoints', 'slowBuff', 'slowBook', 'marker', 'cancelKey']] == [3000, 4000, 8000, 'B0CY', 'A1QC', 'Aetl', 4256]
    assert blade['projectile']['id'] == 'h0BS' and blade['projectile']['model'].endswith('ancientswrath.mdx')
    assert blade['projectile']['height'] == 65 and blade['floatingText']['colorRgba'] == [3, 216, 120, 216]
    assert blade['floatingText']['lifetimeMs'] == 2000 and blade['floatingText']['fontSizeMillionths'] == 27000
    report['cases'].append('Ethereal Blade real IJ1 projectile, K8O damage branches and UYI text')
    resources = set(path for active in items.values() for path in active['effects'])
    assert len(resources) == 3
    for path in resources:
        assert path in combat.resources and combat.read(path)
        assert all(combat.read(combat.resource(v)) for v in model_dependencies(combat.read(path)))
    report['cases'].append('Original spell models and nested dependencies')
    (OUT / 'data.json').write_text(json.dumps(items, indent=2) + '\n')
    (OUT / 'source-members.json').write_text(json.dumps(combat.members, indent=2, sort_keys=True) + '\n')
    report.update({'passed': True, 'effects': sorted(resources), 'functions': combat.functions, 'mapSha256': combat.store.archives[0].sha256})
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
