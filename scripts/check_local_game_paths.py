import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
POLICIES = [
    json.loads(path.read_text())
    for path in sorted(ROOT.glob('games/*/build/local-paths-lint.json'))
]
LANGUAGES = {name for policy in POLICIES for name in policy['languages']}
LOCAL_PATH = re.compile(r'\.local/([A-Za-z0-9_.-]+)(?:/([A-Za-z0-9_.-]+))?')
JOINED_PATH = re.compile(r'''["']\.local["']\s*,\s*["']([A-Za-z0-9_.-]+)["'](?:\s*,\s*["']([A-Za-z0-9_.-]+)["'])?''')


def policy_for(game):
    for policy in POLICIES:
        if game == policy['game'] or game in policy['aliases'] or game.startswith(policy['game'] + '-'):
            return policy


def inspect_source(name, source):
    source = JOINED_PATH.sub(lambda match: '.local/' + match[1] + ('/' + match[2] if match[2] else ''), source)
    issues = []
    for match in LOCAL_PATH.finditer(source):
        game, directory = match.groups()
        policy = policy_for(game)
        if policy and (game != policy['game'] or ('directories' in policy and directory and directory not in policy['directories'])):
            line = source.count('\n', 0, match.start()) + 1
            issues.append(f'{name}:{line}: game local files must use .local/{policy["game"]}/ followed by a purpose directory: {match.group()}')
    return issues


def check_workspace(root):
    extensions = {suffix for policy in POLICIES for values in policy['languages'].values() for suffix in values}
    names = subprocess.check_output(['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], cwd=root).decode().split('\0')
    issues = []
    checked = 0
    for name in sorted(set(names)):
        path = root / name
        if path.suffix not in extensions or not path.is_file() or path.is_symlink():
            continue
        checked += 1
        issues.extend(inspect_source(name, path.read_text()))
    local = root / '.local'
    if local.is_dir():
        for path in local.iterdir():
            policy = policy_for(path.name)
            if policy and path.name != policy['game']:
                issues.append(f'{path.relative_to(root)}: obsolete game local directory')
            elif policy and 'directories' in policy and path.is_dir():
                for child in path.iterdir():
                    if child.name not in policy['directories']:
                        issues.append(f'{child.relative_to(root)}: expected a purpose directory')
    return {'passed': not issues, 'scope': [p['game'] for p in POLICIES], 'languages': sorted(LANGUAGES), 'files': checked, 'issues': issues}


def main():
    args = sys.argv[1:]
    if args:
        if len(args) != 2 or args[0] != '--stdin' or args[1] not in LANGUAGES:
            return 2
        issues = inspect_source('<stdin>', sys.stdin.read())
        result = {'passed': not issues, 'issues': issues}
    else:
        result = check_workspace(ROOT)
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
