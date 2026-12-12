import hashlib
import json
from pathlib import Path
import sys
import struct

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/chen'
out.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}


def archive_store():
    from archive import Archive, AssetStore
    private_cache = out / '.local/dota/cache/mpq'
    private_cache.mkdir(parents=True, exist_ok=True)
    cache = root / '.local/dota/cache/mpq'

    class Reader(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            data, proof = cache / (prefix + '.bin'), cache / (prefix + '.json')
            if data.is_file() and proof.is_file():
                body, identity = data.read_bytes(), json.loads(proof.read_bytes())
                if len(body) == length and hashlib.sha256(body).hexdigest() == identity['sha256']:
                    self.evidence[prefix] = identity['evidence_id']
                    return body
            return super().read_range(offset, length)

    supplied = root / '.local/dota/provided/DotA v6.83d.w3x'
    if not supplied.is_file():
        supplied = root / '.local/dota/research/DotA v6.83d.w3x'
    source = root / '.local/dota/source'
    store = AssetStore.__new__(AssetStore)
    store.archives = [Reader(path, out) for path in [supplied, *(source / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])] if path.is_file()]
    store.sources = {}
    store.root = root
    assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    return store

def invalid(body, reason):
    try:
        native_death_sequences(body)
    except ValueError as error:
        assert str(error) == reason
        report['cases'].append(reason)
        return
    raise AssertionError('Malformed MDX sequence accepted')


try:
    from native_death_data import native_death_sequences
    from combat_data import CombatData
    combat = CombatData(archive_store())
    path = r'units\orc\herofarseer\herofarseer.mdx'
    body = combat.read(path)
    assert hashlib.sha256(body).hexdigest() == '0bf7835ff83342689702f71ec35dfb6fa0fcb4e71f4215bfae11d0b8b4120097'
    start = body.index(b'SEQS') + 8
    assert body[start:start + 8] == b'nothing\0'
    assert struct.unpack_from('<II', body, start + 80) == (4294967129, 0)
    assert native_death_sequences(None) == []
    invalid(b'xxxx', 'Original death model header is invalid')
    invalid(b'MDLXabc', 'Original death model chunk header is truncated')
    invalid(body[:start + 20], 'Original death model chunk is truncated')
    invalid(b'MDLXSEQS\x01\x00\x00\x00\x00', 'Original death sequence record is malformed')
    for name in [b'Death', b'Decay Flesh', b'Decay Bone', b'Dissipate']:
        broken = bytearray(body)
        broken[start:start + 80] = name.ljust(80, b'\0')
        invalid(broken, 'Original death sequence interval is reversed')
    current = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
    comparisons = []
    for key, hero in current['heroes'].items():
        if hero['model'] == path:
            continue
        actual = native_death_sequences(combat.read(hero['model']))
        assert actual == hero['deathVisual']['animations'], key
        comparisons.append(key)
    assert len(comparisons) >= 51
    report.update(unchanged=comparisons, originalSha256=hashlib.sha256(body).hexdigest())
    sequences = native_death_sequences(body)
    assert [(row['index'], row['name'], row['beginMs'], row['endMs']) for row in sequences] == [(7, 'Death', 34933, 36800), (8, 'Dissipate', 37333, 39333)]
    assert combat.unit('H00A')['deathVisual']['animations'] == sequences
    report.update(passed=True, sequences=sequences)
finally:
    (out / 'death.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'unchanged': len(report['unchanged']), 'invalid': len(report['cases'])}))
