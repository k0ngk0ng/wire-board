import hashlib
import json
from pathlib import Path
import struct
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/native-bash'
OUT.mkdir(parents=True, exist_ok=True)
DLL_SHA = '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
MAP_SHA = '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
JASS_SHA = '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
report = {'passed': False, 'nativeRuntimeObserved': False, 'scope': 'Authenticated retained AHbh native static evidence and real original A0JJ/JASS extraction; no producer replay', 'cases': []}


def file_offset(data, address, size):
    pe = struct.unpack_from('<I', data, 0x3c)[0]
    assert data[pe:pe + 4] == b'PE\x00\x00'
    section_count = struct.unpack_from('<H', data, pe + 6)[0]
    optional_size = struct.unpack_from('<H', data, pe + 20)[0]
    image_base = struct.unpack_from('<I', data, pe + 52)[0]
    assert image_base == 0x6f000000
    relative = address - image_base
    matches = []
    for index in range(section_count):
        offset = pe + 24 + optional_size + index * 40
        virtual_size, virtual_address, raw_size, raw_pointer = struct.unpack_from('<IIII', data, offset + 8)
        if virtual_address <= relative and relative + size <= virtual_address + min(virtual_size, raw_size):
            matches.append(raw_pointer + relative - virtual_address)
    assert len(matches) == 1, hex(address)
    return matches[0]


def fixed149(bits):
    assert type(bits) is int and 0 <= bits < 0x7f800000
    exponent = (bits >> 23) & 0xff
    fraction = bits & 0x7fffff
    return fraction if exponent == 0 else (0x800000 | fraction) << (exponent - 1)


