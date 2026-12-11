import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/unit-render/resources'
for directory in [out, out / 'objects', out / 'features', out / 'cache', out / 'tmp', out / 'config']:
    directory.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore, normalize


class SourceArchive(Archive):
    def read_range(self, offset, length):
        if offset < 0 or length < 0 or offset + length > self.path.stat().st_size:
            raise ValueError('Unit rendering source read exceeds MPQ bounds')
        prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
        for directory in [root / '.local/dota/cache/mpq', root / '.local/dota/validation/sand-king/cache/mpq', root / '.local/dota/validation/silencer/cache/mpq', root / '.local/dota/validation/pudge/cache/mpq']:
            body_path, record_path = directory / (prefix + '.bin'), directory / (prefix + '.json')
            if not body_path.is_file() or not record_path.is_file():
                continue
            body = body_path.read_bytes()
            record = json.loads(record_path.read_text())
            if len(body) == length and hashlib.sha256(body).hexdigest() == record['sha256']:
                self.evidence[prefix] = record['evidence_id']
                return body
        raise ValueError('Authenticated original range must be prepared before unit rendering test: ' + prefix)


class SourceStore(AssetStore):
    def __init__(self):
        self.root = root
        source = root / '.local/dota/source'
        paths = [root / '.local/dota/research/DotA v6.83d.w3x', *(source / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
        self.archives = [SourceArchive(path, out / 'cache') for path in paths if path.is_file()]
        self.sources = {}


store = SourceStore()
assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
base = root / '.local/dota/assets'
manifest = json.loads((base / 'manifest.json').read_text())
exported = root / '.local/dota/validation/pudge/model-resources'
export_manifest = json.loads((exported / 'manifest.json').read_text())
export_graph = json.loads((exported.parent / 'resource-graph.json').read_text())
riki_exported = root / '.local/dota/validation/riki/model-resources'
riki_manifest = json.loads((riki_exported / 'manifest.json').read_text())
definitions = {}
for directory, identifiers in [('sand-king', ['e00Q']), ('silencer', ['o019', 'h0CP']), ('pudge', ['h0BB']), ('riki', ['e003'])]:
    prepared = json.loads((root / '.local/dota/validation' / directory / 'data.json').read_text())
    definitions.update({ident: prepared['summonedUnits'][ident] for ident in identifiers})
pending = [definition['model'] for definition in definitions.values() if definition.get('model')]
pending += [r"war3mapimported\razor's_plasma_field_fx.mdx", r'units\nightelf\wisp\wisp.mdx']
features = {}
added = []
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'))
while pending:
    name = normalize(pending.pop()).replace('.mdl', '.mdx')
    if name in features:
        continue
    if name in manifest['assets']:
        entry = manifest['assets'][name]
        body_path = base / entry['file']
        body = body_path.read_bytes()
    else:
        if name in export_manifest['assets']:
            original = export_manifest['assets'][name]
            body = (exported / 'objects' / original['file']).read_bytes()
            assert len(body) == original['bytes'] and hashlib.sha256(body).hexdigest() == original['sha256']
            source = export_graph['resources'][name]['archive']
        elif name in riki_manifest['assets']:
            original = riki_manifest['assets'][name]
            body = (riki_exported / 'objects' / original['file']).read_bytes()
            assert len(body) == original['bytes'] and hashlib.sha256(body).hexdigest() == original['sha256']
            source = original['archive']
        else:
            body = store.read(name)
            source = store.sources[name]
        digest = hashlib.sha256(body).hexdigest()
        entry = {'bytes': len(body), 'sha256': digest, 'file': digest + Path(name).suffix, 'source': source}
        body_path = out / 'objects' / entry['file']
        body_path.write_bytes(body)
        manifest['assets'][name] = entry
        added.append(name)
    assert hashlib.sha256(body).hexdigest() == entry['sha256']
    if not name.endswith('.mdx'):
        features[name] = {'resource': True}
        continue
    run = subprocess.run(['node', 'games/dota/tests/unit_render_model_features.mjs', str(body_path)], cwd=root, env=env, capture_output=True, text=True, check=True)
    feature = json.loads(run.stdout)
    features[name] = feature
    (out / 'features' / (entry['sha256'] + '.json')).write_text(json.dumps(feature, indent=2) + '\n')
    for attachment in feature['attachments']:
        if attachment['path'].strip():
            pending.append(attachment['path'])
    pending.extend(texture['path'] for texture in feature['textures'] if texture['path'].strip())
(out / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
(out / 'units.json').write_text(json.dumps(definitions, indent=2) + '\n')
report = {'passed': True, 'nativeRuntimeObserved': False, 'scope': 'Original model/texture dependency closure and raw unit definitions for generic renderer validation, independent from main assets', 'added': added, 'models': {name: feature for name, feature in features.items() if 'sequences' in feature}, 'sources': {archive.path.name: {'sha256': archive.sha256, 'evidence': archive.evidence} for archive in store.archives}}
(out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': True, 'added': added, 'models': list(report['models'])}))
