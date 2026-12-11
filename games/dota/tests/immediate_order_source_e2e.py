import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/immediate-order'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Original A2O9 ANms and E74/EB4/EA4 source for generic native order fixture; not Bane readiness', 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    combat = CombatData(AssetStore(root))
    ability = combat.ability('A2O9')
    functions = {name: combat.function(name) for name in ['E74', 'EB4', 'EA4']}
    assert ability['nativeFields']['code'] == 'ANms' and len(ability['levels']) == 1
    assert ability['levels'][0]['mana'] == 0 and ability['levels'][0]['cooldownMs'] == 0
    assert 'manashieldon' in functions['EB4'] and 'TriggerRegisterTimerEvent' in functions['EB4'] and '0,false' in functions['EB4']
    assert 'function EA4' in functions['EB4'] and 'UnitRemoveAbility' in functions['EA4']
    assert str(int.from_bytes(b'A2O9', 'big')) in functions['E74']
    assert 'GetUnitAbilityLevel(P8I,' + str(int.from_bytes(b'A04Y', 'big')) + ')>0' in functions['E74']
    ability['target'] = 'none'
    mapping = {'command': 5, 'abilityId': 'A2O9', 'rankSlot': 2, 'cooldownSlot': 5, 'fixedRank': 1, 'immediateOrder': True, 'usableWhileSleeping': True}
    report.update(passed=True, ability=ability, mapping=mapping, functions=functions, sourceMapSha256=combat.store.archives[0].sha256)
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed']}))
