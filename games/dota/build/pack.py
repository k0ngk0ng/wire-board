import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
import zlib

ROOT = Path(__file__).resolve().parents[3]
LOCAL = ROOT / '.local/dota'
SOURCE = LOCAL / 'assets'
FORMAT = 'dota-gzip-pack-v1'
PLAN_FORMAT = 'dota-gzip-pack-plan-v1'
TARGET_BYTES = 4 * 1024 * 1024
MAX_MEMBER_BYTES = 64 * 1024 * 1024
MAX_TOTAL_BYTES = 1024 * 1024 * 1024
MAX_COMPRESSED_BYTES = MAX_MEMBER_BYTES + 1024 * 1024
PURPOSES = ['metadata', 'audio', 'hud', 'terrain', 'models', 'other']


def sha(data):
    return hashlib.sha256(data).hexdigest()


def safe_path(path):
    path = Path(path)
    if not path.is_absolute():
        path = ROOT / path
    if '..' in path.parts:
        raise ValueError('Parent traversal is forbidden: ' + str(path))
    current = Path(path.anchor)
    for part in path.parts[1:]:
        current /= part
        if current.is_symlink():
            raise ValueError('Symbolic links are forbidden: ' + str(current))
    return path


def read_file(path, limit=MAX_MEMBER_BYTES):
    path = safe_path(path)
    info = path.stat()
    if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
        raise ValueError('Not a bounded regular file: ' + str(path))
    with path.open('rb') as stream:
        data = stream.read(limit + 1)
    if len(data) != info.st_size:
        raise ValueError('File changed while reading: ' + str(path))
    return data


def unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('Duplicate JSON key: ' + key)
        result[key] = value
    return result


def invalid_constant(value):
    raise ValueError('Non-finite JSON number: ' + value)


def read_json(path):
    raw = read_file(path, 16 * 1024 * 1024)
    data = json.loads(raw, object_pairs_hook=unique_pairs, parse_constant=invalid_constant)
    if not isinstance(data, dict):
        raise ValueError('Expected a JSON object: ' + str(path))
    return data, sha(raw)


def number(value, limit=MAX_TOTAL_BYTES):
    if type(value) is not int or value < 0 or value > limit:
        raise ValueError('Invalid bounded integer')
    return value


def digest(value):
    if not isinstance(value, str) or not re.fullmatch(r'[0-9a-f]{64}', value):
        raise ValueError('Invalid SHA-256 identity')
    return value


def filename(value):
    if not isinstance(value, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]*', value):
        raise ValueError('Member file must be a plain basename')
    return value


def logical_name(value):
    if not isinstance(value, str) or not value.isascii() or any(ord(char) < 32 or ord(char) == 127 for char in value) or ':' in value or any(part in ['', '.', '..'] for part in re.split(r'[/\\]', value)):
        raise ValueError('Unsafe logical asset path')
    return value


def asset_record(record):
    if not isinstance(record, dict):
        raise ValueError('Invalid asset record')
    filename(record.get('file'))
    digest(record.get('sha256'))
    number(record.get('bytes'), MAX_MEMBER_BYTES)
    return record


def encoded_json(data):
    return (json.dumps(data, sort_keys=True, indent=2, allow_nan=False) + '\n').encode()


def compress(data):
    output = io.BytesIO()
    with gzip.GzipFile(filename='', mode='wb', fileobj=output, compresslevel=9, mtime=0) as stream:
        stream.write(data)
    return output.getvalue()


def decode_pack(data, record):
    if len(data) != record['bytes'] or sha(data) != record['sha256']:
        raise ValueError('Compressed pack identity mismatch')
    if len(data) < 18 or data[:4] != b'\x1f\x8b\x08\x00' or data[4:8] != bytes(4):
        raise ValueError('Invalid deterministic gzip header')
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(data), mode='rb') as stream:
            raw = stream.read(record['rawBytes'] + 1)
    except (OSError, EOFError, zlib.error) as error:
        raise ValueError('Invalid gzip pack: ' + str(error)) from error
    if len(raw) != record['rawBytes']:
        raise ValueError('Expanded pack length mismatch')
    return raw


