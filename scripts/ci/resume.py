import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import subprocess
import tempfile


def git(root, *args):
    return subprocess.check_output(['git', *args], cwd=root, text=True).strip()


def module_at(root, sha):
    source = git(root, 'show', sha + ':scripts/ci/scope.py')
    parent = root / '.local/ci-resume/modules'
    parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=parent) as folder:
        path = Path(folder) / 'scope.py'
        path.write_text(source)
        spec = importlib.util.spec_from_file_location('validated_scope', path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        module.ROOT = root
        return module


def signature(module, root, game):
    value = {'normal': module.go_commands(root, game), 'race': module.go_commands(root, game, race=True), 'frontend': [str(path.relative_to(root)) for path in module.frontend_tests(root, game)], 'binding': module.build_commands(root, game, 0), 'environment': module.verification_env(game, True, {}), 'partitions': getattr(module, 'GAME_PARTITIONS', {}).get(game, (1, 1))}
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def execution_sections(text):
    sections = [text.split('jobs:', 1)[0]]
    for name in ['frontend', 'shared', 'games', 'verify', 'complete']:
        match = re.search(r'^  ' + name + r':\n.*?(?=^  [A-Za-z_][A-Za-z0-9_-]*:|\Z)', text, re.M | re.S)
        if not match:
            raise ValueError('Missing execution job: ' + name)
        section = match[0]
        sections.append(section.split('    steps:\n', 1)[0] if name == 'verify' else section)
    return sections


def starcraft_backend_proof(root, paths, read_log):
    runner = 'games/starcraft/build/check-ci.mjs'
    full = json.loads(subprocess.check_output(['node', runner, '--plan'], cwd=root, text=True))
    frontend = json.loads(subprocess.check_output(['node', runner, '--plan', '--frontend-only'], cwd=root, text=True))
    if type(full.get('budgetMillis')) is not int or not 0 < full['budgetMillis'] <= 1800000 or any(full.get(key) != frontend.get(key) for key in ['budgetMillis', 'identity', 'ruleVersion']):
        return None
    if not re.fullmatch(r'[a-f0-9]{64}', full.get('identity', '')):
        return None
    plans = []
    for plan in [full, frontend]:
        checks = plan.get('checks', [])
        if not checks or any(set(row) != {'name', 'phase', 'command'} or not isinstance(row['command'], list) or not row['command'] or any(not isinstance(value, str) for value in row['command']) for row in checks):
            return None
        named = {row['name']: row for row in checks}
        if len(named) != len(checks):
            return None
        plans.append(named)
    complete, partial = plans
    if any(complete.get(name) != row for name, row in partial.items()):
        return None
    required = [row for name, row in complete.items() if name not in partial]
    if not required or any(row['phase'] not in ['prepare', 'rules', 'performance'] for row in required):
        return None
    browser_paths = {value for row in partial.values() if row['phase'] == 'browser' for value in row['command'] if value.startswith('games/starcraft/tests/') and value.endswith('.mjs')}
    if any(path.startswith('games/starcraft/') and not path.endswith('.md') and not path.startswith('games/starcraft/web/') and path not in browser_paths for path in paths):
        return None
    text = read_log()
    names = {row['name'] for row in required}
    rows = {}
    for line in text.splitlines():
        match = re.fullmatch(r'\d{4}-\d{2}-\d{2}T\S+ (\{.*\})', line)
        if not match:
            continue
        try:
            row = json.loads(match[1])
        except json.JSONDecodeError:
            continue
        if row.get('name') in names:
            if row['name'] in rows or row.get('passed') is not True or type(row.get('millis')) is not int or row['millis'] < 0:
                return None
            rows[row['name']] = row
    if set(rows) != names:
        return None
    return {'checks': sorted(names), 'logSHA256': hashlib.sha256(text.encode()).hexdigest(), 'planSHA256': hashlib.sha256(json.dumps(required, sort_keys=True).encode()).hexdigest()}


def recover(root, head, runs, jobs_for, verified_base='', backend_for=None):
    current = module_at(root, head)
    games = current.game_names(root)
    required_games = games
    verified_plan = None
    if verified_base:
        if not re.fullmatch(r'[a-f0-9]{40}', verified_base) or subprocess.run(['git', 'merge-base', '--is-ancestor', verified_base, head], cwd=root, capture_output=True).returncode:
            raise ValueError('Expected an ancestral verified baseline')
        paths = git(root, 'diff', '--no-renames', '--name-only', verified_base, head).splitlines()
        verified_plan = current.plan(paths, games)
        required_games = sorted(row['game'] for row in verified_plan['games'])
    workflow = git(root, 'show', head + ':.github/workflows/build.yml')
    sections = execution_sections(workflow)
    candidates = []
    positions = {sha: index for index, sha in enumerate(git(root, 'rev-list', head).splitlines())}
    for run in runs:
        base = run.get('head_sha', '')
        if run.get('head_branch') != 'main' or run.get('event') != 'push' or run.get('path') != '.github/workflows/build.yml' or run.get('status') != 'completed' or run.get('conclusion') not in ['success', 'cancelled', 'failure', 'timed_out'] or base == head or not re.fullmatch(r'[a-f0-9]{40}', base):
            continue
        if subprocess.run(['git', 'merge-base', '--is-ancestor', base, head], cwd=root, capture_output=True).returncode:
            continue
        paths = git(root, 'diff', '--no-renames', '--name-only', base, head).splitlines()
        delta = current.plan(paths, games)
        public_tests_only = all(path.startswith('web/tests/') and path.endswith('.test.mjs') or current.ci_path(path) or path.endswith('.md') for path in paths)
        if delta['has_shared'] or delta['frontend_checks'] and not public_tests_only:
            continue
        if sections != execution_sections(git(root, 'show', base + ':.github/workflows/build.yml')):
            continue
        jobs = jobs_for(run['id'])
        named = {}
        ambiguous = False
        for job in jobs:
            name = job['name']
            if name in named:
                ambiguous = True
            named[name] = job
        if ambiguous:
            continue
        if named.get('Build application assets', {}).get('conclusion') != 'success':
            continue
        candidates.append({'run': run, 'base': base, 'paths': paths, 'affected': {row['game'] for row in delta['games']}, 'backendAffected': {row['game'] for row in delta['games'] if row['backend']}, 'named': named, 'module': module_at(root, base)})
    candidates.sort(key=lambda row: (positions[row['base']], -row['run']['id']))
    shared_name = 'Shared platform HTTP, persistence and race checks'
    shared_commands = current.go_commands(root, 'shared', race=True)
    shared_results = [row for row in candidates if row['named'].get(shared_name, {}).get('conclusion') in ['success', 'failure', 'timed_out'] and row['module'].go_commands(root, 'shared', race=True) == shared_commands]
    platform = shared_results[0] if shared_results and shared_results[0]['named'][shared_name]['conclusion'] == 'success' else None
    verified_platform = verified_plan is not None and not verified_plan['has_shared'] and not shared_results
    if candidates and (platform or verified_platform):
        reused, pending = [], []
        for game in required_games:
            digest = signature(current, root, game)
            selected = None
            for candidate in candidates:
                job = candidate['named'].get('Game ' + game)
                if game in candidate['affected'] or not job or digest != signature(candidate['module'], root, game):
                    continue
                if job['conclusion'] in ['failure', 'timed_out']:
                    break
                if job['conclusion'] == 'success':
                    selected = {'game': game, 'job': job['id'], 'signatureSHA256': digest, 'sourceRun': candidate['run']['id'], 'sourceSHA': candidate['base']}
                    break
            if selected:
                reused.append(selected)
            else:
                pending.append(game)
        baseline = candidates[0]
        backend_required = {row['game'] for row in verified_plan['games'] if row['backend']} if verified_plan is not None else set(pending)
        backend_passed, backend_reused = set(), []
        for game in pending:
            for candidate in candidates:
                job = candidate['named'].get('Game ' + game)
                if not job or game in candidate['backendAffected'] or signature(current, root, game) != signature(candidate['module'], root, game):
                    continue
                if job['conclusion'] in ['failure', 'timed_out']:
                    proof = backend_for(candidate, game, job) if backend_for else None
                    if proof:
                        backend_passed.add(game)
                        backend_reused.append(dict(proof, game=game, sourceRun=candidate['run']['id'], sourceSHA=candidate['base'], job=job['id']))
                    break
                if job['conclusion'] == 'success':
                    backend_passed.add(game)
                    break
        forced = [game for game in pending if signature(current, root, game) != signature(baseline['module'], root, game) or game in backend_required and game not in backend_passed]
        backend_reused = [row for row in backend_reused if row['game'] not in forced]
        result = {'eligible': True, 'head': head, 'base': baseline['base'], 'sourceRun': baseline['run']['id'], 'changedPaths': baseline['paths'], 'affectedGames': sorted(baseline['affected']), 'reusedGames': reused, 'pendingGames': pending, 'forceBackendGames': forced, 'frontendJob': baseline['named']['Build application assets']['id']}
        if backend_reused:
            result['backendReused'] = backend_reused
        if platform:
            result.update(platformSourceRun=platform['run']['id'], platformSourceSHA=platform['base'], sharedJob=platform['named'][shared_name]['id'])
        else:
            result['platformVerifiedBase'] = verified_base
        if verified_base:
            result.update(verifiedBase=verified_base, requiredGames=required_games)
        return result
    return {'eligible': False, 'head': head, 'base': '', 'reusedGames': [], 'pendingGames': []}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo', required=True)
    parser.add_argument('--head', required=True)
    parser.add_argument('--baseline', default='')
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--github-output', type=Path)
    args = parser.parse_args()
    if not re.fullmatch(r'[a-f0-9]{40}', args.head) or not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', args.repo):
        raise ValueError('Invalid source identity')
    root = Path.cwd().resolve()
    def gh(path):
        return json.loads(subprocess.check_output(['gh', 'api', path], text=True))
    prefix = 'repos/' + args.repo + '/actions/runs'
    runs = gh(prefix + '?branch=main&event=push&per_page=30')['workflow_runs']
    def backend_for(candidate, game, job):
        if game != 'starcraft':
            return None
        def read_log():
            return subprocess.check_output(['gh', 'api', '--allow-escape-sequences', 'repos/' + args.repo + '/actions/jobs/' + str(job['id']) + '/logs'], text=True)
        try:
            return starcraft_backend_proof(root, candidate['paths'], read_log)
        except (subprocess.CalledProcessError, ValueError, KeyError, TypeError):
            return None
    report = recover(root, args.head, runs, lambda run: gh(prefix + '/' + str(run) + '/jobs?per_page=100')['jobs'], args.baseline, backend_for)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + '\n')
    if args.github_output:
        with args.github_output.open('a') as output:
            output.write('sha=' + report['base'] + '\n')
    print(json.dumps({'eligible': report['eligible'], 'base': report['base'], 'reusedGames': len(report['reusedGames']), 'pendingGames': report['pendingGames']}))


if __name__ == '__main__':
    main()
