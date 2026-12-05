import argparse
import ast
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tokenize

ROOT = Path(__file__).resolve().parents[3]
GAME = ROOT / 'games/redalert'
POLICY = json.loads((GAME / 'build/lint-rules.json').read_text())
OUTPUT = ROOT / POLICY['output']


def names_valid(name, class_name=False):
    if class_name:
        return re.fullmatch(r'[A-Z][A-Za-z0-9]*', name) is not None
    return name == 'setUpClass' or re.fullmatch(r'(?:[a-z_][a-z0-9_]*|[A-Z][A-Z0-9_]*)', name) is not None


def python_issues(source):
    issues = []
    try:
        tree = ast.parse(source)
        if any(token.type == tokenize.COMMENT for token in tokenize.generate_tokens(io.StringIO(source).readline)):
            issues.append('no-comments')
        for node in ast.walk(tree):
            if isinstance(node, (ast.Module, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and ast.get_docstring(node):
                issues.append('no-docstrings')
            if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store) and not names_valid(node.id):
                issues.append('snake-case-binding')
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and not names_valid(node.name, isinstance(node, ast.ClassDef)):
                issues.append('binding-name')
            if isinstance(node, ast.arg) and not names_valid(node.arg):
                issues.append('snake-case-binding')
            if isinstance(node, ast.Constant) and isinstance(node.value, (float, complex)):
                issues.append('integer-business-number')
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in {'eval', 'exec'}:
                issues.append('no-dynamic-evaluation')
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in {'mkdtemp', 'NamedTemporaryFile', 'TemporaryDirectory', 'gettempdir'}:
                issues.append('workspace-output-directory')
            if isinstance(node, (ast.Import, ast.ImportFrom)):
                modules = [entry.name for entry in node.names] if isinstance(node, ast.Import) else [node.module or '']
                if any(value.startswith('games.') and not value.startswith('games.redalert.') for value in modules):
                    issues.append('no-cross-game-import')
    except (SyntaxError, tokenize.TokenError):
        issues.append('syntax')
    return issues


def cpp_issues(source):
    issues = []
    stripped = re.sub(r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'', '""', source)
    if re.search(r'//|/\*', stripped):
        issues.append('no-comments')
    if re.search(r'\b(?:float|double)\b|\b\d+\.\d+', stripped):
        issues.append('integer-business-number')
    for name in re.findall(r'\b(?:int|unsigned\s+int|uint32_t|RandomClass|void)\s+([A-Za-z_][A-Za-z0-9_]*)', stripped):
        if not re.fullmatch(r'[A-Za-z][A-Za-z0-9]*', name) and name not in POLICY['nativeABI']:
            issues.append('camel-case-binding')
    for name in re.findall(r'extern\s+"C"\s+(?:int|unsigned\s+int|void)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(', source):
        if not re.fullmatch(r'ra[A-Z][A-Za-z0-9]*', name) and name not in POLICY['nativeABI']:
            issues.append('native-abi-name')
    return issues


def go_issues(name, source):
    environment = dict(os.environ)
    for variable, directory in {'GOCACHE': 'cache/go-build', 'GOMODCACHE': 'cache/go-mod', 'GOTMPDIR': 'tmp/go', 'TMPDIR': 'tmp'}.items():
        target = ROOT / '.local/redalert' / directory
        target.mkdir(parents=True, exist_ok=True)
        environment[variable] = str(target)
    environment.update({'GOENV': 'off', 'GOTOOLCHAIN': 'local', 'GOTELEMETRY': 'off', 'GOWORK': 'off'})
    host = next((item for item in POLICY.get('hostFiles', []) if item['file'] == name), None)
    result = subprocess.run(['go', 'run', str(GAME / 'build/lint_go.go')], cwd=ROOT, env=environment, input=json.dumps({'file': name, 'source': source, 'host': host is not None, 'package': host['package'] if host else ''}), text=True, capture_output=True, timeout=120)
    try:
        return json.loads(result.stdout)['issues']
    except (ValueError, KeyError):
        return ['go-lint-failed:' + result.stderr[-1000:]]


def json_issues(source):
    def pairs(entries):
        result = {}
        for key, value in entries:
            if key in result or key in {'__proto__', 'constructor', 'prototype'}:
                raise ValueError('duplicate or prototype key')
            if not re.fullmatch(r'[a-z][A-Za-z0-9]*', key):
                raise ValueError('JSON keys must use camelCase')
            result[key] = value
        return result
    try:
        json.loads(source, object_pairs_hook=pairs)
        return []
    except ValueError:
        return ['invalid-json']


def inspect(name, source):
    issues = []
    path = Path(name)
    language = next((key for key, value in POLICY['languages'].items() if path.suffix in value['extensions']), None)
    if language is None:
        return ['unsupported-language']
    rules = POLICY['languages'][language]
    regular = len(path.parts) == 4 and path.parts[2] in rules['directories']
    command = language == 'go' and len(path.parts) == 5 and path.parts[2] == 'cmd' and re.fullmatch(r'[a-z][a-z0-9]*', path.parts[3]) and path.name == 'main.go'
    host = language == 'go' and any(item['file'] == name for item in POLICY.get('hostFiles', []))
    if '..' in path.parts or not (host or name.startswith('games/redalert/') and (regular or command)) or not re.fullmatch(rules['filename'], path.name):
        issues.append('source-location-or-filename')
    if language == 'python':
        issues.extend(python_issues(source))
    elif language == 'cpp':
        issues.extend(cpp_issues(source))
    elif language == 'go':
        issues.extend(go_issues(name, source))
    elif language == 'json':
        issues.extend(json_issues(source))
    elif language == 'javascript':
        result = subprocess.run(['node', str(GAME / 'build/lint_js.mjs')], input=json.dumps({'file': name, 'source': source}), text=True, capture_output=True, timeout=30)
        try:
            issues.extend(json.loads(result.stdout)['issues'])
        except (ValueError, KeyError):
            issues.append('javascript-lint-failed')
    if not name.startswith('games/redalert/tests/'):
        system_prefixes = tuple('/' + value + '/' for value in ['tmp', 'private/tmp']) + ('~' + '/',)
        local_prefix = '.local' + '/'
        for value in re.findall(r'["\']([^"\'\n]*)["\']', source):
            if value.startswith(system_prefixes):
                issues.append('workspace-output-directory')
            if value.startswith(local_prefix) and not value.startswith('.local/redalert/') and value != '.local/redalert':
                issues.append('local-output-directory')
    return sorted(set(issues))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--stdin')
    args = parser.parse_args()
    OUTPUT.mkdir(parents=True, exist_ok=True)
    if args.stdin:
        issues = inspect(args.stdin, sys.stdin.read())
        print(json.dumps({'passed': not issues, 'issues': issues}))
        return 1 if issues else 0
    records = []
    extensions = {suffix for value in POLICY['languages'].values() for suffix in value['extensions']}
    for path in sorted(GAME.rglob('*')):
        if path.is_file() and path.suffix in extensions:
            name = str(path.relative_to(ROOT))
            issues = ['symlink-source'] if path.is_symlink() else inspect(name, path.read_text())
            records.append({'file': name, 'issues': issues})
    for item in POLICY.get('hostFiles', []):
        path = ROOT / item['file']
        issues = ['symlink-source'] if path.is_symlink() else inspect(item['file'], path.read_text())
        records.append({'file': item['file'], 'issues': issues})
    report = {'passed': all(not item['issues'] for item in records), 'scope': POLICY['scope'], 'files': records}
    (OUTPUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    sys.exit(main())
