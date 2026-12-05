import hashlib
import json
from pathlib import Path
import subprocess
import sys
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / '.local/redalert/verification/source-package'


class SourcePackageE2E(unittest.TestCase):
    def test_corresponding_source_and_license_are_available(self):
        OUTPUT.mkdir(parents=True, exist_ok=True)
        result = subprocess.run([sys.executable, '-B', str(ROOT / 'games/redalert/build/source_package.py')], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        archive = OUTPUT / 'redalert-source.zip'
        record = json.loads((OUTPUT / 'source.json').read_text())
        self.assertEqual(hashlib.sha256(archive.read_bytes()).hexdigest(), record['sha256'])
        with zipfile.ZipFile(archive) as package:
            names = set(package.namelist())
            self.assertIn('upstream/License.txt', names)
            self.assertIn('upstream/redalert/dllinterface.cpp', names)
            self.assertIn('wire-board/games/redalert/native/world-bridge.cpp', names)
            self.assertIn('wire-board/games/redalert/build/world.py', names)
            self.assertIn('wire-board/games/redalert/build/production-manifest.json', names)
            self.assertGreaterEqual(len([name for name in names if name.endswith('.cpp')]), 250)
            self.assertFalse(any(name.endswith(('.wasm', '.MIX', '.mix')) for name in names))


if __name__ == '__main__':
    unittest.main(verbosity=2)
