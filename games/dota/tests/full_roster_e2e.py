from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import hashlib
import json
import os
import re
import subprocess

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
directory = Path(__file__).resolve().parent
combat = base / 'assets/combat.json'
manifest = base / 'assets/manifest.json'
out = base / 'validation/full-roster'
out.mkdir(parents=True, exist_ok=True)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def shared_digest():
    source = directory.parent / 'shared'
    files = [(str(path.relative_to(source)), digest(path)) for path in sorted(source.rglob('*.mjs'))]
    return hashlib.sha256(json.dumps(files, separators=(',', ':')).encode()).hexdigest()


def run(entry):
    key, script = entry
    path = directory / (script + '_e2e.mjs')
    args = ['node', str(path)]
    if 'process.argv[2]?pathToFileURL(process.argv[2])' in path.read_text() or key in ['centaur', 'oracle', 'juggernaut']:
        args.append(str(combat))
    folder = out / key
    folder.mkdir(parents=True, exist_ok=True)
    log = folder / 'result.log'
    env = dict(os.environ, TMPDIR=str(folder), PYTHONDONTWRITEBYTECODE='1')
    with log.open('w') as output:
        try:
            exit_code = subprocess.run(args, cwd=root, env=env, stdout=output, stderr=subprocess.STDOUT, timeout=240).returncode
        except subprocess.TimeoutExpired:
            exit_code = 124
    return {'key': key, 'exit': exit_code, 'test': path.name, 'sha256': digest(path), 'log': str(log.relative_to(out)), 'logSha256': digest(log)}


data = json.loads(combat.read_bytes())
assert list(data['heroes'])[:2] == ['sven', 'sniper']
assert len(data['heroes']) == 112
inputs = [('sven_sniper', 'match'), ('combat_extensions', 'combat_extensions')]
for hero in list(data['heroes'])[2:]:
    name = re.sub(r'(?<!^)(?=[A-Z])', '_', hero).lower()
    inputs.append((hero, name + '_match'))
report = {'passed': False, 'heroes': list(data['heroes']), 'combat': digest(combat), 'manifest': digest(manifest), 'shared': shared_digest(), 'cases': []}
with ThreadPoolExecutor(max_workers=2) as pool:
    for item in pool.map(run, inputs):
        report['cases'].append(item)
        (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
        print(item['key'], item['exit'], flush=True)
report['sameData'] = (report['combat'], report['manifest']) == (digest(combat), digest(manifest))
report['sameSource'] = report['shared'] == shared_digest()
report['failed'] = [item['key'] for item in report['cases'] if item['exit']]
report['passed'] = report['sameData'] and report['sameSource'] and not report['failed']
(out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
assert report['passed'], report['failed']
