import hashlib
import json
import os
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / '.local/redalert/verification/rules-data'


class RulesDataE2E(unittest.TestCase):
    def test_metadata_only_resource_bundle(self):
        OUTPUT.mkdir(parents=True, exist_ok=True)
        environment = dict(os.environ)
        for key, suffix in {'GOCACHE': 'cache/go-build', 'GOMODCACHE': 'cache/go-mod', 'GOTMPDIR': 'tmp/go', 'TMPDIR': 'tmp'}.items():
            path = ROOT / '.local/redalert' / suffix
            path.mkdir(parents=True, exist_ok=True)
            environment[key] = str(path)
        environment.update({'GOTOOLCHAIN': 'local', 'GOTELEMETRY': 'off', 'GOENV': 'off'})
        command = ['go', 'run', './games/redalert/cmd/rules', '--source', str(ROOT / '.local/redalert/reference/vanilla-conquer'), '--resources', str(ROOT / '.local/redalert/assets/raw'), '--core', str(ROOT / '.local/redalert/verification/world-build/core/world.wasm'), '--art', str(ROOT / '.local/redalert/verification/assets-pack/pack/art.zip'), '--out', str(OUTPUT / 'resources')]
        result = subprocess.run(command, cwd=ROOT, env=environment, capture_output=True, text=True, timeout=180)
        (OUTPUT / 'run.log').write_text(result.stdout + result.stderr)
        self.assertEqual(result.returncode, 0, result.stderr[-5000:])
        manifest = json.loads((OUTPUT / 'resources/manifest.json').read_text())
        self.assertGreater(manifest['files'], 600)
        self.assertLess(manifest['bytes'], 1048576)
        self.assertEqual(manifest['pixelBytes'], 0)
        self.assertEqual(manifest['audioBytes'], 0)
        bundle = OUTPUT / 'resources/LOCAL.MIX'
        self.assertEqual(manifest['sha256'], hashlib.sha256(bundle.read_bytes()).hexdigest())
        environment.update({'REDALERT_WORLD_ASSETS': str(ROOT / '.local/redalert/assets/raw'), 'REDALERT_WORLD_WASM': str(ROOT / '.local/redalert/verification/world-build/core/world.wasm'), 'REDALERT_RULES_ASSETS': str(OUTPUT / 'resources'), 'REDALERT_WORLD_REPORT': str(OUTPUT / 'parity.json')})
        result = subprocess.run(['go', 'test', '-json', '-count=1', '-run', '^TestOriginalMetadataResourceParityE2E$', './games/redalert/engine'], cwd=ROOT, env=environment, capture_output=True, text=True, timeout=180)
        (OUTPUT / 'parity.jsonl').write_text(result.stdout + result.stderr)
        self.assertEqual(result.returncode, 0, result.stdout[-5000:] + result.stderr[-5000:])


if __name__ == '__main__':
    unittest.main(verbosity=2)
