import argparse
import hashlib
import json
from pathlib import Path
import plistlib
import re
import subprocess

from PIL import Image


ROOT = Path(__file__).resolve().parents[3]
DEFAULT_STANDALONE = ','.join([
    'img_main_logo', 'puzzle_ui_bg', 'puzzle_ui_score', 'puzzle_ui_exp',
    'puzzle_ui_menu_bg', 'puzzle_btn_hint_Eng', 'puzzle_btn_exit_Eng',
    'puzzle_btn_chance_Eng', 'puzzle_result_gameover',
    'puzzle_result_stageclear', 'puzzle_result_levelclear',
    'puzzle_result_popup_bg', 'common_popup_bg', 'main_classicmode_bg',
    'title_bg', 'runeMatch_str-hd', 'number_b-hd', 'number_g-hd',
    'number_r-hd', 'number_v-hd', 'number_y-hd', 'number_spirit-hd',
])
FONT_SHEETS = {
    'spirit': 'number_spirit-hd', 'match': 'runeMatch_str-hd',
    'blue': 'number_b-hd', 'green': 'number_g-hd', 'red': 'number_r-hd',
    'violet': 'number_v-hd', 'yellow': 'number_y-hd',
}
GLYPH_FIELDS = ('id', 'x', 'y', 'width', 'height', 'xoffset', 'yoffset', 'xadvance')


def workspace_path(value):
    path = Path(value).resolve()
    if not path.is_relative_to(ROOT):
        raise ValueError('path outside workspace ' + str(path))
    return path


def integers(value):
    return tuple(int(part) for part in re.findall(r'-?\d+', value))


def restore_frame(atlas, frame):
    x, y, width, height = integers(frame['textureRect'])
    stored_width, stored_height = (height, width) if frame.get('textureRotated') else (width, height)
    if min(x, y) < 0 or min(width, height) <= 0 or x + stored_width > atlas.width or y + stored_height > atlas.height:
        raise ValueError('rectangle outside atlas')
    crop = atlas.crop((x, y, x + stored_width, y + stored_height))
    if frame.get('textureRotated'):
        crop = crop.transpose(Image.Transpose.ROTATE_90)
    source_width, source_height = integers(frame['spriteSourceSize'])
    left, top, trim_width, trim_height = integers(frame['spriteColorRect'])
    if crop.size != (trim_width, trim_height) or min(left, top) < 0 or left + trim_width > source_width or top + trim_height > source_height:
        raise ValueError('trim rectangle outside source canvas')
    image = Image.new('RGBA', (source_width, source_height), (0, 0, 0, 0))
    image.paste(crop, (left, top))
    return image


def image_entry(name, image, output):
    if not re.fullmatch(r'[A-Za-z0-9_-]+', name):
        raise ValueError('invalid sprite name ' + name)
    target = output / (name + '.webp')
    temporary = output / (name + '.png')
    image.save(temporary)
    subprocess.run([
        'cwebp', '-quiet', '-lossless', '-exact', '-m', '6',
        str(temporary), '-o', str(target),
    ], check=True)
    decoded = Image.open(target).convert('RGBA')
    if decoded.size != image.size or decoded.tobytes() != image.tobytes():
        raise ValueError('lossless pixel verification failed ' + name)
    temporary.unlink()
    data = target.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    return {
        'id': name, 'path': '/runemaster/images/' + target.name,
        'key': 'bga/runemaster/' + digest + '.webp',
        'bytes': len(data), 'sha256': digest, 'mime': 'image/webp',
        'width': image.width, 'height': image.height,
    }


def prepare(source, output, manifest, atlases, standalone):
    output.mkdir(parents=True, exist_ok=True)
    manifest.parent.mkdir(parents=True, exist_ok=True)
    images = {}
    for name in filter(None, atlases.split(',')):
        data = plistlib.loads((source / (name + '.plist')).read_bytes())
        atlas = Image.open(source / (name + '.png')).convert('RGBA')
        for filename, frame in sorted(data['frames'].items()):
            name = Path(filename).stem
            if name in images:
                raise ValueError('duplicate sprite name ' + name)
            images[name] = restore_frame(atlas, frame)
    for name in filter(None, standalone.split(',')):
        if name in images:
            raise ValueError('duplicate sprite name ' + name)
        images[name] = Image.open(source / (name + '.png')).convert('RGBA')
    entries = [image_entry(name, image, output) for name, image in sorted(images.items())]
    metadata = {
        'version': 1, 'complete': True,
        'source': {
            'appId': '470156573', 'title': 'RuneMaster Puzzle',
            'publisher': 'ATTOMEDIA',
            'url': 'https://www.ddooo.com/softdown/56716.htm',
            'artifactSha256': 'cddbfad0bd5d52b46faf932c795cb584d2f458a51dbddc19002562bbdfa4ad8f',
            'mirrorVersion': '3.5.5',
        },
        'entries': entries,
    }
    manifest.write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'images': len(entries), 'bytes': sum(entry['bytes'] for entry in entries), 'pixelVerified': True}))


