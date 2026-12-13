from collections import Counter
import hashlib
import json
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
subprocess.run([sys.executable, '-B', str(root / 'games/dota/build/combat_data.py')], check=True)
assets = root / '.local/dota/assets'
data = json.loads((assets / 'combat.json').read_bytes())
assert data['source']['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
expected = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', 'import {heroKeys} from "./games/dota/shared/hero-kits/registry.mjs";process.stdout.write(JSON.stringify(heroKeys))'], cwd=root))
assert set(data['heroes']) == set(expected)
assert [data['heroes'][hero]['id'] for hero in ['sven', 'sniper']] == ['H001', 'Usyl']
for hero in data['heroes'].values():
    assert len(hero['abilities']) == 4
    assert hero['hpLevel1Derived'] > 0
    assert hero['model'] and hero['portrait'] and hero['icon']
    for ident in hero['abilities']:
        skill = data['abilities'][ident]
        assert skill['levels'] and skill['source']
        assert all(level['mana'] >= 0 and level['cooldownMs'] >= 0 for level in skill['levels'])
canonical = {ident for hero in data['heroes'].values() for ident in hero['abilities']}
assert canonical <= data['abilities'].keys()
assert len(data['abilities']) >= len(canonical)
assert data['attributeBonus']['id'] == 'Aamk'
assert data['attributeBonus']['levels'] == 10
assert data['attributeBonus']['bonus'] == 2
assert data['attributeBonus']['hotkey'] == 'U'
assert data['attributeBonus']['icon'] in data['resources']
assert data['attributeBonus']['icon'] == r'replaceabletextures\commandbuttons\btnstatup.blp'
assert {'svenSelect', 'svenMove', 'sniperSelect', 'sniperMove', 'sniperAttack', 'stormBoltLaunch', 'stormBoltImpact', 'skeletonKingSelect', 'skeletonKingMove', 'lichSelect', 'lichMove'} <= data['sounds'].keys()
for event, paths in data['sounds'].items():
    assert len(paths) >= 1
    assert paths[0] in data['resources']
    assert data['source']['sounds'][event]['file'] == paths[0]
assert set(data['lanes']) == {'top', 'middle', 'bottom'}
for lane in data['lanes'].values():
    assert set(lane) == {'sentinel', 'scourge'}
    for side in lane.values():
        assert len(side['spawn']) == 2
        assert len(side['waypoints']) >= 2
assert len(data['items']) >= 12
assert any(row['role'] == 'ancient' and row['team'] == 'sentinel' for row in data['structures'])
assert any(row['role'] == 'ancient' and row['team'] == 'scourge' for row in data['structures'])
for side in ['sentinel', 'scourge']:
    buildings = [row for row in data['structures'] if row['team'] == side]
    assert len(buildings) == 33
    extras = Counter(row['type'] for row in buildings if row['role'] == 'baseBuilding')
    assert extras == ({'emow': 11, 'eaow': 2, 'edob': 2} if side == 'sentinel' else {'uzig': 11, 'usap': 2, 'ubon': 2})
    assert len([row for row in buildings if row['role'] != 'baseBuilding']) == 18
    assert len([row for row in buildings if row['role'] == 'tower']) == 11
    assert len([row for row in buildings if row['role'] == 'ancient']) == 1
    assert len([row for row in buildings if row['role'] == 'tower' and row['tier'] == 4 and row['lane'] == 'base']) == 2
    for lane in ['top', 'middle', 'bottom']:
        lane_buildings = [row for row in buildings if row.get('lane') == lane]
        assert sorted(row['tier'] for row in lane_buildings if row['role'] == 'tower') == [1, 2, 3]
        assert {row['role'] for row in lane_buildings if row['role'].endswith('Barracks')} == {'meleeBarracks', 'rangedBarracks'}
    assert set(data['creeps'][side]) == {'melee', 'ranged', 'siege'}
    for unit in data['creeps'][side].values():
        assert unit['hp'] > 0 and unit['moveSpeed'] > 0
        assert unit['attackMin'] <= unit['attackMax']
assert len([row for row in data['structures'] if row['role'] != 'baseBuilding']) == 36
assert len(data['structures']) == len({row['id'] for row in data['structures']}) == 66
assert len(data['fountains']) == 2 and len({row['id'] for row in data['structures'] + data['fountains']}) == 68
assert all(level['mana'] == 50 and level['cooldownMs'] == 0 and level['castRange'] == 1800 for level in data['abilities']['A2ZO']['levels'])
assert data['abilities']['A2ZO']['maxCharges'] == 3
assert data['abilities']['A2ZO']['chargeRestoreMs'] == 40000
assert data['abilities']['A04P']['aimEffect'] != data['abilities']['A04P']['projectile']
assert data['abilities']['A1WH']['transform']['type'] == 'H0CQ'
assert data['abilities']['A1WH']['transform']['model'] != data['heroes']['sven']['model']
for spell in data['abilities'].values():
    assert all(name in data['source']['functions'] for name in spell.get('scriptFunctions', []))
manifest = json.loads((assets / 'manifest.json').read_bytes())
for name in data['resources']:
    record = manifest['assets'][name.lower().replace('/', '\\').replace('.mdl', '.mdx')]
    raw = (assets / record['file']).read_bytes()
    assert len(raw) == record['bytes']
    assert hashlib.sha256(raw).hexdigest() == record['sha256']
result = {'passed': True, 'heroes': len(data['heroes']), 'abilities': len(data['abilities']), 'items': len(data['items']), 'structures': len(data['structures']), 'sounds': len(data['sounds']), 'resources': len(data['resources']), 'combatSha256': hashlib.sha256((assets / 'combat.json').read_bytes()).hexdigest(), 'manifestSha256': hashlib.sha256((assets / 'manifest.json').read_bytes()).hexdigest()}
out = root / '.local/dota/validation/combat'
out.mkdir(parents=True, exist_ok=True)
(out / 'result.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(result))
