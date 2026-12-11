import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/attribute-bonus'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': '112 authenticated original hero attribute identities, native art/grids/Ihid and numeric learning metadata; no spell readiness claim', 'heroes': {}, 'groups': {}}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    combat = CombatData(AssetStore(root))
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    catalog = json.loads((root / '.local/dota/research/hero-catalog.json').read_bytes())
    for ident, original in catalog['heroes'].items():
        hero = build_hero(combat, {'key': ident, 'id': ident, 'abilities': original['abilities'], 'tavern': original['taverns'][0]['type'], 'button': original['button']})
        eligible = [value for value in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if value in ['Aamk', 'A0NR']]
        assert len(eligible) <= 1
        attribute = hero['attributeAbility']
        if not eligible:
            assert ident == 'H00U' and attribute is None
            report['groups']['none'] = report['groups'].get('none', 0) + 1
        else:
            raw = eligible[0]
            assert attribute['id'] == raw and attribute['name'] == 'Attribute Bonus' and attribute['levels'] == 10 and attribute['bonus'] == 2
            assert attribute['minHeroLevel'] == 1 and attribute['levelSkip'] == 2 and attribute['hotkey'] == 'U'
            assert attribute['icon'] == r'replaceabletextures\passivebuttons\pasbtnstatup.blp' and attribute['researchIcon'] == r'replaceabletextures\commandbuttons\btnstatup.blp'
            assert attribute['button'] == [1, 1] and attribute['researchButton'] == [0, 1]
            assert attribute['hiddenByRank'] == [raw == 'A0NR'] * 10
            for rank in range(1, 11):
                assert all(combat.tables['AbilityData'][raw].get('Data' + field + str(rank), str(rank * 2)) == str(rank * 2) for field in ['A', 'B', 'C'])
            assert attribute['nativeBonusFieldsPresent'] == [True, True, True, True, True, False, True, True, True, True]
            assert attribute['simulationProfile']['missingRankValues'] == 'retain-existing-uniform-increment-native-default-pending'
            report['groups'][raw] = report['groups'].get(raw, 0) + 1
        report['heroes'][ident] = attribute
    assert report['groups'] == {'Aamk': 98, 'A0NR': 13, 'none': 1}
    assert report['heroes']['Nfir']['id'] == 'A0NR' and report['heroes']['Nbrn']['id'] == 'Aamk'
    assert combat.tables['AbilityData']['A0VC']['code'] == 'Aamk' and report['heroes']['Nbrn']['id'] != 'A0VC'
    report.update(passed=True, sourceMembers=combat.members)
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'groups': report['groups']}))
