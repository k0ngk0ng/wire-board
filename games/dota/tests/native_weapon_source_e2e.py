from decimal import Decimal
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/native-weapons'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated original enabled-weapon target fields, four Death Wards and explicit missing damage-loss profile', 'nativeRuntimeObserved': False, 'units': {}}
try:
    from archive import AssetStore
    from combat_data import CombatData
    combat = CombatData(AssetStore(root))
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert combat.tables['AbilityMetaData']
    for ident in ['o000', 'o001', 'o00A', 'o00X', 'esen', 'edry', 'ebal', 'Harf', 'Usyl', 'osp4']:
        value = combat.unit(ident)
        raw = combat.tables['UnitWeapons'][ident]
        index = str(value['weaponIndex'])
        expected = [part.lower() for part in raw.get('targs' + index, '').split(',') if part and part != '_']
        assert value['attackTargetTypes'] == expected, ident
        assert value['deathMs'] == int(Decimal(combat.tables['UnitData'][ident].get('death', '0')) * 1000)
        if ident in ['o000', 'o001', 'o00A', 'o00X']:
            assert expected == ['enemies', 'hero'] and value['deathMs'] == 10000 and value['attackPointMs'] == 220 and value['attackTimeMs'] == 0
            assert 'cool1' not in raw and 'damageLoss1' not in raw
        if ident in ['o00A', 'o00X']:
            bounce = value['weaponBounce']
            assert bounce['maximumTargets'] == (2 if ident == 'o00A' else 5) and bounce['radius'] == 650 and bounce['targetTypes'] == ['enemies', 'hero']
            assert not bounce['damageLossFieldPresent'] and bounce['retainedDamageBasisPoints'] == 10000 and not bounce['nativeObserved']
            assert bounce['simulationProfile']['missingDamageLoss'] == 'retain-all-pending-native-default'
        elif value['weaponType'] != 'mbounce':
            assert value['weaponBounce'] is None
        report['units'][ident] = value
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'units': len(report['units'])}))
