import argparse
import hashlib
import json
from pathlib import Path
from compile_classic_maps import encode_png, read_source
from construction_graphics import indexed_png

ROOT = Path(__file__).resolve().parents[3]


def digest(body):
    return hashlib.sha256(body).hexdigest()


def compile_cursors(check):
    source = ROOT / 'games/starcraft/build/cursor-inputs.json'
    inputs = json.loads(source.read_bytes())
    if inputs['version'] != 1 or inputs['provenance']['hotspot'] != [63, 63]:
        raise ValueError('Cursor source identity differs')
    bodies = {Path(item['path']).name: read_source(ROOT, item) for item in inputs['files']}
    sequences = json.loads(bodies['cursors.json'])
    pixels = bytearray(1024 * 320 * 4)
    frames = {}
    index = 0
    for name, sequence in sequences.items():
        frames[name] = []
        for item in sequence:
            width, height, raw, palette = indexed_png(bodies[Path(item['sprite']).name])
            if (width, height) != (128, 128) or item['center'] != {'x': 63, 'y': 63} or item['duration'] != 5:
                raise ValueError('Cursor source geometry differs')
            left, top = index % 16 * 64, index // 16 * 64
            if index >= 80:
                raise ValueError('Cursor frame budget exceeded')
            for y in range(height):
                for x in range(width):
                    color = palette[raw[y * (width + 1) + x + 1]]
                    if not color[3]:
                        continue
                    if not 31 <= x < 95 or not 31 <= y < 95:
                        raise ValueError('Cursor crop loses visible source pixels')
                    at = ((top + y - 31) * 1024 + left + x - 31) * 4
                    pixels[at:at + 4] = color
            frames[name].append({'x': left, 'y': top, 'width': 64, 'height': 64, 'hotspotX': 32, 'hotspotY': 32, 'duration': 210})
            index += 1
    data = {'version': 1, 'image': 'cursors.png', 'frames': frames, 'provenance': inputs['provenance']}
    outputs = {'cursors.png': encode_png(1024, 320, pixels), 'cursors.json': (json.dumps(data, separators=(',', ':')) + '\n').encode()}
    manifest = {'version': 1, 'inputsSHA256': digest(source.read_bytes()), 'files': [{'path': name, 'bytes': len(body), 'sha256': digest(body)} for name, body in outputs.items()]}
    outputs['manifest.json'] = (json.dumps(manifest, separators=(',', ':')) + '\n').encode()
    folder = ROOT / '.local/starcraft/layers/cursors'
    folder.mkdir(parents=True, exist_ok=True)
    for name, body in outputs.items():
        target = folder / name
        if check:
            if not target.is_file() or target.read_bytes() != body:
                raise ValueError('Cursor output differs: ' + name)
        else:
            target.write_bytes(body)
    return {'passed': True, 'frames': index, 'sequences': len(frames), 'bytes': sum(len(body) for body in outputs.values()), 'archiveAccess': False}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    print(json.dumps(compile_cursors(args.check)))
