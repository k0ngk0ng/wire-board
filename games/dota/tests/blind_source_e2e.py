import sys
sys.dont_write_bytecode = True
import hashlib
import json
from pathlib import Path
import re
import subprocess
from decimal import Decimal

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/blind'
cache = out / 'cache/mpq'
cache.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from extract import string_sections


class SourceArchive(Archive):
    def read_range(self, offset, length):
        self.cache = cache
        if offset < 0 or length < 0 or offset + length > self.path.stat().st_size:
            raise ValueError('MPQ read exceeds file boundaries')
        prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
        original = root / '.local/dota/cache/mpq'
        body_path = original / (prefix + '.bin')
        record_path = original / (prefix + '.json')
        if body_path.is_file() and record_path.is_file():
            body = body_path.read_bytes()
            record = json.loads(record_path.read_text())
            if len(body) == length and hashlib.sha256(body).hexdigest() == record['sha256']:
                self.evidence[prefix] = record['evidence_id']
                return body
        return super().read_range(offset, length)


class SourceStore(AssetStore):
    def __init__(self):
        self.root = root
        source = root / '.local/dota/source'
        paths = [root / '.local/dota/research/DotA v6.83d.w3x', *(source / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
        self.archives = [SourceArchive(path, root) for path in paths if path.is_file()]
        self.sources = {}


report = {'passed': False, 'scope': 'Original ANdh/Aclf blind payloads and authenticated native CurseAttack23bit integer-cutoff contract', 'cases': [], 'nativeRuntimeObserved': False}
try:
    combat = CombatData(SourceStore())
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    abilities = {ident: combat.tables['AbilityData'][ident] for ident in ['A049', 'A2WB']}
    for ident, row in abilities.items():
        assert row['code'] == 'ANdh' and row['levels'] == '4'
        assert all(int(Decimal(row['DataB' + str(rank)]) * 10000) == 10000 for rank in range(1, 5))
        assert all(row['BuffID' + str(rank)] == 'B02P' for rank in range(1, 5))
        assert all(int(Decimal(row['HeroDur' + str(rank)]) * 1000) == 3000 and int(Decimal(row['Dur' + str(rank)]) * 1000) == 6000 for rank in range(1, 5))
        assert all(row['targs' + str(rank)] == 'air,ground,enemy,organic,neutral' for rank in range(1, 5))
        assert all('Data' + channel + str(rank) not in row for channel in ['A', 'C', 'D'] for rank in range(1, 5))
        assert combat.ability_func[ident]['Missilespeed'] == '1536'
    report['cases'].append('two-original-andh-laser-abilities-eight-ranks-b02p-full-miss-hero3unit6-and-missing-acd-not-guessed')
    clouds = {ident: combat.tables['AbilityData'][ident] for ident in ['A019', 'A0E7']}
    for row in clouds.values():
        assert row['code'] == 'Aclf'
        assert [int(Decimal(row['DataB' + str(rank)]) * 10000) for rank in range(1, 5)] == [4000, 5000, 6000, 7000]
        assert all(row['BuffID' + str(rank)] == 'Bhea' for rank in range(1, 5))
    report['cases'].append('two-original-cloud-aclf-payloads-supply-four-canonical-partial-miss-ranks-with-native-bhea')
    metadata = {ident: combat.tables['AbilityMetaData'][ident] for ident in ['Nsi1', 'Nsi2', 'Nsi3', 'Nsi4']}
    assert metadata['Nsi2']['data'] == '2' and metadata['Nsi2']['type'] == 'unreal' and 'ANdh' in metadata['Nsi2']['useSpecific'].split(',')
    assert metadata['Nsi1']['data'] == '1' and metadata['Nsi1']['type'] == 'silenceFlags'
    label_text = combat.read(r'UI\WorldEditStrings.txt').decode('utf-8-sig')
    assert 'WESTRING_AEVAL_NSI2' in label_text
    report['cases'].append('original-nsi2-data-b-unreal-miss-metadata-remains-distinct-from-nsi1-silence-flags')
    functions = {name: combat.function(name) for name in ['UD3', 'UE3', 'JG1', 'NNI', 'WF1']}
    assert '1093678137' in functions['UD3'] and '1093818178' in functions['UD3'] and 'NNI(GetSpellTargetUnit())==false' in functions['UD3']
    assert 'EVENT_PLAYER_UNIT_SPELL_EFFECT' in functions['JG1'] and 'function UE3' in functions['JG1']
    assert '*80,true,false,ATTACK_TYPE_HERO,DAMAGE_TYPE_MAGIC' in functions['UE3'] and 'UnitDamageTarget' in functions['UE3']
    report['cases'].append('script-immediate-laser-damage-is-separate-from-native-blind-buff-and-missile-application-phase')
    buff = combat.ability_func['B02P']
    assert buff['Targetart'] == r'Abilities\Spells\NightElf\FaerieDragonInvis\FaerieDragon_Invis.mdl' and buff['Targetattach'] == 'overhead'
    assert buff['Buffart'] == r'ReplaceableTextures\CommandButtons\BTNTinkerLaser.blp'
    report['cases'].append('original-blinded-overhead-faerie-dragon-model-and-laser-icon-are-owned-by-hero-presentation')
    native = {}
    for name in ['disarm-registration.json', 'disarm-common-controls.json', 'disarm-buff-lifecycle.json']:
        path = root / '.local/dota/validation/silencer-control' / name
        record = json.loads(path.read_text())
        assert record['subject']['digest']['sha256'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
        result = record['normalized_result']
        assert result['completion_status'] == 'complete' and result['output_truncated'] is False and result['artifact_changed'] is False
        native[name] = {'evidenceId': record['evidence_id'], 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}
    raw = json.loads((root / '.local/dota/validation/silencer-control/disarm-buff-lifecycle.json').read_text())['normalized_result']['stdout']
    assert '0x6f1ddaf0' in raw and 'esi+0xf4' in raw
    report['cases'].append('authenticated-reused-native-andh-data-b-buff-f4-payload-is-not-misrepresented-as-random-or-never-miss-proof')
    (out / 'source-data.json').write_text(json.dumps({'abilities': abilities, 'metadata': metadata, 'buff': buff, 'functions': functions, 'nativeEvidence': native, 'nativeRuntimeObserved': False}, indent=2) + '\n')
    module_url = (root / 'games/dota/shared/blind.mjs').as_uri()
    result = subprocess.run(['node', '--input-type=module', '-e', 'const {blindProfile}=await import(' + json.dumps(module_url) + ');console.log(JSON.stringify(blindProfile));'], capture_output=True, text=True, cwd=root)
    assert result.returncode == 0, result.stderr
    profile = json.loads(result.stdout)
    proof_path = root / '.local/dota/validation/riki/native/blind-contract.json'
    proof = json.loads(proof_path.read_text())
    assert proof['engineSha256'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
    for entry in proof['evidence']:
        path = proof_path.parent / entry['file']
        assert hashlib.sha256(path.read_bytes()).hexdigest() == entry['sha256']
        record = json.loads(path.read_text())
        assert record['evidence_id'] == entry['evidenceId']
        assert record['subject']['digest']['sha256'] == proof['engineSha256']
        result = record['normalized_result']
        assert result['completion_status'] == 'complete' and result['output_truncated'] is False and result['artifact_changed'] is False
    assert proof['consumer']['drawsPerInvocation'] == 1 and proof['consumer']['prdCounterInConsumer'] is False
    assert proof['consumer']['epsilonFloat32Bits'] == '0x3a83126f' and proof['cloudBinding']['slotValue'] == '0x6f1d5dd0'
    expected = {str(entry['basisPoints']): entry['missCountOf8388608'] for entry in proof['canonicalThresholdsWithStandardFloat32Probability']}
    assert expected == {'0': 0, '4000': 3347055, '5000': 4185916, '6000': 5024777, '7000': 5863637, '10000': 8380220}
    day_chance = Decimal(combat.tables['AbilityData']['A08C']['DataB5'])
    assert int(day_chance * 10000) == 1000
    expected['1000'] = 830473
    assert profile['supportedMissBasisPoints'] == sorted(map(int, expected)) and profile['nativeRuntimeObserved'] is False
    assert profile['missCutoffs'] == expected and profile['drawScale'] == 8388608 and profile['nativeChannel'] == 2
    assert profile['nativeRandomConsumerVerified'] is True and profile['nativeNeverMissPriorityVerified'] is False
    assert profile['nativeOverlapPriorityVerified'] is False and profile['additionalRandomDraws'] == 1
    assert profile['nativeSeedVerified'] is False and profile['nativeGlobalAttackOrderVerified'] is False
    assert profile['nativeDecimalParsingVerified'] is False
    report['cases'].append('authenticated-curse-attack-and-cloud-shared-consumer-use-canonical-integer-cutoffs-and-retain-global-order-seed-and-overlap-unknowns')
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
