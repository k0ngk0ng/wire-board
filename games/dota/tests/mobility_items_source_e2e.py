import hashlib
import json
from pathlib import Path
import sys


ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/mobility-items'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}

try:
    from archive import AssetStore
    from combat_data import CombatData
    from economy_data import EconomyData
    from mobility_items import build_mobility_items

    combat = CombatData(AssetStore(ROOT))
    report['mapSha256'] = combat.store.archives[0].sha256
    report['jassSha256'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jassSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    economy = EconomyData(combat)
    economy.registration()
    catalog = economy.catalog
    items = build_mobility_items(combat, catalog)
    expected = {
        'I02T': ('powerTreads', 'self', 'A14A', 0, 0, 0),
        'I05Y': ('powerTreads', 'self', 'A14A', 0, 0, 0),
        'I05Z': ('powerTreads', 'self', 'A14A', 0, 0, 0),
        'I0GJ': ('phaseBoots', 'self', 'A12W', 8000, 0, 0),
        'I06B': ('bootsOfTravel', 'point', 'A231', 50000, 7500, 99999),
        'I0HI': ('forceStaff', 'anyUnit', 'A19M', 20000, 2500, 800),
        'I0LL': ('soulRing', 'self', 'A1Q8', 30000, 0, 0),
    }
    assert set(items) == set(expected)
    assert {row['result'] for row in economy.recipes()} >= set(items)
    paths = set()
    functions = {}
    for item_id, active in items.items():
        assert tuple(active[key] for key in ['type', 'target', 'abilityId', 'cooldownMs', 'manaCostHundredths', 'castRange']) == expected[item_id]
        assert active['abilityId'] == catalog[item_id]['abilities'][0]
        assert active['abilityId'] in catalog[item_id]['unresolvedAbilities']
        assert catalog[item_id]['usable'] and not catalog[item_id]['perishable']
        assert isinstance(active['effects'], list)
        assert len(set(active['effects'])) == len(active['effects'])
        assert active['nativeRuntimeObserved'] is False
        paths.add(catalog[item_id]['icon'])
        paths.update(active['effects'])
        for sound in active.get('explicitSounds', {}).values():
            paths.update(sound['paths'])
        for name in active['sourceFunctions']:
            functions[name] = hashlib.sha256(combat.function(name).encode('latin1')).hexdigest()
    report['cases'].append('seven-original-catalog-records-and-recipes')
    treads = ['I02T', 'I05Y', 'I05Z']
    assert [items[key]['transformTo'] for key in treads] == ['I05Y', 'I05Z', 'I02T']
    assert all(items[key]['excludedType'] == 'H00J' for key in treads)
    assert [catalog[key]['effects'][stat] for key, stat in zip(treads, ['agility', 'strength', 'intelligence'])] == [8, 8, 8]
    assert all(catalog[key]['effects']['attackSpeedBasisPoints'] == 3000 for key in treads)
    assert len({catalog[key]['icon'] for key in treads}) == 3
    report['cases'].append('NZO-FD1-EUO-treads-order-attributes-and-original-icon-changes')
    phase = items['I0GJ']
    assert (phase['buffId'], phase['removeBuff'], phase['durationMs'], phase['moveBasisPoints']) == ('B09Y', 'Bpsh', 4000, 1600)
    assert phase['soundLabel'] == 'ShadowMeld'
    assert phase['explicitSounds'][phase['soundKey']]['source']['is3d']
    assert phase['buffIcon'] == catalog['I0GJ']['icon']
    assert not phase['effects']
    report['cases'].append('JUO-AOwk-unit-collision-and-speed')
    travel = items['I06B']
    assert catalog['I06B']['cooldownGroup'] == catalog['I05I']['cooldownGroup'] == 'A0CX'
    assert (travel['channelMs'], travel['structureRadius'], travel['searchRadius'], travel['visionRadius'], travel['treeRadius'], travel['landingOffset']) == (3000, 325, 99999, 200, 240, -1)
    assert travel['markerKey'] == 4256
    assert set(travel['excludedAbilities']) == {'A04R', 'Asud'} and travel['excludedType'] == 'n0F5'
    assert set(travel['markerExceptions']) == {'u00R', 'umtw', 'e026', 'ebal', 'nfoh', 'ndfl', 'n0FH', 'n0F6', 'n0FI', 'n0FJ'}
    assert travel['ubersplat']['id'] == 'SCTP'
    assert travel['ubersplat']['createColor'] == [255, 255, 255, 255]
    assert travel['hintRadius'] == 2400 and travel['excludedPlayer'] == 15
    assert travel['explicitSounds'][travel['soundKey']]['source']['ownerOnly']
    assert travel['explicitSounds'][travel['soundKey']]['paths'] == [r'sound\interface\hint.wav']
    paths.add(travel['ubersplat']['texture'])
    assert {path.split('\\')[-1] for path in travel['effects']} == {'massteleportto.mdx', 'massteleportcaster.mdx', 'massteleporttarget.mdx'}
    report['cases'].append('Y2O-YIO-XTO-XSO-XNO-I41-targets-channel-vision-and-SCTP')
    force = items['I0HI']
    assert force['allowGroundItem'] and force['excludedType'] == 'n00L'
    assert (force['periodMs'], force['distance'], force['backoffStep'], force['lastBackoff'], force['steps'], force['cleanupEvaluation'], force['treeRadius']) == (40, 600, 25, 23, 10, 11, 150)
    assert (force['markerKey'], force['markerMs'], force['stopKey'], force['blockKeys'], force['blockBuffs']) == (4414, 3000, 4260, [4306, 4324], ['B08V', 'B0FG'])
    assert len(force['regions']) == 95
    assert force['bounds'] == [-7502 * 256, -7886 * 256, 7502 * 256, 7374 * 256]
    assert force['trail']['model'].endswith('flaktarget.mdx')
    assert force['trail']['model'] in force['effects']
    report['cases'].append('K4O-K2O-KOO-PTI-PUI-SCI-LN-timers-flags-and-native-flak')
    ring = items['I0LL']
    assert (ring['hpCostHundredths'], ring['minimumHpHundredths'], ring['manaHundredths'], ring['durationMs'], ring['periodMs'], ring['evaluations']) == (15000, 100, 15000, 10000, 50, 200)
    assert ring['sparkMs'] == 2000 and ring['spark']['attachment'] == 'origin'
    assert ring['spark']['model'].endswith('spiritlinkzaptarget.mdx')
    assert ring['spark']['model'] in ring['effects']
    report['cases'].append('KLO-KHO-U5I-life-clamp-percent-sampling-and-overflow')
    for path in sorted(paths):
        assert path in combat.resources and combat.store.contains(path), path
        combat.read(path)
    assert set(functions) >= set('NZO FD1 JUO Y2O YIO XTO XSO XNO XMO XLO I41 K4O K2O KOO PTI PUI UPI KLO KHO U5I'.split())
    report.update({'functions': functions, 'resources': {path: combat.members[path]['sha256'] for path in sorted(paths)}})
    report['cases'].append('source-functions-and-original-resource-hashes')
    for name, output in [('data', items), ('source-members', combat.members)]:
        (OUT / (name + '.json')).write_text(json.dumps(output, indent=2, ensure_ascii=False) + '\n')
    report['passed'] = True
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'passed': report['passed'], 'groups': len(report['cases']), 'resources': len(report['resources']), 'functions': len(report['functions'])}))
