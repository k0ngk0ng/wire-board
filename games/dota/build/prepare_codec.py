import hashlib
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parents[3]
TOOLS = ROOT / '.local/dota/tools'
COMMIT = '86f9b99ffe4d3417dad16d00541cf6f2e3d7bf79'
SOURCE_SHA256 = 'aa5c353b752d9e940705787a71f141c8268f7c0a74b38982e09af1377965b5fc'
URL = 'https://codeload.github.com/ladislav-zezula/StormLib/tar.gz/' + COMMIT
BRIDGE = '''#include <cstddef>
#include <vector>
#include "huffman/huff.h"
#include "adpcm/adpcm.h"
static int decode_huffman(void * source, int input_bytes, void * output, int output_bytes, int channels) {
    if (input_bytes < 1 || output_bytes < 1 || output_bytes > 1048576) return 0;
    std::vector<unsigned char> work(static_cast<std::size_t>(output_bytes));
    TInputStream stream(source, static_cast<std::size_t>(input_bytes));
    THuffmannTree tree(false);
    unsigned int size = tree.Decompress(work.data(), static_cast<unsigned int>(output_bytes), &stream);
    if (size < static_cast<unsigned int>(2 + channels * 2) || size > static_cast<unsigned int>(output_bytes) || work[1] >= 32) return 0;
    return DecompressADPCM(output, output_bytes, work.data(), static_cast<int>(size), channels);
}
extern "C" int dota_decode(void * source, int input_bytes, void * output, int output_bytes) {
    return decode_huffman(source, input_bytes, output, output_bytes, 1);
}
extern "C" int dota_decode_stereo(void * source, int input_bytes, void * output, int output_bytes) {
    return decode_huffman(source, input_bytes, output, output_bytes, 2);
}
extern "C" int dota_decode_adpcm(void * source, int input_bytes, void * output, int output_bytes) {
    if (input_bytes < 4 || output_bytes < 1 || output_bytes > 1048576) return 0;
    return DecompressADPCM(output, output_bytes, source, input_bytes, 1);
}
'''


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    TOOLS.mkdir(parents=True, exist_ok=True)
    archive = TOOLS / 'StormLib-9.30.tar.gz'
    if not archive.is_file():
        if '--fetch' not in sys.argv:
            raise ValueError('Missing pinned StormLib source; run prepare_codec.py --fetch')
        data = urllib.request.urlopen(URL, timeout=30).read()
        if sha(data) != SOURCE_SHA256:
            raise ValueError('StormLib source digest mismatch')
        archive.write_bytes(data)
    if sha(archive.read_bytes()) != SOURCE_SHA256:
        raise ValueError('StormLib source digest mismatch')
    source_root = TOOLS / ('StormLib-' + COMMIT)
    names = ['src/huffman/huff.cpp', 'src/huffman/huff.h', 'src/adpcm/adpcm.cpp', 'src/adpcm/adpcm.h', 'LICENSE']
    inputs = {}
    with tarfile.open(archive) as source:
        for name in names:
            member = source.getmember('StormLib-' + COMMIT + '/' + name)
            data = source.extractfile(member).read()
            target = source_root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.is_file() and target.read_bytes() != data:
                raise ValueError('Modified StormLib source input ' + name)
            target.write_bytes(data)
            inputs[name] = sha(data)
    output = TOOLS / 'audio-codec'
    output.mkdir(parents=True, exist_ok=True)
    temporary = output / 'tmp'
    temporary.mkdir(parents=True, exist_ok=True)
    bridge = output / 'codec.cpp'
    if '//' in BRIDGE or '/*' in BRIDGE:
        raise ValueError('Generated codec comments are forbidden')
    identifiers = re.findall(r'(?:int|void\s*\*|unsigned int|TInputStream|THuffmannTree)\s+(\w+)', BRIDGE)
    if not all(re.fullmatch(r'[a-z][a-z0-9_]*', name) for name in identifiers):
        raise ValueError('Generated codec identifier violates snake_case')
    bridge.write_text(BRIDGE)
    suffix = '.dylib' if sys.platform == 'darwin' else '.so'
    library = output / ('libdota_audio' + suffix)
    compiler = os.environ.get('CXX', 'c++')
    flags = ['-dynamiclib'] if sys.platform == 'darwin' else ['-shared', '-fPIC']
    command = [compiler, '-std=c++11', '-O2', '-DNDEBUG', *flags, '-I', str(source_root / 'src'), str(bridge), str(source_root / 'src/huffman/huff.cpp'), str(source_root / 'src/adpcm/adpcm.cpp'), '-o', str(library)]
    environment = {**os.environ, 'TMPDIR': str(temporary), 'CLANG_MODULE_CACHE_PATH': str(temporary / 'clang')}
    subprocess.run(command, check=True, cwd=output, env=environment)
    record = {'version': '9.30', 'commit': COMMIT, 'url': URL, 'sourceSha256': SOURCE_SHA256, 'inputs': inputs, 'bridgeSha256': sha(BRIDGE.encode()), 'sha256': sha(library.read_bytes()), 'file': library.name, 'masks': [64, 65, 129], 'compiler': subprocess.check_output([compiler, '--version'], text=True).splitlines()[0], 'platform': platform.platform(), 'command': command}
    (output / 'build.json').write_text(json.dumps(record, indent=2) + '\n')
    print(json.dumps({'passed': True, 'sourceSha256': SOURCE_SHA256, 'sha256': record['sha256'], 'library': str(library.relative_to(ROOT))}))


if __name__ == '__main__':
    main()
