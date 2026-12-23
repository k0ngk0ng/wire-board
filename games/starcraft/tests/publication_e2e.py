import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import traceback

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/starcraft/validation/publication'
OUT.mkdir(parents=True, exist_ok=True)
TMP = ROOT / '.local/starcraft/tmp'
TMP.mkdir(parents=True, exist_ok=True)
os.environ['CDN_ORIGIN'] = 'https://starcraft-cdn.invalid'
os.environ['PUBLIC_ORIGIN'] = 'https://starcraft.invalid'
sys.path.insert(0, str(ROOT / 'scripts'))
SPEC = importlib.util.spec_from_file_location('starcraft_cdn_delivery', ROOT / 'scripts/cdn_delivery.py')
CDN = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CDN)
BASE = os.environ['CDN_ORIGIN'] + '/bga/'
HOST = json.loads((ROOT / 'games/starcraft/shared/host-data.json').read_text())
CATALOG = json.loads((ROOT / 'games/starcraft/shared/maps.json').read_text())
REPORT = {'passed': False, 'cases': [], 'errors': [], 'networkRequests': 0}


def fixture(directory):
    objects = directory / 'starcraft'
    objects.mkdir()

    def store(body, suffix, mime):
        digest = hashlib.sha256(body).hexdigest()
        name = digest + suffix
        (objects / name).write_bytes(body)
        return {'url': BASE + 'starcraft/' + name, 'bytes': len(body), 'sha256': digest, 'mime': mime}

    bootstrap = store(b'export const ready=true;', '.mjs', 'text/javascript')
    css = store(b'.sc-room{display:block}', '.css', 'text/css')
    terrain = store(b'fixture-native-terrain', '.png', 'image/png')
    cover = store(b'fixture-official-cover', '.png', 'image/png')
    sound = store(b'fLaC-fixture', '.flac', 'audio/flac')
    source_hash = CATALOG['big-game-hunters']['sourceHash']
    map_body = json.dumps({'width': 128, 'height': 128, 'starts': [{'x': index * 256, 'y': 256} for index in range(8)], 'sourceHash': source_hash}).encode()
    map_record = store(map_body, '.json', 'application/json')
    manifest = store(json.dumps({'map': 'big-game-hunters', 'files': []}).encode(), '.json', 'application/json')
    assets = {'manifest.json': manifest, 'map.json': map_record, 'terrain.png': terrain, 'sound.flac': sound, 'cover.png': cover}
    size = sum(row['bytes'] for row in assets.values())
    document = {'version': 1, 'identity': HOST['identity'], 'sourceZip': '1b9f0bf5b719c59ec44563ba0df834bfc7087332315d7a9e67b0731268ae90dc', 'runtime': {'bootstrap': bootstrap, 'css': css}, 'assets': assets, 'assetBytes': size, 'maps': {'big-game-hunters': {'name': 'Big Game Hunters', 'sourceHash': source_hash, 'width': 128, 'height': 128, 'slots': 8, 'assets': {name: assets[name] for name in ['manifest.json', 'map.json', 'terrain.png']}, 'assetBytes': size}}}
    (directory / 'starcraft-delivery.json').write_text(json.dumps(document))
    (directory / 'index.html').write_text('fixture')
    (directory / 'game-load-manifest.json').write_text(json.dumps({'games': {'starcraft': []}}))
    return document


def check(name, mutate=None):
    with tempfile.TemporaryDirectory(prefix='publication-', dir=TMP) as temporary:
        directory = Path(temporary)
        document = fixture(directory)
        if mutate:
            mutate(directory, document)
            if (directory / 'starcraft-delivery.json').is_file():
                (directory / 'starcraft-delivery.json').write_text(json.dumps(document))
            try:
                CDN.starcraft_inventory(directory, BASE)
            except (ValueError, OSError):
                REPORT['cases'].append({'name': name, 'passed': True, 'rejected': True})
                return
            raise AssertionError('Invalid publication was accepted: ' + name)
        rows = CDN.starcraft_inventory(directory, BASE)
        assert len(rows) == 7
        assert all(row['boundURL'] and row['requiresIdentity'] and row['encoding'] == '' for row in rows)
        audio = [row for row in rows if row['mime'] == 'audio/flac']
        assert len(audio) == 1 and audio[0]['requiresRange']
        assert not any(row['path'] == 'starcraft-delivery.json' for row in rows)
        assert CDN.DELIVERY_METADATA['starcraft-delivery.json'] == 'starcraftDeliverySHA256'
        assert 'starcraft-delivery.json' in CDN.SERVER_METADATA
        assert CDN.inventory(directory, BASE) == rows
        REPORT['cases'].append({'name': name, 'passed': True, 'objects': len(rows), 'slots': 8})


def omit_cover(directory, document):
    cover = document['assets'].pop('cover.png')
    (directory / 'starcraft' / (cover['sha256'] + '.png')).unlink()
    document['assetBytes'] -= cover['bytes']
    for selected in document['maps'].values():
        selected['assetBytes'] -= cover['bytes']


try:
    check('fixed-starcraft-addresses-eight-seat-metadata-and-seekable-audio')
    check('missing-official-cover-even-with-consistent-byte-totals', omit_cover)
    check('missing-root-receipt', lambda directory, document: (directory / 'starcraft-delivery.json').unlink())
    check('missing-object-directory', lambda directory, document: (directory / 'starcraft').rename(directory / 'wrong'))
    check('unsupported-version', lambda directory, document: document.update(version=2))
    check('invalid-rules-identity', lambda directory, document: document.update(identity='bad'))
    check('missing-runtime-style', lambda directory, document: document['runtime'].pop('css'))
    check('extra-object', lambda directory, document: (directory / 'starcraft/extra.json').write_text('{}'))
    check('object-symlink', lambda directory, document: (directory / 'starcraft/link.json').symlink_to(directory / 'index.html'))
    check('wrong-object-length', lambda directory, document: document['runtime']['bootstrap'].update(bytes=1))
    check('wrong-object-digest', lambda directory, document: document['runtime']['bootstrap'].update(sha256='d' * 64))
    check('wrong-object-mime', lambda directory, document: document['runtime']['bootstrap'].update(mime='text/html'))
    check('foreign-resource-origin', lambda directory, document: document['runtime']['bootstrap'].update(url='https://other.invalid/a.mjs'))
    check('resource-query-alias', lambda directory, document: document['runtime']['bootstrap'].update(url=document['runtime']['bootstrap']['url'] + '?v=1'))
    check('invalid-map-capacity', lambda directory, document: document['maps']['big-game-hunters'].update(slots=9))
    check('map-capacity-differs-from-native-starts', lambda directory, document: document['maps']['big-game-hunters'].update(slots=4))
    check('map-missing-terrain', lambda directory, document: document['maps']['big-game-hunters']['assets'].pop('terrain.png'))
    check('map-source-identity-differs', lambda directory, document: document['maps']['big-game-hunters'].update(sourceHash='e' * 64))
    REPORT['passed'] = True
except Exception:
    REPORT['errors'].append(traceback.format_exc())
    print(REPORT['errors'][-1], file=sys.stderr)
(OUT / 'result.json').write_text(json.dumps(REPORT, indent=2) + '\n')
print(json.dumps({'passed': REPORT['passed'], 'cases': len(REPORT['cases']), 'networkRequests': 0}))
if not REPORT['passed']:
    raise SystemExit(1)
