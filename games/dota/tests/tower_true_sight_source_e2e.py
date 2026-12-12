import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData
from extract import model_dependencies, model_path

out = root / '.local/dota/validation/tower-true-sight/source'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Tower unit and ability definitions from the original map and Warcraft archives', 'cases': []}
try:
    combat = CombatData(AssetStore(root))
    raw = combat.tables['AbilityData']['Adts']
    profile = combat.ability_func['Adts']
    assert raw['code'] == 'Adts' and raw['Rng1'] == '900'
    assert set(raw['targs1'].split(',')) == {'vulnerable', 'invulnerable'}
    assert profile['Requires'] == '' and profile['Casterattach'] == 'overhead'
    model = model_path(profile['Casterart']).lower()
    assert model == r'abilities\spells\human\magicsentry\magicsentrycaster.mdx'
    report['cases'].append('original Tower Truesight requires no research and specifies 900 range and Magic Sentry overhead')
    scene_towers = [unit for unit in combat.scene['units'] if 'Adts' in combat.tables['UnitAbilities'].get(unit['type'], {}).get('abilList', '').split(',')]
    teams = {team: sorted(unit['id'] for unit in scene_towers if unit['team'] == team) for team in (0, 6)}
    assert len(scene_towers) == 22 and all(len(handles) == 11 for handles in teams.values())
    report['towerHandles'] = teams
    effect = {'ability': 'Adts', 'model': model, 'attachment': 'overhead'}
    for ident in sorted({unit['type'] for unit in scene_towers}):
        definition = combat.unit(ident)
        assert definition['trueSightRadius'] == 900, f'{ident} must receive the range from Adts.Rng1'
        assert definition['trueSightEffect'] == effect
    report['cases'].append('all twenty-two original placements and eight original unit types receive the authored radius and attachment')
    assert model in combat.resources
    body = combat.read(model)
    assert body[:4] == b'MDLX'
    dependencies = model_dependencies(body)
    assert dependencies and all(combat.store.contains(name) for name in dependencies)
    report['model'] = {'path': model, 'sha256': hashlib.sha256(body).hexdigest(), 'bytes': len(body), 'dependencies': dependencies}
    for ident, radius in [('e000', 750), ('e039', 900), ('esen', 0)]:
        unit = combat.unit(ident)
        assert unit['trueSightRadius'] == radius and not unit.get('trueSightEffect')
    report['cases'].append('real model dependencies resolve and ordinary Atru detectors retain their own definitions')
    report['passed'] = True
finally:
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
