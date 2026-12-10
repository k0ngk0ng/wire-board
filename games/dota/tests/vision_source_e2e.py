import json
from pathlib import Path

root = Path(__file__).resolve().parents[3]
scene = json.loads((root / '.local/dota/assets/scene.json').read_bytes())
combat = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
units = {u['id']: u for u in scene['units']}
for ident in ['II0', 'I70', 'I80', 'I90', 'IZ0', 'IX0', 'OI0']:
    assert units[ident]['animationProperties'] == ['alternate'], ident
assert units['PQ'].get('animationProperties') == []
vision = combat['vision']
assert vision['mapFlags'] == 0x15c78
assert vision['maskedAreasPartiallyVisible']
assert vision['declaredFogModifiers']['rectangles'] == [[-7040, -7680, 7040, 7168]]
assert len(vision['declaredFogModifiers']['circles']) == 4
assert vision['declaredFogModifiers']['immediateDestroyWithoutStart']
assert vision['fogColors']['FoggedTerrain'] == [170, 16, 16, 32]
assert vision['fogColors']['BlackMaskedTerrain'] == [255, 0, 0, 0]
assert len(vision['cornerLevels']) == 129 * 129
assert vision['occluders']
assert combat['creeps']['sentinel']['ranged']['sight'] == {'day': 850, 'night': 800}
out = root / '.local/dota/validation/vision'
out.mkdir(parents=True, exist_ok=True)
(out / 'source.json').write_text(json.dumps({'passed': True, 'rooted': {k: u['animationProperties'] for k, u in units.items() if u.get('animationProperties')}, 'mapFlags': vision['mapFlags'], 'declaredFogModifiers': vision['declaredFogModifiers'], 'fogColors': vision['fogColors'], 'occluderCells': len(vision['occluders'])}, indent=2) + '\n')
