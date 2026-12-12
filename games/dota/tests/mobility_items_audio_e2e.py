from collections import Counter
import hashlib
import io
import json
from pathlib import Path
import struct
import sys
import wave


ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/mobility-items'
OUT.mkdir(parents=True, exist_ok=True)
import archive


report = {'passed': False, 'cases': [], 'sounds': {}}
masks = Counter()
decode = archive.decompress


def observed(data, size):
    if len(data) != size:
        masks[hex(data[0])] += 1
    return decode(data, size)


try:
    store = archive.AssetStore(ROOT)
    archive.decompress = observed
    sounds = [
        (r'Sound\Interface\Hint.wav', 177048, 2, 44224, {'0x2': 1, '0x81': 43}),
        (r'Abilities\Spells\NightElf\ShadowMeld\ShadowMeld1.wav', 41650, 1, 20758, {'0x2': 1, '0x41': 10}),
    ]
    for path, length, channels, frames, expected in sounds:
        masks.clear()
        body = store.read(path)
        assert dict(masks) == expected
        assert len(body) == length and body[:4] == b'RIFF'
        with wave.open(io.BytesIO(body), 'rb') as sound:
            assert (sound.getnchannels(), sound.getsampwidth(), sound.getframerate(), sound.getnframes()) == (channels, 2, 22050, frames)
            pcm = sound.readframes(frames)
            assert len(pcm) == frames * channels * 2
            samples = list(struct.iter_unpack('<' + 'h' * channels, pcm))
            peaks = [max(abs(sample[channel]) for sample in samples) for channel in range(channels)]
            assert min(peaks) > 100
        digest = hashlib.sha256(body).hexdigest()
        if channels == 1:
            assert digest == 'c1fa9db55a0dff4a3968fcb90abc8be89fbd0e13b603f7ba8122abb000461238'
        report['sounds'][path] = {
            'mpq': store.sources[archive.normalize(path)], 'masks': dict(masks), 'sha256': digest,
            'pcmSha256': hashlib.sha256(pcm).hexdigest(), 'peak': peaks, 'frames': frames, 'bytes': len(body),
        }
        report['cases'].append(path)
    report['codec'] = json.loads((ROOT / '.local/dota/tools/audio-codec/build.json').read_bytes())
    assert {64, 65, 129} <= set(report['codec']['masks'])
    assert decode(b'\x40\x00\x01\x34\x12\x80\x80\x80\x80', 10) == b'\x34\x12' * 5
    report['cases'].append('0x40-standalone-mono')
    for bad, size in [(b'\x81', 4096), (b'\x81\xff\xff\xff', 4096), (b'\x41\x00', 4096), (b'\x81\x00', 1048577), (b'\x81\x00', 0), (b'\x83\x01\x02', 4096)]:
        try:
            decode(bad, size)
        except ValueError:
            continue
        raise AssertionError('Damaged audio accepted')
    report['cases'].append('malformed-bounded-and-unsupported-sector-rejected')
    report['reaRanges'] = {entry.path.name: entry.evidence for entry in store.archives}
    report['passed'] = True
finally:
    archive.decompress = decode
    (OUT / 'audio.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'sounds': report['sounds']}))
