from hashlib import md5
import io
from pathlib import Path
import subprocess
import tempfile
import wave

from pack import LOCAL, compress, encoded_json, immutable_file, read_file, read_json, safe_path, sha


def read_samples(data):
    try:
        with wave.open(io.BytesIO(data)) as stream:
            channels = stream.getnchannels()
            rate = stream.getframerate()
            frames = stream.getnframes()
            if channels not in [1, 2] or rate not in [22050, 44100] or stream.getsampwidth() != 2 or stream.getcomptype() != 'NONE':
                raise ValueError('Expected original 16-bit PCM')
            samples = stream.readframes(frames)
    except (wave.Error, EOFError) as error:
        raise ValueError('Invalid DotA WAV header') from error
    if not frames or len(samples) != frames * channels * 2 or int.from_bytes(data[4:8], 'little') + 8 > len(data):
        raise ValueError('Truncated DotA WAV samples')
    return samples, channels, rate, frames


def encode(data, samples, channels, rate):
    temp = safe_path(LOCAL / 'tmp/pack-audio')
    temp.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=temp) as work:
        target = Path(work) / 'clip.flac'
        command = ['flac', '--silent', '-8', '--verify', '--no-padding', '--no-seektable', '--force-raw-format', '--endian=little', '--sign=signed', '--bps=16', '--channels=' + str(channels), '--sample-rate=' + str(rate), '--input-size=' + str(len(samples)), '--output-name=' + str(target), '-']
        result = subprocess.run(command, input=samples, capture_output=True, timeout=20)
        if result.returncode:
            raise ValueError('Lossless encoding failed: ' + result.stderr.decode(errors='replace')[:240])
        body = read_file(target)
    return body, len(compress(body)) < len(compress(data))


def lossless_clip(record, data):
    if len(data) != record['bytes'] or sha(data) != record['sha256']:
        raise ValueError('Original WAV identity mismatch')
    samples, channels, rate, frames = read_samples(data)
    cache = safe_path(LOCAL / 'cache/pack-audio-v1')
    clip = safe_path(cache / (record['sha256'] + '.flac'))
    receipt = safe_path(clip.with_suffix('.json'))
    saved = None
    if receipt.exists():
        saved, _ = read_json(receipt)
        body = read_file(clip)
        use = saved['use']
        if type(use) is not bool:
            raise ValueError('Invalid audio cache decision')
    else:
        body, use = encode(data, samples, channels, rate)
    header = (rate << 44) | ((channels - 1) << 41) | (15 << 36) | frames
    if body[:4] != b'fLaC' or body[4:8] != bytes([0, 0, 0, 34]) or int.from_bytes(body[18:26], 'big') != header or body[26:42] != md5(samples, usedforsecurity=False).digest():
        raise ValueError('FLAC sample identity mismatch')
    encoded = sha(body)
    evidence = {'source': record['sha256'], 'sha256': encoded, 'bytes': len(body), 'use': use, 'pcmSHA256': sha(samples), 'channels': channels, 'rate': rate, 'bits': 16, 'frames': frames}
    if saved is not None:
        if saved != evidence:
            raise ValueError('Corrupt lossless audio cache')
    else:
        immutable_file(clip, body)
        immutable_file(receipt, encoded_json(evidence))
    if not use:
        return record, data
    return {**record, 'file': encoded + '.flac', 'sha256': encoded, 'bytes': len(body), 'mime': 'audio/flac'}, body