def collect_inputs(lossless_audio=False):
    manifest, source_sha = read_json(SOURCE / 'manifest.json')
    if type(manifest.get('version')) is not int or manifest['version'] != 1 or not isinstance(manifest.get('assets'), dict) or 'delivery' in manifest:
        raise ValueError('Expected the unpacked DotA asset manifest')
    groups = manifest.get('groups', {})
    if not isinstance(groups, dict):
        raise ValueError('Invalid asset groups')
    purposes = {}
    for group, names in groups.items():
        if not isinstance(group, str) or not isinstance(names, list):
            raise ValueError('Invalid asset group')
        purpose = group if group in PURPOSES else 'other'
        for name in names:
            logical_name(name)
            if name not in manifest['assets']:
                raise ValueError('Group references an unknown asset')
            previous = purposes.get(name, 'other')
            purposes[name] = min(previous, purpose, key=PURPOSES.index)
    members = {}
    bodies = {}

    def add(name, record, data, purpose):
        logical_name(name)
        asset_record(record)
        if len(data) != record['bytes'] or sha(data) != record['sha256']:
            raise ValueError('Source asset identity mismatch: ' + name)
        file = record['file']
        identity = record['sha256'], record['bytes']
        if file in members and members[file]['identity'] != identity:
            raise ValueError('Member file has conflicting identities')
        members[file] = {'identity': identity}
        if identity not in bodies:
            bodies[identity] = {'data': data, 'purpose': purpose, 'files': []}
        body = bodies[identity]
        body['purpose'] = min(body['purpose'], purpose, key=PURPOSES.index)
        if file not in body['files']:
            body['files'].append(file)

    for name, record in manifest['assets'].items():
        logical_name(name)
        asset_record(record)
        data = read_file(SOURCE / record['file'])
        if lossless_audio and name.lower().endswith('.wav'):
            from pack_audio import lossless_clip
            record, data = lossless_clip(record, data)
            manifest['assets'][name] = record
        add(name, record, data, purposes.get(name, 'other'))
    for name, original in [('dota-scene.json', 'scene.json'), ('dota-combat.json', 'combat.json'), ('dota-scene.w3x', 'scene.w3x')]:
        if name in manifest['assets']:
            raise ValueError('Reserved generated asset name: ' + name)
        data = read_file(SOURCE / original)
        record = {'file': sha(data) + Path(original).suffix, 'sha256': sha(data), 'bytes': len(data), 'source': original}
        manifest['assets'][name] = record
        groups.setdefault('metadata', []).append(name)
        add(name, record, data, 'metadata')
    if sum(identity[1] for identity in bodies) > MAX_TOTAL_BYTES:
        raise ValueError('Unique source bytes exceed the build limit')
    manifest['groups'] = {group: sorted(set(names)) for group, names in groups.items()}
    manifest['summary'] = {**manifest.get('summary', {}), 'assets': len(manifest['assets']), 'bytes': sum(record['bytes'] for record in manifest['assets'].values()), 'uniqueBytes': sum(identity[1] for identity in bodies)}
    return manifest, members, bodies, source_sha


