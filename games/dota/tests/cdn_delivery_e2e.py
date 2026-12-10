from contextlib import contextmanager
import gzip
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import threading
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

root = Path(__file__).resolve().parents[3]
output = root / '.local/dota/validation/cdn'
temporary = output / 'tmp'
temporary.mkdir(parents=True, exist_ok=True)
os.environ['TMPDIR'] = str(temporary)
sys.path.insert(0, str(root / 'scripts'))
import cdn_delivery as cdn
import cdn_local_ready as ready
import asset_reuse as reuse
import test_cdn_delivery as shared

report = {'passed': False, 'scope': 'Local shared CDN delivery contract; no remote publication', 'cases': []}


class Results(unittest.TextTestResult):
    def addSuccess(self, test):
        super().addSuccess(test)
        report['cases'].append({'name': test.id(), 'passed': True})

    def addError(self, test, error):
        super().addError(test, error)
        report['cases'].append({'name': test.id(), 'passed': False, 'error': str(error[1])})

    def addFailure(self, test, error):
        super().addFailure(test, error)
        report['cases'].append({'name': test.id(), 'passed': False, 'error': str(error[1])})


suite = unittest.defaultTestLoader.loadTestsFromTestCase(shared.DotaDelivery)
result = unittest.TextTestRunner(verbosity=2, resultclass=Results).run(suite)
report['passed'] = result.wasSuccessful()
if report['passed']:
    server = None
    try:
        base = cdn.configuration()['CDN_ORIGIN'] + '/bga/'
        source = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip()
        snapshot = output / 'snapshot'
        if '--refresh' in sys.argv or not (snapshot / 'dota-delivery.json').is_file():
            env = dict(os.environ, DOTA_CDN_BASE_URL=base + 'dota/', CDN_ORIGIN=cdn.configuration()['CDN_ORIGIN'], DOTA_LOCAL_CDN_DIRECTORY='')
            run = subprocess.run(['node', '--input-type=module', '-e', 'import {prepareDotaDelivery}from "./games/dota/build/platform-delivery.mjs";prepareDotaDelivery(process.cwd());'], cwd=root, env=env, capture_output=True, text=True)
            (output / 'prepare.log').write_text(run.stdout + run.stderr)
            if run.returncode:
                raise RuntimeError('Current DotA preparation failed; see prepare.log')
            prepared = root / '.local/dota/platform/public'
            shutil.rmtree(snapshot, ignore_errors=True)
            snapshot.mkdir(parents=True)
            shutil.copytree(prepared / 'dota', snapshot / 'dota')
            shutil.copyfile(prepared / 'dota-delivery.json', snapshot / 'dota-delivery.json')
        public = snapshot
        real = output / 'real'
        shutil.rmtree(real, ignore_errors=True)
        dist = real / 'web/dist'
        (dist / 'assets').mkdir(parents=True)
        shutil.copytree(public / 'dota', dist / 'dota')
        shutil.copyfile(public / 'dota-delivery.json', dist / 'dota-delivery.json')
        manifest = json.loads((dist / 'dota-delivery.json').read_bytes())
        expected = {row['file'] for row in manifest['runtime'].values()} | {row['file'] for row in manifest['delivery']['packs'].values()}
        assert {path.name for path in (dist / 'dota').iterdir()} == expected
        metadata = (dist / 'dota-delivery.json').read_bytes()
        program = b'export const platform=true;'
        (dist / 'assets/app.js').write_bytes(program)
        (dist / 'index.html').write_text('<script type="module" src="' + base + 'assets/app.js"></script>')
        (dist / 'game-load-manifest.json').write_text(json.dumps({'assetBase': base, 'sourceSHA': source, 'entry': base + 'assets/app.js', 'entryPath': 'assets/app.js', 'owners': {}, 'games': {'dota': []}}))
        cold = reuse.prepare(dist, {})
        baseline = json.loads((dist / 'cdn-assets-manifest.json').read_bytes())
        addresses = {path: row['url'] for path, row in baseline['files'].items() if path.startswith('/dota/')}
        warm = reuse.prepare(dist, baseline)
        assert warm['newObjects'] == 0 and warm['uploadBytes'] == 0
        assert (dist / 'dota-delivery.json').read_bytes() == metadata
        current = json.loads((dist / 'cdn-assets-manifest.json').read_bytes())
        assert addresses == {path: row['url'] for path, row in current['files'].items() if path.startswith('/dota/')}
        rows = cdn.inventory(dist, base)
        targets = {urlsplit(row['url']).path: row for row in rows}
        traffic = {'GET': 0, 'HEAD': 0, 'PUT': 0, 'externalBodyBytes': 0}
        state = {'gzipPack': False, 'identityRequests': []}

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_HEAD(self):
                self.respond(False)

            def do_GET(self):
                self.respond(True)

            def respond(self, send):
                traffic[self.command] += 1
                row = targets[urlsplit(self.path).path]
                if self.command == 'GET' and row.get('requiresIdentity'):
                    state['identityRequests'].append(self.headers.get('Accept-Encoding'))
                body = (dist / row['path']).read_bytes()
                encoding = row['encoding']
                if state['gzipPack'] and row['path'].endswith('.pack.gz'):
                    encoding = 'gzip'
                if encoding:
                    body = gzip.compress(body, mtime=0)
                self.send_response(200)
                for key, value in {'Content-Type': row['mime'], 'Content-Length': str(len(body)), 'Access-Control-Allow-Origin': '*', 'ETag': '"' + hashlib.md5(body).hexdigest() + '"', 'x-oss-meta-sha256': row['sha256'], 'x-oss-meta-decoded-bytes': str(row['bytes'])}.items():
                    self.send_header(key, value)
                if encoding:
                    self.send_header('Content-Encoding', encoding)
                self.end_headers()
                if send:
                    self.wfile.write(body)

        server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()

        @contextmanager
        def local_request(request, timeout=60):
            url = 'http://127.0.0.1:' + str(server.server_port) + urlsplit(request.full_url).path
            headers = {key: value for key, value in request.header_items() if key.lower() != 'authorization'}
            with urlopen(Request(url, headers=headers, method=request.get_method()), timeout=timeout) as response:
                yield response

        with patch.object(cdn, 'urlopen', local_request), patch.object(cdn, 'credentials', return_value=('fixture', 'fixture')):
            for row in rows:
                cdn.verify(row)
            assert state['identityRequests'] and set(state['identityRequests']) == {'identity'}
            publication = cdn.publish(dist, rows, 'fixture', 'fixture.invalid')
            assert publication['putRequests'] == 0 and publication['uploadedBytes'] == 0 and publication['getRequests'] == 0
            state['gzipPack'] = True
            try:
                cdn.verify(next(row for row in rows if row['path'].endswith('.pack.gz')))
            except ValueError:
                report['identityEncodingRejected'] = True
            else:
                raise AssertionError('HTTP-decoded DotA pack was accepted')
        proof = {'passed': True, 'stage': 'verified', 'cdnVerified': True, 'verificationLocation': 'local', 'files': rows, 'indexSHA256': cdn.sha((dist / 'index.html').read_bytes()), 'manifestSHA256': cdn.sha((dist / 'game-load-manifest.json').read_bytes()), 'cdnManifestSHA256': cdn.sha((dist / 'cdn-assets-manifest.json').read_bytes()), **cdn.delivery_pins(dist)}
        ready.local_readback_proof(dist, proof, source, 123)
        cdn.trim(dist, proof)
        binary = real / 'fixture-server'
        binary.write_bytes(b'compiled-package-contract-fixture')
        binary.with_suffix('.build.json').write_text(json.dumps({'sha256': cdn.sha(binary.read_bytes()), 'bytes': binary.stat().st_size, 'inputs': [{'path': path.relative_to(real).as_posix(), 'sha256': cdn.sha(path.read_bytes())} for path in dist.iterdir()]}))
        package = cdn.verify_server_package(real, dist, binary, proof)
        report['real'] = {'logicalAssets': len(manifest['assets']), 'packs': len(manifest['delivery']['packs']), 'runtimeObjects': len(manifest['runtime']), 'objects': len(expected), 'coldPlan': cold, 'warmPlan': warm, 'publication': publication, 'traffic': traffic, 'identityRequests': state['identityRequests'], 'package': package, 'dotaDeliverySHA256': proof['dotaDeliverySHA256']}
        (output / 'verified.json').write_text(json.dumps(proof, indent=2) + '\n')
    except Exception as error:
        report.update(passed=False, error=str(error))
        raise
    finally:
        if server:
            server.shutdown()
            server.server_close()
        (output / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
(output / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
raise SystemExit(0 if report['passed'] else 1)
