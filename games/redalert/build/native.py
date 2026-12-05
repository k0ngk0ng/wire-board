import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

from source import DEFAULT_SOURCE, LOCAL, ROOT, local_path, read_manifest, verify

BRIDGE = ROOT / 'games/redalert/native/bridge.cpp'
EXPORTS = ['__wasm_call_ctors', 'raAbiVersion', 'raMaxPlayers', 'raTicksPerSecond', 'raHouseForSeat', 'raReset', 'raSeed', 'raNextRandom', 'raRandomRange']


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, default=DEFAULT_SOURCE)
    parser.add_argument('--out', type=Path, default=LOCAL / 'build/bootstrap')
    args = parser.parse_args()
    output = local_path(args.out)
    source = local_path(args.source)
    manifest = read_manifest()
    source_hash = verify(source, manifest)
    compiler = Path(os.environ.get('REDALERT_WASI_CXX', ''))
    if not compiler.is_file():
        raise ValueError('compiler is missing; set REDALERT_WASI_CXX to a WASI SDK clang++')
    output.mkdir(parents=True, exist_ok=True)
    temporary = local_path(output / 'tmp')
    temporary.mkdir(parents=True, exist_ok=True)
    environment = dict(os.environ)
    environment.update({'TMPDIR': str(temporary), 'TEMP': str(temporary), 'TMP': str(temporary)})
    version = subprocess.check_output([str(compiler), '--version'], env=environment, text=True).splitlines()[0]
    flags = ['-std=c++17', '-O2', '-DENGLISH=1', '-fno-exceptions', '-fno-rtti', '-nostdlib', '-Wl,--no-entry', '-Wl,--stack-first', '-Wl,--initial-memory=131072', '-Wl,--max-memory=131072', '-Wl,--strip-all']
    pending = local_path(output / 'bootstrap.pending.wasm')
    local_path(output / 'bootstrap.wasm')
    local_path(output / 'build.json')
    command = [str(compiler), *flags, '-ffile-prefix-map=' + str(ROOT) + '=.', '-I' + str(source), '-I' + str(source / 'common'), str(BRIDGE), str(source / 'common/random.cpp'), *['-Wl,--export=' + name for name in EXPORTS], '-o', str(pending)]
    try:
        subprocess.run(command, env=environment, check=True)
        program = pending.read_bytes()
        if not program.startswith(b'\x00asm\x01\x00\x00\x00'):
            raise ValueError('compiler did not produce a core Wasm module')
        identity = {'schema': 1, 'abi': 1, 'playable': False, 'capabilities': ['seat-mapping', 'tick-rate', 'original-random'], 'sourceCommit': manifest['commit'], 'sourceSHA256': source_hash, 'compilerVersion': version, 'compilerSHA256': hashlib.sha256(compiler.read_bytes()).hexdigest(), 'flags': flags, 'exports': EXPORTS, 'bridgeSHA256': hashlib.sha256(BRIDGE.read_bytes()).hexdigest(), 'builderSHA256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(), 'sourceToolSHA256': hashlib.sha256((Path(__file__).parent / 'source.py').read_bytes()).hexdigest(), 'wasmSize': len(program), 'wasmSHA256': hashlib.sha256(program).hexdigest()}
        pending.replace(output / 'bootstrap.wasm')
        (output / 'build.json').write_text(json.dumps(identity, indent=2) + '\n')
        print(json.dumps(identity))
    finally:
        pending.unlink(missing_ok=True)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
