import hashlib
import json
import os
from pathlib import Path
import struct
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/allied-targeting'
for folder in [out, out / 'tmp', out / 'cache', out / 'archive-workspace']:
    folder.mkdir(parents=True, exist_ok=True)
os.environ['TMPDIR'] = str(out / 'tmp')
os.environ['XDG_CACHE_HOME'] = str(out / 'cache')
report = {'passed': False, 'scope': 'Original classic6.83d JASS/UI gold and deny metadata, original GoldCredit model and rejection boundaries', 'cases': [], 'nativeRuntimeObserved': False}


def record(name):
    report['cases'].append(name)


try:
    from archive import Archive, AssetStore
    from combat_data import CombatData
    from combat_feedback_data import build_combat_feedback, original_sequences, original_field

    class LocalArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            shared = root / '.local/dota/cache/mpq'
            cached = shared / (prefix + '.bin')
            record_path = shared / (prefix + '.json')
            if cached.is_file() and record_path.is_file():
                data = cached.read_bytes()
                evidence = json.loads(record_path.read_bytes())
                if len(data) == length and hashlib.sha256(data).hexdigest() == evidence['sha256']:
                    self.evidence[prefix] = evidence['evidence_id']
                    return data
            return super().read_range(offset, length)

    class LocalStore(AssetStore):
        def __init__(self):
            self.root = root
            paths = [root / '.local/dota/research/DotA v6.83d.w3x', *(root / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
            self.archives = [LocalArchive(path, out / 'archive-workspace') for path in paths if path.is_file()]
            self.sources = {}

    combat = CombatData(LocalStore())
    before_tables = json.dumps(combat.tables, sort_keys=True)
    data = build_combat_feedback(combat)
    bounty, deny = data['bounty'], data['deny']
    assert bounty['textFormat'] == '+%d'
    engine = (root / '.local/dota/source/Game.dll').read_bytes()
    assert hashlib.sha256(engine).hexdigest() == bounty['nativeFormatStatic']['engineSha256']
    assert engine[0x877314:0x877318] == b'+%d\0'
    assert engine[0x28bbbd:0x28bbc2] == b'\x68' + struct.pack('<I', 0x6f877314)
    assert engine[0x28bb6b:0x28bb70] == b'\xb9' + struct.pack('<I', 0x6f931b0c)
    assert bounty['floatingText'] == {'fontSizeMillionths': 24000, 'colorRgba': [255, 220, 0, 255], 'height': 100, 'velocityMillionths': [0, 30000], 'lifetimeMs': 3000, 'fadeMs': 2000, 'visibility': 'recipient'}
    record('original-bounty-ui-fields-remain-distinct-from-goldtext-and-bom-font-height')
    effect = bounty['effect']
    assert effect['model'] == r'ui\feedback\goldcredit\goldcredit.mdx'
    assert effect['sequence'] == 'stand' and effect['modelDurationMs'] == 1334
    assert effect['nativeSequences'] == [{'index': 0, 'name': 'stand', 'beginMs': 333, 'endMs': 1667, 'durationMs': 1334, 'nonLooping': True}]
    original = combat.read(effect['model'])
    assert len(original) == 15418
    assert hashlib.sha256(original).hexdigest() == 'f7d5f99462ccf4d443a9b2065217839632efb6dd6e9a979ee272b5fa3ee69f5e'
    assert effect['model'] in combat.resources and effect['model'] in data['resources']
    record('original-goldcredit-authenticated-bytes-stand333to1667-nonlooping-resource-registration')
    assert deny['text'] == '!' and deny['defaultEnabled'] is True
    assert deny['floatingText'] == {'fontSizeMillionths': 30000, 'height': 0, 'velocityMillionths': [0, 35000], 'lifetimeMs': 1500, 'fadeMs': 3000, 'visibility': 'deny-enabled-or-observer'}
    assert deny['rawColorPercentByPlayerColor']['1'] == [0, 66, 255]
    assert deny['colorRgbaByPlayerColor'] == {'1': [0, 168, 255, 216], '2': [122, 255, 255, 216], '3': [127, 0, 255, 216], '4': [255, 255, 2, 216], '5': [255, 127, 0, 216], '7': [255, 127, 127, 216], '8': [127, 127, 127, 216], '9': [191, 255, 255, 216], '10': [40, 153, 45, 216], '11': [173, 107, 10, 216]}
    record('source-bvo-exclamation1500ms-life3000ms-fade-and-blizzard-percent-colors-all-ten-slots')
    assert deny['victimOwnerKind'] == 'faction-computer'
    assert deny['nativeArmyPlayerIds'] == [0, 6] and deny['observerArmyPlayerIds'] == [13, 14]
    assert deny['experience']['enumerationRadius'] == 1325
    assert deny['experience']['meleePool'] == 31 and deny['experience']['rangedPool'] == 20
    assert deny['experience']['excludedMarker'] == 'A04R'
    assert deny['experience']['division'] == 'integer-truncate'
    assert deny['showCommands'] == ['-showdeny', '-hidedeny', '-cson', '-csoff']
    for name in ['BVO', 'BLO', 'BXO', 'BWO', 'D01', 'O51', 'O41', 'ZI1', 'HM2', 'F42', 'F12', 'DB2', 'Z91', 'CI1', 'A02', 'OU2', 'OQ2', 'AntiTK_Exception', 'UMI', 'ULI', 'AS6', 'AN6', 'AT6', 'main']:
        assert name in combat.functions and name in data['sourceFunctions']
    for name in ['SetTextTagColorBJ', 'PercentTo255', 'PercentToInt']:
        assert data['sourceFunctions'][name]['source'].lower() == r'scripts\blizzard.j'
    record('original-army-only-death-registration-observer-owner-remap-and31or20-integer-xp-pools')
    overlay_rows = {'base': {'Default': {'BountyArt': 'base.mdl'}}, 'map': {'CustomSkin': {'BountyArt': 'map.mdl'}}}
    assert original_field(overlay_rows, 'base', 'BountyArt', 'map') == ('map.mdl', {'source': 'map', 'field': 'BountyArt'})
    overlay_rows['map'] = {}
    assert original_field(overlay_rows, 'base', 'BountyArt', 'map')[0] == 'base.mdl'
    try:
        original_field(overlay_rows, 'base', 'Missing', 'map')
    except ValueError:
        pass
    else:
        raise AssertionError('Missing required field accepted')
    record('map-customskin-override-fallback-and-missing-required-field-rejection')
    for malformed in [b'', b'MDLXSEQ', b'MDLXSEQS' + struct.pack('<I', 132), b'MDLXSEQS' + struct.pack('<I', 1) + b'\0']:
        try:
            original_sequences(malformed)
        except ValueError:
            continue
        raise AssertionError('Malformed native sequence accepted')
    reversed_interval = bytearray(original)
    sequence_start = original.index(b'SEQS') + 8
    struct.pack_into('<II', reversed_interval, sequence_start + 80, 1667, 333)
    try:
        original_sequences(reversed_interval)
    except ValueError:
        pass
    else:
        raise AssertionError('Reversed native sequence accepted')
    record('truncated-model-bad-chunk-and-reversed-interval-rejections')
    assert before_tables == json.dumps(combat.tables, sort_keys=True)
    assert data['nativeRuntimeObserved'] is False and data['pendingNativeChecks']
    allied = data['alliedTargeting']
    assert allied['staticVerified'] is True
    assert allied['strictHealthComparison'] is True and allied['healthNumerator'] == 100
    assert allied['registeredNativePlayerIds'] == list(range(16))
    assert allied['structure'] == {'belowPercent': 10, 'excludedTypes': ['etol', 'unpl']}
    assert allied['debuff'] == {'belowPercent': 25, 'buffs': ['BNdo', 'BEsh', 'B001', 'B0AQ', 'B0AP', 'B05D', 'B05M', 'B05N', 'B05O']}
    assert allied['nonHero'] == {'belowPercent': 50, 'allowedStructureTypes': ['ebal', 'e026', 'umtw', 'u00R']}
    assert allied['unrestrictedTargetTypes'] == ['u00S', 'o01V']
    assert allied['attackerNativeInteger'] == {'key': 4328, 'value': 1}
    assert allied['nativeOrderAdmissionStaticVerified'] is False
    assert data['alliedTargeting']['nativeRuntimeObserved'] is False
    record('source-a02-attacked-ou2-oq2-strict10-25-50-building-debuff-unit-and-taunt-exceptions-native-admission-remains-distinct')
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (out / 'source-members.json').write_text(json.dumps({'members': combat.members, 'functions': combat.functions}, indent=2) + '\n')
    report['passed'] = True
except Exception as error:
    report['error'] = type(error).__name__ + ': ' + str(error)
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
if not report['passed']:
    sys.exit(1)
