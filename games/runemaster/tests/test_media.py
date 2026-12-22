import hashlib
import json
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import unittest

from PIL import Image


ROOT = Path(__file__).resolve().parents[3]
WORK = ROOT / '.local/runemaster/media-test'
SCRIPT = ROOT / 'games/runemaster/build/prepare_media.py'
PYTHON = str(Path(sys.prefix) / 'bin/python')


class MediaPipelineTests(unittest.TestCase):
    def setUp(self):
        if WORK.exists():
            shutil.rmtree(WORK)
        self.source = WORK / 'source'
        self.output = WORK / 'output'
        self.manifest = WORK / 'manifest.json'
        self.source.mkdir(parents=True, exist_ok=True)

    def tearDown(self):
        if WORK.exists():
            shutil.rmtree(WORK)

    def write_source(self, invalid=False):
        image = Image.new('RGBA', (8, 8), (0, 0, 0, 0))
        plain = Image.new('RGBA', (2, 3), (220, 10, 40, 255))
        plain.putpixel((1, 0), (25, 190, 80, 255))
        image.paste(plain, (1, 1))
        rotated = plain.transpose(Image.Transpose.ROTATE_270)
        image.paste(rotated, (4, 1))
        image.save(self.source / 'image1-hd.png')
        frame = {
            'spriteColorRect': '{{1, 2}, {2, 3}}',
            'spriteOffset': '{0, 0}',
            'spriteSize': '{2, 3}',
            'spriteSourceSize': '{5, 7}',
            'textureRect': '{{1, 1}, {2, 3}}',
            'textureRotated': False,
        }
        rotated_frame = dict(frame)
        rotated_frame['textureRect'] = '{{4, 1}, {2, 3}}'
        rotated_frame['textureRotated'] = True
        if invalid:
            frame['textureRect'] = '{{7, 7}, {2, 3}}'
        data = {'frames': {'plain.png': frame, 'rotated.png': rotated_frame}}
        (self.source / 'image1-hd.plist').write_bytes(plistlib.dumps(data))
        return plain

    def prepare(self):
        return subprocess.run([
            PYTHON, '-B', str(SCRIPT), '--source', str(self.source),
            '--output', str(self.output), '--manifest', str(self.manifest),
            '--atlases', 'image1-hd', '--standalone', '', '--fonts', '',
        ], cwd=ROOT, capture_output=True, text=True)

    def test_round_trip_rotated_offset_and_determinism(self):
        plain = self.write_source()
        result = self.prepare()
        self.assertEqual(result.returncode, 0, result.stderr)
        first = self.manifest.read_bytes()
        manifest = json.loads(first)
        self.assertEqual(len(manifest['entries']), 2)
        expected = Image.new('RGBA', (5, 7), (0, 0, 0, 0))
        expected.paste(plain, (1, 2))
        for entry in manifest['entries']:
            target = self.output / (entry['id'] + '.webp')
            image = Image.open(target).convert('RGBA')
            self.assertEqual(image.size, (5, 7))
            self.assertEqual(image.tobytes(), expected.tobytes())
            self.assertEqual(entry['bytes'], target.stat().st_size)
            self.assertEqual(entry['sha256'], hashlib.sha256(target.read_bytes()).hexdigest())
            self.assertEqual(entry['mime'], 'image/webp')
            self.assertEqual(entry['path'], '/runemaster/images/' + target.name)
        result = self.prepare()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(first, self.manifest.read_bytes())

    def test_rejects_outside_atlas_rectangle(self):
        self.write_source(invalid=True)
        result = self.prepare()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('rectangle outside atlas', result.stderr)

    def test_rejects_outside_workspace_output(self):
        result = subprocess.run([
            PYTHON, '-B', str(SCRIPT), '--source', str(self.source),
            '--output', '/tmp/runemaster-forbidden', '--manifest', str(self.manifest),
        ], cwd=ROOT, capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('outside workspace', result.stderr)


class BitmapFontPipelineTests(unittest.TestCase):
    def setUp(self):
        self.source = WORK / 'fonts'
        self.manifest = WORK / 'fonts.json'
        self.source.mkdir(parents=True, exist_ok=True)
        self.text = '\n'.join([
            'info face="Original Font" size=64 unicode=1',
            'common lineHeight=78 base=65 scaleW=64 scaleH=64 pages=1 packed=0',
            'page id=0 file="number_spirit-hd.png"',
            'chars count=2',
            'char id=65 x=2 y=3 width=12 height=20 xoffset=-1 yoffset=4 xadvance=13 page=0 chnl=0',
            'char id=86 x=20 y=3 width=14 height=19 xoffset=1 yoffset=5 xadvance=15 page=0 chnl=0',
            'kernings count=1',
            'kerning first=65 second=86 amount=-2',
        ])

    def tearDown(self):
        if WORK.exists():
            shutil.rmtree(WORK)

    def prepare(self, text):
        (self.source / 'number_spirit-hd.fnt').write_text(text)
        return subprocess.run([
            PYTHON, '-B', str(SCRIPT), '--source', str(self.source),
            '--fonts-only', '--fonts', 'spirit',
            '--font-manifest', str(self.manifest),
        ], cwd=ROOT, capture_output=True, text=True)

    def test_font_metadata_preserves_geometry_and_kerning(self):
        result = self.prepare(self.text)
        self.assertEqual(result.returncode, 0, result.stderr)
        data = json.loads(self.manifest.read_text())
        self.assertEqual(data['version'], 1)
        font = data['fonts']['spirit']
        self.assertEqual(font['image'], 'number_spirit-hd')
        self.assertEqual(font['lineHeight'], 78)
        self.assertEqual(font['width'], font['scaleW'])
        self.assertEqual(font['height'], font['scaleH'])
        self.assertEqual(font['sourceSha256'], hashlib.sha256(self.text.encode()).hexdigest())
        self.assertEqual(font['chars'][0], {
            'id': 65, 'x': 2, 'y': 3, 'width': 12, 'height': 20,
            'xoffset': -1, 'yoffset': 4, 'xadvance': 13,
        })
        self.assertEqual(font['kernings'], [{'first': 65, 'second': 86, 'amount': -2}])

    def test_invalid_font_records_are_rejected(self):
        scenarios = [
            ('outside font sheet', self.text.replace('x=20', 'x=60')),
            ('duplicate glyph', self.text.replace('id=86', 'id=65')),
            ('missing font field', self.text.replace('xadvance=15 ', '')),
            ('glyph count mismatch', self.text.replace('chars count=2', 'chars count=3')),
            ('single font page required', self.text.replace('pages=1', 'pages=2')),
        ]
        for error, text in scenarios:
            with self.subTest(error=error):
                result = self.prepare(text)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(error, result.stderr)

    def test_committed_original_fonts_match_known_glyph_geometry(self):
        data = json.loads((ROOT / 'games/runemaster/assets/fonts.json').read_text())
        self.assertEqual(sorted(data['fonts']), ['blue', 'green', 'match', 'red', 'spirit', 'violet', 'yellow'])
        spirit = data['fonts']['spirit']
        self.assertEqual((spirit['lineHeight'], spirit['scaleW'], spirit['scaleH']), (47, 256, 256))
        self.assertEqual(spirit['chars'][0], {
            'id': 48, 'x': 0, 'y': 0, 'width': 66, 'height': 66,
            'xoffset': 0, 'yoffset': 0, 'xadvance': 60,
        })
        self.assertEqual([glyph['id'] for glyph in spirit['chars']], list(range(48, 58)))
        self.assertEqual(len(data['fonts']['match']['chars']), 95)
        for font in data['fonts'].values():
            self.assertRegex(font['sourceSha256'], r'^[a-f0-9]{64}$')
            for glyph in font['chars']:
                self.assertLessEqual(glyph['x'] + glyph['width'], font['scaleW'])
                self.assertLessEqual(glyph['y'] + glyph['height'], font['scaleH'])


if __name__ == '__main__':
    unittest.main()
