import json
from decimal import Decimal
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData
from hero_data import build_hero

output = root / '.local/dota/validation/hero-data'
output.mkdir(parents=True, exist_ok=True)
catalog = json.loads((root / '.local/dota/research/hero-catalog.json').read_bytes())
combat = CombatData(AssetStore(root))
assert catalog['source']['mapSha256'] == combat.store.archives[0].sha256
report = {'passed': False, 'scope': '112 source-backed basic hero definitions; skill completion is a separate requirement', 'heroes': {}}
try:
    for ident, original in catalog['heroes'].items():
        key = {'H001': 'sven', 'Usyl': 'sniper', 'NC00': 'skeletonKing'}.get(ident, ident)
        hero = build_hero(combat, {'key': key, 'id': ident, 'abilities': original['abilities'], 'tavern': original['taverns'][0]['type'], 'button': original['button']})
        assert hero['attributesLevel1'] == original['attributesLevel1'], ident
        assert hero['attributeGainHundredths'] == original['attributeGainHundredths'], ident
        for field, source in [('hpLevel1Derived', 'hp'), ('manaLevel1Derived', 'mana'), ('armorHundredths', 'armorHundredths'), ('attackMin', 'attackMin'), ('attackMax', 'attackMax')]:
            assert hero[field] == original['level1'][source], (ident, field, hero[field], original['level1'][source])
        assert hero['model'] == original['model'] and hero['icon'] == original['icon']
        expected_properties = [value.lower() for value in original['nativeProfile'].get('animProps', '').replace(',', ' ').split() if value != '_']
        assert hero['animationProperties'] == expected_properties, ident
        assert hero['properNames'] == original['properNames'], ident
        speeds = str(combat.func[ident].get('Missilespeed', 0)).split(',')
        declared_speed = int(speeds[min(hero['weaponIndex'] - 1, len(speeds) - 1)])
        assert hero['nativeAttackProjectileSpeed'] == declared_speed, ident
        assert hero['attackProjectileSpeed'] == (declared_speed if hero['weaponType'] in ['missile', 'msplash', 'mbounce', 'mline', 'aline', 'artillery'] else 0), ident
        assert hero['castPointMs'] == int(Decimal(original['nativeWeapons'].get('castpt', '0')) * 1000), ident
        assert hero['castBackswingMs'] == int(Decimal(original['nativeWeapons'].get('castbsw', '0')) * 1000), ident
        assert hero['tavern'] == original['taverns'][0]['type'] and hero['button'] == original['button']
        report['heroes'][key] = hero
    assert len(report['heroes']) == 112
    report.update(passed=True, source=combat.members)
finally:
    (output / 'definitions.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': True, 'basicHeroDefinitions': len(report['heroes']), 'skillsVerified': False}))
