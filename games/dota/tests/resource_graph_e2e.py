import hashlib
import json
import os
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/resource-graph'
out.mkdir(parents=True, exist_ok=True)
temporary = root / '.local/dota/tmp'
temporary.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(temporary))
report = {'passed': False, 'scope': 'Two complete original extractions and real deterministic pack build preserve dependency graph', 'rosterScopedLoadingEnabled': False}


def run(name, arguments):
    with (out / (name + '.log')).open('w') as stream:
        subprocess.run(arguments, cwd=root, env=env, stdout=stream, stderr=subprocess.STDOUT, check=True)


try:
    identities = []
    for attempt in range(2):
        run('extract-' + str(attempt), ['python3', '-B', 'games/dota/build/extract.py'])
        run('source-' + str(attempt), ['python3', '-B', 'games/dota/tests/resource_graph_source_e2e.py'])
        manifest = (root / '.local/dota/assets/manifest.json').read_bytes()
        combat = (root / '.local/dota/assets/combat.json').read_bytes()
        (out / ('manifest-' + str(attempt) + '.json')).write_bytes(manifest)
        (out / ('combat-' + str(attempt) + '.json')).write_bytes(combat)
        identities.append({'manifestSha256': hashlib.sha256(manifest).hexdigest(), 'combatSha256': hashlib.sha256(combat).hexdigest()})
    report['identities'] = identities
    assert identities[0] == identities[1]
    run('pack', ['python3', '-B', 'games/dota/build/pack.py', '--output', str(out / 'packed')])
    packed = json.loads((out / 'packed/manifest.json').read_bytes())
    original = json.loads(manifest)
    assert packed['resourceGraph'] == original['resourceGraph']
    assert all(packed['assets'][path] == entry for path, entry in original['assets'].items())
    assert all(path in packed['assets'] for path in ['dota-scene.json', 'dota-combat.json', 'dota-scene.w3x'])
    report.update(passed=True, identities=identities, graph=json.loads((out / 'source.json').read_bytes()), packs=len(packed['delivery']['packs']), packedManifestSha256=hashlib.sha256((out / 'packed/manifest.json').read_bytes()).hexdigest())
finally:
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
