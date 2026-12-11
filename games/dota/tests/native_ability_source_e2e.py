import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/fixed-rank/native-ability'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Original A2AI wrapper and eight-level A0AR source for generic lifecycle fixture; not Dragon Knight readiness', 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData, integer
    combat = CombatData(AssetStore(root))
    wrapper, native = combat.ability('A2AI'), combat.ability('A0AR')
    functions = combat.ability_func['A0AR']
    assert wrapper['nativeFields']['code'] == 'ANcl' and len(wrapper['levels']) == 4
    assert native['nativeFields']['code'] == 'AHtb' and len(native['levels']) == 8
    assert [rank['castRange'] for rank in native['levels']] == [150] * 4 + [400] * 4
    assert all(rank['mana'] == 100 for rank in native['levels'])
    assert functions['Animnames'] == '' and integer(functions['Missilespeed']) == 9999
    native.update(target='unit', animation=functions['Animnames'], projectile=combat.resource(functions['Missileart']), projectileSpeed=integer(functions['Missilespeed']), targetTypes=native['nativeFields']['targs1'].split(','))
    assert native['projectile'] == r'abilities\spells\human\stormbolt\stormboltmissile.mdx'
    wrapper.update(target='unit', animation='stand defend')
    report.update(passed=True, wrapper=wrapper, native=native, functions={'EA3': combat.function('EA3'), 'ED3': combat.function('ED3')}, sourceMapSha256=combat.store.archives[0].sha256)
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed']}))
