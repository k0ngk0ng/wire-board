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
from extract import slk
from model_sound_data import build_model_sounds

output = root / '.local/dota/validation/hero-kits/audio'
output.mkdir(parents=True, exist_ok=True)
combat = CombatData(AssetStore(root))
data = combat.build()
report = {'passed': False, 'events': {}, 'source': {}, 'scope': 'Original MDX event lookup and extracted native audio bodies; no native playback observation'}
try:
    acknowledgements = slk(combat.read(r'UI\SoundInfo\UnitAckSounds.slk'))
    report['acknowledgements'] = {}
    for key, hero in data['heroes'].items():
        unit_sound = combat.tables['UnitUI'][hero['id']]['unitSound']
        for event, suffix in [('Select', 'What'), ('Move', 'Yes')]:
            row = acknowledgements[unit_sound + suffix]
            expected_paths = [combat.resource(row['DirectoryBase'].rstrip('\\') + '\\' + name) for name in row['FileNames'].split(',') if name and name != '_']
            assert data['sounds'][key + event] == expected_paths, (key, event)
            report['acknowledgements'][key + event] = expected_paths
    expected = {'ANFI': data['abilities']['AHtb']['projectile'], 'MFRB': data['abilities']['AHtb']['castEffects'][0]['model'], 'AORE': data['abilities']['A01Y']['effect']['model'], 'AHTC': data['abilities']['A01Y']['deathSlow']['casterEffect']['model'], 'AHEA': data['abilities']['AUav']['buff']['specialModel'], 'DSKE': data['heroes']['skeletonKing']['model']}
    bindings = build_model_sounds(combat)
    missing_definitions = [record for record in bindings['events'].values() if record.get('missingDefinition')]
    assert any(record['lookup']['SoundLabel'] == 'VengeanceDeath' for record in missing_definitions)
    assert all(not record['available'] and record['definition'] is None and not record['missingFiles'] and record['key'] not in bindings['sounds'] for record in missing_definitions)
    report['missingDefinitions'] = missing_definitions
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
