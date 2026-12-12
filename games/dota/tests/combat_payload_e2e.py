import base64
import gzip
import hashlib
import json
from pathlib import Path
import sys
import zlib

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/combat-payload'
out.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from combat_data import build_data
from pack import collect_inputs


def digest(value):
    return hashlib.sha256(value).hexdigest()


def verify_server(data):
    declarations = (root / 'games/dota/server/rules_data.go').read_text().splitlines()
    constants = dict(line.removeprefix('const ').split(' = ', 1) for line in declarations if line.startswith('const '))
    embedded = zlib.decompress(base64.b64decode(json.loads(constants['initialRuleData']), validate=True))
    assert embedded == data
    assert json.loads(constants['rulesIdentity']).split(':')[-1] == digest(data)


report = {'passed': False, 'cases': []}
try:
    data = (root / '.local/dota/assets/combat.json').read_bytes()
    expected = (json.dumps(json.loads(data), separators=(',', ':'), allow_nan=False) + '\n').encode('utf-8')
    assert data == expected, 'Extracted combat metadata must use the compact encoding shared with server and packer'
    original = build_data()
    old = (json.dumps(original, indent=2) + '\n').encode('utf-8')
    assert json.loads(data) == json.loads(old)
    from combat_data import write_combat
    rebuilt = out / 'rebuilt.json'
    write_combat(rebuilt, original)
    assert rebuilt.read_bytes() == data
    rebuilt.unlink()
    report['cases'].append('independent source rebuild and both extractor entry points preserve every value and byte')
    try:
        write_combat(out / 'invalid.json', {'invalid': float('nan')})
    except ValueError:
        assert not (out / 'invalid.json').exists()
    else:
        raise AssertionError('Non-finite JSON accepted')
    manifest, members, bodies, _ = collect_inputs()
    entry = manifest['assets']['dota-combat.json']
    identity = members[entry['file']]['identity']
    assert identity == (digest(data), len(data)) and bodies[identity]['data'] == data
    report['cases'].append('packed logical combat member has the same content identity')
    if '--server' in sys.argv:
        verify_server(data)
        report['cases'].append('embedded server data and match identity match the client bytes')
    old_gzip = len(gzip.compress(old, compresslevel=9, mtime=0))
    new_gzip = len(gzip.compress(data, compresslevel=9, mtime=0))
    assert len(data) < len(old) and new_gzip < old_gzip
    report.update(passed=True, sha256=digest(data), heroes=len(original['heroes']), previousBytes=len(old), bytes=len(data), previousGzipBytes=old_gzip, gzipBytes=new_gzip)
finally:
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
