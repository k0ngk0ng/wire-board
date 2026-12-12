from pathlib import Path
import hashlib
import json
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore

home = root / '.local/dota'
destination = home / 'validation/provided-maps'
destination.mkdir(parents=True, exist_ok=True)
source = home / 'provided/DotA v6.83d.w3x'
translation = home / 'provided/DotA v6.83d CN.w3x'
expected = json.loads((root / 'games/dota/research/evidence.json').read_bytes())['map']['sha256']
report = {'passed': False, 'archives': {}}
members = [r'scripts\war3map.j', 'war3map.w3e', 'war3map.wpm', 'war3map.doo', 'war3mapUnits.doo', 'war3map.w3i', r'Units\UnitData.slk', r'Units\AbilityData.slk']
try:
    for path in [source, translation]:
        if path == translation and not path.is_file():
            continue
        archive = Archive(path, root)
        entry = {'sha256': archive.sha256, 'bytes': path.stat().st_size, 'members': {}, 'evidence': archive.evidence}
        report['archives'][path.name] = entry
        for key in members:
            if archive.contains(key):
                data = archive.read(key)
                entry['members'][key] = {'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)}
        assert all(key in entry['members'] for key in members[:4])
    original = report['archives'][source.name]
    assert original['sha256'] == expected
    if translation.name in report['archives']:
        translated = report['archives'][translation.name]
        report['identicalMembers'] = [key for key, value in original['members'].items() if value == translated['members'].get(key)]
    active = AssetStore(root).archives[0]
    report['selected'] = str(active.path.relative_to(root))
    assert active.path == source and active.sha256 == expected
    report['passed'] = True
finally:
    (destination / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(report['selected'], report.get('identicalMembers', []))
