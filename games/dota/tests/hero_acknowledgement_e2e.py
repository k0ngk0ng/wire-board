from pathlib import Path
import json
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData
from extract import slk

base = root / '.local/dota'
out = base / 'validation/hero-acknowledgements'
out.mkdir(parents=True, exist_ok=True)
combat = CombatData(AssetStore(root))
catalog = json.loads((base / 'research/hero-catalog.json').read_bytes())
data = json.loads((base / 'assets/combat.json').read_bytes())
heroes = {entry['id']: entry for entry in data['heroes'].values()}
entries = {raw: heroes.get(raw, spec) for raw, spec in catalog['heroes'].items()}
entries['sniper'] = entries.pop('Usyl')
assert len(entries) == 112
labels = slk(combat.read(r'UI\SoundInfo\UnitAckSounds.slk'))
sounds, sources = combat.sounds(entries, data['abilities'])
checks = []
for key, entry in entries.items():
    sound = combat.tables['UnitUI'][entry['id']]['unitSound']
    for event, suffix in [('Select', 'What'), ('Move', 'Yes')]:
        record = sources[key + event]
        assert record['label'].casefold() == (sound + suffix).casefold()
        assert record['definition'] == labels[record['label']]
        paths = sounds[key + event]
        assert len(paths) == len([name for name in record['definition']['FileNames'].split(',') if name and name != '_'])
        assert paths and all(combat.read(path)[:4] == b'RIFF' for path in paths)
        checks.append({'unit': entry['id'], 'event': event, 'label': record['label'], 'paths': paths})
assert len(checks) == 224
assert [c['label'] for c in checks if c['unit'] == 'N01I'] == ['HEROGoblinALCHEMISTWhat', 'HEROGoblinALCHEMISTYes']
(out / 'result.json').write_text(json.dumps({'passed': True, 'checks': checks}, indent=2))
print(len(checks), 'verified hero acknowledgement sets')
