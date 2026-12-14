import hashlib
import importlib.util
import json
import struct
from pathlib import Path

root = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location("dota_archive", root / "games/dota/build/archive.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
assert module.decompress(bytes.fromhex("0800048224258f807f"), 13) == b"AIAIAIAIAIAIA"
store = module.AssetStore(root)
script = store.read(r"scripts\war3map.j")
assert hashlib.sha256(script).hexdigest() == "0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347"
terrain = store.read("war3map.w3e")
assert hashlib.sha256(terrain).hexdigest() == "bdbe648a3df4873e4ffb5677ebf651f4f97420fe83f8a79dd6868defe00ae3e7"
model = store.read(r"units\orc\hellscream\hellscream.mdx")
assert len(model) == 67219 and model[:4] == b"MDLX"
scene_archive = module.Archive(root / '.local/dota/assets/scene.w3x', root)
assert hashlib.sha256(scene_archive.read('war3map.w3e')).hexdigest() == hashlib.sha256(terrain).hexdigest()
assert not scene_archive.contains(r'scripts\war3map.j')
manifest_path = root / ".local/dota/assets/manifest.json"
manifest = json.loads(manifest_path.read_bytes())
assert manifest["version"] == 1
assert r"ui\cursor\nightelfcursor.mdx" in manifest['assets']
assert r"ui\cursor\nightelfcursor.blp" in manifest['assets']
terrain_group = set(manifest['groups']['terrain'])
assert {r"replaceabletextures\cliff\c_cliff0.blp", r"replaceabletextures\cliff\c_cliff1.blp"} <= terrain_group & manifest['assets'].keys()
assert not {r"replaceabletextures\cliff\cliff0.blp", r"replaceabletextures\cliff\cliff1.blp"} & terrain_group
assert r"units\demon\felgaurdblue\felgaurdblue.mdx" in manifest["assets"]
assert r"ui\console\nightelf\nightelfuitile01.blp" in manifest["assets"]
assert r"war3map.wpm" in manifest["assets"]
assert not any(r"ui\console\human" in name or r"ui\console\undead" in name for name in manifest["assets"])
scene = json.loads((manifest_path.parent / 'scene.json').read_bytes())
assert scene['water']['waterID'] == 'CSha'
assert scene['water']['numTex'] == '45'
assert len(scene['water']['frames']) == 45
assert all(name in manifest['assets'] and name in manifest['groups']['terrain'] for name in scene['water']['frames'])
assert manifest['assets']['dota-pathing.bin']['bytes'] == 262160
assert len(scene['taverns']) == 12
assert scene['taverns']['n01B']['displayName'] == 'Strength (Sentinel - 1)'
assert scene['taverns']['n0LH']['displayName'] == 'Intelligence (Scourge - 2)'
assert len(scene['units']) == 121
assert [(u['x'], u['y']) for u in scene['units'] if u['type'] == 'uC74'] == [(-4544, 1152), (3200, -64)]
assert set(scene['heroes']) == {'H001'}
assert {'D000', 'D001', 'D009', 'D00B'} <= scene['doodadTypes'].keys()
for unit in scene['units']:
    assert unit['model'].lower() in manifest['assets'], unit['model']
assert manifest["groups"]["hud"]
assert manifest["groups"]["models"]
assert manifest["groups"]["terrain"]
for name, record in manifest["assets"].items():
    assert name == name.lower().replace("/", "\\")
    data = (manifest_path.parent / record["file"]).read_bytes()
    assert hashlib.sha256(data).hexdigest() == record["sha256"]
    assert len(data) == record["bytes"]
missing_textures = set()
for name, record in manifest['assets'].items():
    if name.endswith('.mdx'):
        data = (manifest_path.parent / record['file']).read_bytes()
        offset = 4
        while offset < len(data):
            chunk, length = struct.unpack_from('<4sI', data, offset)
            if chunk == b'TEXS':
                for kind, raw, flags in struct.iter_unpack('<I260sI', data[offset + 8:offset + 8 + length]):
                    texture = raw.partition(b'\0')[0].decode('ascii').lower().replace('/', '\\')
                    if texture and texture not in manifest['assets']:
                        missing_textures.add(texture)
            offset += 8 + length
assert not missing_textures, sorted(missing_textures)
report = {"passed": True, "assets": len(manifest["assets"]), "bytes": sum(item["bytes"] for item in manifest["assets"].values()), "groups": {name: len(items) for name, items in manifest["groups"].items()}}
destination = root / ".local/dota/validation/assets"
destination.mkdir(parents=True, exist_ok=True)
(destination / "result.json").write_text(json.dumps(report, indent=2) + "\n")
print(json.dumps(report))
