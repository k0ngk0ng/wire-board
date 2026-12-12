import hashlib
import json
from pathlib import Path
import runpy
import struct

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/native-life-precision'
OUT.mkdir(parents=True, exist_ok=True)
DLL_SHA = '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
MAP_SHA = '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
JASS_SHA = '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
BASH_SHA = '839d144b70266b15c5b595f4c95f2e8fb8def0de36ef17f4857e3d86e7f418ed'
report = {'passed': False, 'scope': 'Authenticated original LIFE property, damage settlement, clamp/death and explicitly bounded integer precision models; no original runtime or HP implementation', 'nativeRuntimeObserved': False, 'releaseReady': False, 'cases': []}


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def mapped_offset(raw, address, size):
    pe = struct.unpack_from('<I', raw, 0x3c)[0]
    assert raw[pe:pe + 4] == b'PE\x00\x00'
    assert struct.unpack_from('<I', raw, pe + 52)[0] == 0x6f000000
    relative = address - 0x6f000000
    optional_size = struct.unpack_from('<H', raw, pe + 20)[0]
    count = struct.unpack_from('<H', raw, pe + 6)[0]
    matches = []
    for index in range(count):
        offset = pe + 24 + optional_size + index * 40
        virtual_size, virtual_address, raw_size, pointer = struct.unpack_from('<IIII', raw, offset + 8)
        if virtual_address <= relative and relative + size <= virtual_address + min(virtual_size, raw_size):
            matches.append(pointer + relative - virtual_address)
    assert len(matches) == 1, hex(address)
    return matches[0]


