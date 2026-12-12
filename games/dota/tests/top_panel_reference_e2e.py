import hashlib
import json
from pathlib import Path
import struct
import zlib


ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/top-panel'
OUT.mkdir(parents=True, exist_ok=True)


def top_rows(path):
    data = path.read_bytes()
    assert data[:8] == b'\x89PNG\r\n\x1a\n'
    width, height, depth, kind, compression, filter_mode, interlace = struct.unpack_from('>IIBBBBB', data, 16)
    assert kind in [2, 6] and (depth, compression, filter_mode, interlace) == (8, 0, 0, 0)
    stride = 4 if kind == 6 else 3
    length = width * stride
    cursor = 8
    compressed = bytearray()
    while cursor < len(data):
        size, name = struct.unpack_from('>I4s', data, cursor)
        if name == b'IDAT':
            compressed.extend(data[cursor + 8:cursor + 8 + size])
        cursor += size + 12
    body = zlib.decompressobj().decompress(compressed, (length + 1) * 100)
    previous = bytearray(length)
    rows = []
    for offset in range(0, len(body), length + 1):
        mode = body[offset]
        assert mode in range(5)
        row = bytearray(body[offset + 1:offset + length + 1])
        for index in range(length):
            left = row[index - stride] if index >= stride else 0
            above = previous[index]
            corner = previous[index - stride] if index >= stride else 0
            if mode == 4:
                p = left + above - corner
                first, second, third = abs(p - left), abs(p - above), abs(p - corner)
                predict = left if first <= second and first <= third else above if second <= third else corner
            else:
                predict = [0, left, above, (left + above) // 2][mode]
            row[index] = (row[index] + predict) & 255
        previous = row
        rows.append(row)
    return width, height, stride, rows, hashlib.sha256(data).hexdigest()


def measure(path):
    width, height, stride, rows, digest = top_rows(path)

    def bounds(left, right, low, high, matches):
        points = [(x, y) for y in range(low, high) for x in range(left, right) if matches(*rows[y][x * stride:x * stride + 3])]
        assert points, (left, right, low, high)
        xs, ys = zip(*points)
        return [min(xs), min(ys), max(xs) + 1, max(ys) + 1]

    def gray(red, green, blue):
        return min(red, green, blue) >= 120 and max(red, green, blue) - min(red, green, blue) <= 10

    assert (width, height) == (1920, 1080)
    result = {
        'sha256': digest, 'size': [width, height],
        'gold': bounds(1106, 1150, 3, 36, lambda r, g, b: r > 160 and g > 120 and b < 130),
        'clock': bounds(1312, 1356, 3, 36, lambda r, g, b: r < 110 and g > 90 and b > 138),
        'numbers': [bounds(x, y, 6, 34, gray) for x, y in [(1200, 1290), (1430, 1498), (1640, 1708), (1770, 1880)]],
    }
    if path.name != 'original-map-first-hud.png':
        result['board'] = bounds(1598, 1918, 44, 81, lambda r, g, b: r > 150 and g > 100 and b < 80)
    return result


def main():
    panel = json.loads((OUT / 'data.json').read_bytes())
    report = {'passed': False, 'references': {}}
    try:
        for name in ['original-map-first-hud.png', 'runtime-live-spawncreeps-open.png', 'runtime-i70-hud.png']:
            sample = measure(OUT.parent / 'native-session' / name)
            report['references'][name] = sample
            width, height = sample['size']
            for index, key in enumerate(['gold', 'clock']):
                rect = sample[key]
                icon = panel['icons'][index]
                dx = (rect[0] + rect[2]) / 2 - (icon['left'] + icon['size'] / 2) * width / 1600
                dy = (rect[1] + rect[3]) / 2 - (icon['top'] + icon['size'] / 2) * height / 1200
                assert abs(dx) < 1 and abs(dy) < 1
                sample[key + 'CenterErrorPixels'] = [dx, dy]
            bar = panel['bar']
            for box, inset in zip(sample['numbers'][:3], bar['right'][:3]):
                assert abs(box[2] - width + inset * width / 1600) <= 2
                assert abs((box[1] + box[3]) / 2 - (bar['top'] + bar['textHeight'] / 2) * height / 1200) <= 1
            version = sample['numbers'][-1]
            assert abs((version[0] + version[2]) / 2 - width + (bar['right'][3] + bar['versionWidth'] / 2) * width / 1600) <= 1
            if 'board' in sample:
                board = panel['board']
                assert abs((sample['board'][1] + sample['board'][3]) / 2 - (bar['height'] + board['buttonSize'] / 2) * height / 1200) <= 2
        report['passed'] = True
    finally:
        (OUT / 'native-reference.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({'passed': True, 'screens': len(report['references'])}))


if __name__ == '__main__':
    main()
