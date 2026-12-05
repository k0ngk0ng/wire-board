import json
import os
from pathlib import Path
import subprocess
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / '.local/redalert/verification/assets-pack'


class AssetsPackE2E(unittest.TestCase):
    def test_original_resources_pack_contains_real_map_and_unit_shapes(self):
        OUTPUT.mkdir(parents=True, exist_ok=True)
        environment = dict(os.environ)
        for key, suffix in {'GOCACHE': 'cache/go-build', 'GOMODCACHE': 'cache/go-mod', 'GOTMPDIR': 'tmp/go', 'TMPDIR': 'tmp'}.items():
            path = ROOT / '.local/redalert' / suffix
            path.mkdir(parents=True, exist_ok=True)
            environment[key] = str(path)
        environment.update({'GOTOOLCHAIN': 'local', 'GOTELEMETRY': 'off', 'GOENV': 'off'})
        command = ['go', 'run', './games/redalert/cmd/assets', '--source', str(ROOT / '.local/redalert/reference/vanilla-conquer'), '--resources', str(ROOT / '.local/redalert/assets/raw'), '--core', str(ROOT / '.local/redalert/verification/world-build/core/world.wasm'), '--hires', '--out', str(OUTPUT / 'pack')]
        result = subprocess.run(command, cwd=ROOT, env=environment, capture_output=True, text=True, timeout=300)
        (OUTPUT / 'run.log').write_text(result.stdout + result.stderr)
        self.assertEqual(result.returncode, 0, result.stderr[-5000:])
        with zipfile.ZipFile(OUTPUT / 'pack/art.zip') as archive:
            names = set(archive.namelist())
            self.assertIn('shapes/MCV.SHP', names)
            self.assertIn('shapes/FACTMAKE.SHP', names)
            self.assertIn('shapes/CLEAR1.TEM', names)
            self.assertIn('shapes/SIDE1NA.SHP', names)
            self.assertIn('shapes/SIDE1US.SHP', names)
            self.assertIn('shapes/TABS.SHP', names)
            self.assertIn('shapes/REPAIR.SHP', names)
            self.assertIn('fonts/12METFNT.FNT', names)
            self.assertIn('palette.bin', names)
            self.assertIn('remaps.bin', names)
            world_map = json.loads(archive.read('map.json'))
            self.assertEqual(len(world_map['cells']), world_map['width'] * world_map['height'])
            metadata = json.loads(archive.read('metadata.json'))
            self.assertGreaterEqual(len(metadata), 100)
            self.assertEqual(metadata['MCV.SHP']['width'], 48)
        (OUTPUT / 'result.json').write_text(json.dumps({'passed': True, 'files': len(names), 'shapes': len(metadata)}, indent=2) + '\n')


if __name__ == '__main__':
    unittest.main(verbosity=2)
