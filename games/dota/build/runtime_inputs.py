import argparse
import gzip
import io
import json
import re
import sys

from pack import LOCAL, MAX_COMPRESSED_BYTES, ROOT, PackHistory, compress, control_file, encoded_json, immutable_file, read_file, read_json, safe_path, sha

sys.path.insert(0, str(ROOT / 'scripts'))
from resource_store import object_key, resource_suffix, validate_record

PREFIX = 'games/dota/assets/runtime/'
REGISTRY = ROOT / 'assets/resources.json'
PLATFORM = LOCAL / 'platform'
MANIFEST_LIMIT = 16 * 1024 * 1024


def identity(name, body):
    suffix = resource_suffix('dota', name)
    mime = {'.pack.gz': 'application/octet-stream', '.gz': 'application/gzip', '.jpg': 'image/jpeg'}[suffix]
    return validate_record({'key': object_key('dota', body, suffix), 'mime': mime, 'bytes': len(body), 'sha256': sha(body)})


def rules_inputs(history):
    manifest = history.manifest
    if set(history.packs) != {item[0] for item in history.members.values()} or 'runtime' in manifest or 'baseURL' in manifest['delivery']:
        raise ValueError('Expected a complete unpublished DotA package set')
    for key, record in history.packs.items():
        if 'url' in record:
            raise ValueError('Expected immutable pack names only')
        history.load(key)
    version = re.search(rb'^export const ruleVersion = "([^"]+)";', read_file(ROOT / 'games/dota/shared/match.mjs'), re.M)
    pathing = manifest['assets']['dota-pathing.bin']
    combat = manifest['assets']['dota-combat.json']
    expected = ':'.join([version[1].decode(), pathing['sha256'], combat['sha256']])
    if ('const rulesIdentity = "' + expected + '"').encode() not in read_file(ROOT / 'games/dota/server/rules_data.go').splitlines()[:4]:
        raise ValueError('DotA packages differ from the server rules')
    result = {}
    for name, record in [('combat.json', combat), (pathing['file'], pathing)]:
        key, start = history.members[record['file']]
        result[name] = history.load(key)[1][start:start + record['bytes']]
    return result


def stage(registry):
    packages = PLATFORM / 'packages'
    history = PackHistory(packages / 'manifest.json', packages)
    rules_inputs(history)
    bodies = {'manifest.gz': compress(read_file(history.path, MANIFEST_LIMIT)), 'loading-screen.jpg': read_file(LOCAL / 'assets/loading-screen.jpg')}
    bodies.update({row['file']: history.load(key)[0] for key, row in history.packs.items()})
    entries = []
    files = {name: row for name, row in registry['files'].items() if not name.startswith(PREFIX)}
    safe_path(ROOT / PREFIX).mkdir(parents=True, exist_ok=True)
    for name, body in sorted(bodies.items()):
        target = PREFIX + name
        record = identity(name, body)
        if name.endswith('.pack.gz'):
            immutable_file(ROOT / target, body)
        else:
            control_file(ROOT / target, body)
        files[target] = record
        entries.append({'file': name, 'output': target, **record})
    control_file(PLATFORM / 'upload.json', encoded_json({'entries': entries}))
    registry['files'] = files
    control_file(REGISTRY, json.dumps(registry, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode())
    return entries


def restore(registry):
    files = {name: row for name, row in registry['files'].items() if name.startswith(PREFIX)}

    def load(name):
        target = PREFIX + name
        body = read_file(ROOT / target, MAX_COMPRESSED_BYTES)
        if files.get(target) != identity(name, body):
            raise ValueError('Unverified DotA input: ' + name)
        return body

    with gzip.GzipFile(fileobj=io.BytesIO(load('manifest.gz'))) as stream:
        manifest = stream.read(MANIFEST_LIMIT + 1)
    if len(manifest) > MANIFEST_LIMIT:
        raise ValueError('DotA manifest is too large')
    packages = safe_path(PLATFORM / 'registered')
    packages.mkdir(parents=True, exist_ok=True)
    control_file(packages / 'manifest.json', manifest)
    history = PackHistory(packages / 'manifest.json', packages)
    if len(files) != len(history.packs) + 2:
        raise ValueError('Incomplete DotA resource registry')
    for record in history.packs.values():
        immutable_file(packages / 'objects' / record['file'], load(record['file']))
    sources = rules_inputs(history)
    sources['loading-screen.jpg'] = load('loading-screen.jpg')
    sources['manifest.json'] = manifest
    for name, body in sources.items():
        path = safe_path(LOCAL / 'assets' / name)
        if path.exists() and read_file(path) != body:
            raise ValueError('Refusing to overwrite developer input: ' + name)
    for name, body in sources.items():
        immutable_file(LOCAL / 'assets' / name, body)
    return files.values()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['stage', 'restore'])
    args = parser.parse_args()
    registry, _ = read_json(REGISTRY)
    if registry.get('version') != 1 or not isinstance(registry.get('files'), dict):
        raise ValueError('Invalid resource registry')
    records = stage(registry) if args.action == 'stage' else restore(registry)
    print(json.dumps({'passed': True, 'action': args.action, 'objects': len(records), 'bytes': sum(row['bytes'] for row in records)}))


if __name__ == '__main__':
    main()
