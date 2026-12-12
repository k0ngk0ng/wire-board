import hashlib
import json
from pathlib import Path
import struct
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/building-splats'
out.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
report = {'passed': False, 'nativeRuntimeObserved': False, 'scope': 'Original UnitUI ESMA/EMDA source, isolated native field/phase evidence and builder dependency closure', 'cases': []}


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


try:
    from building_splat_data import building_splat_data
    source = json.loads((out / 'source-index.json').read_bytes())
    assert source['mapSha256'] == sha(root / '.local/dota/research/DotA v6.83d.w3x') == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert source['gameDllSha256'] == sha(root / '.local/dota/source/Game.dll') == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
    from extract import slk
    for name in ['unitUi', 'splatTable', 'texture']:
        assert sha(out / source[name]['file']) == source[name]['sha256']
    rows = slk((out / source['splatTable']['file']).read_bytes())
    assert rows['ESMA']['Scale'] == '120' and rows['EMDA']['Scale'] == '200'
    assert rows['ESMA']['file'] == rows['EMDA']['file'] == 'AncientUberSplat'
    assert source['texture']['path'] == r'replaceabletextures\splats\ancientubersplat.blp'
    report['cases'].append('authenticated-original-map-unitui-esma120-emda200-and-shared-original-ancient-texture')
    fixture = json.loads((out / 'builder-fixture.json').read_bytes())
    class FixtureStore:
        def read(self, name):
            return (out / fixture['store'][name.lower()]).read_bytes()
    result, resources = building_splat_data(FixtureStore(), fixture['units'])
    assert len(result['buildingSplats']) == len(fixture['units']) == 22
    assert sorted(resources) == fixture['resources']
    assert resources == {r'replaceabletextures\splats\ancientubersplat.blp'}
    for record, unit in zip(result['buildingSplats'], fixture['units']):
        assert record['id'] == unit['id'] and record['type'] == unit['type']
        assert record['ubersplat'] == unit['fields']['uberSplat']
        assert record['scale'] == int(rows[record['ubersplat']]['Scale'])
        assert record['phaseColors'] == [[255, 255, 255, 0], [255, 255, 255, 255], [255, 255, 255, 0]]
        assert [record['birthMs'], record['pauseMs'], record['decayMs']] == [5000, 0, 2000]
        assert record['initialPhase'] == 'middle' and record['nativeFields'] == rows[record['ubersplat']]
    assert next(record for record in result['buildingSplats'] if record['id'] == 'I60')['scale'] == 200
    assert sum(bool(unit.get('nativeRootAbility')) for unit in fixture['units']) == 20
    (out / 'definitions.json').write_text(json.dumps(result, indent=2) + '\n')
    report['cases'].append('all-selected-original-source-unitids-produce-one-deduplicated-real-texture-dependency')
    native = json.loads((out / 'native-findings.json').read_bytes())
    assert not native['nativeRuntimeObserved'] and native['path'] == 'UnitUI-building'
    assert native['phaseColorsSource'] == 'original-ubersplat-row'
    assert native['jassCallerWhiteOverrideApplied'] is False
    evidence_ids = set()
    for record in native['evidence']:
        path = root / record['file']
        assert sha(path) == record['sha256']
        evidence = json.loads(path.read_bytes())
        normalized = evidence['normalized_result']
        assert evidence['evidence_id'] == record['evidenceId']
        assert evidence['subject']['digest']['sha256'] == source['gameDllSha256']
        assert normalized['completion_status'] == 'complete' and normalized['exit_code'] == 0 and not normalized['output_truncated'] and not normalized['artifact_changed']
        assert normalized['artifact_sha256_after'] == source['gameDllSha256']
        evidence_ids.add(record['evidenceId'])
    assert set(native['primaryEvidenceIds']) <= evidence_ids
    assert native['sampler']['filterFlags'] == 2 and native['sampler']['d3dFilters'] == [2, 2, 1]
    assert native['sampler']['wrapD3d'] == [3, 3]
    assert native['phaseTimesMs'] == [5000, 0, 2000] and native['forcedInfinitePause']
    binary = (root / '.local/dota/source/Game.dll').read_bytes()
    pe = struct.unpack_from('<I', binary, 60)[0]
    section_count = struct.unpack_from('<H', binary, pe + 6)[0]
    section_start = pe + 24 + struct.unpack_from('<H', binary, pe + 20)[0]
    image_base = struct.unpack_from('<I', binary, pe + 52)[0]
    sections = [struct.unpack_from('<IIII', binary, section_start + number * 40 + 8) for number in range(section_count)]
    for pin in native['byteRanges']:
        address = int(pin['address'], 16)
        offsets = [raw + address - image_base - rva for size, rva, raw_size, raw in sections if image_base + rva <= address and address + pin['bytes'] <= image_base + rva + raw_size]
        body = bytes.fromhex(pin['hex'])
        assert len(offsets) == 1 and len(body) == pin['bytes']
        assert body == binary[offsets[0]:offsets[0] + pin['bytes']] and hashlib.sha256(body).hexdigest() == pin['sha256']
        assert pin['evidenceId'] in evidence_ids
    assert len(native['byteRanges']) == 12
    report['cases'].append('building-unitui-native-path-is-separated-from-jass-create-white-color-and-script-clock')
    report['evidenceRecords'] = len(native['evidence'])
    report.update(passed=True, builderSha256=sha(root / 'games/dota/build/building_splat_data.py'))
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
