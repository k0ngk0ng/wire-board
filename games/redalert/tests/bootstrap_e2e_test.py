import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[3]
GAME = ROOT / 'games/redalert'
OUTPUT = ROOT / '.local/redalert/verification/bootstrap'
SOURCE = Path(os.environ.get('REDALERT_REFERENCE', str(ROOT / '.local/redalert/reference/vanilla-conquer')))
MANIFEST = GAME / 'native/source-manifest.json'


def execute(command, expected=0, environment=None):
    result = subprocess.run(command, cwd=ROOT, env=environment, capture_output=True, text=True, timeout=240)
    if result.returncode != expected:
        raise AssertionError(json.dumps({'command': command, 'expected': expected, 'actual': result.returncode, 'stdout': result.stdout[-12000:], 'stderr': result.stderr[-12000:]}, ensure_ascii=False))
    return result


class BootstrapE2E(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        OUTPUT.mkdir(parents=True, exist_ok=True)
        cls.environment = dict(os.environ)
        for name, directory in {'TMPDIR': 'tmp', 'GOCACHE': 'cache/go-build', 'GOMODCACHE': 'cache/go-mod', 'GOTMPDIR': 'tmp/go'}.items():
            target = ROOT / '.local/redalert' / directory
            target.mkdir(parents=True, exist_ok=True)
            cls.environment[name] = str(target)
        cls.environment.update({'GOTELEMETRY': 'off', 'GOTOOLCHAIN': 'local', 'GOENV': 'off', 'GOWORK': 'off', 'PYTHONDONTWRITEBYTECODE': '1'})
        cls.compiler = os.environ.get('REDALERT_NATIVE_CXX', shutil.which('clang++') or '/usr/bin/clang++')
        cls.wasi = os.environ.get('REDALERT_WASI_CXX', '')
        cls.build = OUTPUT / 'core'
        result = execute([sys.executable, '-B', str(GAME / 'build/native.py'), '--source', str(SOURCE), '--out', str(cls.build)], environment=cls.environment)
        (OUTPUT / 'build.log').write_text(result.stdout + result.stderr)
        cls.identity = json.loads((cls.build / 'build.json').read_text())

    def test_original_native_go_wasm_and_eight_seat_isolation(self):
        reference_program = OUTPUT / 'native-reference'
        command = [self.compiler, '-std=c++17', '-DENGLISH=1', '-I' + str(SOURCE), '-I' + str(SOURCE / 'common'), str(SOURCE / 'common/random.cpp'), str(GAME / 'tests/native_reference.cpp'), '-o', str(reference_program)]
        execute(command, environment=self.environment)
        reference = execute([str(reference_program)], environment=self.environment)
        reference_file = OUTPUT / 'native-reference.json'
        reference_file.write_text(reference.stdout)
        value = json.loads(reference.stdout)
        self.assertEqual(value['maxPlayers'], 8)
        self.assertEqual(value['ticksPerSecond'], 15)
        self.assertEqual(len(set(value['houses'])), 8)
        declarations = 'extern "C" int raAbiVersion() { return 1; } extern "C" int raMaxPlayers() { return 8; } extern "C" int raTicksPerSecond() { return 15; } extern "C" int raHouseForSeat(int seat) { return seat + 12; } extern "C" void raReset(unsigned int seed) {} extern "C" unsigned int raSeed() { return 0; } extern "C" int raNextRandom() { return 0; } extern "C" int raRandomRange(int minValue, int maxValue) { return minValue; }'
        variants = {
            'missing-export': 'extern "C" int raAbiVersion() { return 1; }',
            'wrong-abi': declarations.replace('raAbiVersion() { return 1;', 'raAbiVersion() { return 2;'),
            'wrong-seats': declarations.replace('raMaxPlayers() { return 8;', 'raMaxPlayers() { return 4;'),
            'import-host': 'extern "C" int hostRandom(); ' + declarations.replace('raNextRandom() { return 0;', 'raNextRandom() { return hostRandom();'),
        }
        for name, contents in variants.items():
            source = self.build / (name + '.cpp')
            source.write_text(contents + '\n')
            execute([self.wasi, '-nostdlib', '-Wl,--no-entry', '-Wl,--export-all', '-Wl,--export=__wasm_call_ctors', '-Wl,--allow-undefined', str(source), '-o', str(self.build / (name + '.wasm'))], environment=self.environment)
        environment = dict(self.environment)
        environment.update({'REDALERT_TEST_WASM': str(self.build / 'bootstrap.wasm'), 'REDALERT_TEST_REFERENCE': str(reference_file)})
        result = subprocess.run(['go', 'test', '-race', '-json', '-count=1', '-run', '^Test(OriginalCoreBootstrap|ConcurrentBootstrapInstances|BootstrapInvalidInputs)E2E$', './games/redalert/engine'], cwd=ROOT, env=environment, text=True, capture_output=True, timeout=240)
        (OUTPUT / 'go-results.jsonl').write_text(result.stdout)
        (OUTPUT / 'go-stderr.log').write_text(result.stderr)
        self.assertEqual(result.returncode, 0, result.stdout[-16000:] + result.stderr[-2000:])

    def test_build_identity_and_imports(self):
        program = (self.build / 'bootstrap.wasm').read_bytes()
        self.assertEqual(self.identity['wasmSHA256'], hashlib.sha256(program).hexdigest())
        self.assertEqual(self.identity['capabilities'], ['seat-mapping', 'tick-rate', 'original-random'])
        self.assertFalse(self.identity['playable'])
        self.assertEqual(self.identity['sourceCommit'], json.loads(MANIFEST.read_text())['commit'])

    def test_damaged_source_is_rejected_without_overwriting_core(self):
        manifest = json.loads(MANIFEST.read_text())
        damaged = OUTPUT / 'damaged-source'
        for item in manifest['files']:
            target = damaged / item['path']
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes((SOURCE / item['path']).read_bytes())
        original = (self.build / 'bootstrap.wasm').read_bytes()
        (damaged / 'common/random.cpp').write_bytes(b'broken')
        result = subprocess.run([sys.executable, '-B', str(GAME / 'build/native.py'), '--source', str(damaged), '--out', str(self.build)], cwd=ROOT, env=self.environment, capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('source identity', result.stderr)
        self.assertEqual(original, (self.build / 'bootstrap.wasm').read_bytes())

    def test_missing_and_symlinked_source_are_rejected(self):
        missing = OUTPUT / 'missing-source'
        missing.mkdir(parents=True, exist_ok=True)
        result = subprocess.run([sys.executable, '-B', str(GAME / 'build/native.py'), '--source', str(missing), '--out', str(self.build)], cwd=ROOT, env=self.environment, capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        linked = OUTPUT / 'linked-source'
        if not linked.exists():
            linked.symlink_to(SOURCE, target_is_directory=True)
        result = subprocess.run([sys.executable, '-B', str(GAME / 'build/native.py'), '--source', str(linked), '--out', str(self.build)], cwd=ROOT, env=self.environment, capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)

    def test_output_escape_and_symlink_are_rejected(self):
        for target in [ROOT / '.local/redalert-escape', ROOT.parent / 'redalert-escape', OUTPUT / 'output-link']:
            if target.name == 'output-link' and not target.exists():
                target.symlink_to(self.build, target_is_directory=True)
            result = subprocess.run([sys.executable, '-B', str(GAME / 'build/native.py'), '--source', str(SOURCE), '--out', str(target)], cwd=ROOT, env=self.environment, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            if target.name != 'output-link':
                self.assertFalse(target.exists())

    def test_missing_compiler_fails_without_stale_success(self):
        environment = dict(self.environment)
        environment['REDALERT_WASI_CXX'] = str(OUTPUT / 'missing-compiler')
        result = subprocess.run([sys.executable, '-B', str(GAME / 'build/native.py'), '--source', str(SOURCE), '--out', str(self.build)], cwd=ROOT, env=environment, capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('compiler', result.stderr)

    def test_invalid_source_manifest_is_rejected(self):
        original = json.loads(MANIFEST.read_text())
        for index, path in enumerate(['../random.cpp', '/random.cpp', 'common/../../random.cpp']):
            candidate = json.loads(json.dumps(original))
            candidate['files'][0]['path'] = path
            manifest = OUTPUT / ('bad-manifest-' + str(index) + '.json')
            manifest.write_text(json.dumps(candidate))
            result = subprocess.run([sys.executable, '-B', str(GAME / 'build/source.py'), 'verify', '--source', str(SOURCE), '--manifest', str(manifest)], cwd=ROOT, env=self.environment, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)

    def test_repeated_build_has_same_runtime_and_identity(self):
        second = OUTPUT / 'second-build'
        execute([sys.executable, '-B', str(GAME / 'build/native.py'), '--source', str(SOURCE), '--out', str(second)], environment=self.environment)
        self.assertEqual((self.build / 'bootstrap.wasm').read_bytes(), (second / 'bootstrap.wasm').read_bytes())
        self.assertEqual(self.identity, json.loads((second / 'build.json').read_text()))


if __name__ == '__main__':
    OUTPUT.mkdir(parents=True, exist_ok=True)
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(BootstrapE2E))
    report = {'passed': result.wasSuccessful(), 'tests': result.testsRun, 'errors': [(str(case), detail) for case, detail in result.errors], 'failures': [(str(case), detail) for case, detail in result.failures], 'scope': 'native bootstrap only; not a playable game or platform room acceptance'}
    (OUTPUT / 'result.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    sys.exit(0 if result.wasSuccessful() else 1)
