import hashlib
import io
import json
from pathlib import Path
import sys
import wave

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore, decompress, normalize

store = AssetStore(root)
paths = [
    r'Units\Undead\Tichondrius\TichondriusWhat1.wav',
    r'Units\Undead\Tichondrius\TichondriusYes1.wav',
    r'Units\Human\Rifleman\RiflemanWhat1.wav',
    r'Units\Human\Rifleman\RiflemanYes1.wav',
    r'Units\Human\Rifleman\RiflemanAttack1.wav',
    r'Abilities\Spells\Human\StormBolt\ThunderBoltMissileDeath.wav',
    r'Abilities\Spells\Human\StormBolt\StormBoltLaunch.wav',
]
records = []
for path in paths:
    raw = store.read(path)
    with wave.open(io.BytesIO(raw), 'rb') as sound:
        assert sound.getnchannels() == 1
        assert sound.getsampwidth() == 2
        rate = sound.getframerate()
        frames = sound.getnframes()
        assert 8000 <= rate <= 48000
        assert rate // 20 < frames < rate * 8
        pcm = sound.readframes(frames)
        assert any(pcm)
        records.append({'path': normalize(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'bytes': len(raw), 'rate': rate, 'frames': frames, 'pcmSha256': hashlib.sha256(pcm).hexdigest(), 'archive': store.sources[normalize(path)]})
for damaged in [b'\x41', b'\x41\x00', b'\x41\xff\xff\xff']:
    try:
        decompress(damaged, 4096)
    except ValueError:
        pass
    else:
        raise AssertionError('Damaged MPQ audio accepted')
result = {'passed': True, 'sounds': records, 'codec': json.loads((root / '.local/dota/tools/audio-codec/build.json').read_bytes()), 'reaRanges': {archive.path.name: archive.evidence for archive in store.archives}}
out = root / '.local/dota/validation/combat'
out.mkdir(parents=True, exist_ok=True)
(out / 'audio-result.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps({'passed': True, 'sounds': len(records), 'bytes': sum(row['bytes'] for row in records)}))
