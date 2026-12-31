import copy
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('native_candidates', Path(__file__).with_name('native_candidates.py'))
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class NativeCandidatesTests(unittest.TestCase):
    def setUp(self):
        self.sha = 'a' * 40
        self.tag = 'studio-check-' + self.sha[:12]
        self.release = {'draft': True, 'tag_name': self.tag}
        self.ref = {'object': {'type': 'commit', 'sha': self.sha}}
        self.doc = {'product': 'studio', 'version': '0.10.0', 'sourceSHA': self.sha, 'platforms': {}}
        for platform in ['macos-aarch64', 'windows-x86_64']:
            self.doc['platforms'][platform] = {'files': {}}
            for name in ['stable.zip', 'before.zip', 'trial.zip', 'ticket.json', 'identity.json', 'identity.sig']:
                self.doc['platforms'][platform]['files'][name] = {'asset': platform + '-' + name, 'bytes': 12, 'sha256': 'b' * 64}

    def check(self, document=None, release=None, ref=None, expected=None):
        raw = json.dumps(self.doc if document is None else document).encode()
        return MODULE.manifest(raw, expected or hashlib.sha256(raw).hexdigest(), self.sha, self.tag, release or self.release, ref or self.ref)

    def test_candidates_bind_draft_and_source(self):
        result = self.check()
        self.assertEqual(result['sourceSHA'], self.sha)
        for field, value in [('draft', False), ('tag_name', 'v9.0.0')]:
            with self.assertRaises(ValueError):
                self.check(release={**self.release, field: value})
        for obj in [{'type': 'commit', 'sha': 'c' * 40}, {'type': 'tag', 'sha': self.sha}]:
            with self.assertRaises(ValueError):
                self.check(ref={'object': obj})
        with self.assertRaises(ValueError):
            self.check(expected='c' * 64)
        document = copy.deepcopy(self.doc)
        document['sourceSHA'] = 'd' * 40
        with self.assertRaises(ValueError):
            self.check(document)
        raw = json.dumps(self.doc).replace('"product": "studio"', '"product": "studio", "product": "studio"').encode()
        with self.assertRaises(ValueError):
            MODULE.manifest(raw, hashlib.sha256(raw).hexdigest(), self.sha, self.tag, self.release, self.ref)

    def test_draft_lookup_uses_numeric_id_and_never_published_tag_endpoint(self):
        with patch.object(MODULE, 'github_json', return_value={'id': 123, **self.release}) as request:
            self.assertTrue(MODULE.release_metadata('123')['draft'])
            request.assert_called_once_with('repos/k0ngk0ng/wire-board/releases/123')
        for identifier in ['0', '-1', '../1', 'tag-name', '1?x=2']:
            with self.assertRaises(ValueError):
                MODULE.release_metadata(identifier)

    def test_candidates_reject_unbounded_or_unexpected_payloads(self):
        for key, value in [('asset', '../../game.nes'), ('asset', 'windows-x86_64-stable.zip'), ('bytes', True), ('bytes', 0), ('bytes', 128 * 1024 * 1024 + 1), ('sha256', 'x' * 64)]:
            document = copy.deepcopy(self.doc)
            document['platforms']['macos-aarch64']['files']['stable.zip'][key] = value
            with self.assertRaises(ValueError):
                self.check(document)
        document = copy.deepcopy(self.doc)
        document['platforms']['macos-aarch64']['files']['rom.nes'] = {'asset': 'rom.nes', 'bytes': 1, 'sha256': 'b' * 64}
        with self.assertRaises(ValueError):
            self.check(document)
        for name in ['identity.json', 'ticket.json', 'identity.sig']:
            document = copy.deepcopy(self.doc)
            document['platforms']['macos-aarch64']['files'][name]['bytes'] = 131073
            with self.assertRaises(ValueError):
                self.check(document)

    def archive(self, files):
        raw = io.BytesIO()
        with zipfile.ZipFile(raw, 'w') as output:
            for name, value in files.items():
                if name.endswith('symlink'):
                    entry = zipfile.ZipInfo(name)
                    entry.create_system = 3
                    entry.external_attr = 0o120777 << 16
                    output.writestr(entry, value)
                else:
                    output.writestr(name, value)
        return raw.getvalue()

    def test_archive_inspection_rejects_game_material_and_escape(self):
        prefix = 'Joyverse Studio/Resources/'
        MODULE.inspect_archive(self.archive({prefix + 'modules.json': b'[]'}), 'windows-x86_64')
        for name in ['../outside.txt', '/absolute.txt', prefix + './program.js', prefix + 'capture.nes', prefix + 'account.pem', prefix + 'kakutou.png', prefix + 'symlink', 'Joyverse Studio.app/Contents/MacOS/Studio']:
            with self.assertRaises(ValueError):
                MODULE.inspect_archive(self.archive({name: b'x'}), 'windows-x86_64')
        with self.assertRaises(ValueError):
            MODULE.inspect_archive(self.archive({prefix + 'program.js': b'a', prefix + 'Program.js': b'b'}), 'windows-x86_64')

    def test_selected_platform_requires_every_unchanged_file(self):
        base = Path(os.environ.get('STUDIO_NATIVE_CI_TEST_DIR', ROOT / '.local/_common/studio/native-ci/tests'))
        base.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=base) as name:
            folder = Path(name)
            body = self.archive({'Joyverse Studio/Resources/modules.json': b'[]'})
            document = copy.deepcopy(self.doc)
            for filename, entry in document['platforms']['windows-x86_64']['files'].items():
                value = body if filename.endswith('.zip') else b'example'
                (folder / filename).write_bytes(value)
                entry.update(bytes=len(value), sha256=hashlib.sha256(value).hexdigest())
            MODULE.verify_files(folder, document, 'windows-x86_64')
            (folder / 'stable.zip').write_bytes(body + b'changed')
            with self.assertRaises(ValueError):
                MODULE.verify_files(folder, document, 'windows-x86_64')
            (folder / 'stable.zip').unlink()
            with self.assertRaises(ValueError):
                MODULE.verify_files(folder, document, 'windows-x86_64')

    def test_workflow_keeps_native_jobs_read_only_and_bounded(self):
        source = (ROOT / '.github/workflows/studio-native-verify.yml').read_text()
        self.assertEqual(MODULE.workflow_errors(source), [])
        for fragment in ['pull_request:', 'self-hosted', 'contents: write', 'secrets.SIGNING_KEY', 'continue-on-error: true', 'timeout-minutes: 60', 'CDN_ORIGIN', 'path: .local/_common/studio/native-ci/input']:
            self.assertTrue(MODULE.workflow_errors(source + '\n' + fragment), fragment)


if __name__ == '__main__':
    unittest.main()
