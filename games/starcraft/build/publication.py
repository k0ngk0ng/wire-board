import hashlib
import json
from pathlib import Path
import re
import base64
import subprocess

ROOT = Path(__file__).resolve().parents[3]
MIME = {'.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.flac': 'audio/flac', '.wav': 'audio/wav'}


def pairs(values):
    result = {}
    for key, value in values:
        if key in result:
            raise ValueError('Duplicate StarCraft metadata key')
        result[key] = value
    return result


def document(path, maximum=16777216):
    if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= maximum:
        raise ValueError('Invalid bounded StarCraft metadata file')
    return json.loads(path.read_bytes(), object_pairs_hook=pairs)


def source_document(name, revision):
    if name not in ['host-data.json', 'maps.json']:
        raise ValueError('Invalid StarCraft source metadata path')
    path = 'games/starcraft/shared/' + name
    if revision is None:
        return document(ROOT / path)
    if not isinstance(revision, str) or not re.fullmatch('[a-f0-9]{40}', revision):
        raise ValueError('Invalid historical StarCraft source commit')
    try:
        body = subprocess.check_output(['git', '-C', str(ROOT), 'show', revision + ':' + path], stderr=subprocess.DEVNULL, timeout=30)
    except subprocess.CalledProcessError:
        try:
            result = subprocess.check_output(['gh', 'api', 'repos/k0ngk0ng/wire-board/contents/' + path + '?ref=' + revision], timeout=30)
        except subprocess.CalledProcessError as error:
            raise ValueError('Historical StarCraft source metadata is unavailable') from error
        value = json.loads(result, object_pairs_hook=pairs)
        if not isinstance(value, dict) or value.get('type') != 'file' or value.get('path') != path or value.get('encoding') != 'base64' or type(value.get('size')) is not int or not 0 < value['size'] <= 1048576 or not isinstance(value.get('content'), str):
            raise ValueError('Invalid historical StarCraft source metadata')
        body = base64.b64decode(value['content'].replace('\n', ''), validate=True)
        if len(body) != value['size']:
            raise ValueError('Historical StarCraft source metadata size differs')
    if not 0 < len(body) <= 1048576:
        raise ValueError('Historical StarCraft source metadata exceeds limit')
    return json.loads(body, object_pairs_hook=pairs)


