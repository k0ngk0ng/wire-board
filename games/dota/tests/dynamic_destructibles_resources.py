import hashlib
import json
from pathlib import Path
import re
import struct
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/dynamic-destructibles/render'
out.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore, normalize
from combat_data import CombatData
from extract import model_dependencies


class LocalArchive(Archive):
    def read_range(self, offset, length):
        prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
        for shared in [root / '.local/dota/cache/mpq', root / '.local/dota/validation/earthshaker/archive-workspace/cache/mpq']:
            cached, metadata = shared / (prefix + '.bin'), shared / (prefix + '.json')
            if cached.is_file() and metadata.is_file():
                data, record = cached.read_bytes(), json.loads(metadata.read_bytes())
                if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256']:
                    self.evidence[prefix] = record['evidence_id']
                    return data
        return super().read_range(offset, length)


class LocalStore(AssetStore):
    def __init__(self):
        self.root = root
        paths = [root / '.local/dota/research/DotA v6.83d.w3x', *(root / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
        self.archives = [LocalArchive(path, out / 'archive-workspace') for path in paths if path.is_file()]
        self.sources = {}


combat = CombatData(LocalStore())
assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
wall_bytes = (root / '.local/dota/validation/earthshaker/data.json').read_bytes()
tree_bytes = (root / '.local/dota/validation/natures-prophet/data.json').read_bytes()
wall = json.loads(wall_bytes)['abilities']['A0SK']['wall']
tree = json.loads(tree_bytes)['abilities']['A21E']['tree']
script = combat.function('EP3')
assert re.search(r'exitwhen i>24', script) and re.search(r'QXI\+i\*60\*Cos', script) and re.search(r'CreateDestructable\(.*?,x,y,GetRandomReal\(0,360\),0.5,GetRandomInt\(0,2\)\),8\)', script)
assert wall['id'] == 'B000' and wall['model'] == r'doodads\barrens\rocks\barrensfissure\barrensfissure0.mdx' and wall['scaleBasisPoints'] == 5000 and wall['durationMs'] == 8000
assert tree['id'] == 'B005' and tree['hpHundredths'] == 5000 and tree['occlusionHeight'] == 230 and tree['replaceableTextures'] == {'31': r'replaceabletextures\lordaerontree\lordaeronsummertree.blp'}
for name in ['OA1', 'O81', 'H43', 'H33', 'RJI', 'AA2', 'A82']:
    combat.function(name)
resources = out / 'resources'
objects = resources / 'objects'
objects.mkdir(parents=True, exist_ok=True)
pending = {wall['model'], tree['model'], *tree['replaceableTextures'].values()}
assets, edges, sequences = {}, [], {}
while pending:
    path = min(pending)
    pending.remove(path)
    content = combat.read(path)
    digest = hashlib.sha256(content).hexdigest()
    file = digest + Path(path).suffix
    (objects / file).write_bytes(content)
    assets[path] = {'file': file, 'sha256': digest, 'bytes': len(content)}
    if path.endswith('.mdx'):
        offset, parsed = 4, {}
        while offset < len(content):
            kind, size = struct.unpack_from('<4sI', content, offset)
            if kind == b'SEQS':
                assert size % 132 == 0
                for cursor in range(offset + 8, offset + 8 + size, 132):
                    name = content[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                    begin, end = struct.unpack_from('<II', content, cursor + 80)
                    parsed[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
            offset += size + 8
        sequences[path] = parsed
    for dependency in sorted({normalize(value) for value in model_dependencies(content)}):
        assert combat.store.contains(dependency)
        edges.append({'source': path, 'target': dependency})
        if dependency not in assets:
            pending.add(dependency)
assert 'stand' in sequences[wall['model']] and 'death' in sequences[tree['model']]
(resources / 'manifest.json').write_text(json.dumps({'assets': assets}, indent=2) + '\n')
(resources / 'definitions.json').write_text(json.dumps({'wall': wall, 'tree': tree, 'sequences': sequences}, indent=2) + '\n')
report = {'passed': True, 'scope': 'Authenticated original B000/B005 model/texture/replaceable closure for independent renderer scene', 'nativeRuntimeObserved': False, 'members': combat.members, 'functions': combat.functions, 'assets': assets, 'edges': edges, 'sequences': sequences, 'preparedData': {'wallSha256': hashlib.sha256(wall_bytes).hexdigest(), 'treeSha256': hashlib.sha256(tree_bytes).hexdigest()}}
(out / 'resources.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': True, 'resources': len(assets), 'edges': len(edges)}))
