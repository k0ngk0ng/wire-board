from decimal import Decimal
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/spell-resistance'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'nativeRuntimeObserved': False, 'scope': 'Authenticated UnitAbilities AIsr DataB1 intrinsic resistance extraction', 'units': {}}
try:
    from archive import AssetStore
    from combat_data import CombatData
    combat = CombatData(AssetStore(root))
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    ability = combat.tables['AbilityData']['A03A']
    assert ability['code'] == 'AIsr' and ability['DataB1'] == '0.33' and 'DataA1' not in ability
    units = [ident for ident, row in combat.tables['UnitAbilities'].items() if 'A03A' in row.get('abilList', '').split(',')]
    assert len(units) >= 6
    for ident in units + ['hfoo', 'Hpal']:
        definition = combat.unit(ident)
        expected = []
        for native in definition['nativeAbilityIds']:
            row = combat.tables['AbilityData'].get(native, {})
            if row.get('code') == 'AIsr':
                expected.append({'ability': native, 'damageTakenBasisPoints': 10000 - int(Decimal(row['DataB1']) * 10000)})
        assert definition['spellResistances'] == expected, ident
        if ident in units:
            assert {'ability': 'A03A', 'damageTakenBasisPoints': 6700} in expected
        report['units'][ident] = definition
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'units': len(report['units'])}))
