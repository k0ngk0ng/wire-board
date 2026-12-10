import json
from pathlib import Path
import struct

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota/assets'
scene = json.loads((base / 'scene.json').read_bytes())
combat = json.loads((base / 'combat.json').read_bytes())
manifest = json.loads((base / 'manifest.json').read_bytes())
assert manifest['assets']['war3map.shd']['bytes'] == 512 * 512
assert scene['shadowColor'] == [170, 0, 0, 0]
anchors = {}
for definition in scene['shadows']:
    path = definition['texture']
    body = (base / manifest['assets'][path]['file']).read_bytes()
    width, height = struct.unpack_from('<II', body, 12)
    offset = struct.unpack_from('<I', body, 28)[0]
    origin = []
    for index, palette in enumerate(body[offset:offset + width * height]):
        blue, green, red, _ = body[156 + palette * 4:160 + palette * 4]
        if red == 255 and green == 0 and blue == 0:
            origin.append([index % width, index // width])
    assert len(origin) == 1
    assert definition['originPixel'] == origin[0], definition
    assert definition['width'] == width * 32
    assert definition['height'] == height * 32
    anchors[path] = origin[0]
assert anchors[r'replaceabletextures\shadows\shadowmoonwell.blp'] == [1, 7]
assert anchors[r'replaceabletextures\shadows\shadowancientprotector.blp'] == [2, 10]
units = [*combat['heroes'].values(), *combat['creeps']['sentinel'].values(), *combat['creeps']['scourge'].values(), combat['roshan']['unit'], *combat['neutralCamps']['units'].values()]
for definition in units:
    shadow = definition.get('shadow')
    if shadow:
        assert shadow['texture'] in manifest['assets']
        assert shadow['width'] > 0 and shadow['height'] > 0
assert combat['heroes']['sven']['shadow']['width'] == 100
assert combat['creeps']['sentinel']['ranged']['shadow']['texture'].endswith(r'\shadow.blp')
out = root / '.local/dota/validation/shadows'
out.mkdir(parents=True, exist_ok=True)
(out / 'source.json').write_text(json.dumps({'passed': True, 'anchors': anchors, 'shadowColor': scene['shadowColor'], 'units': {u['id']: u.get('shadow') for u in units}}, indent=2) + '\n')
print(json.dumps({'passed': True, 'buildingTextures': len(anchors), 'unitTypes': len(units)}))
