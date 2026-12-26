import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / '.local/resource-cleanup/ci-resume'
WORK.mkdir(parents=True, exist_ok=True)


class ResumeE2E(unittest.TestCase):
    def replay(self, change='ci', changed_command=False, failed_shared=False, ambiguous=False, recovered=False, newer_failure=False, newer_shared_failure=False, verified_baseline=False, skipped_shared=False, failed_rail=False, frontend_baseline=False):
        with tempfile.TemporaryDirectory(dir=WORK) as folder:
            root = Path(folder)
            def run(*args):
                return subprocess.check_output(args, cwd=root, text=True).strip()
            def write(name, text):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(text)
            run('git', 'init', '-q')
            run('git', 'config', 'user.name', 'CI fixture')
            run('git', 'config', 'user.email', 'ci@example.invalid')
            write('.gitignore', '.local/\n')
            fixture = '''from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
GAME_PARTITIONS={'catan':(4,20)}
def game_names(root):return ['catan','rail']
def ci_path(path):return path.startswith(('scripts/ci/','.github/workflows/'))
def go_commands(root,game,**kwargs):return [['go','test',game,'old']]
def frontend_tests(root,game):return []
def build_commands(root,game,index=0):return []
def verification_env(game,backend,base=None):return {}
def plan(paths,games):return {'has_shared':any(p.startswith('internal/') for p in paths),'frontend_checks':any(p.startswith('web/') for p in paths),'games':[{'game':g,'backend':any(p.startswith('games/'+g+'/') and p.endswith('.go') for p in paths)} for g in games if any(p.startswith('games/'+g+'/') for p in paths)]}
'''
            write('scripts/ci/scope.py', fixture)
            write('.github/workflows/build.yml', 'name: CI\njobs:\n  frontend:\n    run: frontend\n  shared:\n    run: shared\n  games:\n    run: games\n  verify:\n    needs: [games]\n    steps:\n      - run: build\n  complete:\n    run: complete\n')
            write('games/rail/server/rules.go', 'package rail\n')
            write('games/catan/server/rules.go', 'package catan\n')
            baseline = ''
            if verified_baseline:
                fixture = fixture.replace("['catan','rail']", "['catan','rail','untouched']")
                write('scripts/ci/scope.py', fixture)
                write('games/untouched/server/rules.go', 'package untouched\n')
                run('git', 'add', '.')
                run('git', 'commit', '-qm', 'verified ancestor')
                baseline = run('git', 'rev-parse', 'HEAD')
                if frontend_baseline:
                    write('games/rail/web/Board.tsx', 'export const Board=()=>"initial";\n')
                else:
                    write('games/rail/server/rules.go', 'package rail\nconst first=1\n')
                write('games/catan/server/rules.go', 'package catan\nconst first=1\n')
            run('git', 'add', '.')
            run('git', 'commit', '-qm', 'source validation')
            base = run('git', 'rev-parse', 'HEAD')
            write('scripts/ci/resume.py', (ROOT / 'scripts/ci/resume.py').read_text())
            write('scripts/ci/scope.py', fixture if recovered else fixture.replace("return [['go','test',game,'old']]", "return [['go','test',game,'new' if game=='catan' else 'old']]" if not changed_command else "return [['go','test',game,'old' if game=='shared' else 'new']]"))
            if change == 'business':write('games/rail/server/rules.go', 'package rail\nconst value=1\n')
            if change == 'frontend':write('games/rail/web/Board.tsx', 'export const Board=()=>null;\n')
            if change == 'frontend-test':write('web/tests/browser.test.mjs', 'export const fixture=1;\n')
            if change == 'public-frontend':write('web/src/ui/shared.tsx', 'export const fixture=1;\n')
            if change == 'shared':write('internal/server/rules.go', 'package server\n')
            if change == 'workflow':write('.github/workflows/build.yml', (root / '.github/workflows/build.yml').read_text().replace('run: games', 'run: changed'))
            run('git', 'add', '.')
            run('git', 'commit', '-qm', 'policy change')
            head = run('git', 'rev-parse', 'HEAD')
            jobs = [{'name': 'Build application assets', 'conclusion': 'success', 'id': 1}, {'name': 'Shared platform HTTP, persistence and race checks', 'conclusion': 'failure' if failed_shared else 'success', 'id': 2}, {'name': 'Game rail', 'conclusion': 'success', 'id': 3}, {'name': 'Game catan', 'conclusion': 'cancelled', 'id': 4}]
            if failed_rail:jobs[2]['conclusion'] = 'failure'
            if skipped_shared:jobs[1]['conclusion'] = 'skipped'
            if ambiguous:jobs.append(dict(jobs[2], id=5))
            data = {'workflow_runs': [{'id': 123, 'head_sha': base, 'head_branch': 'main', 'event': 'push', 'path': '.github/workflows/build.yml', 'status': 'completed', 'conclusion': 'cancelled'}], 'jobs': {'123': jobs}}
            intermediate = head
            if recovered:
                jobs[-1]['conclusion'] = 'success'
                latest = [{'name': 'Build application assets', 'conclusion': 'success', 'id': 10}, {'name': 'Shared platform HTTP, persistence and race checks', 'conclusion': 'failure' if newer_shared_failure else 'skipped', 'id': 11}, {'name': 'Game catan', 'conclusion': 'failure' if newer_failure else 'success', 'id': 12}]
                data['workflow_runs'].insert(0, dict(data['workflow_runs'][0], id=124, head_sha=intermediate, conclusion='failure'))
                data['jobs']['124'] = latest
                write('scripts/ci/fix.txt', 'candidate repair\n')
                if change == 'build-step':write('.github/workflows/build.yml', (root / '.github/workflows/build.yml').read_text().replace('run: build', 'run: fixed-build'))
                if change == 'build-gate':write('.github/workflows/build.yml', (root / '.github/workflows/build.yml').read_text().replace('needs: [games]', 'needs: []'))
                run('git', 'add', '.')
                run('git', 'commit', '-qm', 'repair publication only')
                head = run('git', 'rev-parse', 'HEAD')
            write('.local/fixture.json', json.dumps(data))
            binary = root / '.local/bin'
            binary.mkdir()
            driver = binary / 'gh'
            driver.write_text('''#!/usr/bin/env python3
import json,os,re,sys
from pathlib import Path
data=json.loads(Path(os.environ['RESUME_FIXTURE']).read_text())
print(json.dumps({'jobs':data['jobs'][re.search(r'/runs/([0-9]+)/jobs',sys.argv[-1]).group(1)]} if '/jobs' in sys.argv[-1] else {'workflow_runs':data['workflow_runs']}))
''')
            driver.chmod(0o755)
            env = dict(os.environ, PATH=str(binary) + os.pathsep + os.environ['PATH'], RESUME_FIXTURE=str(root / '.local/fixture.json'))
            arguments = ['python3', '-B', 'scripts/ci/resume.py', '--repo', 'fixture/repo', '--head', head, '--out', '.local/resume.json']
            if baseline: arguments += ['--baseline', baseline]
            result = subprocess.run(arguments, cwd=root, env=env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            report = json.loads((root / '.local/resume.json').read_text())
            eligible = change in ['ci', 'business', 'frontend', 'frontend-test', 'build-step'] and not failed_shared and not ambiguous and not newer_shared_failure and (not skipped_shared or verified_baseline)
            self.assertEqual(report['eligible'], eligible)
            if eligible:
                self.assertEqual(report['head'], head)
                self.assertEqual(report['base'], intermediate if recovered else base)
                self.assertEqual(report['sourceRun'], 124 if recovered else 123)
                if verified_baseline:
                    self.assertEqual(report['verifiedBase'], baseline)
                    self.assertEqual(report['requiredGames'], ['catan', 'rail'])
                    import importlib.util
                    selection = importlib.util.spec_from_file_location('verified_selection', ROOT / 'scripts/ci/scope.py')
                    selected = importlib.util.module_from_spec(selection)
                    selection.loader.exec_module(selected)
                    selected.ROOT = root
                    needs_rail_backend = change == 'frontend' and (changed_command or failed_rail and not frontend_baseline)
                    self.assertEqual(selected.resume_selection(report, head, base, ['catan', 'rail', 'untouched']), ['catan', 'rail'] if needs_rail_backend else ['catan'])
                    if failed_rail and not frontend_baseline:self.assertIn('rail', report['forceBackendGames'])
                    if failed_rail and frontend_baseline:self.assertNotIn('rail', report['forceBackendGames'])
                    broken = dict(report, requiredGames=['catan'])
                    with self.assertRaises(ValueError):
                        selected.resume_selection(broken, head, base, ['catan', 'rail', 'untouched'])
                if recovered:
                    expected = ['rail'] if change == 'business' else ['catan'] if newer_failure else []
                    self.assertEqual(report['pendingGames'], expected)
                    if newer_failure:self.assertIn('catan', report['forceBackendGames'])
                    sources = {row['game']: row['sourceRun'] for row in report['reusedGames']}
                    if 'catan' not in expected:self.assertEqual(sources['catan'], 124)
                    if 'rail' not in expected:self.assertEqual(sources['rail'], 123)
                    return
                all_pending = changed_command or change in ['business', 'frontend']
                self.assertEqual(report['pendingGames'], ['catan', 'rail'] if all_pending else ['catan'])
                self.assertEqual([r['game'] for r in report['reusedGames']], [] if all_pending else ['rail'])

    def test_signed_pal_source_proof_is_bound_to_one_commit(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location('resume_ci', ROOT / 'scripts/ci/resume.py')
        resume = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(resume)
        for backend in [True, False]:
            with tempfile.TemporaryDirectory(dir=WORK) as folder:
                root = Path(folder)
                def run(*args):
                    return subprocess.check_output(['git', *args], cwd=root, text=True).strip()
                run('init','-q')
                run('config','user.name','CI fixture')
                run('config','user.email','ci@example.invalid')
                for path in ['scripts/ci/scope.py','.github/workflows/build.yml']:
                    (root/path).parent.mkdir(parents=True,exist_ok=True)
                    shutil.copyfile(ROOT/path,root/path)
                (root/'games/pal').mkdir(parents=True)
                run('add','.')
                run('commit','-qm','baseline')
                baseline = run('rev-parse','HEAD')
                file = 'games/pal/build/check-ci.py' if backend else 'games/pal/web/demo.ts'
                (root/file).parent.mkdir(parents=True)
                (root/file).write_text('value = 1')
                run('add','.')
                run('commit','-qm','verified PAL')
                previous = run('rev-parse','HEAD')
                (root/'rules.md').write_text('docs only')
                run('add','rules.md')
                run('commit','-qm','follow-up')
                head = run('rev-parse','HEAD')
                candidate = {'head_sha':previous,'head_branch':'main','event':'push','path':'.github/workflows/build.yml','status':'completed','conclusion':'failure','id':42}
                jobs = [{'id':1,'name':'Build application assets','conclusion':'success'},{'id':2,'name':'Game pal','conclusion':'success'}]
                receipt = resume.recover(root,head,[candidate],lambda _:jobs,baseline)
                self.assertTrue(receipt['eligible'])
                self.assertEqual(receipt['pendingGames'], ['pal'] if backend else [])
                self.assertEqual(receipt['forceBackendGames'], ['pal'] if backend else [])
                self.assertEqual([v['game'] for v in receipt['reusedGames']], [] if backend else ['pal'])

    def test_reuses_only_successful_games_with_identical_inputs(self):
        self.replay()

    def test_changed_commands_remain_required(self):
        self.replay(changed_command=True)

    def test_public_test_changes_preserve_games_but_public_source_changes_do_not(self):
        self.replay(change='frontend-test')
        self.replay(change='public-frontend')

    def test_changed_game_remains_required_and_shared_changes_cannot_reuse(self):
        self.replay(change='business')
        self.replay(change='shared')
        self.replay(change='workflow')

    def test_missing_success_or_ambiguous_job_fails_closed(self):
        self.replay(failed_shared=True)
        self.replay(ambiguous=True)

    def test_completed_games_from_later_failed_publication_are_bound_individually(self):
        self.replay(recovered=True)
        self.replay(recovered=True, change='business')

    def test_publication_steps_can_change_but_build_dependencies_cannot(self):
        self.replay(recovered=True, change='build-step')
        self.replay(recovered=True, change='build-gate')

    def test_a_newer_failure_cannot_be_hidden_by_an_older_success(self):
        self.replay(recovered=True, newer_failure=True)
        self.replay(recovered=True, newer_shared_failure=True)

    def test_verified_baseline_reuses_passed_games_without_scheduling_unaffected_games(self):
        self.replay(verified_baseline=True)

    def test_verified_baseline_allows_unselected_shared_checks_but_never_hides_a_shared_failure(self):
        self.replay(verified_baseline=True, skipped_shared=True)
        self.replay(skipped_shared=True)
        self.replay(verified_baseline=True, failed_shared=True)

    def test_changed_frontend_keeps_frontend_scope_when_its_previous_game_result_cannot_be_reused(self):
        self.replay(verified_baseline=True, skipped_shared=True, change='frontend')
        self.replay(verified_baseline=True, skipped_shared=True, change='frontend', changed_command=True)

    def test_frontend_repair_cannot_drop_an_unverified_backend(self):
        self.replay(verified_baseline=True, skipped_shared=True, change='frontend', failed_rail=True)

    def test_an_originally_frontend_only_failure_stays_frontend_only(self):
        self.replay(verified_baseline=True, skipped_shared=True, change='frontend', failed_rail=True, frontend_baseline=True)

    def test_workflow_attempts_partial_reuse_when_a_verified_ancestor_exists(self):
        workflow = (ROOT / '.github/workflows/build.yml').read_text()
        step = workflow.split('      - name: Verify reusable unchanged game inputs', 1)[1].split('      - name:', 1)[0]
        self.assertNotIn("steps.baseline.outputs.sha == ''", step)
        self.assertIn('--baseline', step)

    def phase_replay(self, mode):
        with tempfile.TemporaryDirectory(dir=WORK) as folder:
            root = Path(folder)
            def run(*args):
                return subprocess.check_output(args, cwd=root, text=True).strip()
            def write(name, body):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(body)
            run('git', 'init', '-q')
            run('git', 'config', 'user.name', 'Phase fixture')
            run('git', 'config', 'user.email', 'ci@example.invalid')
            write('.gitignore', '.local/\n')
            scope = '''from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
def game_names(root):return ['starcraft']
def ci_path(path):return path.startswith(('scripts/ci/','.github/workflows/'))
def go_commands(root,game,**kwargs):return [['verify',game,'original']]
def frontend_tests(root,game):return []
def build_commands(root,game,index=0):return [['node','games/starcraft/build/check-ci.mjs']]
def verification_env(game,backend,base=None):return {}
def plan(paths,games):return {'has_shared':False,'frontend_checks':False,'games':[{'game':'starcraft','backend':any(p.startswith('games/starcraft/shared/') for p in paths)}] if any(p.startswith('games/starcraft/') for p in paths) else []}
'''
            write('scripts/ci/scope.py', scope)
            write('.github/workflows/build.yml', 'name: CI\njobs:\n  frontend:\n    run: frontend\n  shared:\n    run: shared\n  games:\n    run: games\n  verify:\n    needs: [games]\n    steps:\n      - run: build\n  complete:\n    run: complete\n')
            checks = [{'name': name, 'phase': phase, 'command': ['node', name + '.mjs']} for name, phase in [('assets', 'assets'), ('registration', 'prepare'), ('rules', 'rules'), ('room', 'browser'), ('source', 'source')]]
            checks[3]['command'] = ['node', 'games/starcraft/tests/room-browser-e2e.mjs']
            program = 'const checks=' + json.dumps(checks) + ';console.log(JSON.stringify({budgetMillis:1800000,identity:"' + 'a' * 64 + '",ruleVersion:"fixture",checks:process.argv.includes("--frontend-only")?checks.filter(row=>!["registration","rules"].includes(row.name)):checks}));\n'
            write('games/starcraft/build/check-ci.mjs', program)
            write('games/starcraft/tests/room-browser-e2e.mjs', 'export const value=1;\n')
            write('games/starcraft/shared/rules.mjs', 'export const value=1;\n')
            run('git', 'add', '.')
            run('git', 'commit', '-qm', 'source')
            base = run('git', 'rev-parse', 'HEAD')
            jobs = [{'id': 1, 'name': 'Build application assets', 'conclusion': 'success'}, {'id': 2, 'name': 'Shared platform HTTP, persistence and race checks', 'conclusion': 'success'}, {'id': 3, 'name': 'Game starcraft', 'conclusion': 'failure'}]
            rows = [{'name': name, 'passed': True, 'millis': 1} for name in ['registration', 'rules']]
            logs = {'3': rows.copy()}
            runs = [{'id': 123, 'head_sha': base, 'head_branch': 'main', 'event': 'push', 'path': '.github/workflows/build.yml', 'status': 'completed', 'conclusion': 'failure'}]
            job_runs = {'123': jobs}
            complete = mode.startswith('complete')
            if mode in ['newer', 'newer-commands'] or complete:
                write('games/starcraft/tests/room-browser-e2e.mjs', 'export const value=2;\n')
                if mode == 'newer-commands':write('scripts/ci/scope.py', scope.replace("'original'", "'changed' if game=='starcraft' else 'original'"))
                run('git', 'add', '.')
                run('git', 'commit', '-qm', 'failed frontend retry')
                runs.insert(0, dict(runs[0], id=124, head_sha=run('git', 'rev-parse', 'HEAD')))
                job_runs['124'] = [dict(row, id=4 if row['id'] == 3 else row['id']) for row in jobs]
                logs['4'] = [dict(row, passed=False) if row['name'] == 'rules' else row for row in rows]
                if complete:
                    job_runs['124'][-1].update(conclusion='cancelled', started_at='2026-12-25T00:00:00Z')
                    logs['4'] = [{'name': name, 'passed': True, 'millis': 1, '_timestamp': '2026-12-25T00:00:01Z'} for name in ['assets', 'room', 'source']]
                    if mode == 'complete-missing':logs['4'].pop()
                    if mode == 'complete-failed':logs['4'][1]['passed'] = False
                    if mode == 'complete-duplicate':logs['4'].append(dict(logs['4'][0]))
                    if mode == 'complete-late':logs['4'][-1]['_timestamp'] = '2026-12-25T00:30:00.000000001Z'
                    if mode == 'complete-boundary':logs['4'][-1]['_timestamp'] = '2026-12-25T00:30:00Z'
            if mode == 'missing':logs['3'] = rows[:1]
            if mode == 'failed':logs['3'] = [dict(row, passed=False) if row['name'] == 'rules' else row for row in rows]
            if mode == 'duplicate':logs['3'] = rows + rows[:1]
            if mode == 'typed':logs['3'] = [dict(row, passed=1) for row in rows]
            write('scripts/ci/resume.py', (ROOT / 'scripts/ci/resume.py').read_text())
            write('scripts/ci/scope.py', scope)
            if mode != 'valid-ci-only' and not complete:write('games/starcraft/tests/room-browser-e2e.mjs', 'export const value=3;\n')
            if mode == 'complete-game-change':write('games/starcraft/web/Board.tsx', 'export const changed=1;\n')
            if mode == 'backend':write('games/starcraft/shared/rules.mjs', 'export const value=2;\n')
            if mode == 'rules-test':write('games/starcraft/tests/rules-e2e.mjs', 'export const value=2;\n')
            if mode == 'runner':write('games/starcraft/build/check-ci.mjs', program + '\n')
            if mode == 'commands':write('scripts/ci/scope.py', scope.replace("'original'", "'changed' if game=='starcraft' else 'original'"))
            run('git', 'add', '.')
            run('git', 'commit', '-qm', 'frontend repair')
            head = run('git', 'rev-parse', 'HEAD')
            write('.local/fixture.json', json.dumps({'workflow_runs': runs, 'jobs': job_runs, 'logs': logs}))
            write('.local/bin/gh', '''#!/usr/bin/env python3
import json,os,re,sys
from pathlib import Path
data=json.loads(Path(os.environ['PHASE_FIXTURE']).read_text());path=sys.argv[-1]
if path.endswith('/logs'):
 for row in data['logs'][re.search(r'/jobs/([0-9]+)/logs',path).group(1)]:print(row.pop('_timestamp','2026-12-25T00:00:00.000Z')+' '+json.dumps(row))
elif '/jobs?' in path:print(json.dumps({'jobs':data['jobs'][re.search(r'/runs/([0-9]+)/jobs',path).group(1)]}))
else:print(json.dumps({'workflow_runs':data['workflow_runs']}))
''')
            (root / '.local/bin/gh').chmod(0o755)
            env = dict(os.environ, PATH=str(root / '.local/bin') + os.pathsep + os.environ['PATH'], PHASE_FIXTURE=str(root / '.local/fixture.json'))
            result = subprocess.run(['python3', '-B', 'scripts/ci/resume.py', '--repo', 'fixture/repo', '--head', head, '--out', '.local/result.json'], cwd=root, env=env, text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            report = json.loads((root / '.local/result.json').read_text())
            self.assertTrue(report['eligible'])
            completed = mode in ['complete', 'complete-boundary']
            self.assertEqual(report['pendingGames'], [] if completed else ['starcraft'])
            self.assertEqual(report['forceBackendGames'], [] if mode.startswith('valid') or complete else ['starcraft'])
            if completed:
                proof = report['reusedGames'][0]
                self.assertEqual(proof['sourceRun'], 124)
                self.assertEqual(proof['completedFrontend']['checks'], ['assets', 'room', 'source'])
                self.assertEqual(proof['backendEvidence']['checks'], ['registration', 'rules'])
                self.assertLessEqual(proof['completedFrontend']['elapsedNanos'], 1800000000000)
            elif mode.startswith('valid') or complete:
                proof = report['backendReused'][0]
                self.assertEqual(proof['sourceSHA'], base)
                self.assertEqual(proof['sourceRun'], 123)
                self.assertEqual(proof['checks'], ['registration', 'rules'])
                self.assertRegex(proof['logSHA256'], r'^[a-f0-9]{64}$')
            else:self.assertEqual(report.get('backendReused', []), [])
            import importlib.util
            spec = importlib.util.spec_from_file_location('phase_selection', ROOT / 'scripts/ci/scope.py')
            selected = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(selected)
            selected.ROOT = root
            expected = [] if completed or mode in ['valid', 'complete-game-change'] else [{'game': 'starcraft', 'backend': False}] if mode == 'valid-ci-only' or complete else ['starcraft']
            self.assertEqual(selected.resume_selection(report, head, report['base'], ['starcraft']), expected)

    def test_completed_starcraft_backend_phase_is_reused_independently_of_failed_browser(self):
        self.phase_replay('valid')

    def test_ci_only_retry_retains_frontend_scope_after_verified_backend_phase(self):
        self.phase_replay('valid-ci-only')

    def test_incomplete_failed_ambiguous_or_invalid_backend_phase_stays_required(self):
        for mode in ['missing', 'failed', 'duplicate', 'typed', 'newer']:
            with self.subTest(mode=mode):self.phase_replay(mode)

    def test_backend_sources_tests_runner_or_commands_invalidate_phase_evidence(self):
        for mode in ['backend', 'rules-test', 'runner', 'commands', 'newer-commands']:
            with self.subTest(mode=mode):self.phase_replay(mode)

    def test_completed_frontend_before_upload_cancellation_reuses_bounded_checks(self):
        for mode in ['complete', 'complete-boundary']:
            with self.subTest(mode=mode):self.phase_replay(mode)

    def test_cancelled_frontend_never_reuses_missing_failed_duplicate_late_or_changed_inputs(self):
        for mode in ['complete-missing', 'complete-failed', 'complete-duplicate', 'complete-late', 'complete-game-change']:
            with self.subTest(mode=mode):self.phase_replay(mode)


if __name__ == '__main__':
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(ResumeE2E))
    (WORK / 'result.json').write_text(json.dumps({'passed': result.wasSuccessful(), 'tests': result.testsRun, 'failures': len(result.failures), 'errors': len(result.errors)}, indent=2) + '\n')
    raise SystemExit(0 if result.wasSuccessful() else 1)
