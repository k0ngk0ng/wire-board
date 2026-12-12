import hashlib
import json
from pathlib import Path
import re
import struct
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/native-ubersplat'
out.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
report = {'passed': False, 'scope': 'Authenticated original IPTH table/JASS/native declarations and complete isolated static REA Evidence; no native runtime', 'nativeRuntimeObserved': False, 'ipthImplementationReady': False, 'cases': []}


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


try:
    from extract import slk
    index = json.loads((out / 'source-index.json').read_bytes())
    assert index['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert sha(root / '.local/dota/research/DotA v6.83d.w3x') == index['mapSha256']
    assert index['rawJassSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert index['fullNormalizedJassSha256'] == 'df427bb98cf13454f68da34cf32e5fb2cc6f2494b16524caef18235e65489e59'
    assert sha(root / '.local/dota/source/Game.dll') == index['gameDllSha256'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
    raw = out / index['table']['file']
    assert sha(raw) == index['table']['sha256']
    row = slk(raw.read_bytes())['IPTH']
    assert row == index['table']['IPTH']
    assert row['Scale'] == '160' and row['BlendMode'] == '1' and row['BirthTime'] == '0.4' and row['PauseTime'] == '30' and row['Decay'] == '0.2'
    assert row['MiddleA'] == '255' and 'StartA' not in row and 'EndA' not in row
    texture = out / index['texture']['file']
    assert sha(texture) == index['texture']['sha256'] and texture.stat().st_size == index['texture']['bytes']
    assert index['texture']['width'] == 64 and index['texture']['height'] == 64
    report['cases'].append('original-map-game-full-jass-identity-raw-ipth160-blend1-timing-missing-alpha-cells-and-original-texture')
    excerpt = out / index['jassExcerpt']['file']
    assert sha(excerpt) == index['jassExcerpt']['sha256']
    source = excerpt.read_text()
    functions = {}
    for name, record in index['functions'].items():
        body = re.search(r'(?m)^function ' + name + r' [\s\S]*?^endfunction$', source)[0]
        assert hashlib.sha256(body.encode('latin1')).hexdigest() == record['sha256']
        functions[name] = body
    cast = functions['ZM3']
    assert 'if NPI<10 then' in cast and 'CreateUbersplat(x,y,"IPTH",255,255,255,255,false,false)' in cast
    assert 'SetUbersplatRenderAlways(AR1,true)' in cast and 'DestroyUbersplat' in cast and 'FinishUbersplat' not in source
    assert 'TriggerRegisterTimerEvent(t,0.05,true)' in functions['ZN3'] and 'TriggerEvaluate(t)' in functions['ZN3']
    assert index['nativeDeclarations']['CreateUbersplat'].startswith('native CreateUbersplat takes real x, real y, string name')
    assert all(name in index['nativeDeclarations'] for name in ['DestroyUbersplat', 'FinishUbersplat', 'SetUbersplatRenderAlways'])
    report['cases'].append('source-ipth-count-below-ten50ms-explicit-evaluation-white-rgba-forcepaused-false-nobirth-false-renderalways-true-direct-destroy-no-finish')
    evidence = json.loads((out / 'native-evidence.json').read_bytes())
    ids = set()
    for record in evidence['records']:
        path = out / record['file']
        assert sha(path) == record['sha256']
        data = json.loads(path.read_bytes())
        normalized = data['normalized_result']
        assert data['subject']['digest']['sha256'] == index['gameDllSha256']
        assert data['evidence_id'] == record['evidenceId']
        assert normalized['completion_status'] == 'complete' and normalized['exit_code'] == 0 and not normalized['output_truncated'] and not normalized['artifact_changed']
        assert normalized['artifact_sha256_after'] == index['gameDllSha256']
        ids.add(data['evidence_id'])
    report['cases'].append('full-isolated-static-rea-evidence-parameters-source-digest-completion-and-byte-integrity')
    pins = json.loads((out / 'native-byte-pins.json').read_bytes())
    binary = (root / '.local/dota/source/Game.dll').read_bytes()
    pe = struct.unpack_from('<I', binary, 60)[0]
    section_count = struct.unpack_from('<H', binary, pe + 6)[0]
    section_start = pe + 24 + struct.unpack_from('<H', binary, pe + 20)[0]
    image_base = struct.unpack_from('<I', binary, pe + 52)[0]
    sections = [struct.unpack_from('<IIII', binary, section_start + number * 40 + 8) for number in range(section_count)]
    for pin in pins['ranges']:
        address = int(pin['address'], 16)
        mapped = [raw + address - image_base - rva for size, rva, raw_size, raw in sections if image_base + rva <= address and address + pin['bytes'] <= image_base + rva + raw_size]
        assert len(mapped) == 1 and mapped[0] == pin['fileOffset']
        body = bytes.fromhex(pin['hex'])
        assert body == binary[mapped[0]:mapped[0] + pin['bytes']] and hashlib.sha256(body).hexdigest() == pin['sha256']
        assert pin['evidenceId'] in ids
    assert len(pins['ranges']) >= 14
    expected_range_sizes = {'0x6f3b85f0': 106, '0x6f01f380': 189, '0x6f01ef20': 929, '0x6f00fc70': 341, '0x6f76fa90': 488, '0x6f75a7b0': 1042, '0x6f741d10': 193, '0x6f748930': 124, '0x6f741b50': 59, '0x6f741760': 67}
    assert all(next(pin['bytes'] for pin in pins['ranges'] if pin['address'] == address) == length for address, length in expected_range_sizes.items())
    report['cases'].append('complete-original-native-byte-ranges-remapped-through-independent-pe-sections')
    findings = json.loads((out / 'findings.json').read_bytes())
    assert not findings['nativeRuntimeObserved']
    required = ['scaleInterpretation', 'uvMapping', 'colorDefaults', 'blendMode1', 'renderAlwaysFog', 'finishLifecycle', 'destroyLifecycle']
    assert set(required) <= findings['facts'].keys()
    for name in findings['facts']:
        value = findings['facts'][name]
        assert value['status'] in ['static-verified', 'inferred', 'unknown']
        if value['status'] == 'static-verified':
            assert value['evidenceIds'] and set(value['evidenceIds']) <= ids
        else:
            assert value['reason']
    assert not findings['ipthImplementationReady'] or all(findings['facts'][name]['status'] == 'static-verified' for name in findings['ipthRequiredFacts'])
    facts = findings['facts']
    assert facts['scaleInterpretation']['nominalHalfExtentFixed256'] == 40960 and facts['scaleInterpretation']['nominalSideFixed256'] == 81920
    assert facts['uvMapping']['worldPositiveX'] == 'increases-u' and facts['uvMapping']['worldPositiveY'] == 'decreases-v'
    assert facts['colorDefaults']['tableAlpha'] == [0, 255, 0]
    assert facts['createColorOverride']['rgbaPhases'] == [[255, 255, 255, 255]] * 3
    assert facts['blendMode1']['tableFieldConsumedByNativeCreate'] is False and facts['blendMode1']['terrainKind'] == 4
    assert facts['blendMode1']['materialMask'] == 8 and facts['blendMode1']['blendCode'] == 2
    assert facts['blendMode1']['d3dFactors'] == [5, 6] and facts['blendMode1']['openGlFactors'] == [770, 771]
    assert facts['blendMode1']['alphaCompare'] == 'greater-than' and facts['blendMode1']['alphaReferenceRational'] == [4, 255]
    assert facts['renderAlwaysFlag']['mask'] == 64 and facts['renderAlwaysFlag']['requiresActiveShowAndFrustum']
    assert facts['destroyLifecycle']['clearsActiveBit'] and facts['destroyLifecycle']['schedulesDecay'] is False
    report['cases'].append('native-ipth-half160-uv-direction-white-create-alpha-factors-and-strict4of255-gate')
    report.update(passed=True, ipthImplementationReady=findings['ipthImplementationReady'], evidenceRecords=len(evidence['records']), findingsSha256=sha(out / 'findings.json'))
    report['cases'].append('implementation-ready-subdomain-is-separated-from-explicit-native-unknowns')
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'ipthImplementationReady': report['ipthImplementationReady']}))
