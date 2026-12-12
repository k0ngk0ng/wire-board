from pathlib import Path
import hashlib
import json
import struct
import subprocess
import zlib

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/cover'
out.mkdir(parents=True, exist_ok=True)
logical = '/game-covers/dota.png'
relative = 'games/dota/assets/public' + logical
cover = (root / relative).read_bytes()
assert cover[:8] == b'\x89PNG\r\n\x1a\n'
width, height, depth, colors = struct.unpack_from('>IIBB', cover, 16)
assert (width, height, depth, colors) == (480, 285, 8, 2)
digest = hashlib.sha256(cover).hexdigest()
record = {'sha256': digest, 'key': 'bga/dota/' + digest + '.png', 'bytes': len(cover), 'mime': 'image/png'}
assert json.loads((root / 'assets/game-covers.json').read_bytes())['games']['dota'] == {'width': width, 'height': height, 'path': logical}
assert json.loads((root / 'assets/resources.json').read_bytes())['files'][relative] == record
assert json.loads((root / 'assets/external-resources.json').read_bytes())['files'][logical] == record
assert json.loads((root / 'web/src/ui/published-images.json').read_bytes())[logical] == record['key']
stream = bytearray()
offset = 8
while offset < len(cover):
    length, kind = struct.unpack_from('>I4s', cover, offset)
    payload = cover[offset + 8:offset + 8 + length]
    assert zlib.crc32(kind + payload) == struct.unpack_from('>I', cover, offset + 8 + length)[0]
    if kind == b'IDAT':
        stream.extend(payload)
    offset += 12 + length
pixels = zlib.decompress(stream)
assert len(pixels) == (width * 3 + 1) * height
screen = root / '.local/dota/assets/loading-screen.jpg'
raw = subprocess.check_output(['djpeg', '-ppm', str(screen)])
assert raw.startswith(b'P6\n1024 768\n255\n')
body = raw.split(b'\n', 3)[3]
for left, top, right, bottom in [(0, 0, 480, 285), (310, 0, 480, 92), (0, 140, 155, 282)]:
    error = []
    for y in range(top, bottom, 2):
        assert pixels[y * (width * 3 + 1)] == 0
        for x in range(left, right, 2):
            col, row = 155 + (9 * x + 4) // 5, (9 * y + 4) // 5
            for channel in range(3):
                error.append(abs(pixels[y * (width * 3 + 1) + 1 + 3 * x + channel] - body[(row * 1024 + col) * 3 + channel]))
    assert sum(error) < 15 * len(error)
result = {'passed': True, 'original': hashlib.sha256(screen.read_bytes()).hexdigest(), 'width': width, 'height': height, 'record': record}
(out / 'result.json').write_text(json.dumps(result, indent=2))
print(json.dumps(result))
