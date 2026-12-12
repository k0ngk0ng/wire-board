import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/tinker'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated original6.83d Ntin objects, full JASS callbacks, Stampede static evidence and original resource closure', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore, normalize
    from combat_data import CombatData
    from extract import model_dependencies
    from tinker_data import build_tinker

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
    data = build_tinker(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec']['key'] == 'tinker' and data['heroSpec']['id'] == 'Ntin' and data['heroSpec']['abilities'] == ['A049', 'A05E', 'A0BQ', 'A065']
    assert data['heroSpec']['button'] == [3, 0] and data['registrationOrder'] == ['JE1', 'JF1', 'JG1', 'JH1']
    assert len(data['appearance']['properNames']) == 7 and data['appearance']['properNames'][5] == '|c00FFFF00X!!|r'
    abilities = data['abilities']
    assert [abilities[key]['target'] for key in data['heroSpec']['abilities']] == ['unit', 'none', 'point', 'none']
    report['cases'].append('original-ntin-point19-registration-button-order-and-all-seven-original-propernames')
    laser = abilities['A049']
    assert [level['damageHundredths'] for level in laser['levels']] == [8000, 16000, 24000, 32000]
    assert [level['mana'] for level in laser['levels']] == [95, 120, 145, 170]
    assert all(level['cooldownMs'] == 14000 and level['castRange'] == 550 and level['durationMs'] == 3000 and level['unitDurationMs'] == 6000 and level['missBasisPoints'] == 10000 for level in laser['levels'])
    assert laser['scepter']['ability'] == 'A2WB' and all(level['castRange'] == 1100 for level in laser['scepter']['levels'])
    assert laser['buff']['id'] == 'B02P' and laser['buff']['attachment'] == 'overhead'
    assert laser['buff']['model'] == r'abilities\spells\nightelf\faeriedragoninvis\faeriedragon_invis.mdx'
    assert laser['projectile']['model'] == r'war3mapimported\laser.mdx' and laser['projectile']['speed'] == 1536
    assert laser['spellBlockBuffs'] == ['B0BI', 'BNss', 'B0EV'] and laser['nativeDamageProfile']['damageType'] == 'DAMAGE_TYPE_MAGIC'
    assert laser['omittedNativeFields'] == ['DataA', 'DataC', 'DataD']
    assert abilities['A2WB']['levels'] == laser['scepter']['levels'] and abilities['A2WB']['target'] == 'unit'
    report['cases'].append('four-rank-original-laser-precise-damage-blind-native-omissions-and-classic1100-scepter-range')
    missile = abilities['A05E']
    assert [level['damageHundredths'] for level in missile['levels']] == [12500, 20000, 27500, 35000]
    assert [level['mana'] for level in missile['levels']] == [120, 140, 160, 180]
    assert missile['radius'] == 2525 and missile['normalTargets'] == 2 and missile['scepter']['targets'] == 4 and missile['scepter']['ability'] == 'A2WA'
    assert missile['stepUs'] == 30000 and missile['speed'] == 1000 and not missile['disjointable'] and missile['readsCurrentRankAtImpact']
    assert missile['proxy']['id'] == 'h0ET' and missile['proxy']['defaultFlyHeightFixed'] == 65 * 256 and missile['proxy']['model'] == r'abilities\spells\other\tinkerrocket\tinkerrocketmissile.mdx'
    assert abilities['A2WA']['levels'] == missile['scepter']['levels'] and abilities['A2WA']['target'] == 'none'
    assert len(missile['immunityIndicators']) == 6 and missile['excludedMarker'] == 'A04R' and len(missile['ancientExceptions']) == 8
    report['cases'].append('source-2525-visible-nearest-two-or-four-current-rank30ms-move-before-threshold-real-h0et-not-disjointable')
    march = abilities['A0BQ']
    assert [level['damageHundredths'] for level in march['levels']] == [1600, 2400, 3200, 4000]
    assert [level['mana'] for level in march['levels']] == [145, 150, 165, 190]
    assert all(level['cooldownMs'] == 35000 for level in march['levels'])
    assert march['nativeAbility'] == 'A05F' and march['nativeFieldsEffect']['code'] == 'ANst' and march['proxy']['id'] == 'e00E'
    assert abilities['A05F']['nativeFields'] == march['nativeFieldsEffect'] and abilities['A05F']['target'] == 'point'
    assert march['beastsPerSecond'] == 24 and march['collisionRadius'] == 50 and march['damageRadius'] == 150 and march['periodUs'] == 200000 and march['radius'] == 900 and march['durationUs'] == 6000000 and march['speed'] == 400
    assert march['trajectory']['bands'] == 5 and march['trajectory']['firstBand'] == 2 and march['trajectory']['randomChannel'] == 39 and march['trajectory']['withoutReplacement']
    assert march['offerRetries'] == {'maximumIndex': 40, 'angleStepMillionths': 400000, 'radiusStep': 10}
    assert march['robot']['model'] == r'units\creeps\herotinkerrobot\herotinkerrobot.mdx'
    native = march['trajectory']['nativeEvidence']
    assert native['engineSha256'] == hashlib.sha256((root / '.local/dota/source/Game.dll').read_bytes()).hexdigest()
    assert native['abilityVtable'] == '0x6f9289d4' and native['spawn'] == '0x6f1f3950' and native['missileTick'] == '0x6f1df5c0' and native['evidenceIds']
    native_records = set()
    for path in sorted((out / 'native').glob('*.json')):
        record = json.loads(path.read_text())
        assert record['normalized_result']['artifact_sha256_after'] == native['engineSha256'] and not record['normalized_result']['artifact_changed'] and not record['normalized_result']['output_truncated']
        native_records.add(record['evidence_id'])
    assert set(native['evidenceIds']) <= native_records
    report['cases'].append('original-anst-native-five-stratified-bands-first-center-24persecond400linear-50collision150area-and-source-offer-retries')
    rearm = abilities['A065']
    assert [level['channelMs'] for level in rearm['levels']] == [3000, 2000, 1000] and [level['mana'] for level in rearm['levels']] == [150, 250, 350]
    assert rearm['finishEvent'] == 'EVENT_PLAYER_UNIT_SPELL_FINISH' and rearm['damageLockKey'] == 785
    assert rearm['daggerRepair']['from'] == 'I04I' and rearm['daggerRepair']['to'] == 'I04H'
    assert len(rearm['excludedItemAliases']) == 14 and len(rearm['excludedItems']) == 14
    assert {'I0FZ', 'I0G0', 'I0FY', 'I0FS', 'I09D', 'I0G1', 'I08T', 'I09T', 'I09X', 'I09Y', 'I06D', 'I0AJ', 'I0BD', 'I0MI'} == {entry['inventoryId'] for entry in rearm['excludedItems']}
    assert rearm['recreateExcludedItems'] and rearm['readdFirstEmptySlot'] and rearm['nativeItemUserData'] == 1
    report['cases'].append('completed-native-rearm-three-channel-ranks-fourteen-preserved-cooldown-items-and-disabled-dagger-repair')
    pending, resources, edges = set(data['resources']), {}, []
    while pending:
        path = min(pending)
        pending.remove(path)
        content = combat.read(path)
        resources[path] = combat.members[path]
        for dependency in sorted(set(normalize(value) for value in model_dependencies(content))):
            assert combat.store.contains(dependency), path + ' requires ' + dependency
            edges.append({'source': path, 'target': dependency})
            if dependency not in resources:
                pending.add(dependency)
    assert resources and data['modelSoundEvents'] and not data['nativeRuntimeObserved']
    (out / 'resource-graph.json').write_text(json.dumps({'passed': True, 'nativeRuntimeObserved': False, 'roots': data['resources'], 'resources': resources, 'edges': edges}, indent=2) + '\n')
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    report['cases'].append('original-model-texture-attachment-and-declared-sound-closure-with-repeatable-source-digests')
    report.update(passed=True, source={'members': combat.members, 'functions': combat.functions}, resources=data['resources'], pendingNativeChecks=data['pendingNativeChecks'])
    if '--candidate' in sys.argv:
        complete = CombatData(LocalStore()).build()
        assert 'tinker' in complete['heroes'], 'Root must register Tinker before creating its complete candidate'
        candidate = out / 'candidate'
        candidate.mkdir(parents=True, exist_ok=True)
        (candidate / 'combat.json').write_text(json.dumps(complete, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report.get('resources', []))}))
