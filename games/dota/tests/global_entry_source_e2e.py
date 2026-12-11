import hashlib
import json
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/combat-framework/global-entry'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated AF2/AG2 exact unit types, main registration, InitMapRects playable rect and native action order', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import Archive, AssetStore
    from combat_data import CombatData
    from economy_data import integer

    class LocalArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            shared = root / '.local/dota/cache/mpq'
            cached = shared / (prefix + '.bin')
            record_path = shared / (prefix + '.json')
            if cached.is_file() and record_path.is_file():
                data = cached.read_bytes()
                record = json.loads(record_path.read_bytes())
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
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    bodies = {name: combat.function(name) for name in ['AF2', 'AG2', 'main']}
    library = combat.read(r'scripts\Blizzard.j').decode('latin1').replace('\r\n', '\n')
    library_functions = {name: match[0] for name in ['InitBlizzard', 'InitMapRects', 'TriggerRegisterEnterRectSimple', 'UnitApplyTimedLifeBJ', 'ShowUnitHide'] if (match := re.search(r'(?m)^function ' + name + r' [\s\S]*?^endfunction$', library))}
    camera = re.search(r'call SetCameraBounds\(([^\n]+)\)', bodies['main'])[1]
    entries = camera.split(',')
    margins = ['LEFT', 'BOTTOM', 'RIGHT', 'TOP', 'LEFT', 'TOP', 'RIGHT', 'BOTTOM']
    constants = []
    for index, expression in enumerate(entries):
        term = re.fullmatch(r'([\d.-]+)([+-])GetCameraMargin\(CAMERA_MARGIN_' + margins[index] + r'\)', expression.replace(' ', ''))
        assert term and term[2] == ('+' if index in [0, 1, 4, 7] else '-')
        constants.append(integer(term[1]))
    bounds = constants[:4]
    assert constants == [bounds[0], bounds[1], bounds[2], bounds[3], bounds[0], bounds[3], bounds[2], bounds[1]]
    initializer = next(body for body in library_functions.values() if 'setbj_mapInitialPlayableArea=Rect(' in body.replace(' ', ''))
    compact = initializer.replace(' ', '')
    assert 'GetCameraBoundMinX()-GetCameraMargin(CAMERA_MARGIN_LEFT)' in compact
    assert 'GetCameraBoundMinY()-GetCameraMargin(CAMERA_MARGIN_BOTTOM)' in compact
    assert 'GetCameraBoundMaxX()+GetCameraMargin(CAMERA_MARGIN_RIGHT)' in compact
    assert 'GetCameraBoundMaxY()+GetCameraMargin(CAMERA_MARGIN_TOP)' in compact
    assert bodies['main'].index('SetCameraBounds') < bodies['main'].index('call InitMapRects()') < bodies['main'].index('call TriggerRegisterEnterRectSimple(GH,bj_mapInitialPlayableArea)')
    expected = {'schema': 1, 'unitTypes': ['e00E', 'e022'], 'rect': {'source': 'bj_mapInitialPlayableArea', 'boundsFixed256': [value * 256 for value in bounds], 'membershipProfile': 'center-inclusive-fixed256-native-region-boundary-pending'}, 'actions': [{'kind': 'hidden', 'value': True}, {'kind': 'pathing', 'value': False}, {'kind': 'invulnerable', 'value': True}, {'kind': 'timedLife', 'durationMs': 20000, 'buff': 'BTLF'}], 'trigger': 'GH', 'nativeRuntimeObserved': False}
    inputs = {'expectedGlobalEntry': expected, 'definitions': {ident: combat.unit(ident) for ident in ['e00E', 'e022', 'e00C', 'e00T']}, 'sourceFunctions': bodies, 'libraryFunctions': library_functions, 'cameraArguments': entries, 'boundsWorld': bounds}
    (out / 'source-input.json').write_text(json.dumps(inputs, ensure_ascii=False, indent=2))
    from global_entry_data import build_global_entry, attach_global_entry_profiles
    data = build_global_entry(combat)
    for key, value in expected.items():
        assert data[key] == value, key
    assert data['registration']['sourceFunction'] == 'main' and data['registration']['afterInitMapRects']
    assert data['registration']['condition'] == 'AF2' and data['registration']['action'] == 'AG2'
    assert data['source']['functions']['AF2']['sha256'] == '7c1e03e8a1aadc219861a8dd74490f1e6b2559486c829dc2585d7cf14d62d1a7'
    assert data['source']['functions']['AG2']['sha256'] == 'f65ed8399277c25fc58119bfa3bdd1ed637daa7965781dc4d570d9548abff430'
    nested = {'summonedUnits': inputs['definitions'], 'abilities': {'fixture': {'proxy': dict(inputs['definitions']['e00E']), 'other': dict(inputs['definitions']['e00C'])}}}
    attach_global_entry_profiles(nested, data)
    assert nested['globalEntry'] == data
    assert nested['summonedUnits']['e00E']['globalEntryProfile'] == data and nested['summonedUnits']['e022']['globalEntryProfile'] == data
    assert nested['abilities']['fixture']['proxy']['globalEntryProfile'] == data
    assert 'globalEntryProfile' not in nested['summonedUnits']['e00C'] and 'globalEntryProfile' not in nested['abilities']['fixture']['other']
    report['cases'].extend(['exact-af2-rawcode-or-and-ordered-ag2-hide-pathing-invulnerability-btlf20seconds', 'authenticated-initmaprects-playable-rect-camera-margin-cancellation-and-post-registration', 'recursive-unit-definition-metadata-only-for-two-types-preserves-other-locusts'])
    report['boundsWorld'] = bounds
    report['passed'] = True
    (out / 'data.json').write_text(json.dumps({'globalEntry': data, 'definitions': inputs['definitions']}, ensure_ascii=False, indent=2))
finally:
    (out / 'source.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(report))
