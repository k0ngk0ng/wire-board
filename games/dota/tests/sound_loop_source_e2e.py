import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/sound-loop'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Original SoundInfo label parameters retained separately from explicit JASS overrides', 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    combat = CombatData(AssetStore(root))
    data = combat.build()
    source = data['explicitSounds']['crystalMaidenField']['source']
    assert source['labelSource'] == r'UI\SoundInfo\AbilitySounds.slk'
    fields = source['labelFields']
    assert fields['SoundName'] == 'BlizzardLoop' and fields['Volume'] == '127'
    assert [fields[key] for key in ['MinDistance', 'MaxDistance', 'DistanceCutoff']] == ['750', '100000', '2000']
    assert source['volume'] == 127 and source['positionCapturedAtStart']
    assert source['is3d'] and source['looping'] and source['sharedHandle'] == 'DC'
    assert data['source']['sounds']['crystalMaidenField']['labelFields'] == fields
    report.update(passed=True, source=source, soundInfoSha256=hashlib.sha256(combat.read(source['labelSource'])).hexdigest())
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed']}))
