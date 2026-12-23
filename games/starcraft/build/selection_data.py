import hashlib
import json
from pathlib import Path
import struct
import sys
from compile_classic_maps import read_source
from plain_graphics import decode_grp

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
TARGET = ROOT / 'games/starcraft/web/selection-data.json'
INPUTS = ROOT / 'games/starcraft/build/selection-inputs.json'


def compile_selection(check=False):
    source = json.loads(INPUTS.read_text())
    if source.get('version') != 1 or len(source.get('circles', [])) != 10:
        raise ValueError('Selection source catalog differs')
    tables = {name: read_source(ROOT, record) for name, record in source['tables'].items()}
    if [len(tables[name]) for name in ['units', 'flingy', 'sprites']] != [19876, 3135, 3229]:
        raise ValueError('Selection table shape differs')
    circles = []
    for index, record in enumerate(source['circles']):
        if record['imageId'] != 561 + index or not record['input']['path'].startswith('.local/starcraft/research/ui-selection/plain/o'):
            raise ValueError('Selection circle identity differs')
        body = read_source(ROOT, record['input'])
        width, height, frames = decode_grp(body)
        if len(frames) != 1:
            raise ValueError('Selection circle must have one complete frame')
        if any(value >= 8 for value in frames[0]):
            raise ValueError('Selection circle color indices differ')
        runs = []
        for y in range(height):
            x = 0
            while x < width:
                if frames[0][y * width + x] == 0:
                    x += 1
                    continue
                start = x
                while x < width and frames[0][y * width + x] != 0:
                    x += 1
                runs.append([start, y, x - start])
        circles.append({'imageId': record['imageId'], 'width': width, 'height': height, 'frameLeft': body[6], 'frameTop': body[7], 'frameWidth': body[8], 'frameHeight': body[9], 'maskRuns': runs, 'source': record['input']})
    catalog = json.loads((ROOT / '.local/starcraft/assets/catalog-source.json').read_text())
    kinds = {}
    for kind, entry in catalog.items():
        unit = entry['id']
        if not isinstance(unit, int) or not 0 <= unit < 228:
            raise ValueError('Selection unit identity differs')
        graphic = tables['units'][unit]
        sprite = struct.unpack_from('<H', tables['flingy'], graphic * 2)[0]
        if not 0 <= sprite < 517:
            raise ValueError('Selection sprite identity differs')
        if sprite < 130:
            kinds[kind] = None
            continue
        index = sprite - 130
        circle = tables['sprites'][2455 + index]
        if circle >= len(circles):
            raise ValueError('Selection circle index differs')
        raw_width = tables['sprites'][1034 + index]
        position = tables['sprites'][2842 + index]
        frame_height = circles[circle]['frameHeight']
        kinds[kind] = {'sprite': sprite, 'rawWidth': raw_width, 'width': max(19, raw_width - (raw_width - 1) % 3), 'circle': 561 + circle, 'circleHeight': frame_height, 'circleVpos': position, 'offsetY': position + frame_height // 2 + 8}
    colors = source['colors']
    if len(colors) != 19 or any(len(color) != 3 or any(not isinstance(value, int) or not 0 <= value <= 255 for value in color) for color in colors) or colors[:3] != [[36, 152, 36]] * 3 or colors[18] != [8, 8, 8]:
        raise ValueError('Observed selection colors differ')
    if source['ownCircleColor'] != [36, 152, 36]:
        raise ValueError('Observed own selection color differs')
    data = {'version': 1, 'reference': 'Public sprite tables and ordinary selection GRP headers; native1.16.1 Tank geometry and full-green pixels', 'nativeAllColorsVerified': False, 'colorEvidence': source['colorEvidence'], 'colors': colors, 'ownCircleColor': source['ownCircleColor'], 'ownCircleEvidence': source['ownCircleEvidence'], 'kinds': kinds, 'circles': circles, 'sources': source['tables'], 'rejectedSources': source['rejectedSources']}
    text = json.dumps(data, separators=(',', ':')) + '\n'
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    if check:
        if TARGET.read_text() != text:
            raise ValueError('Compiled selection geometry is stale')
    else:
        TARGET.write_text(text)
    report = {'passed': True, 'kinds': len(kinds), 'circles': len(circles), 'nativeAllColorsVerified': False, 'bytes': len(text.encode()), 'sha256': hashlib.sha256(text.encode()).hexdigest(), 'checkedOnly': check}
    output = ROOT / '.local/starcraft/validation/selection'
    output.mkdir(parents=True, exist_ok=True)
    (output / 'data-build.json').write_text(json.dumps(report, indent=2) + '\n')
    return report


if __name__ == '__main__':
    print(json.dumps(compile_selection('--check' in sys.argv)))
