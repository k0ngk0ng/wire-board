import copy
import hashlib
import json
from pathlib import Path
import subprocess
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData

OUT = ROOT / '.local/dota/validation/native-death-data'
OBJECTS = OUT / 'objects'
OBJECTS.mkdir(parents=True, exist_ok=True)
combat = CombatData(AssetStore(ROOT))
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': [], 'units': {}, 'source': {}}


def case(name, run):
    try:
        run()
        report['cases'].append({'name': name, 'passed': True})
    except Exception as error:
        report['cases'].append({'name': name, 'passed': False, 'error': type(error).__name__ + ': ' + str(error)})


def original_units():
    for ident in ['H001', 'Usyl', 'esen', 'edry', 'ebal', 'ugho', 'unec', 'umtw', 'etol', 'e00Q']:
        unit = combat.unit(ident)
        profile = unit['deathVisual']
        expected = combat.tables['UnitData'][ident].get('deathType')
        assert profile['deathType'] == (int(expected) if expected is not None else None)
        raw = combat.read(unit['model'])
        digest = hashlib.sha256(raw).hexdigest()
        filename = OBJECTS / (digest + '.mdx')
        filename.write_bytes(raw)
        parsed = subprocess.run(['node', 'games/dota/tests/native_death_features.mjs', str(filename)], cwd=ROOT, text=True, capture_output=True, check=True)
        reference = json.loads(parsed.stdout)
        assert profile['animations'] == reference, ident
        assert profile['nativeTimingObserved'] is False
        report['units'][ident] = {'model': unit['model'], 'sha256': digest, 'deathMs': unit['deathMs'], 'profile': profile, 'independentParser': reference}


case('actual-unit-reader-ten-original-models-agree-with-independent-parser', original_units)


def distinct_durations():
    sven = combat.unit('H001')
    ranged = combat.unit('edry')
    assert sven['deathMs'] == 1500
    assert next(value for value in sven['deathVisual']['animations'] if value['name'].lower() == 'death')['durationMs'] == 2200
    assert ranged['deathMs'] == 1500
    assert next(value for value in ranged['deathVisual']['animations'] if value['name'].lower() == 'death')['durationMs'] == 4334
    assert next(value for value in ranged['deathVisual']['animations'] if value['name'].lower() == 'death alternate')['durationMs'] == 1000
    assert any(value['index'] == 12 and value['name'].lower() == 'death' for value in ranged['deathVisual']['animations'])


case('unit-death-time-normal-and-alternate-model-times-remain-distinct', distinct_durations)


def original_constants():
    from native_death_data import build_native_death_rules
    values = build_native_death_rules(combat)
    expected = {'boneDecayMs': (12000, 'BoneDecayTime', 'war3mapMisc.txt'), 'structureDecayMs': (30000, 'StructureDecayTime', r'Units\MiscData.txt'), 'decayMs': (2000, 'DecayTime', r'Units\MiscData.txt'), 'dissipateMs': (3000, 'DissipateTime', r'Units\MiscData.txt'), 'bulletDeathMs': (5000, 'BulletDeathTime', r'Units\MiscData.txt'), 'effectDeathMs': (5000, 'EffectDeathTime', r'Units\MiscData.txt')}
    for key, (milliseconds, field, source) in expected.items():
        assert values[key] == milliseconds
        assert values['fields'][key] == {'field': field, 'source': source}
    assert values['nativeTimingObserved'] is False
    report['globalRules'] = values


case('original-global-death-constants-merge-map-bone-twelve-over-base-eighty-eight', original_constants)


def malformed_and_model_free():
    from native_death_data import native_death_sequences
    assert native_death_sequences(None) == []
    for raw in [b'', b'MDLXSEQ', b'MDLXSEQS\x84\x00\x00\x00', b'MDLXSEQS\x01\x00\x00\x00\x00']:
        try:
            native_death_sequences(raw)
        except ValueError:
            continue
        raise AssertionError('Malformed model accepted')


case('model-free-and-malformed-original-model-boundaries', malformed_and_model_free)


def pure_queries():
    tables, profiles = copy.deepcopy(combat.tables), copy.deepcopy(combat.func)
    for _ in range(2):
        combat.unit('H001')
        combat.unit('edry')
    assert tables == combat.tables and profiles == combat.func


case('source-unit-and-profile-tables-remain-unchanged', pure_queries)


def transformed_sven():
    data = combat.build()
    transformation = data['abilities']['A1WH']['transform']
    original = combat.unit('H0CQ')
    assert transformation['type'] == original['id']
    assert transformation['deathVisual'] == original['deathVisual']
    assert transformation['deathMs'] == original['deathMs']
    assert transformation['animationProperties'] == original['animationProperties']
    assert data['rules']['nativeDeath'] == report['globalRules']
    report['svenTransform'] = transformation


case('actual-full-builder-red-Sven-replacement-and-global-death-rules', transformed_sven)
report['source'] = combat.members
report['passed'] = all(value['passed'] for value in report['cases'])
(OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
if not report['passed']:
    sys.exit(1)
