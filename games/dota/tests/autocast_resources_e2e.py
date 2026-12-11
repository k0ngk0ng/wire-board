import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore, normalize
from extract import string_sections, model_dependencies, model_path

out = root / '.local/dota/validation/autocast/resources-main'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Original CommandButtonAutocast MDX and recursive dependency content in first-load main asset manifest', 'nativeRuntimeObserved': False}
try:
    store = AssetStore(root)
    skins = string_sections(store.read(r'UI\War3skins.txt'))
    path = normalize(model_path(next(row['CommandButtonAutocast'] for row in skins.values() if 'CommandButtonAutocast' in row)))
    scene = json.loads((root / '.local/dota/assets/scene.json').read_bytes())
    manifest = json.loads((root / '.local/dota/assets/manifest.json').read_bytes())
    assert scene['selection'].get('commandButtonAutocast') == path, 'Original autocast model must be declared in HUD selection metadata'
    pending = [path]
    checked = {}
    while pending:
        name = normalize(pending.pop())
        if name in checked:
            continue
        original = store.read(name)
        digest = hashlib.sha256(original).hexdigest()
        record = manifest['assets'].get(name)
        assert record and record['sha256'] == digest, name
        assert name in manifest['groups']['hud'], name
        assert (root / '.local/dota/assets' / record['file']).read_bytes() == original, name
        checked[name] = {'sha256': digest, 'bytes': len(original)}
        pending.extend(model_dependencies(original))
    report.update(passed=True, model=path, assets=checked)
except Exception as error:
    report['error'] = str(error)
    raise
finally:
    (out / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'assets': len(checked)}))