class PackHistory:
    def __init__(self, path, output):
        self.path = safe_path(path)
        self.output = output
        self.manifest, self.sha256 = read_json(self.path)
        delivery = self.manifest.get('delivery', {})
        if not isinstance(delivery, dict) or delivery.get('format') != FORMAT or not isinstance(delivery.get('packs'), dict) or not isinstance(delivery.get('members'), dict) or not isinstance(self.manifest.get('assets'), dict):
            raise ValueError('Unsupported historical pack manifest')
        self.packs = delivery['packs']
        self.members = delivery['members']
        self.files = {}
        self.locations = {}
        self.cache = {}
        self.loaded_raw_bytes = 0
        for ident, record in self.packs.items():
            digest(ident)
            if not isinstance(record, dict) or record.get('sha256') != ident or record.get('file') != ident + '.pack.gz':
                raise ValueError('Invalid historical pack identity')
            number(record.get('bytes'), MAX_COMPRESSED_BYTES)
            number(record.get('rawBytes'), MAX_MEMBER_BYTES)
        for name, record in self.manifest['assets'].items():
            logical_name(name)
            asset_record(record)
            file = record['file']
            if file in self.files and any(record[key] != self.files[file][key] for key in ['sha256', 'bytes']):
                raise ValueError('Historical member identities conflict')
            self.files[file] = record
        if set(self.files) != set(self.members):
            raise ValueError('Historical member coverage mismatch')
        for file, location in sorted(self.members.items()):
            filename(file)
            if not isinstance(location, list) or len(location) != 2:
                raise ValueError('Invalid historical member location')
            ident, offset = location
            digest(ident)
            if ident not in self.packs:
                raise ValueError('Historical member references an unknown pack')
            number(offset, MAX_MEMBER_BYTES)
            record = self.files[file]
            end = offset + record['bytes']
            if end > self.packs[ident]['rawBytes']:
                raise ValueError('Historical member range exceeds the pack')
            identity = record['sha256'], record['bytes']
            if identity in self.locations and self.locations[identity] != location:
                raise ValueError('Historical duplicate bodies have different locations')
            self.locations[identity] = location

    def load(self, ident):
        if ident in self.cache:
            return self.cache[ident]
        record = self.packs[ident]
        if self.loaded_raw_bytes + record['rawBytes'] > MAX_TOTAL_BYTES:
            raise ValueError('Referenced historical packs exceed the build limit')
        destination = safe_path(self.output / 'objects' / record['file'])
        origin = safe_path(self.path.parent / 'objects' / record['file'])
        path = destination if destination.exists() else origin
        data = read_file(path, MAX_COMPRESSED_BYTES)
        raw = decode_pack(data, record)
        for file, location in self.members.items():
            if location[0] == ident:
                asset = self.files[file]
                start = location[1]
                if sha(raw[start:start + asset['bytes']]) != asset['sha256']:
                    raise ValueError('Historical member body mismatch')
        self.cache[ident] = data, raw
        self.loaded_raw_bytes += len(raw)
        return data, raw


