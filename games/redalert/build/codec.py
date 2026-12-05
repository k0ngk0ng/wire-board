import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

from source import DEFAULT_SOURCE, LOCAL, ROOT, local_path, read_manifest, verify


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, default=DEFAULT_SOURCE)
    parser.add_argument('--out', type=Path, default=LOCAL / 'build/codec')
    args = parser.parse_args()
    output = local_path(args.out)
    source = local_path(args.source)
    verify(source, read_manifest())
    output.mkdir(parents=True, exist_ok=True)
    temporary = output / 'tmp'
    temporary.mkdir(parents=True, exist_ok=True)
    compiler = Path(os.environ.get('REDALERT_WASI_CXX', ''))
    if not compiler.is_file():
        raise ValueError('WASI compiler missing')
    files = [source / 'common/keyframe.cpp', source / 'common/lcw.cpp', source / 'common/xordelta.cpp', ROOT / 'games/redalert/native/codec.cpp']
    exports = ['raImageReset', 'raImageAlloc', 'raImageDecode', 'raImageWidth', 'raImageHeight', 'raImageFrames']
    flags = ['--target=wasm32-wasip1', '-std=c++17', '-O2', '-fno-exceptions', '-fno-rtti', '-fno-builtin', '-ffunction-sections', '-fdata-sections', '-nostdlib', '-Wl,--no-entry', '-Wl,--initial-memory=4194304', '-Wl,--max-memory=67108864', '-Wl,--strip-all', '-I' + str(source), '-I' + str(source / 'common')]
    environment = dict(os.environ)
    environment['TMPDIR'] = str(temporary)
    target = local_path(output / 'codec.wasm')
    subprocess.run([str(compiler), *flags, *map(str, files), *['-Wl,--export=' + name for name in exports], '-o', str(target)], env=environment, check=True)
    data = target.read_bytes()
    identity = {'schema': 1, 'sourceCommit': read_manifest()['commit'], 'files': [{'path': str(path.relative_to(ROOT)), 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()} for path in files], 'exports': exports, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}
    (output / 'codec.json').write_text(json.dumps(identity, indent=2) + '\n')
    print(json.dumps(identity))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
