import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/control-status'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Original UnitUI vertex colors and UnitData default fly heights before dynamic model/Hex rendering', 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from lion_data import build_lion
    combat = CombatData(AssetStore(root))
    lion = build_lion(combat)
    hero = build_hero(combat, lion['heroSpec'])
    assert hero['vertexColor'] == [50, 100, 255] and hero['modelScale'] == '1.3'
    assert hero['defaultFlyHeightFixed'] == 0 and hero['defaultFlyHeight'] == 0
    chicken = combat.unit('n0NZ')
    assert chicken['vertexColor'] == [255, 255, 255] and chicken['moveSpeed'] == 140
    assert chicken['model'] == r'units\critters\easterchicken\easterchicken.mdx' and chicken['modelScale'] == '1.55'
    flyer = combat.unit('nalb')
    assert flyer['defaultFlyHeight'] == 240 and flyer['defaultFlyHeightFixed'] == 61440
    report.update(passed=True, hero=hero['id'], vertexColor=hero['vertexColor'], chicken=chicken['id'], flyingDefaultFixed=flyer['defaultFlyHeightFixed'], graphicsSha256=hashlib.sha256(combat.read(r'Units\UnitUI.slk')).hexdigest())
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed']}))
