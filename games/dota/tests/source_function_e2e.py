import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData

output = root / '.local/dota/validation/hero-kits/source-functions'
output.mkdir(parents=True, exist_ok=True)
scripts = json.loads((root / '.local/dota/research/hero-scripts.json').read_bytes())
combat = CombatData(AssetStore(root))
names = ['K34', 'StaticField_ArcLightningCode', 'StaticField_LightningCode', 'StaticField_RawCode', 'StaticField_WrathOfGod2Code', 'StaticField_WrathOfGodCode']
report = {'passed': False, 'functions': {}}
try:
    for name in names:
        original = scripts['functions'][name]
        body = combat.function(name)
        assert body == original['text']
        assert body.startswith('constant function ' if original['constant'] else 'function ')
        assert hashlib.sha256(body.encode('latin1')).hexdigest() == original['sha256']
        assert combat.functions[name]['sha256'] == original['sha256']
        report['functions'][name] = combat.functions[name]
    try:
        combat.function('MissingOriginalFunction')
    except ValueError:
        pass
    else:
        raise AssertionError('Missing original function accepted')
    report['passed'] = True
finally:
    (output / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
