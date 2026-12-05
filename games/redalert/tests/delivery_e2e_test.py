import hashlib
import json
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / '.local/redalert/verification/delivery'


class DeliveryE2E(unittest.TestCase):
    def test_pinned_client_and_server_payload_boundaries(self):
        OUTPUT.mkdir(parents=True, exist_ok=True)
        command = [sys.executable, '-B', str(ROOT / 'games/redalert/build/delivery.py'), '--core', str(ROOT / '.local/redalert/verification/world-build/core/world.wasm'), '--art', str(ROOT / '.local/redalert/verification/assets-pack/pack/art.zip'), '--rules', str(ROOT / '.local/redalert/verification/rules-data/resources/rules.zip'), '--codec', str(ROOT / '.local/redalert/verification/codec/codec.wasm'), '--cover', str(ROOT / '.local/redalert/covers/cover.webp'), '--audio', str(ROOT / '.local/redalert/verification/audio/pack/audio.zip'), '--out', str(OUTPUT)]
        result = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, timeout=30)
        (OUTPUT / 'run.log').write_text(result.stdout + result.stderr)
        self.assertEqual(result.returncode, 0, result.stderr)
        manifest = json.loads((OUTPUT / 'manifest.json').read_text())
        self.assertEqual(set(manifest['files']), {'core', 'rules', 'art', 'codec', 'cover', 'audio'})
        self.assertEqual(manifest['sourceCommit'], '9103a8e5aa9189ac222b74b5e439d0ae2c4fc39a')
        for role, resource in manifest['files'].items():
            path = OUTPUT / 'public' / resource['file']
            self.assertEqual(len(path.read_bytes()), resource['bytes'], role)
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), resource['sha256'], role)
            self.assertIn(resource['sha256'], resource['file'])
        server = OUTPUT / 'server'
        self.assertEqual(set(path.name for path in server.iterdir()), {'core.wasm', 'rules.zip', 'identity.json'})
        self.assertNotIn('art', json.loads((server / 'identity.json').read_text()))
        report = {'passed': True, 'clientBytes': sum(row['bytes'] for row in manifest['files'].values()), 'serverBytes': sum(path.stat().st_size for path in server.iterdir()), 'immutableObjects': len(manifest['files']), 'serverPixelBytes': 0}
        (OUTPUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')


if __name__ == '__main__':
    unittest.main(verbosity=2)
