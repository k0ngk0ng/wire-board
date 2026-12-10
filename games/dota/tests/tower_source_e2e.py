import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
output = root / '.local/dota/validation/towers'
output.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData

store = AssetStore(root)
data = CombatData(store)
records = []
for index, name in enumerate(['AncientProtector', 'AncientOfWar', 'AncientOfLore', 'AncientOfWind', 'AncientOfWonder']):
    path = 'buildings\\nightelf\\' + name + '\\' + name + '.mdx'
    body = store.read(path)
    file = str(index) + '.mdx'
    (output / file).write_bytes(body)
    records.append({'path': path, 'file': file, 'sha256': hashlib.sha256(body).hexdigest()})
(output / 'models.json').write_text(json.dumps(records, indent=2) + '\n')
units = {}
for ident in ['e00R', 'e011', 'e00S', 'e019', 'eaom', 'eaoe', 'eaow', 'e025', 'etol']:
    unit = data.unit(ident)
    assert unit['weaponType'] == data.tables['UnitWeapons'].get(ident, {}).get('weapTp1', '')
    assert unit['targetTypes'] == [value for value in data.tables['UnitData'][ident].get('targType', '').split(',') if value and value != '_']
    abilities = data.tables['UnitAbilities'][ident]['abilList'].split(',')
    root_abilities = [ability for ability in abilities if data.tables['AbilityData'].get(ability, {}).get('code') == 'Aroo']
    assert bool(root_abilities) == (ident != 'etol')
    units[ident] = {'rootAbilities': root_abilities, 'rootFields': {ability: data.tables['AbilityData'][ability] for ability in root_abilities}, 'abilityList': abilities, 'weaponIndex': unit['weaponIndex'], 'weaponType': unit['weaponType'], 'targetTypes': unit['targetTypes'], 'rootedTurning': unit['rootedTurning'], 'projectile': unit['projectile'], 'weaponVisual': unit['weaponVisual'], 'attackPointMs': unit['attackPointMs'], 'speed': unit['attackProjectileSpeed']}
assert units['e00R']['projectile'].endswith(r'ancientprotectormissile\ancientprotectormissile.mdx')
assert units['e00R']['speed'] == 750
assert units['e00R']['attackPointMs'] == 600
assert units['e00R']['weaponVisual']['launchZ'] == 310
assert units['e00R']['weaponVisual']['arcBasisPoints'] == 1000
(output / 'source.json').write_text(json.dumps({'passed': True, 'models': records, 'units': units, 'animationRemovalCallers': {name: data.function(name) for name in ['FD3', 'PA5']}, 'members': data.members, 'reaRanges': {archive.path.name: archive.evidence for archive in store.archives}}, indent=2) + '\n')
candidate = output / 'candidate'
candidate.mkdir(parents=True, exist_ok=True)
combat = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
for definition in [*combat['structures'], *combat['fountains']]:
    if definition['type'] in units:
        definition.update({key: value for key, value in data.unit(definition['type']).items() if key != 'id'})
(candidate / 'combat.json').write_text(json.dumps(combat, separators=(',', ':')) + '\n')
print(json.dumps({'passed': True, 'unitTypes': len(units), 'models': len(records)}))
