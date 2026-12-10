import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData, clean

out = root / '.local/dota/validation/assets'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Original UTF-8 ability name bytes preserved through legacy table parsing, without corrupting existing Unicode or native single-byte strings'}
try:
    reader = CombatData(AssetStore(root))
    report['declared'] = reader.ability_strings['A03Q']['Name']
    report['resolved'] = reader.ability('A03Q')['name']
    assert report['resolved'] == 'Coup de grâce'
    assert clean('Coup de grâce') == 'Coup de grâce'
    assert clean('|cffffcc00原版文字|r') == '原版文字'
    assert clean('Sven') == 'Sven'
    assert clean('caf\xe9') == 'café'
    report['passed'] = True
finally:
    (out / 'text.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'name': report['resolved']}, ensure_ascii=False))
