import argparse
import hashlib
import io
import json
from pathlib import Path

from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/starcraft'


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def checked_path(name):
    path = (BASE / name).resolve()
    if not path.is_relative_to(BASE.resolve()):
        raise ValueError('Enhanced image input escapes game workspace')
    return path


def identity(body, team, box):
    return sha256(body.crop(box).tobytes() + team.crop(box).tobytes())


def body_color(color, native):
    red, green, blue = color
    native_red = native[0] > 0 and native[0] >= native[1] * 2 and native[0] >= native[2] * 2
    if native_red or red < 60 or red < green * 2 or red < blue * 2:
        return color
    maximum = max(native[:3])
    if not maximum:
        luminance = (red * 54 + green * 183 + blue * 19 + 128) // 256
        return (luminance,) * 3
    peak = max(color)
    restored = [value * peak // maximum for value in native[:3]]
    if restored[0] >= restored[1] * 2 and restored[0] >= restored[2] * 2:
        if native[1] * 2 > native[0]:
            restored[1] = max(restored[1], restored[0] // 2 + 1)
        if native[2] * 2 > native[0]:
            restored[2] = max(restored[2], restored[0] // 2 + 1)
    return tuple(restored)


def prepare(config):
    native = json.loads((BASE / 'assets/manifest.json').read_text())
    sprites = json.loads((BASE / 'assets/sprites.json').read_text())
    if config['model'] != 'gpt-image-2.5' or config['scale'] != 2 or config['sourceZip'] != native['sourceZip'] or set(config['kinds']) != {'scv', 'command-center', 'mineral'}:
        raise ValueError('Unsupported enhancement model, scale or native identity')
    layers = {}
    for kind in config['kinds']:
        entry = sprites[kind]
        layers[kind] = (Image.open(BASE / 'assets' / entry['image']).convert('RGBA'), Image.open(BASE / 'assets' / entry['teamImage']).convert('RGBA'))
    candidates = {kind: {} for kind in config['kinds']}
    provenance = []
    for job in config['jobs']:
        kind = job['kind']
        if kind not in candidates or len(job['sourceFrames']) != len(job['cells']):
            raise ValueError('Invalid enhanced frame group')
        source = checked_path(job['image'])
        target = checked_path(job['output'])
        prompt = checked_path(job['prompt'])
        if sha256(source.read_bytes()) != job['sha256'] or sha256(target.read_bytes()) != job['outputSha256'] or sha256(prompt.read_bytes()) != job['promptSha256']:
            raise ValueError('Enhanced image or prompt identity changed')
        image = Image.open(target).convert('RGB')
        if list(image.size) != job['returnedSize'] or image.width * job['size'][1] != image.height * job['size'][0]:
            raise ValueError('Enhanced image returned an incompatible aspect ratio')
        image = image.resize(tuple(job['size']), Image.Resampling.LANCZOS)
        columns, rows = job['grid']
        if not 1 <= columns <= 16 or not 1 <= rows <= 16 or job['size'][0] % columns or job['size'][1] % rows:
            raise ValueError('Invalid enhanced image grid')
        cell_width = job['size'][0] // columns
        cell_height = job['size'][1] // rows
        entry = sprites[kind]
        body, team = layers[kind]
        for index, frame in enumerate(job['sourceFrames']):
            if type(frame) is not int or not 0 <= frame < len(entry['frames']) or job['cells'][index]['frame'] != frame or index >= columns * rows:
                raise ValueError('Invalid enhanced source frame')
            left, top = entry['frames'][frame]
            box = (left, top, left + entry['width'], top + entry['height'])
            key = identity(body, team, box)
            if key in candidates[kind]:
                continue
            cell = image.crop(((index % columns) * cell_width, (index // columns) * cell_height, (index % columns + 1) * cell_width, (index // columns + 1) * cell_height))
            red, green, blue = cell.split()
            foreground = ImageChops.lighter(ImageChops.lighter(red, green), blue).point(lambda value: 255 if value > 18 else 0)
            bounds = foreground.getbbox()
            alpha = ImageChops.lighter(body.crop(box).getchannel('A'), team.crop(box).getchannel('A'))
            native_bounds = alpha.getbbox()
            if not bounds or not native_bounds:
                raise ValueError('Missing enhanced sprite foreground')
            source_width, source_height = native_bounds[2] - native_bounds[0], native_bounds[3] - native_bounds[1]
            width, height = bounds[2] - bounds[0], bounds[3] - bounds[1]
            if abs(width * source_height - height * source_width) * 100 > width * source_height * 15:
                raise ValueError('Enhanced sprite silhouette aspect changed: ' + kind + ':' + str(frame))
            restored = Image.new('RGB', (entry['width'] * 2, entry['height'] * 2))
            detail = cell.crop(bounds).resize((source_width * 2, source_height * 2), Image.Resampling.LANCZOS)
            restored.paste(detail, (native_bounds[0] * 2, native_bounds[1] * 2))
            native_body = body.crop(box).resize(restored.size, Image.Resampling.NEAREST)
            team_alpha = team.crop(box).getchannel('A').resize(restored.size, Image.Resampling.NEAREST)
            enhanced_body = Image.new('RGBA', restored.size)
            enhanced_body.putdata([body_color(color, native) + (native[3],) if native[3] else (0, 0, 0, 0) for color, native in zip(restored.get_flattened_data(), native_body.get_flattened_data())])
            enhanced_team = Image.new('RGBA', restored.size)
            enhanced_team.putdata([(min(255, red * 255 // 233),) * 3 + (alpha,) if alpha else (0, 0, 0, 0) for (red, green, blue), alpha in zip(restored.get_flattened_data(), team_alpha.get_flattened_data())])
            candidates[kind][key] = (enhanced_body, enhanced_team)
        provenance.append({'kind': kind, 'input': job['sha256'], 'output': job['outputSha256'], 'prompt': job['promptSha256'], 'returnedSize': job['returnedSize']})
    for kind, entry in ((kind, sprites[kind]) for kind in config['kinds']):
        body, team = layers[kind]
        for left, top in entry['frames']:
            box = (left, top, left + entry['width'], top + entry['height'])
            if identity(body, team, box) not in candidates[kind]:
                raise ValueError('Incomplete enhanced animation coverage: ' + kind)
    return native, sprites, layers, candidates, provenance


def build(config, out):
    if not out.is_relative_to(BASE.resolve()) or out.is_relative_to((BASE / 'assets').resolve()) or out.is_relative_to((BASE / 'reference').resolve()):
        raise ValueError('Enhanced output is outside its game workspace')
    native, sprites, layers, candidates, provenance = prepare(config)
    manifest = {'version': 1, 'model': config['model'], 'scale': 2, 'sourceZip': native['sourceZip'], 'sprites': {}, 'files': [], 'provenance': provenance, 'uniqueFrames': sum(len(group) for group in candidates.values())}
    bodies = {}
    for kind in config['kinds']:
        entry = sprites[kind]
        body, team = layers[kind]
        atlas = Image.new('RGBA', (body.width * 2, body.height * 2))
        atlas_team = Image.new('RGBA', atlas.size)
        for left, top in entry['frames']:
            box = (left, top, left + entry['width'], top + entry['height'])
            enhanced_body, enhanced_team = candidates[kind][identity(body, team, box)]
            atlas.paste(enhanced_body, (left * 2, top * 2))
            atlas_team.paste(enhanced_team, (left * 2, top * 2))
        record = {'width': entry['width'], 'height': entry['height'], 'frames': len(entry['frames']), 'scale': 2, 'sourceImage': {'path': entry['image'], 'sha256': sha256((BASE / 'assets' / entry['image']).read_bytes())}, 'sourceTeamImage': {'path': entry['teamImage'], 'sha256': sha256((BASE / 'assets' / entry['teamImage']).read_bytes())}}
        for key, image in [('image', atlas), ('teamImage', atlas_team)]:
            stream = io.BytesIO()
            image.save(stream, format='PNG', compress_level=9)
            data = stream.getvalue()
            digest = sha256(data)
            filename = kind + ('-team-' if key == 'teamImage' else '-') + digest + '.png'
            path = str((out / filename).relative_to(BASE))
            record[key] = path
            bodies[filename] = data
            manifest['files'].append({'path': path, 'bytes': len(data), 'sha256': digest, 'mime': 'image/png'})
        manifest['sprites'][kind] = record
    out.mkdir(parents=True, exist_ok=True)
    for filename, data in bodies.items():
        target = out / filename
        if target.exists():
            if target.read_bytes() != data:
                raise ValueError('Immutable enhanced image conflict')
        else:
            target.write_bytes(data)
    temporary = out / 'manifest.pending'
    temporary.write_text(json.dumps(manifest, separators=(',', ':')) + '\n')
    temporary.replace(out / 'manifest.json')
    return manifest


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--jobs', default=str(ROOT / 'games/starcraft/build/enhanced-inputs.json'))
    parser.add_argument('--out', default=str(BASE / 'enhanced'))
    arguments = parser.parse_args()
    config = json.loads(Path(arguments.jobs).read_text())
    manifest = build(config, Path(arguments.out).resolve())
    print(json.dumps({'passed': True, 'model': manifest['model'], 'kinds': len(manifest['sprites']), 'frames': sum(entry['frames'] for entry in manifest['sprites'].values()), 'uniqueFrames': manifest['uniqueFrames'], 'bytes': sum(file['bytes'] for file in manifest['files'])}))


if __name__ == '__main__':
    main()
