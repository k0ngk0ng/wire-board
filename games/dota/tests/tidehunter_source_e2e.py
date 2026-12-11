import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/tidehunter'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated English classic6.83d Tidehunter four original skills, complete JASS and original resources', 'nativeRuntimeObserved': False, 'cases': []}


def validation_asset_store(workspace, output):
    from archive import Archive, AssetStore
    reader_root = output / 'reader'
    private_cache = reader_root / '.local/dota/cache/mpq'
    private_cache.mkdir(parents=True, exist_ok=True)
    shared_cache = workspace / '.local/dota/cache/mpq'

    class ValidationArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            cached = private_cache / (prefix + '.bin')
            metadata = private_cache / (prefix + '.json')
            if not cached.is_file() or not metadata.is_file():
                try:
                    data = (shared_cache / cached.name).read_bytes()
                    record = json.loads((shared_cache / metadata.name).read_bytes())
                    if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256'] and record.get('evidence_id'):
                        cached.write_bytes(data)
                        metadata.write_text(json.dumps(record) + '\n')
                except (OSError, json.JSONDecodeError, KeyError):
                    pass
            return super().read_range(offset, length)

    source = workspace / '.local/dota/source'
    paths = [workspace / '.local/dota/research/DotA v6.83d.w3x', *(source / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
    store = AssetStore.__new__(AssetStore)
    store.root = workspace
    store.archives = [ValidationArchive(path, reader_root) for path in paths if path.is_file()]
    store.sources = {}
    if not store.archives or store.archives[0].sha256 != '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495':
        raise ValueError('Classic Tidehunter source map is absent or differs')
    return store


try:
    from combat_data import CombatData
    from tidehunter_data import build_tidehunter
    combat = CombatData(validation_asset_store(root, out))
    data = build_tidehunter(combat)
    assert data['heroSpec']['key'] == 'tidehunter' and data['heroSpec']['id'] == 'Ofar'
    assert data['heroSpec']['abilities'] == ['A046', 'A04E', 'A226', 'A29I'] and data['heroSpec']['button'] == [0, 0]
    assert data['appearance']['properNames'] == ['Leviathan']
    assert data['appearance']['definition']['model'] == r'units\creeps\seagiantgreen\seagiantgreen.mdx'
    assert data['appearance']['definition']['attackTimeMs'] == 1700 and data['appearance']['definition']['attackPointMs'] == 600
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in data['heroSpec']['abilities']] == ['unit', 'passive', 'none', 'none']
    gush = skills['A046']
    assert [rank['damageHundredths'] for rank in gush['levels']] == [11000, 16000, 21000, 26000]
    assert [rank['armorReductionHundredths'] for rank in gush['levels']] == [200, 300, 400, 500]
    assert all(rank['mana'] == 120 and rank['cooldownMs'] == 12000 and rank['castRange'] == 700 and rank['durationMs'] == 4000 and rank['moveSlowBasisPoints'] == 4000 for rank in gush['levels'])
    assert gush['projectile']['model'] == r'units\human\waterelemental\waterelemental.mdx' and gush['projectile']['speed'] == 1400 and gush['projectile']['arcBasisPoints'] == 1000
    assert gush['damageProfile'] == {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_COLD', 'attack': True, 'ranged': False}
    assert gush['damageTiming'] == 'spell-effect-immediate' and gush['buff']['id'] == 'BNab'
    assert gush['buff']['model'] == r'abilities\spells\undead\frostarmor\frostarmordamage.mdx'
    assert gush['effect']['model'] == r'objects\spawnmodels\naga\nagadeath\nagadeath.mdx' and gush['effect']['attachment'] == 'chest'
    assert gush['nativeDotFieldsPresent'] == [False, False] and gush['nativeWrapper']['source'] == r'Scripts\Blizzard.j'
    report['cases'].append('original-FI5-immediate-cold-BJ-true-false110through260-before-native1400water-projectile-four-second-armor-and-slow')
    kraken = skills['A04E']
    assert [rank['blockHundredths'] for rank in kraken['levels']] == [1000, 2000, 3000, 4000]
    assert [rank['thresholdHundredths'] for rank in kraken['levels']] == [60000, 55000, 50000, 45000]
    assert all(rank['blockChanceBasisPoints'] == 10000 and rank['blockRanged'] and rank['blockMelee'] and not rank['minimumDamageFieldPresent'] for rank in kraken['levels'])
    assert [rank['minimumDamageHundredths'] for rank in kraken['levels']] == [0, 0, 0, 0]
    assert all(rank['minimumDamageStaticVerified'] for rank in kraken['levels'])
    assert kraken['simulationProfile']['nativeMinimumDamageStaticVerified'] and not kraken['simulationProfile']['nativeObserved']
    assert kraken['simulationProfile']['nativeBlock'] == 'source-A04E-exact-Normal4-mask16-before-armor-consumer'
    assert kraken['simulationProfile']['nativeBlockPendingGates'] == ['ability+0x3c<=0', 'virtual+0x268', 'owner+0x5c&0x40000000', 'source0x6f02e000==0', 'native-random-channel29-and-mixed-block-order']
    assert kraken['resetGapUs'] == 6000000 and kraken['thresholdComparison'] == 'strict-greater-than' and kraken['gapComparison'] == 'strict-greater-than'
    assert kraken['preventPurgeBuff'] == 'BNdo' and kraken['registerOnlyFirstRealLearn']
    assert len(kraken['purgeAbilities']) > 100 and len(kraken['dynamicSlowAbilities']) == 40
    assert kraken['dynamicSlowInitializer'] == {'function': 'TM1', 'heroIndex': 96, 'heroId': 'O016'}
    assert kraken['effect']['attachment'] == 'origin' and kraken['sourceOwnership'] == 'original-ten-player-owner-not-faction'
    assert set(kraken['fieldDefinitions']) == {'Ssk1', 'Ssk2', 'Ssk3', 'Ssk4', 'Ssk5'}
    report['cases'].append('original-Assk-fields-T2I-FO5-strict-threshold-six-second-gap-Doom-and-explicit-EO1-DU1-whitelists')
    proof = kraken['minimumDamageEvidence']
    assert proof['status'] == 'closed-static-initial-data-default' and proof['abilityAlias'] == 'A04E' and proof['classCode'] == 'Assk'
    assert proof['slkRow'] == 672 and proof['slkColumns'] == [24, 44, 64, 84] and proof['rankDataB'] == [0, 0, 0, 0]
    assert proof['baseAsskDataB1'] == 3 and not proof['inheritsBaseAsskRow'] and not proof['w3aRecordPresent']
    assert proof['emptyCellType'] == 'B' and proof['emptyCellPayload'] == 0 and proof['realGetterAcceptedTypes'] == ['F', 'I']
    assert not proof['nativeRuntimeObserved'] and proof['applicableBlockFormula'] == 'max(0,inputDamage-DataC)'
    for relative, digest in proof['artifacts'].items():
        assert hashlib.sha256((root / relative).read_bytes()).hexdigest() == digest, relative
    native_report_path = root / '.local/dota/validation/stone-skin-defaults/result.json'
    native_report = json.loads(native_report_path.read_text())
    native_source = json.loads((native_report_path.parent / 'source.json').read_text())
    assert native_report['status'] == proof['status'] and native_report['verification']['passed'] and not native_report['nativeRuntimeObserved']
    assert native_report['engineSha256'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
    assert hashlib.sha256((root / '.local/dota/source/Game.dll').read_bytes()).hexdigest() == native_report['engineSha256']
    assert native_report['a04e']['dataB'] == proof['rankDataB'] and native_report['baseAssk']['rank1DataB'] == 3
    assert [cell['slkRow'] for cell in native_report['a04e']['cells']] == [672] * 4
    assert [cell['slkColumn'] for cell in native_report['a04e']['cells']] == proof['slkColumns']
    assert all(not cell['cellPresent'] and cell['nativeRealResult'] == 0 for cell in native_report['a04e']['cells'])
    assert hashlib.sha256(combat.read(r'Units\AbilityData.slk')).hexdigest() == proof['mapAbilityDataSha256']
    assert hashlib.sha256(combat.read('war3map.w3a')).hexdigest() == proof['w3aSha256']
    assert [table['count'] for table in native_source['war3mapW3a']['tables']] == [1364, 0]
    assert not any(table['selected'] for table in native_source['war3mapW3a']['tables'])
    evidence = {}
    for name, record in native_report['ownEvidence'].items():
        evidence[str((native_report_path.parent / name).relative_to(root))] = record
    evidence.update(native_report['reusedEvidence'])
    verified_evidence = {}
    for relative, record in evidence.items():
        path = root / relative
        assert hashlib.sha256(path.read_bytes()).hexdigest() == record['sha256'], relative
        observed = json.loads(path.read_text())
        assert observed['evidence_id'] == record['evidenceId'] and observed['subject']['digest']['sha256'] == native_report['engineSha256']
        assert observed['raw_result']['completion_status'] == 'complete' and observed['raw_result']['exit_code'] == 0 and not observed['raw_result']['output_truncated'] and not observed['raw_result']['artifact_changed']
        assert observed['raw_result']['artifact_sha256_after'] == native_report['engineSha256']
        verified_evidence[record['evidenceId']] = {'path': relative, 'sha256': record['sha256']}
    assert set(proof['evidenceIds']) <= verified_evidence.keys()
    report['nativeMinimumDamageEvidence'] = {'metadata': proof, 'verification': native_report['verification'], 'verifiedEvidence': verified_evidence}
    report['cases'].append('native-static-A04E-own-map-row-no-w3a-alias-record-empty-B0-real-cell-four-zero-minima-not-base-Assk3-with-pinned-evidence')
    raw_evidence = {}
    for name, digest, ident, required in [
        ('assk-damage-callback.json', '7b7c45cf9ab54135e5285ade170ddffc88a686336c69edcd39f86d15419cf767', 'ev_faf38a72ada244d1cd239119a8a3d45477e33e5a0dc75614f4fb72ac61439351', ['0x6f1f8e80      mov   eax, 0x05', 'cmp   dword [edi+0x14], 0x10', 'and   ecx, 0x01', 'call  0x6f1df8c0', 'call  0x6f1df900', 'call  0x6f02ea50', 'call  0x6f02eac0', 'call  0x6f255790']),
        ('assk-block-floor-and-ranged-fields.json', '581eca47349ba69fddbb8d563157e10ab1626edbd223b32c6c183ccdc1c26eae', 'ev_55301fd5661a0d21316610335536a89baac1acbcd0b91e03b275a94b399f9fc7', ['0x6f255790', '0x6f2557b1      mov   dword [esi], eax', '0x6f2557da      call  fcn.6f6eeef0', 'call  fcn.6f02eb30', 'call  fcn.6f02eba0']),
    ]:
        path = root / '.local/dota/validation/native-fidelity' / name
        assert hashlib.sha256(path.read_bytes()).hexdigest() == digest
        record = json.loads(path.read_text())
        assert record['evidence_id'] == ident and record['subject']['digest']['sha256'] == native_report['engineSha256']
        raw = record['raw_result']
        assert raw['completion_status'] == 'complete' and raw['exit_code'] == 0 and not raw['output_truncated'] and not raw['artifact_changed']
        assert raw['artifact_sha256_after'] == native_report['engineSha256']
        text = record['normalized_result']['stdout']
        assert all(value in text for value in required)
        if name == 'assk-damage-callback.json':
            assert 'dword [edi+0x20]' not in text and 'and   ecx, 0x100' not in text
        raw_evidence[name] = {'sha256': digest, 'evidenceId': ident, 'requiredText': required}
    report['nativeRawAsskEvidence'] = raw_evidence
    report['nativeRawAsskPendingGates'] = kraken['simulationProfile']['nativeBlockPendingGates']
    report['cases'].append('pinned-native-phase5-exact-Normal4-mask16-ranged-DataD-nonranged-DataE-and-zero-floor-raw-consumer-with-explicit-unmapped-host-gates')
    anchor = skills['A226']
    assert [rank['damageHundredths'] for rank in anchor['levels']] == [7500, 12500, 17500, 22500]
    assert [rank['damageReductionBasisPoints'] for rank in anchor['levels']] == [4500, 5000, 5500, 6000]
    assert [rank['book'] for rank in anchor['levels']] == ['A228', 'A2Y7', 'A2Y6', 'A2Y5']
    assert [rank['aura'] for rank in anchor['levels']] == ['A2Y8', 'A227', 'A2Y9', 'A2YA']
    assert [rank['buff']['id'] for rank in anchor['levels']] == ['B0HA', 'B0E8', 'B0HB', 'B0H9']
    assert [rank['mana'] for rank in anchor['levels']] == [30, 40, 50, 60] and [rank['cooldownMs'] for rank in anchor['levels']] == [7000, 6000, 5000, 4000]
    assert all(rank['castTimeMs'] == 200 for rank in anchor['levels'])
    assert anchor['radius'] == 400 and anchor['durationUs'] == 6000000 and anchor['sharedLeaseUs'] == 5900000 and anchor['sharedLeaseKey'] == 715
    assert anchor['excludedType'] == 'n00L' and len(anchor['noDebuffUnitTypes']) == 13
    assert anchor['noDebuffUnitLabels']['n027'] == 'Forged Spirit'
    assert list(anchor['noDebuffUnitLabels'].values()).count('Familiar') == 6 and list(anchor['noDebuffUnitLabels'].values()).count('Stone Form') == 6
    assert anchor['animationTimeScaleMilli'] == 2000 and anchor['animationDurationUs'] == 300000
    assert anchor['damageProfile'] == {'p6iMode': 2, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}
    report['cases'].append('original-CH1-400-fixed-P6I2-damage-ForgedSpirit-Familiar-StoneForm-exceptions-four-negative-AOac-books-shared715-and-2x-slam')
    ravage = skills['A29I']
    assert [rank['damageHundredths'] for rank in ravage['levels']] == [20000, 29000, 38000] and [rank['stunMs'] for rank in ravage['levels']] == [1500, 1800, 2250]
    assert [rank['mana'] for rank in ravage['levels']] == [150, 225, 325] and all(rank['cooldownMs'] == 150000 for rank in ravage['levels'])
    assert ravage['rayCount'] == 16 and ravage['rayAngleMilliDegrees'] == 22500 and ravage['length'] == 800 and ravage['radius'] == 250
    assert ravage['periodUs'] == 62500 and ravage['stepFixed'] == 12400 and ravage['speed'] == 775 and ravage['visualSpacing'] == 160
    assert ravage['sharedGroupLifetimeUs'] == 10000000 and ravage['lift']['periodUs'] == 20000 and ravage['lift']['landingEvaluation'] == 26
    assert ravage['lift']['heightBase'] == 375 and ravage['lift']['apexEvaluation'] == 13 and len(ravage['lift']['noFlyUnitTypes']) == 4
    assert ravage['stun']['ability'] == 'A0X6' and [level['nativeRank'] for level in ravage['stun']['levels']] == [8, 11, 14]
    assert ravage['stun']['proxyOwnedByVictim'] and ravage['stun']['buff']['id'] == 'BPSE' and ravage['excludedNativeIntegerKey'] == 4253
    assert ravage['trailEffect']['model'] == r'abilities\spells\undead\impale\impalemisstarget.mdx'
    assert ravage['hitEffect']['model'] == r'abilities\spells\undead\impale\impalehittarget.mdx'
    assert not data['hasScepterUpgrade']
    report['cases'].append('literal16-rays-not-instant-circle-shared-hit-group62500us775speed800length-520ms-native-pause-lift-then-damage-and-victim-owned-stun')
    expected = {'F05', 'FI5', 'M61', 'FO5', 'F35', 'F45', 'M51', 'F55', 'F65', 'F75', 'F85', 'M71', 'F95', 'FA5', 'FB5', 'FC5', 'FD5', 'FE5', 'FF5', 'M81', 'DS1', 'DW1', 'DV1', 'DG1', 'DE1', 'DD1', 'DB1', 'EO1', 'EI1', 'DU1', 'TM1', 'WF1', 'ZE1', 'T2I', 'BJ1', 'CA1', 'CH1', 'RNI', 'RKI', 'CI1', 'NNI', 'A21', 'P6I', 'EF1', 'main'}
    assert expected <= combat.functions.keys()
    assert all(path in combat.resources and combat.store.contains(path) for path in data['resources'])
    assert not data['nativeRuntimeObserved'] and len(data['pendingNativeChecks']) >= 8
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (out / 'source-functions.j').write_text('\n\n'.join(combat.function(name) for name in combat.functions) + '\n')
    report.update(passed=True, resources=data['resources'], source={'members': combat.members, 'functions': combat.functions}, pendingNativeChecks=data['pendingNativeChecks'])
    report['cases'].append('complete-authenticated-functions-original-MDX-BLP-buffs-and-native-limits')
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources'])}))
if '--candidate' in sys.argv:
    from combat_data import build_data
    candidate = out / 'candidate'
    candidate.mkdir(parents=True, exist_ok=True)
    complete = build_data(combat.store)
    (candidate / 'combat.json').write_text(json.dumps(complete, indent=2) + '\n')
    preparation = {'heroes': len(complete['heroes']), 'abilities': len(complete['abilities']), 'resources': len(complete['resources']), 'nativeRuntimeObserved': False, 'releaseReady': False}
    (candidate / 'preparation.json').write_text(json.dumps(preparation, indent=2) + '\n')
    print(json.dumps(preparation))
