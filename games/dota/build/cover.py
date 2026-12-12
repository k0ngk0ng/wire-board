from pathlib import Path
import hashlib
import json
import struct
import subprocess
import zlib


def chunk(name, data):
    return struct.pack('>I', len(data)) + name + data + struct.pack('>I', zlib.crc32(name + data))


def weights(index):
    start = index * 9
    stop = start + 9
    return [(pos, min(stop, pos * 5 + 5) - max(start, pos * 5)) for pos in range(start // 5, (stop + 4) // 5)]


def cover_bytes(screen):
    ppm = subprocess.check_output(['djpeg', '-ppm', str(screen)])
    header = b'P6\n1024 768\n255\n'
    if not ppm.startswith(header) or len(ppm) != len(header) + 1024 * 768 * 3:
        raise ValueError('Unexpected loading screen dimensions')
    body = memoryview(ppm)[len(header):]
    cols = [weights(x) for x in range(480)]
    pixels = bytearray()
    for y in range(285):
        rows = weights(y)
        pixels.append(0)
        for column in cols:
            red = green = blue = 0
            for row, dy in rows:
                for col, dx in column:
                    start = (row * 1024 + 155 + col) * 3
                    weight = dx * dy
                    red += weight * body[start]
                    green += weight * body[start + 1]
                    blue += weight * body[start + 2]
            pixels.extend(((red + 40) // 81, (green + 40) // 81, (blue + 40) // 81))
    info = struct.pack('>IIBBBBB', 480, 285, 8, 2, 0, 0, 0)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', info) + chunk(b'IDAT', zlib.compress(pixels, 9)) + chunk(b'IEND', b'')


def build_cover():
    root = Path(__file__).resolve().parents[3]
    target = root / 'games/dota/assets/public/game-covers/dota.png'
    target.parent.mkdir(parents=True, exist_ok=True)
    data = cover_bytes(root / '.local/dota/assets/loading-screen.jpg')
    if target.is_symlink() or target.resolve() != target:
        raise ValueError('Invalid DotA cover destination')
    if not target.exists() or target.read_bytes() != data:
        target.write_bytes(data)
    sha = hashlib.sha256(data).hexdigest()
    return {'bytes': len(data), 'sha256': sha, 'mime': 'image/png', 'key': 'bga/dota/' + sha + '.png'}


if __name__ == '__main__':
    print(json.dumps(build_cover()))
