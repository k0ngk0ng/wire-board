import importlib.util
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SPEC = importlib.util.spec_from_file_location('scope', ROOT / 'scripts/ci/scope.py')
SCOPE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SCOPE)


class CIConfigTest(unittest.TestCase):
    def test_original_rules_changes_select_backend(self):
        plan = SCOPE.plan(['games/redalert/native/world-bridge.cpp'], SCOPE.game_names(ROOT))
        self.assertIn({'game': 'redalert', 'backend': True}, plan['games'])

    def test_frontend_change_does_not_select_backend(self):
        plan = SCOPE.plan(['games/redalert/web/style.css'], SCOPE.game_names(ROOT))
        self.assertIn({'game': 'redalert', 'backend': False}, plan['games'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
