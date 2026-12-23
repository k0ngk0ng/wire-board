import json
from pathlib import Path
import re
import struct
import sys

from compile_classic_maps import digest, encode_png, read_source

ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/starcraft'


def decode_grp(data):
    if not isinstance(data, bytes) or len(data) < 6:
        raise ValueError('Plain GRP header is incomplete')
    count, width, height = struct.unpack_from('<HHH', data)
    if not count or not width or not height or count * width * height > 134217728 or 6 + count * 8 > len(data):
        raise ValueError('Plain GRP frame table or dimensions differ')
    frames = []
    for index in range(count):
        left, top, frame_width, frame_height, offset = struct.unpack_from('<BBBBI', data, 6 + index * 8)
        if left + frame_width > width or top + frame_height > height or offset < 6 + count * 8 or offset + frame_height * 2 > len(data):
            raise ValueError('Plain GRP frame rectangle or row table differs')
        pixels = bytearray(width * height)
        for y in range(frame_height):
            position = offset + struct.unpack_from('<H', data, offset + y * 2)[0]
            if position < offset + frame_height * 2:
                raise ValueError('Plain GRP row points into its row table')
            x = 0
            while x < frame_width:
                if position >= len(data):
                    raise ValueError('Plain GRP row is incomplete')
                code = data[position]
                position += 1
                size = code & (127 if code & 128 else 63 if code & 64 else 255)
                if not size or x + size > frame_width:
                    raise ValueError('Plain GRP run exceeds its row')
                target = (top + y) * width + left + x
                if code & 128:
                    pass
                elif code & 64:
                    if position >= len(data):
                        raise ValueError('Plain GRP repeat color is absent')
                    pixels[target:target + size] = bytes([data[position]]) * size
                    position += 1
                else:
                    if position + size > len(data):
                        raise ValueError('Plain GRP literal is incomplete')
                    pixels[target:target + size] = data[position:position + size]
                    position += size
                x += size
        frames.append(bytes(pixels))
    return width, height, frames


def split_frame(frame, width, height, palette):
    if len(palette) != 1024 or width < 1 or height < 1 or len(frame) != width * height:
        raise ValueError('Plain graphic palette or frame size differs')
    normal, team = bytearray(width * height * 4), bytearray(width * height * 4)
    for index, color in enumerate(frame):
        if not color:
            continue
        at = index * 4
        if color == 1:
            normal[at:at + 4] = b'\0\0\0\x60'
        else:
            normal[at:at + 4] = palette[color * 4:color * 4 + 3] + b'\xff'
            if 8 <= color <= 15:
                shade = 255 - (color - 8) * 24
                team[at:at + 4] = bytes([shade, shade, shade, 255])
    return bytes(normal), bytes(team)


def create_atlas(name, width, height, frames, palette, image_id):
    if not re.fullmatch('[a-z][a-z0-9-]*', name) or not frames or width < 1 or height < 1:
        raise ValueError('Plain graphic name or frames differ')
    columns = max(1, 1024 // width)
    atlas_width = columns * width
    atlas_height = ((len(frames) + columns - 1) // columns) * height
    normal, team = bytearray(atlas_width * atlas_height * 4), bytearray(atlas_width * atlas_height * 4)
    coordinates = []
    for index, frame in enumerate(frames):
        color, mask = split_frame(frame, width, height, palette)
        left, top = (index % columns) * width, (index // columns) * height
        coordinates.append([left, top])
        for row in range(height):
            target = ((top + row) * atlas_width + left) * 4
            source = row * width * 4
            normal[target:target + width * 4] = color[source:source + width * 4]
            team[target:target + width * 4] = mask[source:source + width * 4]
    entry = {'imageId': image_id, 'width': width, 'height': height, 'frames': coordinates, 'image': name + '.png', 'teamImage': name + '-team.png'}
    return entry, encode_png(atlas_width, atlas_height, normal), encode_png(atlas_width, atlas_height, team)


def image_filename(images, strings, image_id):
    if not isinstance(image_id, int) or not 0 <= image_id < 999 or len(images) != 37962:
        raise ValueError('Plain graphic image identity differs')
    filename = struct.unpack_from('<I', images, image_id * 4)[0]
    if len(strings) < 2 or not 1 <= filename <= struct.unpack_from('<H', strings)[0] or filename * 2 + 2 > len(strings):
        raise ValueError('Plain graphic filename identity differs')
    offset = struct.unpack_from('<H', strings, filename * 2)[0]
    if offset >= len(strings) or b'\0' not in strings[offset:]:
        raise ValueError('Plain graphic filename is incomplete')
    return 'resources/unit/' + strings[offset:].split(b'\0', 1)[0].decode('ascii').replace('\\', '/').lower()


def compile_graphics(check=False):
    inputs = json.loads((ROOT / 'games/starcraft/build/native-layer-inputs.json').read_text())
    if inputs.get('version') != 1 or not inputs.get('images'):
        raise ValueError('Plain graphics input catalog differs')
    palette = read_source(ROOT, inputs['palette'])
    tables = {name: read_source(ROOT, entry) for name, entry in inputs['tables'].items()}
    files, registry, pending, count = [], {}, {}, 0
    for source in inputs['images']:
        image_id = source['imageId']
        if image_id in registry or image_filename(tables['images'], tables['strings'], image_id) != source['source'].lower():
            raise ValueError('Plain graphic identity is duplicated or mapped to another file')
        if 'unitId' in source:
            unit = source['unitId']
            if not isinstance(unit, int) or not 0 <= unit < 228:
                raise ValueError('Plain graphic unit identity differs')
            graphic = tables['units'][unit]
            sprite = struct.unpack_from('<H', tables['flingy'], graphic * 2)[0]
            if struct.unpack_from('<H', tables['sprites'], sprite * 2)[0] != image_id:
                raise ValueError('Plain graphic unit and image mapping differ')
        width, height, frames = decode_grp(read_source(ROOT, source['input']))
        entry, normal, team = create_atlas(source['name'], width, height, frames, palette, image_id)
        entry['directional'] = bool(tables['images'][3996 + image_id])
        entry['source'] = source['input']
        for name, body in [(entry['image'], normal), (entry['teamImage'], team)]:
            if name in pending:
                raise ValueError('Plain graphic output is duplicated')
            pending[name] = body
            files.append({'path': name, 'bytes': len(body), 'sha256': digest(body), 'mime': 'image/png'})
        registry[image_id] = entry
        count += len(frames)
    manifest = {'version': 1, 'reference': 'public classic GRP image layers', 'provenance': inputs['provenance'], 'palette': inputs['palette'], 'tables': inputs['tables'], 'images': registry, 'files': files, 'runtimeIntegrated': False}
    pending['manifest.json'] = (json.dumps(manifest, separators=(',', ':')) + '\n').encode()
    directory = BASE / 'layers'
    directory.mkdir(parents=True, exist_ok=True)
    for name, body in pending.items():
        path = directory / name
        if check:
            if not path.is_file() or path.read_bytes() != body:
                raise ValueError('Compiled plain graphic differs: ' + name)
        elif not path.is_file() or path.read_bytes() != body:
            path.write_bytes(body)
    return {'passed': True, 'images': len(registry), 'frames': count, 'files': len(files), 'checkedOnly': check, 'runtimeIntegrated': False}


if __name__ == '__main__':
    print(json.dumps(compile_graphics('--check' in sys.argv), separators=(',', ':')))
