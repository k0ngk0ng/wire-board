import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/summoned-units'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Original UnitWeapons msplash radii, multipliers and target types', 'nativeRuntimeObserved': False, 'units': []}
try:
    from archive import AssetStore
    from combat_data import CombatData, integer
    combat = CombatData(AssetStore(root))
    for ident in ['osp4', 'o008', 'o009', 'o01C', 'o01D', 'o01E']:
        definition = combat.unit(ident)
        row = combat.tables['UnitWeapons'][ident]
        suffix = str(definition['weaponIndex'])
        assert definition['weaponType'] == 'msplash'
        assert definition['splash'] == {'radii': [integer(row[field + suffix]) for field in ['Farea', 'Harea', 'Qarea']], 'factorsBasisPoints': [10000, integer(row['Hfact' + suffix], 10000), integer(row['Qfact' + suffix], 10000)], 'targetTypes': row['splashTargs' + suffix].lower().split(',')}
        assert definition['hpRegenHundredths'] == 25
        report['units'].append({'id': ident, 'splash': definition['splash']})
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
