import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData
from spell_protection_data import build_spell_protection

output = root / '.local/dota/validation/hero-kits/protection'
output.mkdir(parents=True, exist_ok=True)
combat = CombatData(AssetStore(root))
report = {'passed': False, 'scope': 'Original NNI spell-block markers and RKI magic immunity are separate mechanisms'}
try:
    data = build_spell_protection(combat)
    assert data['spellBlock']['indicators'] == ['B0BI', 'BNss', 'B0EV']
    assert data['magicImmunity']['abilities'] == ['A0S6', 'A179', 'ACmi', 'A0SU', 'B014', 'A0H3']
    assert data['magicImmunity']['nativeIntegerKey'] == 4252
    assert not set(data['spellBlock']['indicators']) & set(data['magicImmunity']['abilities'])
    assert data['sourceFunctions'] == ['NNI', 'RKI']
    assert all(name in combat.functions for name in data['sourceFunctions'])
    report.update(passed=True, rules=data, source={'functions': combat.functions, 'members': combat.members})
finally:
    (output / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'rules': report.get('rules')}))
