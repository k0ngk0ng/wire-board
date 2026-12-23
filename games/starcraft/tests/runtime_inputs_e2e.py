import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import traceback

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/starcraft/validation/runtime-inputs'
OUT.mkdir(parents=True, exist_ok=True)
REPORT = {'passed': False, 'cases': [], 'errors': [], 'networkRequests': 0}


def fixture(root):
    records = []
    for scope, name, body, mime in [('runtime', 'assets/manifest.json', b'{}', 'application/json'), ('runtime', 'maps/terrain.png', b'fixture-terrain', 'image/png'), ('test', 'research/selection/units.dat', b'fixture-table', 'application/octet-stream')]:
        source = root / 'games/starcraft/assets' / ('runtime' if scope == 'runtime' else 'test-inputs') / name
        source.parent.mkdir(parents=True, exist_ok=True)
        source.write_bytes(body)
        records.append({'scope': scope, 'path': name, 'bytes': len(body), 'sha256': hashlib.sha256(body).hexdigest(), 'mime': mime})
    index = root / 'games/starcraft/build/runtime-inputs.json'
    index.parent.mkdir(parents=True, exist_ok=True)
    value = {'version': 1, 'files': records}
    index.write_text(json.dumps(value))
    return index, value


def rejected(name, mutate, tests=False):
    with tempfile.TemporaryDirectory(prefix='fixture-', dir=OUT) as temporary:
        root = Path(temporary)
        index, value = fixture(root)
        mutate(root, value)
        index.write_text(json.dumps(value))
        try:
            MODULE.restore(root, tests)
        except (ValueError, OSError):
            assert not (root / '.local/starcraft/assets/manifest.json').exists()
            REPORT['cases'].append({'name': name, 'passed': True, 'rejected': True})
            return
        raise AssertionError('Invalid cached input was accepted: ' + name)


try:
    spec = importlib.util.spec_from_file_location('starcraft_runtime_inputs', ROOT / 'games/starcraft/build/runtime_inputs.py')
    MODULE = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(MODULE)
    with tempfile.TemporaryDirectory(prefix='fixture-', dir=OUT) as temporary:
        root = Path(temporary)
        index, value = fixture(root)
        first = MODULE.restore(root)
        assert first['restored'] == 2 and first['reused'] == 0 and first['networkRequests'] == 0
        assert not (root / '.local/starcraft/research/selection/units.dat').exists()
        second = MODULE.restore(root)
        assert second['restored'] == 0 and second['reused'] == 2
        (root / '.local/starcraft/maps/terrain.png').write_bytes(b'old')
        refreshed = MODULE.restore(root)
        assert refreshed['restored'] == 1 and refreshed['reused'] == 1
        full = MODULE.restore(root, True)
        assert full['restored'] == 1 and full['reused'] == 2
        REPORT['cases'].append({'name': 'verified-runtime-only-reuse-refresh-and-explicit-test-inputs', 'passed': True})
    rejected('unsupported-index-version', lambda root, value: value.update(version=2))
    rejected('duplicate-logical-path', lambda root, value: value['files'].append(value['files'][0].copy()))
    rejected('parent-directory-traversal', lambda root, value: value['files'][0].update(path='../outside.json'))
    rejected('absolute-input-path', lambda root, value: value['files'][0].update(path='/outside.json'))
    rejected('hidden-path-segment', lambda root, value: value['files'][0].update(path='assets/.hidden/file.json'))
    rejected('invalid-scope', lambda root, value: value['files'][0].update(scope='server'))
    rejected('noninteger-byte-size', lambda root, value: value['files'][0].update(bytes=True))
    rejected('invalid-content-digest', lambda root, value: value['files'][0].update(sha256='bad'))
    rejected('container-file-is-not-a-plaintext-input', lambda root, value: value['files'][0].update(path='assets/original.mpq'))
    rejected('wrong-mime', lambda root, value: value['files'][0].update(mime='text/html'))
    rejected('missing-source-before-any-output-write', lambda root, value: (root / 'games/starcraft/assets/runtime/maps/terrain.png').unlink())
    rejected('source-corruption-before-any-output-write', lambda root, value: (root / 'games/starcraft/assets/runtime/maps/terrain.png').write_bytes(b'corrupt'))
    rejected('missing-requested-test-inputs-before-any-output-write', lambda root, value: (root / 'games/starcraft/assets/test-inputs/research/selection/units.dat').unlink(), True)
    def linked_source(root, value):
        source = root / 'games/starcraft/assets/runtime/assets/manifest.json'
        target = root / 'same-bytes.json'
        target.write_bytes(source.read_bytes())
        source.unlink()
        source.symlink_to(target)
    rejected('symlink-source', linked_source)
    def linked_destination(root, value):
        outside = root / 'other-output'
        outside.mkdir()
        target = root / '.local/starcraft'
        target.mkdir(parents=True)
        (target / 'maps').symlink_to(outside, target_is_directory=True)
    rejected('symlink-destination-before-any-output-write', linked_destination)
    REPORT['passed'] = True
except Exception:
    REPORT['errors'].append(traceback.format_exc())
    print(REPORT['errors'][-1], file=sys.stderr)
(OUT / 'result.json').write_text(json.dumps(REPORT, indent=2) + '\n')
print(json.dumps({'passed': REPORT['passed'], 'cases': len(REPORT['cases']), 'networkRequests': 0}))
if not REPORT['passed']:
    raise SystemExit(1)
