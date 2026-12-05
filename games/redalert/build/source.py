import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import sys
import urllib.request

ROOT = Path(__file__).resolve().parents[3]
LOCAL = ROOT / '.local/redalert'
MANIFEST = ROOT / 'games/redalert/native/source-manifest.json'
DEFAULT_SOURCE = LOCAL / 'reference/vanilla-conquer'
REQUIRED = {'License.txt', 'README.md', 'common/endianness.h', 'common/fixed.h', 'common/random.cpp', 'common/random.h', 'common/remapcontrol.h', 'redalert/defines.h'}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def local_path(value):
    path = Path(value).absolute()
    if '..' in path.parts or not path.is_relative_to(LOCAL) or path == LOCAL:
        raise ValueError('path must be inside .local/redalert with a purpose directory')
    for candidate in [path, *path.parents]:
        if candidate.is_symlink():
            raise ValueError('symlink paths are prohibited')
        if candidate == ROOT:
            break
    return path


def read_manifest(path=MANIFEST):
    value = json.loads(Path(path).read_text())
    if value.get('schema') != 1 or not re.fullmatch(r'[a-f0-9]{40}', value.get('commit', '')) or value.get('repository') != 'https://github.com/TheAssemblyArmada/Vanilla-Conquer':
        raise ValueError('invalid source manifest identity')
    files = value.get('files')
    if not isinstance(files, list) or len(files) != len(REQUIRED):
        raise ValueError('invalid source manifest files')
    seen = set()
    for item in files:
        name = item.get('path', '')
        path = PurePosixPath(name)
        if name in seen or path.is_absolute() or '..' in path.parts or name not in REQUIRED or str(path) != name:
            raise ValueError('invalid source manifest path')
        if not isinstance(item.get('size'), int) or not 0 < item['size'] <= 1048576 or not re.fullmatch(r'[a-f0-9]{64}', item.get('sha256', '')):
            raise ValueError('invalid source manifest file identity')
        seen.add(name)
    if seen != REQUIRED or value.get('additionalTerms') != 'License.txt' or value.get('license') != 'GPL-3.0-or-later':
        raise ValueError('source manifest is incomplete')
    return value


def source_identity(manifest):
    return digest(json.dumps(manifest, sort_keys=True, separators=(',', ':')).encode())


def verify(source, manifest):
    source = local_path(source)
    for item in manifest['files']:
        path = local_path(source / item['path'])
        if not path.is_file() or path.stat().st_size != item['size'] or digest(path.read_bytes()) != item['sha256']:
            raise ValueError('source identity mismatch: ' + item['path'])
    return source_identity(manifest)


def fetch(source, manifest):
    source = local_path(source)
    pending = []
    for item in manifest['files']:
        target = local_path(source / item['path'])
        if target.exists():
            if not target.is_file() or target.stat().st_size != item['size'] or digest(target.read_bytes()) != item['sha256']:
                raise ValueError('existing source identity mismatch: ' + item['path'])
            continue
        url = 'https://raw.githubusercontent.com/TheAssemblyArmada/Vanilla-Conquer/' + manifest['commit'] + '/' + item['path']
        request = urllib.request.Request(url, headers={'User-Agent': 'wire-board-redalert-source'})
        with urllib.request.urlopen(request, timeout=30) as response:
            data = response.read(item['size'] + 1)
        if len(data) != item['size'] or digest(data) != item['sha256']:
            raise ValueError('downloaded source identity mismatch: ' + item['path'])
        pending.append((target, data))
    for target, data in pending:
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open('xb') as handle:
            handle.write(data)
    return verify(source, manifest)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['fetch', 'verify'])
    parser.add_argument('--source', type=Path, default=DEFAULT_SOURCE)
    parser.add_argument('--manifest', type=Path, default=MANIFEST)
    args = parser.parse_args()
    manifest = read_manifest(args.manifest)
    identity = fetch(args.source, manifest) if args.action == 'fetch' else verify(args.source, manifest)
    print(json.dumps({'sourceSHA256': identity, 'sourceCommit': manifest['commit'], 'files': len(manifest['files'])}))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, KeyError, TypeError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
