import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/autocast'
resources = out / 'resources'
resources.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated original A083 native orders and On/Off BLPs for generic framework fixture; not Ogre Magi readiness', 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from extract import string_sections, model_dependencies
    combat = CombatData(AssetStore(root))
    ability = combat.ability('A083')
    functions = combat.ability_func['A083']
    assert ability['nativeFields']['code'] == 'Ablo'
    assert functions['OrderOn'] == 'bloodluston' and functions['OrderOff'] == 'bloodlustoff'
    assert ability['levels'][0]['mana'] == 75 and ability['levels'][0]['cooldownMs'] == 20000 and ability['levels'][0]['castRange'] == 600
    assert 'A083' not in combat.tables['UnitAbilities']['Hmkg'].get('auto', '').split(',')
    paths = {'activateIcon': combat.resource(functions['Art']), 'deactivateIcon': combat.resource(functions['Unart'])}
    assert paths['activateIcon'] == r'replaceabletextures\commandbuttons\btnbloodluston.blp'
    assert paths['deactivateIcon'] == r'replaceabletextures\commandbuttons\btnbloodlustoff.blp'
    assets = {}
    for path in paths.values():
        data = combat.read(path)
        digest = hashlib.sha256(data).hexdigest()
        filename = digest + '.blp'
        (resources / filename).write_bytes(data)
        assert data[:4] == b'BLP1'
        assets[path] = {'sha256': digest, 'bytes': len(data), 'file': filename, 'source': 'authenticated-original-source-autocast-fixture'}
    ability.update(target='unit', autocast=paths)
    skins = string_sections(combat.read(r'UI\War3skins.txt'))
    frame_path = combat.resource(next(row['CommandButtonAutocast'] for row in skins.values() if 'CommandButtonAutocast' in row))
    assert frame_path == r'ui\feedback\autocast\ui-modalbuttonon.mdx'
    frame_data = combat.read(frame_path)
    assert frame_data[:4] == b'MDLX'
    frame = {'model': frame_path, 'sha256': hashlib.sha256(frame_data).hexdigest(), 'bytes': len(frame_data), 'textures': model_dependencies(frame_data), 'source': r'UI\War3skins.txt:CommandButtonAutocast'}
    report.update(passed=True, ability=ability, assets=assets, autocastFrame=frame, onOffBodiesIdentical=len({value['sha256'] for value in assets.values()}) == 1, sourceMapSha256=combat.store.archives[0].sha256, nativeOrders={'on': functions['OrderOn'], 'off': functions['OrderOff']})
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed']}))
