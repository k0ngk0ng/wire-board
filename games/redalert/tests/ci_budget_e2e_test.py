from contextlib import contextmanager
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import unittest
import uuid

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / '.local/redalert/verification/ci-budget'
OUTPUT.mkdir(parents=True, exist_ok=True)


@contextmanager
def sandbox():
    root = OUTPUT / uuid.uuid4().hex
    root.mkdir(parents=True)
    try:
        yield root
    finally:
        shutil.rmtree(root)


class CIBudgetE2E(unittest.TestCase):
    def execute(self, arguments=(), fail=False, exhausted=False):
        with sandbox() as directory:
            root = Path(directory)
            build = root / 'games/redalert/build'
            build.mkdir(parents=True)
            tests = root / 'games/redalert/tests'
            tests.mkdir(parents=True)
            source = (ROOT / 'games/redalert/build/check_ci.py').read_text()
            if exhausted:
                source = source.replace('BUDGET_MS = 27 * 60 * 1000', 'BUDGET_MS = 1')
            (build / 'check_ci.py').write_text(source)
            (build / 'prepare_server.py').write_text("import io, zipfile\ndef verified_inputs():\n buffer=io.BytesIO()\n with zipfile.ZipFile(buffer,'w') as archive:\n  for name in ['LOCAL.MIX','EIGHT.MPR','PATHBYND.MPR','CENTRAL.MPR','OREGARDN.MPR','NEARFAR.MPR','OPENWAR.MPR','DESOLATE.MPR','NORTHNW.MPR','SUPORE.MPR','ARENAVAL.MPR','BRIDGEHD.MPR','COMBATZN.MPR','THEBERG.MPR','WATCHSTP.MPR']:\n   archive.writestr(name,b'data')\n return {'core':b'wasm','rules':buffer.getvalue()},{'core':{'sha256':'a'*64}}\n")
            for path in [build / 'lint.py', tests / 'lint_e2e_test.py', tests / 'ci_config_test.py', tests / 'ci_budget_e2e_test.py']:
                path.write_text('')
            binary = root / 'bin'
            binary.mkdir()
            calls = root / 'calls'
            calls.mkdir()
            driver = """#!/usr/bin/env python3
import json,os,sys,time,uuid
from pathlib import Path
bot='^TestOriginalEightBotsNaturalGameE2E$' in sys.argv
start=time.monotonic_ns()
if bot: time.sleep(0.15)
case=[int(os.environ.get('REDALERT_BOT_PLAYERS','0')),os.environ.get('REDALERT_BOT_TEAMS')=='1']
(Path(os.environ['REDALERT_CI_CALLS'])/(uuid.uuid4().hex+'.json')).write_text(json.dumps({'bot':bot,'case':case,'start':start,'end':time.monotonic_ns()}))
sys.exit(7 if bot and os.environ.get('REDALERT_CI_FAIL') else 0)
"""
            for name in ['go', 'node']:
                path = binary / name
                path.write_text(driver)
                path.chmod(0o755)
            environment = dict(os.environ, PATH=str(binary) + os.pathsep + os.environ['PATH'], REDALERT_CI_CALLS=str(calls), REDALERT_CI_FAIL='1' if fail else '', TMPDIR=str(root))
            result = subprocess.run([sys.executable, '-B', str(build / 'check_ci.py'), *arguments], cwd=root, env=environment, capture_output=True, text=True, timeout=20)
            report_path = root / '.local/redalert/verification/ci/result.json'
            report = json.loads(report_path.read_text()) if report_path.exists() else {}
            observed = [json.loads(path.read_text()) for path in calls.glob('*.json')]
            logs = [row['log'] for row in report.get('checks', [])]
            self.assertEqual(len(logs), len(set(logs)))
            self.assertTrue(all((root / name).is_file() for name in logs))
            return result, report, observed

    def test_standard_retains_minimum_maximum_and_teams(self):
        result, report, calls = self.execute()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue(report['passed'])
        self.assertEqual(report['suite'], 'standard')
        self.assertEqual({tuple(row['case']) for row in calls if row['bot']}, {(2, False), (8, False), (8, True)})
        self.assertEqual(report['deferredBotCases'], [{'players': number, 'teams': False} for number in range(3, 8)])
        self.assertEqual(report['budgetMS'], 27 * 60 * 1000)

    def test_full_matrix_retains_every_case_with_two_workers(self):
        result, report, calls = self.execute(['--extended'])
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue(report['passed'])
        self.assertEqual(report['suite'], 'extended')
        self.assertEqual(report['deferredBotCases'], [])
        bots = [row for row in calls if row['bot']]
        self.assertEqual(len(bots), 8)
        self.assertEqual({tuple(row['case']) for row in bots}, {(number, False) for number in range(2, 9)} | {(8, True)})
        maximum = max(sum(other['start'] <= row['start'] < other['end'] for other in bots) for row in bots)
        self.assertEqual(maximum, 2)

    def test_frontend_does_not_start_native_games(self):
        result, report, calls = self.execute(['--frontend-only'])
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue(report['passed'])
        self.assertFalse(any(row['bot'] for row in calls))

    def test_failure_and_exhausted_budget_are_not_success(self):
        for full, exhausted in [(False, False), (True, False), (False, True)]:
            result, report, _ = self.execute(['--extended'] if full else [], fail=not exhausted, exhausted=exhausted)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(report.get('passed', True))
            self.assertTrue(any(not row['passed'] for row in report['checks']))


if __name__ == '__main__':
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(CIBudgetE2E))
    (OUTPUT / 'result.json').write_text(json.dumps({'passed': result.wasSuccessful(), 'tests': result.testsRun, 'failures': len(result.failures), 'errors': len(result.errors)}) + '\n')
    raise SystemExit(0 if result.wasSuccessful() else 1)
