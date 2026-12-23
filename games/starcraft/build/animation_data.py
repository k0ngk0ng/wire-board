import hashlib
import json
from pathlib import Path
import struct
import sys
from audio_script import AudioScript

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
PLAIN = ROOT / '.local/starcraft/research/animation/public-walking'
OUTPUT = ROOT / 'games/starcraft/shared/animation-data.json'
REPORT = ROOT / '.local/starcraft/validation/animation'
EXPECTED = {
    'iscript': ('pyms-default-iscript.bin', 40482, 'cd35e04eaa8ea95cbbccc980bfaf4cae236f4b18b620dfb4a765822ec32c1cd0'),
    'images': ('pyms-images.dat', 37962, '6b6123e2cc6771d96f914fc9bb92d34da17cc3319dc02e2db0cd10b4f3d2efdc'),
    'sprites': ('pyms-sprites.dat', 3229, '3e5ea29bf9937558d0a3a302cd85852c220cd126ec049c0da176c77739bb4a71'),
    'units': ('pyms-units.dat', 19876, 'da2ee6f116b77329048ec6be9e02721a527fde23d4b05b1b1336e634490abcba'),
    'flingy': ('pyms-flingy.dat', 3135, '89013fa6d81edad96b68efcfc0bb5342f1c7fa2ef7a0880a71b0169eab13d1ad')
}
SOURCES = {}
BODIES = {}
for name, (filename, length, digest) in EXPECTED.items():
    body = (PLAIN / filename).read_bytes()
    if len(body) != length or hashlib.sha256(body).hexdigest() != digest:
        raise ValueError('Public plaintext identity changed: ' + filename)
    BODIES[name] = body
    SOURCES[name] = {'filename': filename, 'bytes': length, 'sha256': digest}
PARSER = AudioScript.from_tables(BODIES['iscript'], BODIES['images'], BODIES['sprites'])
IMAGES = [[PARSER.image_scripts[image], BODIES['images'][3996 + image], BODIES['images'][5994 + image], BODIES['images'][6993 + image], BODIES['images'][7992 + image], BODIES['images'][8991 + image], struct.unpack_from('<I', BODIES['images'], image * 4)[0]] for image in range(999)]
CATALOG = json.loads((ROOT / '.local/starcraft/assets/catalog-source.json').read_text())
ATLASES = json.loads((ROOT / '.local/starcraft/assets/sprites.json').read_text())
KINDS = {}
GRP_COUNTS = {}
for kind, native in CATALOG.items():
    graphic = BODIES['units'][native['id']]
    sprite = struct.unpack_from('<H', BODIES['flingy'], graphic * 2)[0]
    image = PARSER.sprite_images[sprite]
    if image != native['imageId']:
        raise ValueError('Native image mapping changed: ' + kind)
    KINDS[kind] = image
    grp = IMAGES[image][6]
    count = len(ATLASES[kind]['frames'])
    if grp in GRP_COUNTS and GRP_COUNTS[grp] != count:
        raise ValueError('Inconsistent complete atlas frame count')
    GRP_COUNTS[grp] = count
FRAMES = {image: GRP_COUNTS[entry[6]] for image, entry in enumerate(IMAGES) if entry[6] in GRP_COUNTS}
LAYERS = json.loads((ROOT / 'games/starcraft/build/native-layer-inputs.json').read_text())
for source in LAYERS['images']:
    record = source['input']
    body = (ROOT / record['path']).read_bytes()
    if len(body) != record['bytes'] or hashlib.sha256(body).hexdigest() != record['sha256']:
        raise ValueError('Plain layer identity changed')
    FRAMES[source['imageId']] = struct.unpack_from('<H', body)[0]
TURRETS = {}
for kind, body_id, head_id, image_id, arc in [('goliath', 3, 4, 235, 32), ('siege-tank', 5, 6, 251, 128), ('siege-tank-deployed', 30, 31, 254, 128)]:
    body_graphic, head_graphic = BODIES['units'][body_id], BODIES['units'][head_id]
    head_sprite = struct.unpack_from('<H', BODIES['flingy'], head_graphic * 2)[0]
    if PARSER.sprite_images[head_sprite] != image_id:
        raise ValueError('Plain turret identity changed')
    TURRETS[kind] = {'unitId': body_id, 'turretId': head_id, 'imageId': image_id, 'bodyDirection': BODIES['units'][2244 + body_id] % 32, 'direction': BODIES['units'][2244 + head_id] % 32, 'bodyTurn': BODIES['flingy'][2508 + body_graphic], 'turn': BODIES['flingy'][2508 + head_graphic], 'arc': arc}
PENDING = [pc for entries in PARSER.headers.values() for pc in entries if pc]
PROGRAM = {}
while PENDING:
    pc = PENDING.pop()
    if pc in PROGRAM:
        continue
    if not 0 < pc < len(BODIES['iscript']):
        raise ValueError('Invalid original byte program counter')
    opcode, arguments, following = PARSER.decode(pc)
    PROGRAM[pc] = [opcode, following, *arguments]
    if opcode == 7:
        PENDING.append(arguments[0])
    elif opcode in [30, 53, 57, 58, 59, 60, 63]:
        PENDING.extend([following, arguments[-1]])
    elif opcode not in [22, 48, 54]:
        PENDING.append(following)
DATA = {'formatVersion': 1, 'reference': 'StarCraft: Brood War 1.16.1 public plaintext image programs', 'pcUnit': 'original-byte-offset', 'sources': SOURCES, 'kinds': KINDS, 'frameCounts': FRAMES, 'turrets': TURRETS, 'images': IMAGES, 'sprites': list(PARSER.sprite_images), 'scripts': PARSER.headers, 'program': dict(sorted(PROGRAM.items()))}
TEXT = json.dumps(DATA, separators=(',', ':'), ensure_ascii=False) + '\n'
OUTPUT.parent.mkdir(parents=True, exist_ok=True)
REPORT.mkdir(parents=True, exist_ok=True)
if '--check' in sys.argv:
    if OUTPUT.read_text() != TEXT:
        raise ValueError('Compiled original image program data is stale')
else:
    OUTPUT.write_text(TEXT)
RESULT = {'passed': True, 'sources': SOURCES, 'scripts': len(PARSER.headers), 'images': len(IMAGES), 'instructions': len(PROGRAM), 'kinds': len(KINDS), 'bytes': len(TEXT.encode()), 'sha256': hashlib.sha256(TEXT.encode()).hexdigest(), 'checkedOnly': '--check' in sys.argv}
(REPORT / 'data-build.json').write_text(json.dumps(RESULT, indent=2) + '\n')
print(json.dumps(RESULT))