try:
    dll = (ROOT / '.local/dota/source/Game.dll').read_bytes()
    assert sha(dll) == DLL_SHA
    bash = (ROOT / '.local/dota/validation/native-bash/result.json').read_bytes()
    assert sha(bash) == BASH_SHA
    assert json.loads(bash)['contract']['rawMicroDamageBits'] == 0x3c23d70a
    assert json.loads(bash)['mapSha256'] == MAP_SHA and json.loads(bash)['jassSha256'] == JASS_SHA
    report['cases'].append('pinned-original-DLL-and-sealed-FORCE-binary32-Bash-event-proof')
    models = runpy.run_path(str(OUT / 'integer_models.py'))
    assert models['clamp_finite'](0x80000000, 0, 0x447a0000) == 0x80000000
    assert models['native_add'](0x3f800000, 0x34000000) == 0x3f800000
    assert models['native_subtract'](0x3f800000, 0x34000000) == 0x3f800000
    assert models['native_add'](0x3f800000, 0x34800000) == 0x3f800002
    assert models['native_subtract'](0x3f800000, 0x34800000) == 0x3f7ffffc
    assert models['native_add'](0x4a7ffffe, 0x3f000000) == 0x4a800000
    assert models['native_add'](0x4a800000, 0x3f000000) == 0x4a800000
    assert models['native_add'](0x4a800001, 0x3f000000) == 0x4a800001
    assert models['native_multiply'](0x3f800001, 0x3f800001) == 0x3f800002
    assert models['native_subtract'](0x447a0000, 0x447a0000) == 0
    assert models['set_life_zero_rate'](0x3c23d70b, 0x30800000, 0x47800000) == 0
    report['cases'].append('integer-only-soft-real-gap22-gap23-half-integer-multiply-and-strict-clamp-signed-zero-goldens')
    result = json.loads((OUT / 'result.json').read_bytes())
    assert result['engineSha256'] == DLL_SHA and result['bashProofSha256'] == BASH_SHA
    assert result['mapSha256'] == MAP_SHA and result['jassSha256'] == JASS_SHA
    assert result['nativeRuntimeObserved'] is False and result['originalGameInputPerformed'] is False
    assert result['hpCoreModified'] is False and result['newREAProducerCallsDuringVerification'] == 0
    for key in ['document', 'verifier', 'specification', 'integerModel', 'sourceTest', 'scenarios']:
        binding = result[key]
        assert sha((ROOT / binding['path']).read_bytes()) == binding['sha256'], key
    evidence = {}
    for path, binding in result['evidence'].items():
        raw = (ROOT / path).read_bytes()
        assert sha(raw) == binding['sha256'], path
        record = json.loads(raw)
        assert record['evidence_id'] == binding['evidenceId']
        assert record['subject']['digest']['sha256'] == DLL_SHA
        actual = record['normalized_result']
        assert actual['artifact_changed'] is False and actual['artifact_sha256_after'] == DLL_SHA
        assert actual['exit_code'] == 0 and actual['completion_status'] == 'complete' and actual['output_truncated'] is False
        evidence[path] = actual['stdout']
    assert evidence
    report['cases'].append('retained-REA-identity-completion-no-truncation-no-mutation-and-authenticated-artifact-bindings')
    claims = result['claims']
    assert {'life-getter-setter-property', 'damage-life-delta', 'death-threshold'} <= {claim['id'] for claim in claims}
    for claim in claims:
        assert claim['status'] in ['closed-static', 'partial-static', 'pending']
        assert claim['evidence'] and claim['scope']
        for citation in claim['evidence']:
            for needle in citation['needles']:
                assert needle in evidence[citation['path']], (claim['id'], needle)
        if claim['status'] == 'closed-static':
            assert claim['byteChecks']
        for check in claim['byteChecks']:
            expected = bytes.fromhex(check['hex'])
            assert check['fileOffset'] == mapped_offset(dll, check['staticVA'], len(expected))
            assert dll[check['fileOffset']:check['fileOffset'] + len(expected)] == expected, claim['id']
    report['cases'].append('actual-LIFE-property-damage-delta-and-death-claims-bound-to-entry-evidence-and-PE-mapped-literal-bytes')
    assert result['contract']['eventDamageIsLifeDelta'] is False
    assert result['contract']['observerMicroDamageBits'] == 0x3c23d70a
    assert result['contract']['storage'] and result['contract']['deltaOperation'] and result['contract']['clampAndDeath']
    assert result['contract']['completeNativePrecisionVerified'] is False
    assert result['rounding']['algorithm'] == 'war3-soft-real-selected-finite-integer-paths'
    assert result['rounding']['nearestEven'] is False and result['rounding']['alignmentCutoffExponentGap'] == 23
    assert result['contract']['deathThresholdBits'] == 0x3ecccccd and result['contract']['nativeToleranceBits'] == 0x3ba3d70a
    assert result['contract']['deathEventEndpoints'] == {'recordNewOffset': 0x10, 'recordOldOffset': 0x14, 'operator': 0}
    assert result['integerVectors'] and all(vector['inputs'] and 'expected' in vector and vector['scope'] for vector in result['integerVectors'])
    assert all(vector['nativeRuntimeObserved'] is False for vector in result['integerVectors'])
    assert result['rounding']['status'] in ['closed-static', 'partial-static', 'pending']
    if result['rounding']['status'] != 'closed-static':
        assert result['contract']['completeNativePrecisionVerified'] is False and result['pending']
    report['cases'].append('event-bits-separated-from-life-cell-exact-integer-vectors-and-no-unproved-RNE-or-runtime-claim')
    maximum = 0x47800000
    for base, stored, loss in [(0x447a0000, 0x4479ff5c, 0x3c240000), (0x459c4000, 0x459c3feb, 0x3c280000), (0x47800000, 0x47800000, 0x80000000)]:
        actual = models['damage_zero_rate'](base, 0x3c23d70a, maximum)
        assert actual['storedBits'] == stored and actual['returnedLossBits'] == loss
    repeated = maximum
    for index in range(1000):
        repeated = models['damage_zero_rate'](repeated, 0x3c23d70a, maximum)['storedBits']
    assert repeated == maximum
    assert models['native_power_integer'](0x41200000, 3) == 0x447a0000
    assert models['native_reciprocal_with_pair'](0x447a0000, 0x3126f, 0x301aa) == 0x3a83126f
    assert models['native_multiply'](0x40a00000, 0x3a83126f) == 0x3ba3d70a
    report['cases'].append('conditional-microdamage-three-LIFE-exponents-repeated-no-carry-and-native-decimal-tolerance-goldens')
    for endpoint, passes in [(0x3ecf5c28, True), (0x3ecf5c29, True), (0x3ecf5c2a, False), (0x3ecccccc, True), (0x3ecccccd, True), (0x3eccccce, True), (0, True)]:
        assert models['native_death_crossing'](0x3f800000, endpoint) is passes
    assert models['native_death_crossing'](0x3ecccccd, 0, False) is False
    assert models['native_death_crossing'](0x3ecccccd, 0, True) is True
    assert models['native_death_crossing'](0, 0x3f800000) is False
    vectors = {vector['id']: vector for vector in result['integerVectors']}
    for vector in vectors.values():
        actual = models[vector['function']](*vector['inputs'])
        assert actual == vector['expected'], vector['id']
    report['cases'].append('native-downward-death-crossing-adjacent-bits-context-and-reproduced-sealed-integer-vector-table')
    report.update({'evidenceCount': len(evidence), 'claimCount': len(claims), 'vectorCount': len(result['integerVectors']), 'completeNativePrecisionVerified': result['contract']['completeNativePrecisionVerified'], 'resultSha256': sha((OUT / 'result.json').read_bytes()), 'passed': True})
finally:
    (OUT / 'source.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(report, ensure_ascii=False))
