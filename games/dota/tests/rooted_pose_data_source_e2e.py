import hashlib
import json
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData
from extract import string_sections

OUT = ROOT / '.local/dota/validation/rooted-pose-data'
OUT.mkdir(parents=True, exist_ok=True)
combat = CombatData(AssetStore(ROOT))
report = {'passed': False, 'nativeRuntimeObserved': False, 'poseProfile': 'alternate-grounded-form-with-native-root-heading', 'cases': [], 'buildings': []}


def case(name, run):
    try:
        run()
        report['cases'].append({'name': name, 'passed': True})
    except Exception as error:
        report['cases'].append({'name': name, 'passed': False, 'error': type(error).__name__ + ': ' + str(error)})


def root_ability(ident):
    abilities = combat.tables['UnitAbilities'].get(ident, {}).get('abilList', '').split(',')
    roots = [ability for ability in abilities if combat.tables['AbilityData'].get(ability, {}).get('code') == 'Aroo']
    assert len(roots) <= 1
    return roots[0] if roots else None


def scene_buildings():
    root_angle = int(string_sections(combat.read(r'Units\MiscData.txt'))['Misc']['RootAngle'])
    assert root_angle == 250
    main = combat.function('main')
    matched = []
    for unit in combat.scene['units']:
        ability = root_ability(unit['type'])
        if ability is None or 'structure' not in combat.tables['UnitData'][unit['type']].get('targType', '').split(','):
            continue
        matched.append(unit)
        assert unit['nativeRootAbility'] == ability
        assert unit['animationProperties'] == ['alternate'], unit['id']
        assert unit['rootFacing'] == root_angle
        creation = re.search(r'(?m)^set ' + re.escape(unit['id']) + r'=CreateUnit\([^\n]+,([\d.]+)\)$', main)
        assert creation and unit['facing'] == int(creation[1]), 'Pathing requires the original script angle'
        report['buildings'].append({'id': unit['id'], 'type': unit['type'], 'model': unit['model'], 'ability': ability, 'properties': unit['animationProperties'], 'rootFacing': unit['rootFacing'], 'scriptFacing': unit['facing']})
    assert len(matched) == 20
    assert len({unit['model'] for unit in matched}) == 5


case('twenty-placed-root-structures-use-five-grounded-models-and-native-yaw', scene_buildings)


def combat_definitions():
    identifiers = {unit['type'] for unit in combat.scene['units'] if root_ability(unit['type'])}
    for ident in sorted(identifiers):
        definition = combat.unit(ident)
        assert definition['nativeRootAbility'] == root_ability(ident)
        assert 'alternate' in definition['animationProperties']
        assert definition['rootFacing'] == 250
    for ident in ['H001', 'Usyl', 'esen', 'edry', 'ugho', 'unec', 'etol']:
        definition = combat.unit(ident)
        assert definition['nativeRootAbility'] is None
        assert 'rootFacing' not in definition
        assert 'alternate' not in definition['animationProperties']


    assert combat.unit('Hmbr')['animationProperties'] == ['alternate']


case('actual-common-unit-reader-preserves-original-ability-and-nonroot-units', combat_definitions)
report['passed'] = all(value['passed'] for value in report['cases'])
report['sceneSha256'] = hashlib.sha256((ROOT / '.local/dota/assets/scene.json').read_bytes()).hexdigest()
report['sources'] = {key: value for key, value in combat.members.items() if key.endswith('.slk')}
(OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
if not report['passed']:
    sys.exit(1)