def font_integer(fields, name):
    if name not in fields:
        raise ValueError('missing font field ' + name)
    return int(fields[name])


def parse_bitmap_font(data, source_file):
    records = []
    for line in data.decode('utf-8-sig').splitlines():
        if not line.strip():
            continue
        kind = line.split()[0]
        fields = {
            key: value.strip('"')
            for key, value in re.findall(r'([A-Za-z][A-Za-z0-9]*)=("[^"]*"|[^\s]+)', line)
        }
        records.append((kind, fields))
    common_records = [fields for kind, fields in records if kind == 'common']
    page_records = [fields for kind, fields in records if kind == 'page']
    count_records = [fields for kind, fields in records if kind == 'chars']
    if len(common_records) != 1 or len(count_records) != 1:
        raise ValueError('missing font field common or chars')
    common = common_records[0]
    if font_integer(common, 'pages') != 1 or len(page_records) != 1 or font_integer(page_records[0], 'id') != 0:
        raise ValueError('single font page required')
    if 'file' not in page_records[0]:
        raise ValueError('missing font field file')
    width, height = font_integer(common, 'scaleW'), font_integer(common, 'scaleH')
    glyphs = []
    ids = set()
    for kind, fields in records:
        if kind != 'char':
            continue
        glyph = {name: font_integer(fields, name) for name in GLYPH_FIELDS}
        if glyph['id'] in ids:
            raise ValueError('duplicate glyph ' + str(glyph['id']))
        ids.add(glyph['id'])
        if min(glyph['x'], glyph['y'], glyph['width'], glyph['height']) < 0 or glyph['x'] + glyph['width'] > width or glyph['y'] + glyph['height'] > height:
            raise ValueError('glyph rectangle outside font sheet')
        if font_integer(fields, 'page') != 0:
            raise ValueError('single font page required')
        glyphs.append(glyph)
    if len(glyphs) != font_integer(count_records[0], 'count'):
        raise ValueError('glyph count mismatch')
    kernings = [
        {name: font_integer(fields, name) for name in ('first', 'second', 'amount')}
        for kind, fields in records if kind == 'kerning'
    ]
    kerning_counts = [fields for kind, fields in records if kind == 'kernings']
    if kerning_counts and (len(kerning_counts) != 1 or font_integer(kerning_counts[0], 'count') != len(kernings)):
        raise ValueError('kerning count mismatch')
    return {
        'image': Path(page_records[0]['file']).stem,
        'sourceFile': source_file, 'sourceSha256': hashlib.sha256(data).hexdigest(),
        'lineHeight': font_integer(common, 'lineHeight'), 'base': font_integer(common, 'base'),
        'scaleW': width, 'scaleH': height, 'width': width, 'height': height,
        'chars': sorted(glyphs, key=lambda glyph: glyph['id']),
        'kernings': sorted(kernings, key=lambda pair: (pair['first'], pair['second'])),
    }


def prepare_fonts(source, manifest, names):
    fonts = {}
    for name in filter(None, names.split(',')):
        if name not in FONT_SHEETS:
            raise ValueError('unknown bitmap font ' + name)
        filename = FONT_SHEETS[name] + '.fnt'
        fonts[name] = parse_bitmap_font((source / filename).read_bytes(), filename)
        if fonts[name]['image'] != FONT_SHEETS[name]:
            raise ValueError('font sheet name mismatch ' + name)
    if fonts:
        manifest.parent.mkdir(parents=True, exist_ok=True)
        manifest.write_text(json.dumps({'version': 1, 'fonts': fonts}, ensure_ascii=False, indent=2) + '\n')
        print(json.dumps({'fonts': len(fonts), 'glyphs': sum(len(font['chars']) for font in fonts.values())}))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', default=str(ROOT / '.local/runemaster/research/original'))
    parser.add_argument('--output', default=str(ROOT / 'games/runemaster/assets/public/runemaster/images'))
    parser.add_argument('--manifest', default=str(ROOT / 'games/runemaster/assets/media-manifest.json'))
    parser.add_argument('--atlases', default='image1-hd,image2-hd')
    parser.add_argument('--standalone', default=DEFAULT_STANDALONE)
    parser.add_argument('--font-manifest', default=str(ROOT / 'games/runemaster/assets/fonts.json'))
    parser.add_argument('--fonts', default=','.join(FONT_SHEETS))
    parser.add_argument('--fonts-only', action='store_true')
    args = parser.parse_args()
    source = workspace_path(args.source)
    output = workspace_path(args.output)
    manifest = workspace_path(args.manifest)
    font_manifest = workspace_path(args.font_manifest)
    if not args.fonts_only:
        prepare(source, output, manifest, args.atlases, args.standalone)
    prepare_fonts(source, font_manifest, args.fonts)


if __name__ == '__main__':
    main()
