import hashlib
import json
from pathlib import Path
import subprocess
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/dynamic-destructibles'
out.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
report = {'passed': False, 'scope': 'Authenticated original6.83d B000 W3B/TGA, source lifetime and exact fixed256 runtime footprint mapping', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore
    from combat_data import CombatData
    from earthshaker_data import build_earthshaker
    from pathing import texture_mask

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
            paths = [root / '.local/dota/research/DotA v6.83d.w3x', *(root / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
            self.archives = [LocalArchive(path, out / 'archive-workspace') for path in paths if path.is_file()]
            self.sources = {}

    combat = CombatData(LocalStore())
    source = build_earthshaker(combat)
    fissure = source['abilities']['A0SK']
    definition = fissure['wall']
    rows = texture_mask(combat.read(definition['pathing']['texture']))
    assert definition['id'] == 'B000' and definition['baseId'] == 'YTpb'
    assert rows == [[10, 10], [10, 10]] and rows == definition['pathing']['rows']
    assert definition['pathing']['cellWorld'] == 32 and not definition['pathing']['scaleAffectsPathing']
    assert definition['occlusionHeight'] == 0 and definition['scaleBasisPoints'] == 5000
    assert definition['durationMs'] == 8000 and definition['removal'] == 'RemoveDestructable'
    assert fissure['segments'] == 24 and fissure['spacing'] == 60
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    flying = combat.unit('hgry')
    assert flying['movementType'] == 'fly' and flying['moveSpeed'] > 0 and 'Aloc' not in flying['nativeAbilityIds']
    report['cases'].append('original-w3b-b000-ytpb-two-by-two-ground2-build8-not-fly4-visual-half-scale-remove8000-and-source-flying-unit')

    def expected_cells(x, y, facing):
        result = {}
        quarter = ((facing - 270000 + 45000) // 90000) % 4
        for row, values in enumerate(rows):
            for column, flags in enumerate(values):
                dx, dy = 2 * column + 1 - len(values), 2 * row + 1 - len(rows)
                for _ in range(quarter):
                    dx, dy = -dy, dx
                cx = (x + dx * 16 * 256 + 8192 * 256) // (32 * 256)
                cy = (y + dy * 16 * 256 + 8192 * 256) // (32 * 256)
                if 0 <= cx < 512 and 0 <= cy < 512:
                    index = cy * 512 + cx
                    result[index] = result.get(index, 0) | flags
        return [list(value) for value in sorted(result.items())]

    points = [(0, 0), (16 * 256 - 1, 16 * 256 - 1), (16 * 256, 16 * 256), (16 * 256 + 1, 16 * 256 + 1), (-8192 * 256, -8192 * 256), (8192 * 256 - 1, 8192 * 256 - 1)]
    placements = [{'x': x, 'y': y, 'facingMilliDegrees': facing, 'cells': expected_cells(x, y, facing)} for x, y in points for facing in [0, 90000, 180000, 270000, 360000]]
    fixture = {'definition': definition, 'flyingUnit': flying, 'placements': placements, 'nativeRuntimeObserved': False, 'source': combat.members, 'functions': {key: combat.functions[key] for key in ['EP3', 'OA1', 'O81']}}
    (out / 'source-fixture.json').write_text(json.dumps(fixture, indent=2) + '\n')
    script = 'import assert from "node:assert/strict";import {readFile}from "node:fs/promises";import {temporaryFootprint}from "./games/dota/shared/dynamic-destructibles.mjs";const f=JSON.parse(await readFile(".local/dota/validation/dynamic-destructibles/source-fixture.json"));for(const p of f.placements){const actual=temporaryFootprint(f.definition,p);assert.deepEqual(actual.cells,p.cells);assert.deepEqual(actual.occlusionCells,[]);}console.log(JSON.stringify({passed:true,placements:f.placements.length}));'
    run = subprocess.run(['node', '--input-type=module', '-e', script], cwd=root, text=True, capture_output=True)
    report['runtime'] = {'exitCode': run.returncode, 'stdout': run.stdout, 'stderr': run.stderr}
    assert run.returncode == 0, run.stderr
    report['cases'].append('thirty-original-bitmap-placements-cardinal-facing-map-corners-and-fixed256-boundary-adjacent-integers')
    report.update(passed=True, source=combat.members, functions=fixture['functions'])
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