try:
    from archive import AssetStore
    from combat_data import CombatData
    combat = CombatData(AssetStore(ROOT))
    dll = (ROOT / '.local/dota/source/Game.dll').read_bytes()
    assert hashlib.sha256(dll).hexdigest() == DLL_SHA
    assert combat.store.archives[0].sha256 == MAP_SHA
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == JASS_SHA
    ability = combat.tables['AbilityData']['A0JJ']
    assert ability['code'] == 'AHbh'
    assert [int(ability['DataA' + str(rank)]) for rank in range(1, 5)] == [10, 15, 20, 25]
    assert all(ability['DataC' + str(rank)] == '0.01' and ability['BuffID' + str(rank)] == 'B0GG' and ability['HeroDur' + str(rank)] == '1' and ability['Dur' + str(rank)] == '2' for rank in range(1, 5))
    assert 'GetEventDamage()>0 and GetEventDamage()<=0.02' in combat.function('CB5')
    assert 'GetUnitAbilityLevel(P8I,1110460231)>0' in combat.function('CB5')
    assert 'GetEventDamageSource()==P7I' in combat.function('CB5')
    assert combat.function('CB5').index('DisableTrigger(t)') < combat.function('CB5').index('call CA5(P7I,P8I)')
    assert 'TriggerAddCondition(t,Condition(function CB5))' in combat.function('CC5')
    assert 'local integer SUI=GetUnitAbilityLevel(P7I,1093683786)' in combat.function('CA5')
    assert 'local real PAI=40+20*SUI' in combat.function('CA5')
    assert combat.tables['UnitWeapons']['UC91']['weapTp1'] == 'normal'
    assert combat.tables['UnitWeapons']['UC91']['rangeN1'] == '128'
    report['cases'].append('real-original-A0JJ-AHbh-chance-DataC-B0GG-duration-and-CB5-event-predicate')
    result = json.loads((OUT / 'result.json').read_bytes())
    assert result['engineSha256'] == DLL_SHA and result['mapSha256'] == MAP_SHA and result['jassSha256'] == JASS_SHA
    assert result['nativeRuntimeObserved'] is False and result['originalGameInputPerformed'] is False
    assert result['newREAProducerCallsDuringVerification'] == 0
    for binding in ['document', 'originalSource', 'verifier']:
        record = result[binding]
        assert hashlib.sha256((ROOT / record['path']).read_bytes()).hexdigest() == record['sha256'], binding
    source = json.loads((ROOT / result['originalSource']['path']).read_bytes())
    assert source['ability'] == ability and source['nativeRuntimeObserved'] is False
    for name, function in source['functions'].items():
        assert function == combat.function(name), name
    for name, member in source['members'].items():
        raw = combat.read(name)
        assert hashlib.sha256(raw).hexdigest() == member['sha256'] and len(raw) == member['bytes'], name
    evidence = {}
    for path, record in result['evidence'].items():
        location = ROOT / path
        raw = location.read_bytes()
        assert hashlib.sha256(raw).hexdigest() == record['sha256'], path
        item = json.loads(raw)
        assert item['evidence_id'] == record['evidenceId']
        assert item['subject']['digest']['sha256'] == DLL_SHA
        actual = item['normalized_result']
        assert actual['artifact_sha256_after'] == DLL_SHA and not actual['artifact_changed']
        assert actual['exit_code'] == 0 and actual['completion_status'] == 'complete' and actual['output_truncated'] is False
        evidence[path] = actual['stdout']
    assert evidence
    report['cases'].append('complete-hashed-REA-records-target-identity-no-truncation-no-mutation')
    for claim in result['claims']:
        assert claim['closed'] is True, claim['id']
        assert claim['evidence'], claim['id']
        assert claim['byteChecks'], claim['id']
        for citation in claim['evidence']:
            text = evidence[citation['path']]
            for needle in citation['needles']:
                assert needle in text, (claim['id'], needle)
        for region in claim['byteChecks']:
            offset = region['fileOffset']
            expected = bytes.fromhex(region['hex'])
            assert offset == file_offset(dll, region['staticVA'], len(expected))
            assert type(offset) is int and offset >= 0 and dll[offset:offset + len(expected)] == expected, claim['id']
    required = {'AHbh-class-and-actual-random-consumer', 'AHbh-DataC-microdamage-consumer', 'B0GG-stun-and-native-damaged-event-order', 'GetEventDamage-backing-field-and-observer-phase'}
    assert required <= {claim['id'] for claim in result['claims']}
    report['cases'].append('four-required-AHbh-consumer-order-event-claims-authenticated-against-assembly-and-original-bytes')
    facts = result['facts']
    assert facts['abilityClass'] == 'CAbilityBash' and facts['nativeCode'] == 'AHbh'
    assert facts['random']['classification'] == 'prd'
    assert facts['random']['consumerIsBash'] is True and facts['random']['copiedFromAHcsWithoutBashEdge'] is False
    assert facts['random']['channel'] == 3 and facts['random']['inclusiveComparison'] is True
    assert facts['random']['coefficientNumerators'] == [147, 320, 547, 819] and facts['random']['coefficientDenominator'] == 10000
    assert facts['random']['counterOffset'] == 0x84 and facts['random']['counterInitial'] == facts['random']['counterAfterSuccess'] == 1
    assert facts['random']['counterAfterFailure'] == 'previous + 1'
    assert facts['rawDamageField'] == 'DataC' and facts['rawDamageMillionths'] == [10000, 10000, 10000, 10000]
    assert facts['marker'] == 'B0GG' and facts['heroStunMs'] == 1000 and facts['unitStunMs'] == 2000
    assert facts['markerBeforeDamagedEvent'] is True
    report['cases'].append('Bash-owned-probability-path-original-raw-microdamage-marker-and-stun-contract')
    assert facts['meleeMicroDamage'] == {'attackType': 0, 'attackTypeName': 'Spells', 'damageType': 17, 'damageTypeName': 'FORCE', 'damageMask': 0x20000, 'flags': 0, 'numericArmorFormulaApplied': False, 'rangedPathClosed': False}
    report['cases'].append('UC91-real-melee-virtual-callback-FORCE17-Spells0-flags0-skips-numeric-armor')
    assert facts['stunRefresh'] == {'aliasWrittenBeforeDurationComparison': True, 'retainsLongerRemainingClock': True, 'markerMayOutlastOwnHeroDuration': True, 'unconditionalOneSecondMarkerClearSupported': False}
    report['cases'].append('B0GG-refresh-alias-precedes-max-remaining-clock-without-one-second-marker-clear')
    contract = result['contract']
    assert contract['observerPredicate'] == '0 < native GetEventDamage <= binary32(0.02)'
    assert contract['microDamageMustNotFloorToHundredthsBeforeObserver'] is True
    assert contract['eventDamageReadPhase'] and contract['eventDamageRepresentation']
    assert contract['eventDamageIsHpDelta'] is False and contract['conditionSynchronousBeforeOuterLifeDelta'] is True
    assert contract['observerRequiresNativeAbilityTag'] is False
    assert contract['eventBitsField'] == 'nativeEventDamageBits' and contract['eventBitsType'] == 'uint32'
    assert contract['rawMicroDamageBits'] == 0x3c23d70a and contract['upperBoundBits'] == 0x3ca3d70a
    assert contract['integerPredicate'] == '0 < nativeEventDamageBits <= 0x3ca3d70a'
    report['cases'].append('synchronous-damaged-condition-reads-cached-event-binary32-before-outer-life-delta')
    expected_vectors = [(0x00000000, False), (0x00000001, True), (0x007fffff, True), (0x00800000, True), (0x3c23d70a, True), (0x3ca3d709, True), (0x3ca3d70a, True), (0x3ca3d70b, False), (0x7f7fffff, False), (0x7f800000, False), (0x7fc00000, False), (0x80000000, False), (0x80000001, False), (0xbc23d70a, False), (0xff800000, False), (0xffc00000, False)]
    assert [(vector['bits'], vector['passes']) for vector in contract['boundaryVectors']] == expected_vectors
    for vector in contract['boundaryVectors']:
        bits = vector['bits']
        assert type(bits) is int and 0 <= bits <= 0xffffffff
        assert vector['passes'] is (0 < bits <= 0x3ca3d70a)
        if bits < 0x7f800000:
            assert vector['fixed149'] == str(fixed149(bits))
        else:
            assert vector['fixed149'] is None
    assert fixed149(1) == 1 and fixed149(0x3ca3d709) < fixed149(0x3ca3d70a) < fixed149(0x3ca3d70b)
    report['cases'].append('sixteen-integer-event-bit-vectors-cover-subnormals-threshold-neighbors-signs-infinities-NaNs')
    assert contract['lifePrecisionRoundingCarryVerified'] is False
    assert result['pending']
    report['cases'].append('implementable-event-contract-preserves-positive-native-sub-cent-damage-and-explicit-life-precision-unknowns')
    report['evidenceCount'] = len(evidence)
    report['claimCount'] = len(result['claims'])
    report['resultSha256'] = hashlib.sha256((OUT / 'result.json').read_bytes()).hexdigest()
    report['passed'] = True
finally:
    (OUT / 'source.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(report, ensure_ascii=False))
