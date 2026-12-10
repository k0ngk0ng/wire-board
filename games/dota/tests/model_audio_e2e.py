import hashlib
import io
import json
from pathlib import Path
import sys
import wave

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore, decompress

output = root / '.local/dota/validation/hero-kits/audio'
output.mkdir(parents=True, exist_ok=True)
data = json.loads((root / '.local/dota/validation/hero-kits/candidate/combat.json').read_bytes())
store = AssetStore(root)
report = {'passed': False, 'sounds': [], 'scope': 'All source-declared current hero and map model audio; original MPQ decode and WAV/PCM validation'}
try:
    for path in sorted({path for paths in data['sounds'].values() for path in paths}):
        report['current'] = path
        raw = store.read(path)
        with wave.open(io.BytesIO(raw)) as clip:
            assert clip.getsampwidth() == 2 and clip.getnchannels() in [1, 2]
            frames = clip.getnframes()
            assert frames > 0
            pcm = clip.readframes(frames)
            assert len(pcm) == frames * clip.getnchannels() * clip.getsampwidth()
            assert any(pcm)
            report['sounds'].append({'path': path, 'sha256': hashlib.sha256(raw).hexdigest(), 'bytes': len(raw), 'rate': clip.getframerate(), 'channels': clip.getnchannels(), 'frames': frames, 'pcmSha256': hashlib.sha256(pcm).hexdigest()})
    for payload, size in [(b'', 100), (b'\x40', 100), (b'\x40\x00', 100), (b'\x40\x00\x00\x00', 100), (b'\x40\x00\x00\x00\x00', 1048577)]:
        try:
            decompress(payload, size)
        except ValueError:
            pass
        else:
            raise AssertionError('Invalid direct ADPCM sector accepted')
    report.pop('current', None)
    report.update(passed=True, reaRanges={archive.path.name: archive.evidence for archive in store.archives})
finally:
    (output / 'bodies.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'sounds': len(report['sounds'])}))
