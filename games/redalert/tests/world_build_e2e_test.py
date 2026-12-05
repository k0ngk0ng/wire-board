import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / '.local/redalert/verification/world-build'


class WorldBuildE2E(unittest.TestCase):
    def test_full_original_rules_build_and_interface(self):
        OUTPUT.mkdir(parents=True, exist_ok=True)
        result = subprocess.run([sys.executable, '-B', str(ROOT / 'games/redalert/build/world.py'), '--out', str(OUTPUT / 'core')], cwd=ROOT, env=os.environ, text=True, capture_output=True, timeout=600)
        (OUTPUT / 'build.log').write_text(result.stdout + result.stderr)
        self.assertEqual(result.returncode, 0, result.stderr[-12000:])
        identity = json.loads((OUTPUT / 'core/world-build.json').read_text())
        self.assertGreaterEqual(len(identity['translationUnits']), 200)
        self.assertIn('redalert/logic.cpp', identity['translationUnits'])
        self.assertIn('redalert/house.cpp', identity['translationUnits'])
        self.assertIn('redalert/findpath.cpp', identity['translationUnits'])
        self.assertIn('redalert/dllinterface.cpp', identity['translationUnits'])
        self.assertIn('CNC_Set_Multiplayer_Data', identity['exports'])
        self.assertIn('CNC_Advance_Instance', identity['exports'])
        self.assertIn('CNC_Get_Game_State', identity['exports'])
        self.assertEqual(identity['sourceCommit'], '9103a8e5aa9189ac222b74b5e439d0ae2c4fc39a')
        self.assertFalse(identity['playable'])
        repeat = subprocess.run([sys.executable, '-B', str(ROOT / 'games/redalert/build/world.py'), '--out', str(OUTPUT / 'repeat')], cwd=ROOT, env=os.environ, text=True, capture_output=True, timeout=600)
        (OUTPUT / 'repeat.log').write_text(repeat.stdout + repeat.stderr)
        self.assertEqual(repeat.returncode, 0, repeat.stderr[-12000:])
        repeat_identity = json.loads((OUTPUT / 'repeat/world-build.json').read_text())
        self.assertEqual(identity['wasmSHA256'], repeat_identity['wasmSHA256'], 'same source rebuilt in another output directory changed the runtime identity')



if __name__ == '__main__':
    OUTPUT.mkdir(parents=True, exist_ok=True)
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(WorldBuildE2E))
    (OUTPUT / 'result.json').write_text(json.dumps({'passed': result.wasSuccessful(), 'tests': result.testsRun, 'scope': 'complete native source compilation; actual world and platform acceptance remain separate'}, indent=2) + '\n')
    sys.exit(0 if result.wasSuccessful() else 1)
