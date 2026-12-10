import json
from pathlib import Path
import struct
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData

out = root / '.local/dota/validation/destructibles'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Original raw tree filters, DOO instances, pathing templates, occlusion and R50 regrowth source', 'nativeRuntimeObserved': False}
try:
    from destructible_data import build_destructibles
    combat = CombatData(AssetStore(root))
    data = build_destructibles(combat)
    assert data['schema'] == 1
    assert data['killTreeTypes'] == ['NTtc', 'NTtw', 'ATtr', 'B002', 'B003', 'B005']
    assert data['regrowth']['periodMs'] == 300000
    assert data['regrowth']['excludedTypes'] == ['B002', 'B003']
    assert data['regrowth']['heroExclusionRadius'] == 250
    original = combat.read('war3map.doo')
    actual = []
    for index in range(struct.unpack_from('<I', original, 12)[0]):
        offset = 16 + index * 42
        ident = original[offset:offset + 4].decode('ascii')
        if ident in data['killTreeTypes']:
            actual.append(index)
    assert [entry['id'] for entry in data['entries']] == actual
    assert len(actual) > 3000
    for entry in data['entries']:
        offset = 16 + entry['id'] * 42
        x, y = struct.unpack_from('<ff', original, offset + 8)
        assert entry['x'] == round(x * 256) and entry['y'] == round(y * 256)
        assert entry['type'] in data['killTreeTypes']
        assert entry['cells'] and entry['occlusionCells']
        assert entry['occlusionHeight'] in [230, 300]
        assert all(0 <= cell < 512 * 512 and flags & 2 for cell, flags in entry['cells'])
        assert all(0 <= cell < 256 * 256 for cell in entry['occlusionCells'])
    assert all(name in combat.functions for name in ['RJI', 'URI', 'UPI', 'N1I', 'AA2', 'A82', 'D51', 'AB2', 'IU2', 'IC1', 'CI1'])
    report.update(passed=True, entries=len(actual), killTreeTypes=data['killTreeTypes'], regrowth=data['regrowth'], source=combat.members, functions=combat.functions)
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'entries': report['entries']}))
