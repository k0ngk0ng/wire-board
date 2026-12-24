import argparse
import hashlib
import json
from pathlib import Path
import struct
import zlib
from plain_graphics import create_atlas, decode_grp
from compile_classic_maps import encode_png

ROOT = Path(__file__).resolve().parents[3]


def digest(body):
    return hashlib.sha256(body).hexdigest()


def source(record):
    path = (ROOT / record['path']).resolve()
    if not path.is_relative_to(ROOT) or not path.is_file() or not 0 < record['bytes'] <= 8388608:
        raise ValueError('Construction source boundary differs')
    body = path.read_bytes()
    if len(body) != record['bytes'] or digest(body) != record['sha256']:
        raise ValueError('Construction source digest differs')
    return body


def indexed_png(body):
    if body[:8] != b'\x89PNG\r\n\x1a\n':
        raise ValueError('Construction PNG signature differs')
    at, chunks = 8, {}
    while at + 12 <= len(body):
        size = struct.unpack_from('>I', body, at)[0]
        kind = body[at + 4:at + 8]
        if at + 12 + size > len(body):
            raise ValueError('Construction PNG is truncated')
        value = body[at + 8:at + 8 + size]
        if zlib.crc32(kind + value) != struct.unpack_from('>I', body, at + 8 + size)[0]:
            raise ValueError('Construction PNG CRC differs')
        chunks.setdefault(kind, []).append(value)
        at += size + 12
    if at != len(body) or len(chunks.get(b'IHDR', [])) != 1 or b'IEND' not in chunks:
        raise ValueError('Construction PNG envelope differs')
    width, height, depth, colors, compression, filtering, interlace = struct.unpack('>IIBBBBB', chunks[b'IHDR'][0])
    if not 0 < width <= 4096 or not 0 < height <= 4096 or (depth, colors, compression, filtering, interlace) != (8, 3, 0, 0, 0):
        raise ValueError('Construction PNG format differs')
    maximum = (width + 1) * height
    decoder = zlib.decompressobj()
    raw = decoder.decompress(b''.join(chunks.get(b'IDAT', [])), maximum + 1)
    if len(raw) != maximum or not decoder.eof or any(raw[row * (width + 1)] for row in range(height)):
        raise ValueError('Construction PNG scanlines differ')
    palette = b''.join(chunks.get(b'PLTE', []))
    alpha = b''.join(chunks.get(b'tRNS', []))
    if not 0 < len(palette) <= 768 or len(palette) % 3 or len(alpha) > len(palette) // 3:
        raise ValueError('Construction PNG palette differs')
    colors = [palette[index * 3:index * 3 + 3] + bytes([alpha[index] if index < len(alpha) else 255]) for index in range(len(palette) // 3)]
    return width, height, raw, colors


def composite(entry, image, shades):
    width, height = entry['width'], entry['height']
    if type(width) is not int or type(height) is not int or not 0 < width <= 256 or not 0 < height <= 256:
        raise ValueError('Construction crop size differs')
    source_width, source_height, pixels, palette = image
    mapped = []
    for color in palette:
        nearest = min(range(8), key=lambda index: sum(abs(color[part] - shades[index][part]) for part in range(3)))
        team = entry['team'] and color[3] > 0 and max(abs(color[part] - shades[nearest][part]) for part in range(3)) <= 16
        mapped.append((b'\0\0\0\0', bytes([255 - nearest * 24] * 3 + [color[3]])) if team else (color, b'\0\0\0\0'))
    frames = []
    for left, top in entry['rects']:
        if type(left) is not int or type(top) is not int or min(left, top) < 0 or left + width > source_width or top + height > source_height:
            raise ValueError('Construction crop leaves source image')
        normal, team = bytearray(width * height * 4), bytearray(width * height * 4)
        for row in range(height):
            for column in range(width):
                index = pixels[(top + row) * (source_width + 1) + left + column + 1]
                if index >= len(mapped):
                    raise ValueError('Construction palette index differs')
                offset = (row * width + column) * 4
                normal[offset:offset + 4], team[offset:offset + 4] = mapped[index]
        frames.append((normal, team))
    return width, height, frames


def pack(name, width, height, frames):
    columns = max(1, 1024 // width)
    atlas_width, atlas_height = columns * width, ((len(frames) + columns - 1) // columns) * height
    normal, team = bytearray(atlas_width * atlas_height * 4), bytearray(atlas_width * atlas_height * 4)
    coordinates = []
    for index, pair in enumerate(frames):
        left, top = index % columns * width, index // columns * height
        coordinates.append([left, top])
        for row in range(height):
            offset = ((top + row) * atlas_width + left) * 4
            for target, body in zip([normal, team], pair):
                target[offset:offset + width * 4] = body[row * width * 4:(row + 1) * width * 4]
    return {'width': width, 'height': height, 'frames': coordinates, 'image': name + '.png', 'teamImage': name + '-team.png', 'directional': False}, encode_png(atlas_width, atlas_height, normal), encode_png(atlas_width, atlas_height, team)


def timeline(data, image, animation):
    entries = data['scripts'][str(data['images'][image][0])]
    if animation >= len(entries) or not entries[animation]:
        return None
    position, at, return_address, seen, frames = entries[animation], 0, 0, {}, []
    while position:
        key = (position, return_address)
        if key in seen:
            return {'frames': frames, 'delay': at, 'loopAt': seen[key]}
        if len(seen) >= 4096:
            raise ValueError('Construction image program exceeds budget')
        seen[key] = at
        instruction = data['program'][str(position)]
        opcode, following, arguments = instruction[0], instruction[1], instruction[2:]
        if opcode in [0, 1]:
            frames.append({'at': at, 'frame': arguments[0], 'terrain': opcode == 1})
        elif opcode == 5:
            at += arguments[0]
        elif opcode == 6:
            if arguments[0] != arguments[1]:
                raise ValueError('Construction timing contains unresolved random wait')
            at += arguments[0]
        elif opcode == 7:
            following = arguments[0]
        elif opcode == 53:
            return_address, following = following, arguments[0]
        elif opcode == 54:
            following, return_address = return_address, 0
        elif opcode in [22, 48]:
            break
        elif opcode in [30, 58, 59, 60, 66]:
            raise ValueError('Construction timing contains unresolved branch')
        position = following
    return {'frames': frames, 'delay': at, 'loopAt': None}


def compile_graphics(inputs, check):
    value = json.loads(inputs.read_text())
    if value['version'] != 1:
        raise ValueError('Construction input version differs')
    palette = source(value['palette'])
    shades = json.loads(source(value['teamColors']))['shades'][0]
    bodies = {name: source(record) for name, record in value['sources'].items()}
    data_body = (ROOT / 'games/starcraft/shared/animation-data.json').read_bytes()
    data = json.loads(data_body)
    catalogue = json.loads((ROOT / '.local/starcraft/assets/catalog-source.json').read_text())
    atlases, pending = {}, {}
    for name in ['terran-small', 'terran-large']:
        width, height, frames = decode_grp(bodies[name])
        entry, normal, team = create_atlas('construction-' + name, width, height, frames, palette, 330 if name == 'terran-small' else 325)
        entry['directional'] = False
        atlases[name] = entry
        pending[entry['image']], pending[entry['teamImage']] = normal, team
    pngs = {name: indexed_png(body) for name, body in bodies.items() if name.endswith('-sheet')}
    for name, entry in value['composites'].items():
        width, height, frames = composite(entry, pngs[entry['source']], shades)
        atlas, normal, team = pack('construction-' + name, width, height, frames)
        atlases[name] = atlas
        pending[atlas['image']], pending[atlas['teamImage']] = normal, team
    traces = {}
    for image in [102, 103, 104, 105, 211, 325, 327, 329, 330]:
        traces[image] = {animation: timeline(data, image, animation) for animation in [0, 13, 14]}
    kinds = {}
    for kind, native in catalogue.items():
        if 106 <= native['id'] <= 175 and native['flags'] & 1:
            race = 'terran' if native['id'] < 130 else 'zerg' if native['id'] < 154 else 'protoss'
            kinds[kind] = {'race': race, 'imageId': native['imageId'], 'constructionImage': native['constructionImage'], 'almostBuiltAnimation': 15 if race != 'protoss' else None}
    runtime = {'version': 1, 'originalFrameParityVerified': False, 'provenance': value['provenance'], 'scriptSHA256': digest(data_body), 'atlases': {name: {**entry, 'image': 'construction/' + entry['image'], 'teamImage': 'construction/' + entry['teamImage']} for name, entry in atlases.items()}, 'traces': traces, 'kinds': kinds}
    pending['construction.json'] = (json.dumps(runtime, separators=(',', ':')) + '\n').encode()
    files = [{'path': name, 'bytes': len(body), 'sha256': digest(body), 'mime': 'application/json' if name.endswith('.json') else 'image/png'} for name, body in pending.items()]
    manifest = {**runtime, 'atlases': atlases, 'inputsSHA256': digest(inputs.read_bytes()), 'files': files}
    pending['manifest.json'] = (json.dumps(manifest, separators=(',', ':')) + '\n').encode()
    output = ROOT / '.local/starcraft/layers/construction'
    output.mkdir(parents=True, exist_ok=True)
    for name, body in pending.items():
        target = output / name
        if check:
            if not target.is_file() or target.read_bytes() != body:
                raise ValueError('Compiled construction differs: ' + name)
        else:
            target.write_bytes(body)
    return {'passed': True, 'atlases': len(atlases), 'kinds': len(kinds), 'files': len(files), 'originalFrameParityVerified': False, 'networkRequests': 0}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--inputs', type=Path, default=ROOT / 'games/starcraft/build/construction-inputs.json')
    options = parser.parse_args()
    if not options.inputs.resolve().is_relative_to(ROOT):
        raise ValueError('Construction input descriptor leaves workspace')
    print(json.dumps(compile_graphics(options.inputs, options.check)))
