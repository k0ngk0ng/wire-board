import hashlib
import io
import json
from pathlib import Path
import sys
import wave

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData, sound_events
from model_sound_data import build_model_sounds

output = root / '.local/dota/validation/hero-kits/audio'
output.mkdir(parents=True, exist_ok=True)
combat = CombatData(AssetStore(root))
data = combat.build()
report = {'passed': False, 'events': {}, 'source': {}, 'scope': 'Original MDX event lookup and extracted native audio bodies; no native playback observation'}
try:
    expected = {'ANFI': data['abilities']['AHtb']['projectile'], 'MFRB': data['abilities']['AHtb']['castEffects'][0]['model'], 'AORE': data['abilities']['A01Y']['effect']['model'], 'AHTC': data['abilities']['A01Y']['deathSlow']['casterEffect']['model'], 'AHEA': data['abilities']['AUav']['buff']['specialModel'], 'DSKE': data['heroes']['skeletonKing']['model']}
    bindings = build_model_sounds(combat)
    for event, model in expected.items():
        assert event in sound_events(combat.read(model)), (model, event)
        record = bindings['events'][event]
        assert record['key'] == 'model:' + event
        assert model in record['models']
        assert record['lookup']['AnimSoundEvent'] == event
        assert record['lookup']['SoundLabel'] == record['definition']['SoundName']
        paths = bindings['sounds'].get(record['key'], [])
        assert paths or record['missingFiles']
        for path in record['missingFiles']:
            assert not combat.store.contains(path)
        assert record['available'] == bool(paths)
        sounds = []
        for path in paths:
            assert path in combat.resources
            raw = combat.read(path)
            with wave.open(io.BytesIO(raw)) as clip:
                pcm = clip.readframes(clip.getnframes())
                assert any(pcm)
                sounds.append({'path': path, 'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest(), 'rate': clip.getframerate(), 'frames': clip.getnframes(), 'pcmSha256': hashlib.sha256(pcm).hexdigest()})
        report['events'][event] = {**record, 'sounds': sounds}
    report.update(passed=True, source=combat.members, totalOriginalEventSounds=len(bindings['events']))
finally:
    (output / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'events': list(report['events'])}))
