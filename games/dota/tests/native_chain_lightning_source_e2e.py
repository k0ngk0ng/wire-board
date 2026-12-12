import hashlib
import json
from pathlib import Path
import struct

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/natures-prophet/native'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated original AOcl and AEfn actual native consumers, clocks, targets, counts, negative DataC and original tree conversion', 'nativeRuntimeObserved': False, 'cases': []}
try:
    proof_path = out / 'consumer-result.json'
    proof = json.loads(proof_path.read_text())
    engine = (root / '.local/dota/source/Game.dll').read_bytes()
    assert hashlib.sha256(engine).hexdigest() == proof['engineSha256'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
    assert proof['status'] == 'closed-static-consumers' and not proof['nativeRuntimeObserved']
    for relative, expected in proof['sourceReferences'].items():
        assert hashlib.sha256((root / relative).read_bytes()).hexdigest() == expected
    report['cases'].append('fixed-original-DLL-and-reused-six-point-eighty-three-d-source-identities')
    pe = struct.unpack_from('<I', engine, 60)[0]
    count, optional_size = struct.unpack_from('<H', engine, pe + 6)[0], struct.unpack_from('<H', engine, pe + 20)[0]
    optional = pe + 24
    image_base = struct.unpack_from('<I', engine, optional + 28)[0]
    ranges = []
    for index in range(count):
        offset = optional + optional_size + index * 40
        virtual_size, rva, raw_size, raw_offset = struct.unpack_from('<IIII', engine, offset + 8)
        ranges.append((image_base + rva, image_base + rva + min(virtual_size, raw_size), raw_offset))
    for guard in proof['guards']:
        address, expected = int(guard['address'], 16), bytes.fromhex(guard['bytes'])
        matches = [(begin, end, offset) for begin, end, offset in ranges if begin <= address and address + len(expected) <= end]
        assert len(matches) == 1
        begin, _, offset = matches[0]
        assert engine[offset + address - begin:offset + address - begin + len(expected)] == expected, guard['address']
    report['cases'].append('PE-static-mapping-and-all-consumer-literal-instruction-guards')
    evidence_ids = set()
    for relative, expected in proof['records'].items():
        path = root / relative
        assert hashlib.sha256(path.read_bytes()).hexdigest() == expected['sha256']
        record = json.loads(path.read_text())
        assert record['evidence_id'] == expected['evidenceId'] and record['subject']['digest']['sha256'] == proof['engineSha256']
        result = record['normalized_result']
        assert result['artifact_sha256_after'] == proof['engineSha256'] and not result['artifact_changed']
        assert result['exit_code'] == 0 and result['completion_status'] == 'complete' and not result['output_truncated']
        for literal in expected['requiredText']:
            assert literal in result['stdout'], (relative, literal)
        evidence_ids.add(record['evidence_id'])
    report['cases'].append('complete-retained-REA-factory-to-consumer-and-callback-evidence-without-producer-replay')
    required = {'AOcl': ['firstHitClock', 'bounceClock', 'primaryAdmission', 'secondaryAdmission', 'selectionAndRevisit', 'targetCount', 'damageRecurrence', 'nativeDamagePacket', 'rankReadPhase', 'illusionAndCasterLifetime', 'scriptCallbackOrdering'], 'AEfn': ['treeClassifier', 'enumerationAndBoundary', 'sparseTreeCounts', 'spawnCoordinates', 'createKillOrdering', 'unitIdAndTimedLife']}
    for rawcode, fields in required.items():
        ability = proof['abilities'][rawcode]
        assert ability['rawcode'] == rawcode and ability['classIdentity']['status'] == 'closed-static'
        for field in fields:
            claim = ability[field]
            assert claim['status'] == 'closed-static', (rawcode, field)
            assert claim['evidenceIds'] and set(claim['evidenceIds']) <= evidence_ids
            assert claim['nativeInstructions'] and claim['conclusion']
    report['cases'].append('all-required-native-clock-target-count-damage-live-captured-and-tree-consumer-claims-closed')
    assert proof['boundaryVectors'] and all(vector['passed'] and vector['case'] for vector in proof['boundaryVectors'])
    assert proof['abilities']['AOcl']['unsupportedClaims'] == [] and proof['abilities']['AEfn']['unsupportedClaims'] == []
    assert 'Missilespeed' not in proof['abilities']['AOcl']['bounceClock'].get('assumedFrom', '')
    report.update(passed=True, engineSha256=proof['engineSha256'], proofSha256=hashlib.sha256(proof_path.read_bytes()).hexdigest(), evidenceRecords=len(proof['records']), guards=len(proof['guards']), boundaryVectors=proof['boundaryVectors'])
finally:
    (out / 'consumer-source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
