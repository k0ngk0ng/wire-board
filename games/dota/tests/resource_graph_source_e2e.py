import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/resource-graph'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Every emitted original MDX direct reference and SND variant plus bounded registered hero roots', 'rosterScopedLoadingEnabled': False, 'models': 0, 'soundEdges': 0}
try:
    from archive import normalize
    from extract import model_dependencies
    manifest = json.loads((root / '.local/dota/assets/manifest.json').read_bytes())
    combat = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
    graph = manifest['resourceGraph']
    assert graph['version'] == 1
    assert list(graph['dependencies']) == sorted(manifest['assets'])
    missing = set()
    for path, entry in manifest['assets'].items():
        expected = set()
        if path.endswith('.mdx'):
            body = (root / '.local/dota/assets' / entry['file']).read_bytes()
            assert hashlib.sha256(body).hexdigest() == entry['sha256']
            expected.update(normalize(value) for value in model_dependencies(body))
            report['models'] += 1
        for event in combat['modelSounds'].values():
            if event['available'] and path in event['models']:
                expected.update(combat['sounds'][event['key']])
                report['soundEdges'] += len(combat['sounds'][event['key']])
        assert graph['dependencies'][path] == sorted(expected), path
        missing.update(value for value in expected if value not in manifest['assets'])
    assert graph['unavailableDependencies'] == sorted(missing)
    assert set(graph['heroRoots']) == set(combat['heroes'])
    for key, hero in combat['heroes'].items():
        roots = graph['heroRoots'][key]
        assert roots == sorted(set(roots)) and hero['model'] in roots and hero['icon'] in roots
        assert all(path in manifest['assets'] for path in roots)
        for ability in hero['abilities']:
            assert combat['abilities'][ability]['icon'] in roots
        for path in combat['heroKits'].get(key, {}).get('resources', []):
            assert path in roots
        for sound, source in combat['source']['sounds'].items():
            if source.get('unit') == hero['id']:
                assert all(path in roots for path in combat['sounds'][sound])
    assert combat['heroes']['dazzle']['model'] not in graph['heroRoots']['sven']
    assert combat['abilities']['A2X6']['projectile']['unit']['model'] in graph['heroRoots']['dazzle']
    report.update(passed=True, heroes=len(graph['heroRoots']), edges=sum(len(value) for value in graph['dependencies'].values()), unavailable=graph['unavailableDependencies'], graphSha256=hashlib.sha256(json.dumps(graph, sort_keys=True).encode()).hexdigest())
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
