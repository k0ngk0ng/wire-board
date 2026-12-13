import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/base-buildings'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Supplied English 6.83d base buildings, JASS unlocks, occupation, native rewards and effect closure', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore, normalize
    from combat_data import CombatData
    from extract import model_dependencies
    from collections import Counter
    from copy import copy
    from extract import scene_units
    from base_buildings import build_base_buildings
    from destructible_data import build_destructibles

    class LocalArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            shared = root / '.local/dota/cache/mpq'
            cached, metadata = shared / (prefix + '.bin'), shared / (prefix + '.json')
            if cached.is_file() and metadata.is_file():
                data, record = cached.read_bytes(), json.loads(metadata.read_bytes())
                if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256']:
                    self.evidence[prefix] = record['evidence_id']
                    return data
            return super().read_range(offset, length)

    class LocalStore(AssetStore):
        def __init__(self):
            self.root = root
            paths = [root / '.local/dota/provided/DotA v6.83d.w3x', *(root / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
            self.archives = [LocalArchive(path, out / 'archive-workspace') for path in paths if path.is_file()]
            self.sources = {}

    combat = CombatData(LocalStore())
    source = combat.store.archives[0]
    assert source.sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    script = combat.read(r'scripts\war3map.j')
    assert hashlib.sha256(script).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    report['map'] = {'path': str(source.path.relative_to(root)), 'sha256': source.sha256, 'reaRangeEvidence': source.evidence}
    units = combat.scene['units']
    original = scene_units(combat.jass, combat.tables['UnitUI'])
    fields = ['id', 'team', 'type', 'x', 'y', 'facing']
    assert [[u[k] for k in fields] for u in units] == [[u[k] for k in fields] for u in original]
    native = [u for u in units if u['team'] in [0, 6] and combat.tables['UnitBalance'][u['type']].get('isbldg') == '1']
    assert Counter(u['team'] for u in native) == {0: 34, 6: 34}
    current = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
    active = [row for row in current['structures'] if row['role'] != 'baseBuilding']
    assert len(active) == 36 and len(current['fountains']) == 2
    primary = {u['id'] for u in [*active, *current['fountains']]}
    original_units = [u for u in native if u['id'] not in primary]
    extra = build_base_buildings(combat)
    resources = set(combat.resources)
    assert [u['id'] for u in extra] == [u['id'] for u in original_units]
    assert Counter(u['type'] for u in extra) == {'emow': 11, 'eaow': 2, 'edob': 2, 'uzig': 11, 'usap': 2, 'ubon': 2}
    assert all(u['role'] == 'baseBuilding' for u in extra)
    report['cases'].append('Original map created objects, 34 buildings a side and no duplicate editor placements or fountains')
    all_structures = [*active, *extra]
    protection = combat.rules(all_structures)['buildingProtection']
    assert len(protection['initiallyInvulnerable']) == 66
    assert protection['firstWaveUnlocks'] == ['I70', 'I80', 'I90', 'BU0', 'C00', 'CI0']
    assert protection['ancientRequiresDead'] == {'I60': ['IG0', 'IH0'], 'BQ0': ['C60', 'C70']}
    for team, gates in [('sentinel', ['ID0', 'IE0', 'IF0']), ('scourge', ['C30', 'C40', 'C50'])]:
        ids = {row['id'] for row in extra if row['team'] == team}
        assert len(ids) == 15
        for key, targets in protection['onTowerDeath'].items():
            assert set(targets) & ids == (ids if key in gates else set())
            if key in gates:
                assert len(targets) == 19
    report['cases'].append('BK1 starts protected and each of the six AJ2 AS2 third towers opens exactly fifteen allied base buildings')
    expected = {
        'emow': (500, 10, 0, 100, 72, 'Death', 1667),
        'uzig': (500, 10, 0, 100, 72, 'Death', 1500),
        'eaow': (900, 5, 250, 300, 144, 'Death Alternate', 1667),
        'usap': (900, 5, 250, 300, 144, 'Death', 833),
        'edob': (1100, 5, 0, 250, 144, 'Death', 1666),
        'ubon': (1100, 5, 0, 250, 144, 'Death', 833)
    }
    for source_unit, record in zip(original_units, extra):
        ident = record['type']
        hp, armor, regen, bounty, radius, death, duration = expected[ident]
        assert record['team'] == ('sentinel' if source_unit['team'] == 0 else 'scourge')
        assert record['xy'] == [source_unit['x'], source_unit['y']] and record['facing'] == source_unit['facing']
        assert record['model'] == normalize(source_unit['model']) and record['name']
        assert record['model'] in combat.resources and record['icon'] in combat.resources
        assert record['hp'] == hp and record['armor'] == armor and record['armorType'] == 'fort'
        assert record['hpRegenHundredths'] == regen and record['collision'] == radius
        assert record['sight'] == {'day': 900, 'night': 600} and record['trueSightRadius'] == 0
        assert record['attackMin'] == record['attackMax'] == record['range'] == record['moveSpeed'] == 0
        assert record['targetTypes'] == ['structure'] and record['unitTypes'] == ['mechanical', 'townhall']
        assert record['nativeRootAbility'] == ('Aro1' if ident == 'eaow' else None)
        assert record['animationProperties'] == (['alternate'] if ident == 'eaow' else [])
        assert record.get('rootFacing') == (250 if ident == 'eaow' else None)
        assert record['deathVisual']['deathType'] == 2
        assert any(s['name'] == death and s['durationMs'] == duration for s in record['deathVisual']['animations'])
        assert record['bountyDice'] == {'base': bounty, 'count': 2, 'sides': 10}
        assert record['bountyMin'] == bounty + 2 and record['bountyMax'] == bounty + 20
        assert record['teamGold'] == 0 and record['experienceRadius'] == 1325
        assert len(record['experienceExcludedTypes']) == 4
        assert record['experience'] == (14 if ident in ['edob', 'ubon'] else 25)
        assert record['experienceLevelInferred'] == (ident in ['edob', 'ubon'])
        if ident == 'emow':
            assert record['mana'] == 0 and record['maxMana'] == 300
            assert record['moonWell'] == {'periodMs': 5000, 'dayLoss': 25, 'nightGain': 5, 'limit': 300, 'minimumLife': 1, 'dayStart': 6, 'dayEnd': 18}
        else:
            assert 'moonWell' not in record
    report['cases'].append('Static fortified buildings, native collision, 900/600 sight, no weapon and Aro1 alternate pose and death')
    report['cases'].append('Native two-die bounties, no tower or barracks award, shared XP source and explicit missing-level caveat')
    report['cases'].append('O92 PLI five-second lunar reservoir, eleven wells, no Ambt target and strict day bounds')
    grid = (root / '.local/dota/assets/pathing.bin').read_bytes()[16:]
    baseline = bytearray(512 * 512)
    for index, count, flags in current['destructibles']['staticPathing']:
        baseline[index:index + count] = bytes([flags]) * count
    reduced = copy(combat)
    omitted = {u['id'] for u in extra}
    reduced.scene = {**combat.scene, 'units': [u for u in units if u['id'] not in omitted]}
    saved = set(combat.resources)
    reduced.resources = set()
    expected_grid = bytearray(len(baseline))
    for index, count, flags in build_destructibles(reduced)['staticPathing']:
        expected_grid[index:index + count] = bytes([flags]) * count
    assert saved == combat.resources
    cells = {i: flags for u in extra for i, flags in u['pathingCells']}
    assert len(cells) == sum(len(u['pathingCells']) for u in extra) == 1616
    assert Counter(cells.values()) == {10: 1296, 8: 320}
    assert not set(cells).intersection({205136, 205137, 205648, 205649, 194912, 194913, 195424, 195425})
    assert all(grid[i] & flags == flags and baseline[i] & flags == flags for i, flags in cells.items())
    for index, flags in cells.items():
        baseline[index] &= ~flags
    assert baseline == expected_grid
    report['cases'].append('Exact rebuilt static terrain minus 30 buildings, 1296 walk cells released and eight original WPM cells preserved')
    report['footprint'] = {'walkableAfterDestruction': 1296, 'onlyBuildability': 320, 'retained': 8, 'reducedStaticSha256': hashlib.sha256(baseline).hexdigest()}
    pending = set(resources)
    members = {}
    while pending:
        path = pending.pop()
        data = combat.read(path)
        members[path] = combat.members[path]
        if path.endswith('.mdx'):
            for dependency in model_dependencies(data):
                name = normalize(dependency)
                assert combat.store.contains(name), name
                if name not in members:
                    pending.add(name)
    assert members
    report['cases'].append('Original model and icon dependencies available')
    report.update(passed=True, resources=members, functions=combat.functions, missingNativeLevels=['edob', 'ubon'])
    (out / 'data.json').write_text(json.dumps(extra, indent=2) + '\n')
    (out / 'protection.json').write_text(json.dumps(protection, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources']), 'footprint': report['footprint']}))
