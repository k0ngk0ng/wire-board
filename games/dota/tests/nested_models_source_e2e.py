import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore, normalize
from combat_data import CombatData
from extract import model_dependencies

out = root / '.local/dota/validation/nested-models'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Original h092 recursive ATCH model dependency resolves its MDL reference to authenticated MDX bytes in the main asset graph', 'nativeRuntimeObserved': False}
try:
    store = AssetStore(root)
    combat = CombatData(store)
    model = combat.unit('h092')['model']
    original = store.read(model)
    raw_child = rb'war3mapImported\BlueMissile.mdl'
    assert original.count(raw_child) == 36
    child = normalize(r'war3mapImported\BlueMissile.mdx')
    assert child in [normalize(path) for path in model_dependencies(original)], 'MDL ATCH reference must resolve to its original MDX dependency'
    manifest = json.loads((root / '.local/dota/assets/manifest.json').read_bytes())
    record = manifest['assets'].get(child)
    assert record, 'Original nested MDX must be present at initial resource admission'
    body = store.read(child)
    assert body[:4] == b'MDLX'
    assert hashlib.sha256(body).hexdigest() == record['sha256']
    assert (root / '.local/dota/assets' / record['file']).read_bytes() == body
    assert child in manifest['resourceGraph']['dependencies'][model]
    birth_dependencies = {r'buildings\nightelf\ancientoflore\ancientoflore.mdx': r'sharedmodels\nebirth.mdx', r'buildings\undead\crypt\crypt.mdx': r'sharedmodels\ubirth.mdx', r'buildings\undead\ziggurat\ziggurat.mdx': r'buildings\undead\ziggurat\ubirth.mdx'}
    for parent, dependency in birth_dependencies.items():
        original_parent = store.read(parent)
        assert dependency in [normalize(value) for value in model_dependencies(original_parent)], 'Uppercase MDL attachment must resolve from its exact original ATCH path: ' + parent
        assert dependency in manifest['assets'], dependency
        exported = manifest['assets'][dependency]
        assert hashlib.sha256(store.read(dependency)).hexdigest() == exported['sha256'], dependency
        assert dependency in manifest['resourceGraph']['dependencies'][parent], parent
    report.update(passed=True, model=model, child=child, attachmentCount=36, sha256=record['sha256'], bytes=record['bytes'], birthDependencies=birth_dependencies)
except Exception as error:
    report['error'] = str(error)
    raise
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