def immutable_file(path, data):
    path = safe_path(path)
    if path.exists():
        if read_file(path, MAX_COMPRESSED_BYTES) != data:
            raise ValueError('Existing immutable object differs: ' + str(path))
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix='.pack-', dir=path.parent)
    temporary = Path(temporary)
    try:
        with os.fdopen(descriptor, 'wb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        try:
            os.link(temporary, path)
        except FileExistsError:
            if read_file(path, MAX_COMPRESSED_BYTES) != data:
                raise ValueError('Concurrent immutable object differs: ' + str(path))
    finally:
        temporary.unlink(missing_ok=True)


def control_file(path, data):
    path = safe_path(path)
    if path.exists() and read_file(path, 16 * 1024 * 1024) == data:
        return
    descriptor, temporary = tempfile.mkstemp(prefix='.control-', dir=path.parent)
    temporary = Path(temporary)
    try:
        with os.fdopen(descriptor, 'wb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        safe_path(path)
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def build(output, previous=None, lossless_audio=False):
    output = safe_path(output)
    if not output.is_relative_to(LOCAL) or output == LOCAL or output.is_relative_to(SOURCE) or SOURCE.is_relative_to(output):
        raise ValueError('Output must be an independent directory under .local/dota')
    safe_path(output / 'objects')
    current_path = safe_path(output / 'manifest.json')
    if current_path.exists():
        current, _ = read_json(current_path)
        if not isinstance(current.get('delivery'), dict) or current['delivery'].get('format') != FORMAT:
            raise ValueError('Existing output manifest belongs to another format')
    plan_path = safe_path(output / 'plan.json')
    if plan_path.exists():
        current_plan, _ = read_json(plan_path)
        if current_plan.get('format') != PLAN_FORMAT:
            raise ValueError('Existing output plan belongs to another format')
    if previous is None and current_path.exists():
        previous = current_path
    manifest, members, bodies, source_sha = collect_inputs(lossless_audio)
    history = PackHistory(previous, output) if previous is not None else None
    converted = set()
    if history and lossless_audio:
        for name, old in history.manifest['assets'].items():
            current = manifest['assets'].get(name)
            if current and old['file'].endswith('.wav') and current['file'].endswith('.flac'):
                converted.add(history.members[old['file']][0])
    packs = {}
    objects = {}
    assignments = {}
    reused_bodies = set()
    groups = {}
    purposes = {}
    for identity, body in sorted(bodies.items()):
        if history is not None and identity in history.locations and history.locations[identity][0] not in converted:
            ident, offset = history.locations[identity]
            data, raw = history.load(ident)
            if raw[offset:offset + identity[1]] != body['data']:
                raise ValueError('Historical content identity collision')
            packs[ident] = dict(history.packs[ident])
            objects[ident] = data
            assignments[identity] = [ident, offset]
            reused_bodies.add(identity)
            purposes.setdefault(ident, set()).add(body['purpose'])
        else:
            groups.setdefault(body['purpose'], []).append((identity, body))

    def flush(batch, purpose):
        if not batch:
            return
        raw = b''.join(body['data'] for _, body in batch)
        data = compress(raw)
        ident = sha(data)
        record = {'file': ident + '.pack.gz', 'sha256': ident, 'bytes': len(data), 'rawBytes': len(raw)}
        if history is not None and ident in history.packs:
            if any(record[key] != history.packs[ident][key] for key in record):
                raise ValueError('Historical pack identity collision')
            record = dict(history.packs[ident])
        packs[ident] = record
        objects[ident] = data
        purposes.setdefault(ident, set()).add(purpose)
        offset = 0
        for identity, body in batch:
            assignments[identity] = [ident, offset]
            offset += len(body['data'])

    for purpose in PURPOSES:
        batch = []
        size = 0
        for identity, body in groups.get(purpose, []):
            length = len(body['data'])
            if batch and size + length > TARGET_BYTES:
                flush(batch, purpose)
                batch, size = [], 0
            batch.append((identity, body))
            size += length
            if size >= TARGET_BYTES:
                flush(batch, purpose)
                batch, size = [], 0
        flush(batch, purpose)
    locations = {file: assignments[row['identity']] for file, row in sorted(members.items())}
    manifest['delivery'] = {'format': FORMAT, 'packs': dict(sorted(packs.items())), 'members': locations}
    reuse = []
    upload = []
    copies = []
    for ident, record in sorted(packs.items()):
        destination = safe_path(output / 'objects' / record['file'])
        exists = destination.exists()
        if exists:
            data = read_file(destination, MAX_COMPRESSED_BYTES)
            decode_pack(data, record)
            if data != objects[ident]:
                raise ValueError('Existing immutable object differs')
        row = {**record, 'localPath': 'objects/' + record['file'], 'purposes': sorted(purposes[ident])}
        if history is not None and ident in history.packs:
            reuse.append({**row, 'reason': 'previousManifest'})
            if not exists:
                copies.append(row)
        elif exists:
            reuse.append({**row, 'reason': 'verifiedOutputObject'})
        else:
            upload.append(row)
    manifest_bytes = encoded_json(manifest)
    summary = {'assets': len(manifest['assets']), 'memberFiles': len(members), 'uniqueBodies': len(bodies), 'uniqueRawBytes': sum(identity[1] for identity in bodies), 'packs': len(packs), 'downloadBytes': sum(record['bytes'] for record in packs.values()), 'rawPackBytes': sum(record['rawBytes'] for record in packs.values()), 'newPacks': len(upload), 'reusedPacks': len(reuse), 'uploadBytes': sum(record['bytes'] for record in upload), 'newBodies': len(bodies) - len(reused_bodies), 'reusedBodies': len(reused_bodies), 'localCopies': len(copies)}
    plan = {'format': PLAN_FORMAT, 'manifestSha256': sha(manifest_bytes), 'sourceManifestSha256': source_sha, 'previousManifestSha256': history.sha256 if history is not None else None, 'targetRawBytes': TARGET_BYTES, 'summary': summary, 'reuse': reuse, 'upload': upload, 'localCopies': copies, 'members': {file: {'sha256': row['identity'][0], 'bytes': row['identity'][1], 'pack': locations[file][0], 'offset': locations[file][1], 'source': 'previousBody' if row['identity'] in reused_bodies else 'newBody'} for file, row in sorted(members.items())}}
    output.mkdir(parents=True, exist_ok=True)
    for ident, record in sorted(packs.items()):
        immutable_file(output / 'objects' / record['file'], objects[ident])
    control_file(plan_path, encoded_json(plan))
    control_file(current_path, manifest_bytes)
    return summary


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', required=True)
    parser.add_argument('--previous')
    parser.add_argument('--lossless-audio', action='store_true')
    args = parser.parse_args()
    try:
        summary = build(args.output, args.previous, args.lossless_audio)
    except (ValueError, OSError, TypeError, KeyError) as error:
        print(json.dumps({'passed': False, 'error': str(error)}), file=sys.stderr)
        return 1
    print(json.dumps({'passed': True, **summary}))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
