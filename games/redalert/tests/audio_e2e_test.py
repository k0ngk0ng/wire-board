import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / '.local/redalert/verification/audio'


class AudioE2E(unittest.TestCase):
    def test_original_audio_lossless_pack(self):
        OUTPUT.mkdir(parents=True, exist_ok=True)
        environment = dict(os.environ)
        for key, suffix in {'GOCACHE': 'cache/go-build', 'GOMODCACHE': 'cache/go-mod', 'GOTMPDIR': 'tmp/go', 'TMPDIR': 'tmp'}.items():
            path = ROOT / '.local/redalert' / suffix
            path.mkdir(parents=True, exist_ok=True)
            environment[key] = str(path)
        environment.update({'GOTOOLCHAIN': 'local', 'GOTELEMETRY': 'off', 'GOENV': 'off'})
        command = ['go', 'run', './games/redalert/cmd/audio', '--source', str(ROOT / '.local/redalert/reference/vanilla-conquer/redalert/audio.cpp'), '--resources', str(ROOT / '.local/redalert/assets/raw'), '--core', str(ROOT / '.local/redalert/verification/world-build/core/world.wasm'), '--out', str(OUTPUT / 'raw')]
        result = subprocess.run(command, cwd=ROOT, env=environment, capture_output=True, text=True, timeout=120)
        (OUTPUT / 'extract.log').write_text(result.stdout + result.stderr)
        self.assertEqual(result.returncode, 0, result.stderr[-5000:])
        result = subprocess.run([sys.executable, '-B', str(ROOT / 'games/redalert/build/audio.py'), '--source', str(OUTPUT / 'raw'), '--out', str(OUTPUT / 'pack')], cwd=ROOT, env=environment, capture_output=True, text=True, timeout=180)
        (OUTPUT / 'convert.log').write_text(result.stdout + result.stderr)
        self.assertEqual(result.returncode, 0, result.stderr[-5000:])
        manifest = json.loads((OUTPUT / 'pack/audio.json').read_text())
        self.assertGreater(len(manifest['clips']), 120)
        names = {item['name'] for item in manifest['clips']}
        self.assertIn('CANNON1.AUD', names)
        self.assertIn('AFFIRM1.V00', names)
        self.assertIn('AFFIRM1.R00', names)
        self.assertTrue(all(item['lossless'] for item in manifest['clips']))
        with zipfile.ZipFile(OUTPUT / 'pack/audio.zip') as archive:
            for item in manifest['clips']:
                self.assertIn(item['file'], archive.namelist())
        (OUTPUT / 'result.json').write_text(json.dumps({'passed': True, 'clips': len(manifest['clips']), 'bytes': (OUTPUT / 'pack/audio.zip').stat().st_size, 'pcmVerified': len(manifest['clips'])}, indent=2) + '\n')


if __name__ == '__main__':
    unittest.main(verbosity=2)
