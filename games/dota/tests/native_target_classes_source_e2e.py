import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/native-targets'
out.mkdir(parents=True, exist_ok=True)
from archive import AssetStore
from combat_data import CombatData
combat = CombatData(AssetStore(root))
definitions = {ident: combat.unit(ident) for ident in ['o00C', 'o01G', 'o01H', 'o01I', 'osp4', 'edry', 'ebal', 'nalb', 'etol']}
for ident in ['o00C', 'o01G', 'o01H', 'o01I']:
    value = definitions[ident]
    assert value['targetTypes'] == ['ward'] and value['hp'] == 5 and value['moveSpeed'] == 450
    assert value['nativeAbilityIds'] == ['A04R', 'A058'] and 'mechanical' not in value['unitTypes']
assert definitions['osp4']['targetTypes'] == ['ward'] and 'ACmi' in definitions['osp4']['nativeAbilityIds']
assert 'mechanical' in definitions['ebal']['unitTypes']
bloodlust = combat.tables['AbilityData']['A083']
target_flags = bloodlust['targs1'].split(',')
assert 'organic' in target_flags and 'mechanical' in target_flags and 'ward' not in target_flags
(out / 'bloodlust-targets.json').write_text(json.dumps({'id': 'A083', 'targetTypes': target_flags, 'nativeFields': bloodlust}, indent=2) + '\n')
(out / 'definitions.json').write_text(json.dumps(definitions, indent=2) + '\n')
(out / 'source.json').write_text(json.dumps({'passed': True, 'scope': 'Authenticated original UnitData ward class independent of mechanical and native ACmi', 'nativeRuntimeObserved': False, 'units': list(definitions)}, indent=2) + '\n')
print(json.dumps({'passed': True, 'units': len(definitions)}))
