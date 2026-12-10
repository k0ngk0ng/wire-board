import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData

output = root / '.local/dota/validation/hero-kits/detection-source'
output.mkdir(parents=True, exist_ok=True)
combat = CombatData(AssetStore(root))
report = {'passed': False, 'sources': {}, 'scope': 'Native unit abilities and Atru radius, separate from ordinary sight'}
try:
    for ident, radius, ability in [('e000', 750, 'A2WP'), ('e039', 900, 'ANtr')]:
        unit = combat.unit(ident)
        assert ability in unit['nativeAbilityIds']
        assert combat.tables['AbilityData'][ability]['code'] == 'Atru'
        assert unit['trueSightRadius'] == radius
        report['sources'][ident] = {'nativeAbility': ability, 'trueSightRadius': radius, 'sight': unit['sight'], 'movementType': unit['movementType']}
    assert combat.unit('Hmbr')['animationProperties'] == ['alternate']
    report['passed'] = True
finally:
    (output / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
