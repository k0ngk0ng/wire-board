import importlib.util
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SPEC = importlib.util.spec_from_file_location('scope', ROOT / 'scripts/ci/scope.py')
SCOPE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SCOPE)


class CIConfigTest(unittest.TestCase):
    def test_redalert_production_test_stays_in_game_scope(self):
        name = 'TestRedalertProductionRegistryLifecycleE2E'
        self.assertFalse(any(name in ' '.join(command) for command in SCOPE.go_commands(ROOT, 'shared')))
        self.assertTrue(any(name in ' '.join(command) for command in SCOPE.go_commands(ROOT, 'redalert')))

    def test_original_rules_changes_select_backend(self):
        plan = SCOPE.plan(['games/redalert/native/world-bridge.cpp'], SCOPE.game_names(ROOT))
        self.assertIn({'game': 'redalert', 'backend': True}, plan['games'])

    def test_frontend_change_does_not_select_backend(self):
        plan = SCOPE.plan(['games/redalert/web/style.css'], SCOPE.game_names(ROOT))
        self.assertIn({'game': 'redalert', 'backend': False}, plan['games'])

    def test_explicit_full_matrix_reaches_redalert_executor(self):
        with patch.object(SCOPE.subprocess, 'run') as run:
            SCOPE.run(SimpleNamespace(game='redalert', backend=True, extended=True))
        self.assertIn('--extended', run.call_args.args[0])


if __name__ == '__main__':
    unittest.main(verbosity=2)
