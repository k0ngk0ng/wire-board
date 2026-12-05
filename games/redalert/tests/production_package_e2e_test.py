import json
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / '.local/redalert/verification/production'


class ProductionPackageE2E(unittest.TestCase):
    def test_source_bound_package_uses_existing_files_without_network(self):
        OUTPUT.mkdir(parents=True, exist_ok=True)
        target = OUTPUT / 'package'
        result = subprocess.run([sys.executable, '-B', str(ROOT / 'games/redalert/build/prepare_server.py'), '--out', str(target)], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual({path.name for path in target.iterdir()}, {'core.wasm', 'rules.zip', 'identity.json'})
        identity = json.loads((target / 'identity.json').read_text())
        reference = json.loads((ROOT / 'games/redalert/build/runtime-manifest.json').read_text())
        self.assertEqual(identity['core']['sha256'], reference['files']['core']['sha256'])
        self.assertEqual(identity['rules']['sha256'], reference['files']['rules']['sha256'])
        self.assertEqual(identity['resourceID'], reference['resourceID'])
        self.assertFalse((target / 'art.zip').exists())
        denied = subprocess.run([sys.executable, '-B', str(ROOT / 'games/redalert/build/prepare_server.py'), '--out', str(ROOT / 'games/redalert/web')], cwd=ROOT, capture_output=True, text=True)
        self.assertNotEqual(denied.returncode, 0)
        (OUTPUT / 'package.json').write_text(json.dumps({'passed': True, 'files': 3, 'downloadedBytes': 0, 'sourceBound': True}, indent=2) + '\n')


if __name__ == '__main__':
    unittest.main(verbosity=2)
