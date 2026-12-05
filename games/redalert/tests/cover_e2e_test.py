import hashlib
import json
from pathlib import Path
import unittest

from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
COVERS = ROOT / '.local/redalert/covers'
OUTPUT = ROOT / '.local/redalert/verification/cover'


class CoverE2E(unittest.TestCase):
    def test_original_cover_is_the_shared_catalog_asset(self):
        OUTPUT.mkdir(parents=True, exist_ok=True)
        record = json.loads((COVERS / 'original-cover.json').read_text())
        source = (COVERS / 'redalert-original-box.jpg').read_bytes()
        self.assertEqual(hashlib.sha256(source).hexdigest(), record['sourceSHA256'])
        self.assertEqual(record['generation'], 'none')
        self.assertTrue(record['userRequested'])
        cover = Image.open(COVERS / 'cover.webp').convert('RGB')
        reference = Image.open(COVERS / 'original-full-preview.png').convert('RGB')
        self.assertEqual(cover.size, (480, 285))
        self.assertEqual(cover.tobytes(), reference.tobytes())
        manifest = json.loads((ROOT / 'games/redalert/build/runtime-manifest.json').read_text())
        resource = manifest['files']['cover']
        body = (ROOT / 'games/redalert/assets/public' / resource['file']).read_bytes()
        self.assertEqual(body, (COVERS / 'cover.webp').read_bytes())
        self.assertEqual(hashlib.sha256(body).hexdigest(), resource['sha256'])
        self.assertEqual(len(body), resource['bytes'])
        (OUTPUT / 'result.json').write_text(json.dumps({'passed': True, 'originalImage': record['sourceURL'], 'generated': False, 'width': 480, 'height': 285, 'bytes': len(body), 'sha256': resource['sha256'], 'sharedCatalogAsset': True}, indent=2) + '\n')


if __name__ == '__main__':
    unittest.main(verbosity=2)
