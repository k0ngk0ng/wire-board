import argparse
import hashlib
import json
from pathlib import Path
import shutil
import sys
import zipfile

from source import ROOT, local_path, read_manifest

MAP_SHA256 = 'c525c4e0adf0ef8b0370743f0a545ef72af599562308a345aa937ad02022603f'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def verified_file(path, expected=None):
    data = path.read_bytes()
    if expected is not None and sha(data) != expected:
        raise ValueError('delivery input identity mismatch: ' + path.name)
    return data


def verify_rules(path):
    metadata = json.loads((path.parent / 'manifest.json').read_text())
    if metadata['pixelBytes'] != 0 or metadata['audioBytes'] != 0 or any(item['mode'] not in {'transparent-shape', 'terrain-control', 'font-metrics', 'rule-text', 'palette'} for item in metadata['resources']):
        raise ValueError('server rules metadata contains unsupported payloads')
    with zipfile.ZipFile(path) as archive:
        if sorted(archive.namelist()) != ['EIGHT.MPR', 'LOCAL.MIX']:
            raise ValueError('server rules archive contains unexpected entries')
        mix = archive.read('LOCAL.MIX')
        if sha(mix) != metadata['sha256'] or sha(archive.read('EIGHT.MPR')) != MAP_SHA256:
            raise ValueError('server rules archive identity changed')
        digest = hashlib.sha256()
        for name in sorted(archive.namelist()):
            digest.update(name.encode() + b'\0')
            digest.update(hashlib.sha256(archive.read(name)).digest())
        return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser()
    for role in ['core', 'rules', 'art', 'codec', 'cover', 'audio']:
        parser.add_argument('--' + role, type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--install', action='store_true')
    args = parser.parse_args()
    output = local_path(args.out)
    output.mkdir(parents=True, exist_ok=True)
    core_build = json.loads((args.core.parent / 'world-build.json').read_text())
    source = read_manifest()
    if core_build['sourceCommit'] != source['commit'] or len(core_build['translationUnits']) < 200:
        raise ValueError('delivery requires complete pinned original rules')
    core = verified_file(args.core, core_build['wasmSHA256'])
    if core[:8] != b'\0asm\x01\0\0\0':
        raise ValueError('invalid native Wasm core')
    art_manifest = json.loads((args.art.parent / 'art.json').read_text())
    art = verified_file(args.art, art_manifest['sha256'])
    resource_id = verify_rules(args.rules)
    codec = verified_file(args.codec)
    if codec[:8] != b'\0asm\x01\0\0\0':
        raise ValueError('invalid image Wasm decoder')
    cover = verified_file(args.cover)
    if cover[:4] != b'RIFF' or cover[8:12] != b'WEBP':
        raise ValueError('cover must be the approved runtime WebP')
    audio_metadata = json.loads((args.audio.parent / 'audio.json').read_text())
    audio = verified_file(args.audio, audio_metadata['sha256'])
    if not audio_metadata['clips'] or not all(item['lossless'] for item in audio_metadata['clips']):
        raise ValueError('audio lossless verification is missing')
    payloads = {'audio': ('audio.zip', 'application/zip', audio), 'core': ('core.wasm', 'application/wasm', core), 'rules': ('rules.zip', 'application/zip', args.rules.read_bytes()), 'art': ('art.zip', 'application/zip', art), 'codec': ('codec.wasm', 'application/wasm', codec), 'cover': ('cover.webp', 'image/webp', cover)}
    manifest = {'schema': 1, 'sourceCommit': source['commit'], 'resourceID': resource_id, 'files': {}}
    for role, (name, mime, data) in payloads.items():
        identity = sha(data)
        logical = 'redalert/' + identity + '/' + name
        destination = output / 'public' / logical
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(data)
        manifest['files'][role] = {'file': logical, 'bytes': len(data), 'sha256': identity, 'mime': mime}
    server = output / 'server'
    server.mkdir(parents=True, exist_ok=True)
    (server / 'core.wasm').write_bytes(core)
    (server / 'rules.zip').write_bytes(payloads['rules'][2])
    identity = {'schema': 1, 'sourceCommit': source['commit'], 'resourceID': resource_id, 'core': {key: value for key, value in manifest['files']['core'].items() if key != 'file'}, 'rules': {key: value for key, value in manifest['files']['rules'].items() if key != 'file'}}
    (server / 'identity.json').write_text(json.dumps(identity, indent=2) + '\n')
    (output / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    if args.install:
        game = ROOT / 'games/redalert'
        public = game / 'assets/public'
        for path in [game, game / 'assets', public, game / 'build']:
            if path.is_symlink():
                raise ValueError('installed delivery cannot traverse symlinks')
        public.mkdir(parents=True, exist_ok=True)
        shutil.copytree(output / 'public', public, dirs_exist_ok=True)
        (game / 'build/runtime-manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    print(json.dumps({'passed': True, 'objects': len(payloads), 'bytes': sum(len(item[2]) for item in payloads.values()), 'resourceID': resource_id}))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, zipfile.BadZipFile) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
