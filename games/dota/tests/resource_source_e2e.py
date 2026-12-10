import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore, normalize
from combat_data import CombatData

out = root / '.local/dota/validation/assets'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Original native implicit BLP names, explicit member preservation and missing-resource rejection', 'resources': []}
try:
    reader = CombatData(AssetStore(root))
    for ability in ['A1IQ', 'A0B4']:
        declared = reader.ability_func[ability]['Art']
        assert not Path(declared).suffix and not reader.store.contains(declared)
        assert reader.store.contains(declared + '.blp')
        resolved = reader.resource(declared)
        assert resolved == normalize(declared + '.blp') and resolved in reader.resources
        raw = reader.read(resolved)
        report['resources'].append({'ability': ability, 'declared': declared, 'resolved': resolved, 'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()})
        assert reader.resource(resolved) == resolved
    for value in ['', '_', 'none', '.mdl', '.mdx']:
        assert reader.resource(value) is None
    for value in [r'ReplaceableTextures\CommandButtons\NoOriginalResource', r'ReplaceableTextures\CommandButtons\NoOriginalResource.blp']:
        try:
            reader.resource(value)
        except ValueError:
            pass
        else:
            raise AssertionError('Missing original resource received a substitute')
    report['passed'] = True
finally:
    (out / 'implicit-extensions.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'resources': len(report['resources'])}))
