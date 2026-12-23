import hashlib
import json
from pathlib import Path
import struct
import sys
import zlib

ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/starcraft'
sys.path.insert(0, str(ROOT / 'games/starcraft/build'))
import plain_graphics as compiler

REPORT = {'passed': False, 'cases': []}
INPUTS = json.loads((ROOT / 'games/starcraft/build/native-layer-inputs.json').read_text())
PALETTE = compiler.read_source(ROOT, INPUTS['palette'])


def scenario(name, run):
    row = {'name': name, 'passed': False}
    run(row)
    row['passed'] = True
    REPORT['cases'].append(row)


def rejected(run):
    try:
        run()
    except (ValueError, TypeError):
        return
    raise AssertionError('Invalid plain graphic was accepted')


def fixture():
    return struct.pack('<HHHBBBBIHH', 1, 4, 2, 0, 0, 4, 2, 14, 4, 8) + bytes([2, 8, 9, 130, 68, 1])


def mixed_rows(row):
    width, height, frames = compiler.decode_grp(fixture())
    assert (width, height) == (4, 2)
    assert frames == [bytes([8, 9, 0, 0, 1, 1, 1, 1])]
    normal, team = compiler.split_frame(frames[0], width, height, PALETTE)
    assert normal[:4] == PALETTE[32:35] + b'\xff'
    assert normal[4:8] == PALETTE[36:39] + b'\xff'
    assert normal[8:16] == b'\0' * 8
    assert normal[16:] == b'\0\0\0\x60' * 4
    assert team[:8] == bytes([255, 255, 255, 255, 231, 231, 231, 255])
    assert team[8:] == b'\0' * 24
    row['pixels'] = 8


scenario('literal-transparent-repeat-shadow-and-team-shades', mixed_rows)


def malformed(row):
    original = fixture()
    variants = [original[:5], original[:13], original[:16], original[:-1], original[:18] + b'\0' + original[19:], original[:18] + bytes([133]) + original[19:], original[:18] + bytes([69, 1]) + original[20:], original[:18] + bytes([5, 1, 2, 3, 4, 5])]
    for offset, data in [(0, b'\0\0'), (2, b'\0\0'), (4, b'\0\0'), (6, b'\x01'), (10, struct.pack('<I', 65535)), (14, struct.pack('<H', 65535))]:
        variants.append(original[:offset] + data + original[offset + len(data):])
    for data in variants:
        rejected(lambda data=data: compiler.decode_grp(data))
    rejected(lambda: compiler.split_frame(b'\1', 1, 1, PALETTE[:-1]))
    rejected(lambda: compiler.split_frame(b'\1', 2, 1, PALETTE))
    row['rejected'] = len(variants) + 2


scenario('invalid-headers-rectangles-rle-and-palette-are-rejected', malformed)


def decode_png(data):
    assert data[:8] == b'\x89PNG\r\n\x1a\n'
    width, height, depth, color = struct.unpack_from('>IIBB', data, 16)
    assert (depth, color) == (8, 6)
    parts = []
    offset = 8
    while offset + 12 <= len(data):
        length = struct.unpack_from('>I', data, offset)[0]
        if data[offset + 4:offset + 8] == b'IDAT':
            parts.append(data[offset + 8:offset + 8 + length])
        offset += length + 12
    rows = zlib.decompress(b''.join(parts))
    stride = width * 4 + 1
    assert len(rows) == stride * height
    assert all(rows[row * stride] == 0 for row in range(height))
    return width, height, b''.join(rows[row * stride + 1:(row + 1) * stride] for row in range(height))


def existing_bodies(row):
    sprites = json.loads((BASE / 'assets/sprites.json').read_text())
    counts = {'goliath': 170, 'siege-tank': 51, 'siege-tank-deployed': 6}
    checked = 0
    for kind, count in counts.items():
        entry = next(value for value in INPUTS['images'] if value.get('baseline') == kind)
        width, height, frames = compiler.decode_grp(compiler.read_source(ROOT, entry['input']))
        assert len(frames) == count
        built, normal, team = compiler.create_atlas(entry['name'], width, height, frames, PALETTE, entry['imageId'])
        original = sprites[kind]
        assert built['frames'] == original['frames']
        assert built['width'] == original['width'] and built['height'] == original['height']
        for body, name in [(normal, original['image']), (team, original['teamImage'])]:
            previous = (BASE / 'assets' / name).read_bytes()
            assert decode_png(body) == decode_png(previous)
            assert hashlib.sha256(body).digest() == hashlib.sha256(previous).digest()
        checked += count
    row['frames'] = checked
    row['unchangedAtlases'] = 6


scenario('all-227-native-body-frames-and-six-existing-atlases-are-identical', existing_bodies)


def turret_identity(row):
    plain = BASE / 'research/animation/public-walking'
    units = (plain / 'pyms-units.dat').read_bytes()
    flingy = (plain / 'pyms-flingy.dat').read_bytes()
    sprites = (plain / 'pyms-sprites.dat').read_bytes()
    images = (plain / 'pyms-images.dat').read_bytes()
    strings = (plain / 'pyms-images.tbl').read_bytes()
    expected = {235: (4, 187, 76), 251: (6, 17, 128), 254: (31, 102, 128)}
    for image_id, (unit_id, count, size) in expected.items():
        entry = next(value for value in INPUTS['images'] if value['imageId'] == image_id)
        sprite = struct.unpack_from('<H', flingy, units[unit_id] * 2)[0]
        assert struct.unpack_from('<H', sprites, sprite * 2)[0] == image_id
        filename_id = struct.unpack_from('<I', images, image_id * 4)[0]
        offset = struct.unpack_from('<H', strings, filename_id * 2)[0]
        name = strings[offset:].split(b'\0', 1)[0].decode('ascii').lower()
        assert entry['source'].lower() == 'resources/unit/' + name.replace('\\', '/')
        width, height, frames = compiler.decode_grp(compiler.read_source(ROOT, entry['input']))
        assert (width, height, len(frames)) == (size, size, count)
        assert all(len(frame) == width * height and any(frame) for frame in frames)
    row['turretImages'] = 3
    row['turretFrames'] = 306


scenario('all-turret-identities-follow-independent-plaintext-dat-and-tbl', turret_identity)


def complete_package(row):
    result = compiler.compile_graphics()
    compiler.compile_graphics(check=True)
    manifest = json.loads((BASE / 'layers/manifest.json').read_text())
    assert result['frames'] == 543
    assert len(manifest['images']) == 7 and len(manifest['files']) == 14
    assert manifest['runtimeIntegrated'] is False
    assert set(map(int, manifest['images'])) == {234, 235, 250, 251, 253, 254, 526}
    for entry in manifest['files']:
        body = (BASE / 'layers' / entry['path']).read_bytes()
        assert len(body) == entry['bytes'] and hashlib.sha256(body).hexdigest() == entry['sha256']
        decode_png(body)
    row['frames'] = result['frames']
    row['images'] = 7
    row['files'] = 14
    row['repeatable'] = True


scenario('complete-pinned-package-and-repeatable-check', complete_package)
REPORT['passed'] = True
print(json.dumps(REPORT, separators=(',', ':')))
