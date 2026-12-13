from collections import Counter
import gzip
from hashlib import sha256
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import wave

root = Path(__file__).resolve().parents[3]
local = root / '.local/dota'
out = local / 'validation/pack-audio'
out.mkdir(parents=True, exist_ok=True)
tmp = local / 'tmp/pack-audio'
tmp.mkdir(parents=True, exist_ok=True)
source = local / 'assets'
script = root / 'games/dota/build/pack.py'


def digest(data):
    return sha256(data).hexdigest()


def pack(directory, previous=None, enabled=True, tool=script, reject=False):
    args = [sys.executable, '-B', str(tool), '--output', str(directory)]
    if enabled:
        args.append('--lossless-audio')
    if previous:
        args.extend(['--previous', str(previous / 'manifest.json')])
    result = subprocess.run(args, cwd=root, capture_output=True, timeout=300)
    if reject:
        assert result.returncode, result.stdout
        return
    assert not result.returncode, result.stderr
    return json.loads((directory / 'manifest.json').read_bytes())


def pcm(body):
    with wave.open(io.BytesIO(body)) as stream:
        rate, channels, bits, frames = stream.getframerate(), stream.getnchannels(), stream.getsampwidth() * 8, stream.getnframes()
        raw = stream.readframes(frames)
    assert len(raw) * 8 == frames * bits * channels
    return {'rate': rate, 'channels': channels, 'bits': bits, 'frames': frames, 'pcmSHA256': digest(raw)}


def decoded(body):
    assert body[:4] == b'fLaC' and body[4] & 127 == 0 and int.from_bytes(body[5:8], 'big') == 34
    header = int.from_bytes(body[18:26], 'big')
    raw = subprocess.run(['flac', '--silent', '--decode', '--force-raw-format', '--endian=little', '--sign=signed', '--stdout', '-'], input=body, capture_output=True, timeout=10, check=True).stdout
    return {'rate': header >> 44, 'channels': ((header >> 41) & 7) + 1, 'bits': ((header >> 36) & 31) + 1, 'frames': header & ((1 << 36) - 1), 'pcmSHA256': digest(raw)}


def reject_invalid(directory):
    tools = directory / 'games/dota/build'
    tools.mkdir(parents=True)
    for file in script.parent.glob('pack*.py'):
        shutil.copyfile(file, tools / file.name)
    base = directory / '.local/dota'
    assets = base / 'assets'
    assets.mkdir(parents=True)
    for name in ['combat.json', 'scene.json', 'scene.w3x']:
        (assets / name).write_bytes(b'{}')
    name = 'test.wav'
    original = json.loads((source / 'manifest.json').read_bytes())
    row = next(row for k, row in original['assets'].items() if k.endswith('.wav') and row['bytes'] > 100000)
    raw = (source / row['file']).read_bytes()
    def write(body, original_hash=False):
        item = {'file': 'voice.wav', 'sha256': digest(raw if original_hash else body), 'bytes': len(body)}
        (assets / 'voice.wav').write_bytes(body)
        (assets / 'manifest.json').write_text(json.dumps({'version': 1, 'assets': {name: item}, 'groups': {'audio': [name]}}))
    output = base / 'production'
    write(raw)
    pack(output, tool=tools / script.name)
    prior = (output / 'manifest.json').read_bytes()
    checks = []
    for label, body in [('truncated', raw[:50]), ('depth', raw[:34] + bytes(2) + raw[36:]), ('checksum', raw[:-1] + bytes([raw[-1] ^ 1]))]:
        write(body, label == 'checksum')
        pack(output, tool=tools / script.name, reject=True)
        assert (output / 'manifest.json').read_bytes() == prior
        checks.append(label)
    write(raw)
    cached = list((base / 'cache').rglob('*.flac'))
    assert len(cached) == 1
    target = cached[0]
    data = target.read_bytes()
    target.write_bytes(data[:-1])
    pack(output, tool=tools / script.name, reject=True)
    checks.append('corrupt-cache')
    target.unlink()
    (base / 'original.flac').write_bytes(data)
    target.symlink_to(base / 'original.flac')
    pack(output, tool=tools / script.name, reject=True)
    assert (output / 'manifest.json').read_bytes() == prior
    return checks + ['symlink-cache']


def verify(folder):
    old = folder / 'original'
    new = folder / 'compressed'
    before = pack(old, enabled=False)
    after = pack(new, previous=old)
    assert before['assets'].keys() == after['assets'].keys() and before['groups'] == after['groups']
    previous = before['delivery']['packs']
    packs = after['delivery']['packs']
    sounds = set(before['groups']['audio'])
    cases = {}
    types = Counter()
    raw_bytes = {}
    checked = set()
    for key, record in packs.items():
        data = (new / 'objects' / record['file']).read_bytes()
        assert len(data) == record['bytes'] and digest(data) == key
        block = gzip.decompress(data)
        assert len(block) == record['rawBytes']
        raw_bytes[key] = block
    for name, row in before['assets'].items():
        current = after['assets'][name]
        key, offset = after['delivery']['members'][current['file']]
        body = raw_bytes[key][offset:offset + current['bytes']]
        assert digest(body) == current['sha256']
        if name not in sounds:
            assert current == row and key in previous
            continue
        original = (source / row['file']).read_bytes()
        kind = Path(current['file']).suffix
        types[kind] += 1
        if kind == '.flac':
            assert name.endswith('.wav') and current['mime'] == 'audio/flac'
            assert len(gzip.compress(body, mtime=0)) < len(gzip.compress(original, mtime=0))
            if current['sha256'] not in cases:
                cases[current['sha256']] = decoded(body)
            assert cases[current['sha256']] == pcm(original)
        else:
            assert body == original and kind in ['.mp3', '.wav']
        checked.add(current['sha256'])
    assert types['.mp3'] and types['.flac'] and len(checked) > 1400
    before_size = sum(row['bytes'] for row in previous.values())
    after_size = sum(row['bytes'] for row in packs.values())
    assert after_size < before_size and len(packs) < len(previous)
    assert pack(new) == after
    assert json.loads((new / 'plan.json').read_bytes())['summary']['uploadBytes'] == 0
    (out / 'pcm.json').write_text(json.dumps(cases, indent=2) + '\n')
    return {'passed': True, 'paths': len(sounds), 'distinct': len(checked), 'formats': dict(types), 'originalBytes': before_size, 'optimizedBytes': after_size, 'originalPacks': len(previous), 'optimizedPacks': len(packs), 'reusedPacks': len(packs.keys() & previous.keys()), 'repeatUploadBytes': 0, 'rejected': reject_invalid(folder / 'fixture')}


with tempfile.TemporaryDirectory(dir=tmp) as work:
    result = verify(Path(work))
(out / 'result.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(result))