def starcraft_inventory(directory, origin, *, verified_ancestor=None):
    folder = directory / 'starcraft'
    metadata = directory / 'starcraft-delivery.json'
    if folder.is_symlink() or metadata.is_symlink():
        raise ValueError('Symlink StarCraft delivery root')
    if not folder.exists() and not metadata.exists():
        loading = directory / 'game-load-manifest.json'
        if loading.is_file() and 'starcraft' in document(loading).get('games', {}):
            raise ValueError('Declared StarCraft game lacks delivery metadata')
        return []
    if not folder.is_dir():
        raise ValueError('StarCraft object directory is missing')
    value = document(metadata)
    if verified_ancestor is not None:
        loading = document(directory / 'game-load-manifest.json')
        if not isinstance(verified_ancestor, str) or not re.fullmatch('[a-f0-9]{40}', verified_ancestor) or loading.get('sourceSHA') != verified_ancestor and loading.get('assetBase') != origin.rstrip('/') + '/bga/web/' + verified_ancestor + '/':
            raise ValueError('Historical StarCraft artifact differs from its source commit')
    host = source_document('host-data.json', verified_ancestor)
    catalog = source_document('maps.json', verified_ancestor)
    if not isinstance(value, dict) or set(value) != {'version', 'identity', 'sourceZip', 'runtime', 'assets', 'assetBytes', 'maps'} or type(value['version']) is not int or value['version'] != 1 or value['identity'] != host['identity'] or value['sourceZip'] != '1b9f0bf5b719c59ec44563ba0df834bfc7087332315d7a9e67b0731268ae90dc':
        raise ValueError('Invalid StarCraft source or runtime identity')
    if not isinstance(value['runtime'], dict) or set(value['runtime']) != {'bootstrap', 'css'} or not isinstance(value['assets'], dict) or not value['assets'] or not isinstance(value['maps'], dict) or not value['maps']:
        raise ValueError('Incomplete StarCraft runtime or asset manifest')
    records = {}
    prefix = origin.rstrip('/') + '/bga/starcraft/'

    def reference(entry, required_mime=None):
        if not isinstance(entry, dict) or set(entry) != {'url', 'bytes', 'sha256', 'mime'} or not isinstance(entry['url'], str) or not isinstance(entry['sha256'], str) or not re.fullmatch('[a-f0-9]{64}', entry['sha256']) or type(entry['bytes']) is not int or not 0 < entry['bytes'] <= 67108864:
            raise ValueError('Invalid StarCraft object identity')
        name = entry['url'].removeprefix(prefix)
        suffix = Path(name).suffix
        if suffix not in MIME or name != entry['sha256'] + suffix or entry['url'] != prefix + name or entry['mime'] != MIME[suffix] or required_mime and entry['mime'] != required_mime:
            raise ValueError('Invalid bound StarCraft URL or MIME')
        previous = records.get(name)
        if previous is not None and previous != entry:
            raise ValueError('Conflicting StarCraft object references')
        records[name] = entry
        return name

    def asset_set(entries):
        if not isinstance(entries, dict) or not entries:
            raise ValueError('Empty StarCraft asset set')
        for name, entry in entries.items():
            if not isinstance(name, str) or not re.fullmatch('[a-zA-Z0-9][a-zA-Z0-9._/-]*', name) or any(part in ['.', '..'] for part in name.split('/')):
                raise ValueError('Invalid StarCraft logical asset path')
            reference(entry)

    def size(entries):
        return sum(entry['bytes'] for entry in {entry['url']: entry for entry in entries.values()}.values())

    reference(value['runtime']['bootstrap'], 'text/javascript')
    reference(value['runtime']['css'], 'text/css')
    asset_set(value['assets'])
    if any(name not in value['assets'] for name in ['manifest.json', 'map.json', 'terrain.png', 'cover.png']) or type(value['assetBytes']) is not int or value['assetBytes'] != size(value['assets']):
        raise ValueError('Incomplete StarCraft common assets or byte total')
    for name, selected in value['maps'].items():
        expected = catalog.get(name)
        if expected is None or not isinstance(selected, dict) or set(selected) != {'name', 'sourceHash', 'width', 'height', 'slots', 'assets', 'assetBytes'} or any(type(selected[key]) is not int for key in ['width', 'height', 'slots']) or any(selected[key] != expected[key] for key in ['name', 'sourceHash', 'width', 'height', 'slots']) or not 2 <= selected['slots'] <= 8:
            raise ValueError('StarCraft map identity or native capacity differs')
        if not isinstance(selected['assets'], dict) or set(selected['assets']) != {'manifest.json', 'map.json', 'terrain.png'}:
            raise ValueError('Incomplete StarCraft selected-map assets')
        asset_set(selected['assets'])
        if type(selected['assetBytes']) is not int or selected['assetBytes'] != size({**value['assets'], **selected['assets']}):
            raise ValueError('Invalid StarCraft selected-map byte total')
        map_path = folder / reference(selected['assets']['map.json'], 'application/json')
        body = document(map_path)
        if not isinstance(body, dict) or any(body.get(key) != selected[key] for key in ['width', 'height', 'sourceHash']) or not isinstance(body.get('starts'), list) or len(body['starts']) != selected['slots']:
            raise ValueError('StarCraft map body differs from declared starting positions')
    actual = set()
    for path in folder.iterdir():
        if path.is_symlink() or not path.is_file():
            raise ValueError('StarCraft objects must be flat regular files')
        actual.add(path.name)
    if actual != set(records):
        raise ValueError('StarCraft objects do not exactly match delivery metadata')
    rows = []
    for name, entry in records.items():
        path = folder / name
        if path.stat().st_size != entry['bytes'] or hashlib.sha256(path.read_bytes()).hexdigest() != entry['sha256']:
            raise ValueError('StarCraft object body differs')
        row = {'path': 'starcraft/' + name, **entry, 'encoding': '', 'wireBytes': entry['bytes'], 'requiresIdentity': True, 'boundURL': True}
        if entry['mime'] in ['audio/flac', 'audio/wav']:
            row['requiresRange'] = True
        rows.append(row)
    return rows
