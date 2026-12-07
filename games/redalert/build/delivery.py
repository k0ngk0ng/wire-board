import argparse
import hashlib
import json
from pathlib import Path
import shutil
import sys
import zipfile

from source import ROOT, local_path, read_manifest

MAP_HASHES = {
    'EIGHT.MPR': 'c525c4e0adf0ef8b0370743f0a545ef72af599562308a345aa937ad02022603f',
    'PATHBYND.MPR': '445cdd1d3b0eb252961bf9e525467600e2ac13778cf35b3992bcd1cc586b2ca6',
    'CENTRAL.MPR': 'bed4dc608c84406ee9b036acdab697a485e86a942509030d700d2567b58b81b6',
    'OREGARDN.MPR': '7cdc0f1b11311a54ef2dcb697d0a2588d38a4e1ca664d34c72fe8308654e7cf6',
    'NEARFAR.MPR': '23004082ab8df12a832614fb16df14d82e8076a1340e36263bfdd268c275693e',
    'OPENWAR.MPR': '9e84d91a90584fd4284a3c0142fe3c7d4f246aeb5c1f104fc67164d9afc38708',
    'DESOLATE.MPR': 'ced70089acbea3aacff6a94d16bb906b240f3426e793ef4a58c48e32d2548f41',
    'NORTHNW.MPR': 'ee31a6ac2ea9477622831e8f49331591c81a51e78c125ca075c9c0dedee06751',
    'SUPORE.MPR': '59b23d49bd05c75ed36801b4dafcf625f1479264ecbc5b7412b86c51974ac952',
    'ARENAVAL.MPR': '49198552e0c0ad88556db5e4cf0eb6e3e70a1a1dec25b285151692d764c9bce0',
    'BRIDGEHD.MPR': '468f77b576514b5e0351a9daa5064d9783995f6484c4a869600beda2c50b3aca',
    'COMBATZN.MPR': '6adea770c913812ffd1aeec25712ca89f1a7de20e44f9be6be48dc426452c370',
    'THEBERG.MPR': 'df6ef7295431fa2540922d4476311553f50eef46b23bd641652d69a276f8d223',
    'WATCHSTP.MPR': 'ba6ca0bcacc6b5bee028441c1cff5c61721774ad8fd0a3f94afff7447ef55a68',
}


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
        expected_entries = sorted(['LOCAL.MIX', *MAP_HASHES.keys()])
        if sorted(archive.namelist()) != expected_entries:
            raise ValueError('server rules archive contains unexpected entries')
        mix = archive.read('LOCAL.MIX')
        if sha(mix) != metadata['sha256']:
            raise ValueError('server rules archive identity changed')
        for name, expected_hash in MAP_HASHES.items():
            if sha(archive.read(name)) != expected_hash:
                raise ValueError('server rules map identity changed: ' + name)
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
