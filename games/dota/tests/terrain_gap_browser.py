import argparse
import base64
import hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import traceback

ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/dota'
ASSETS = BASE / 'assets'
OUT = BASE / 'validation/terrain-gaps'
OUT.mkdir(parents=True, exist_ok=True)


def read(path):
    return json.loads(path.read_bytes())


def sha(data):
    return hashlib.sha256(data).hexdigest()


def views():
    scene = read(ASSETS / 'scene.json')
    combat = read(ASSETS / 'combat.json')
    fixed = [
        ['middle', 0, 0], ['initial', -7000, 6500],
        ['southwest', -8192, -8192], ['southeast', 8192, -8192],
        ['northwest', -8192, 8192], ['northeast', 8192, 8192],
        ['north', 0, 8192], ['south', 0, -8192], ['west', -8192, 0], ['east', 8192, 0],
        ['southSpawn', -6864, -6784], ['northSpawn', 6400, 6096],
    ]
    fixed.extend(['well'+row['id'], *row['xy']] for row in combat['fountains'])
    fixed.extend([row['id'], row['x'], row['y']] for row in scene['units'] if row['type'] == 'ncop' or row['type'] in scene['taverns'])
    assert len(fixed) == 36
    sweep = []
    for point in range(-7808, 7809, 256):
        for label, x, y in [('W', -9000, point), ('E', 9000, point), ('S', point, -9000), ('N', point, 9000)]:
            sweep.append([label+str(point), x, y])
    cases = []
    for distance in [700, 1650, 3000]:
        cases.extend(['pc-'+str(distance)+'.json/'+name, x, y, distance, 1280, 960] for name, x, y in fixed)
    for distance in [700, 1100, 1650, 2100, 2450, 2700, 3000]:
        cases.extend(['pc-'+str(distance)+'-edge.json/'+name, x, y, distance, 400, 300] for name, x, y in [*fixed, *sweep])
    assert len(cases) == 2096
    return cases


DETAILS = [
    ['west', -8050, 4130, 1100, 960, 720],
    ['south', -1920, -8100, 1100, 960, 720],
    ['south-ramp', -1280, -7168, 700, 960, 720],
    ['east-ramp', 5504, -3456, 700, 960, 720],
    ['river-ramp', 4992, -3072, 700, 960, 720],
    ['north-bank', 3840, -896, 700, 960, 720],
    ['outer-rock', 7860, -4290, 1100, 960, 720],
    ['ancient', -3267, -5831, 700, 960, 720],
    ['river', -512, -64, 1100, 960, 720],
    ['center', 0, 0, 1650, 960, 720],
]


def files(env):
    module = ROOT / 'games/dota/tests/terrain_gap_scene.mjs'
    bundle = subprocess.check_output([ROOT/'web/node_modules/.bin/esbuild', module, '--bundle', '--format=esm', '--platform=browser', '--minify', '--log-level=warning'], env=env, cwd=ROOT)
    manifest = read(ASSETS / 'manifest.json')
    paths = set(manifest['groups']['terrain']) | {r'terrainart\terrain.slk', r'terrainart\clifftypes.slk'}
    subset = {key: manifest['assets'][key] for key in paths}
    result = {
        '/': (b'<!doctype html><html><body style="margin:0;background:black"><canvas></canvas><script type="module" src="/scene.js"></script></body></html>', 'text/html'),
        '/scene.js': (bundle, 'text/javascript'),
        '/manifest.json': (json.dumps({'assets': subset}).encode(), 'application/json'),
        '/scene.json': ((ASSETS/'scene.json').read_bytes(), 'application/json'),
        '/scene.w3x': ((ASSETS/'scene.w3x').read_bytes(), 'application/octet-stream'),
    }
    for item in subset.values():
        result['/objects/'+item['file']] = ((ASSETS/item['file']).read_bytes(), 'application/octet-stream')
    return result


def run(output, runtime):
    for slot in ['profile', 'cache', 'tmp', 'config', 'home', 's']:
        (runtime / slot).mkdir(exist_ok=True)
    env = dict(os.environ, HOME=str(runtime/'home'), TMPDIR=str(runtime/'tmp'), XDG_CACHE_HOME=str(runtime/'cache'), XDG_CONFIG_HOME=str(runtime/'config'), NODE_PATH=str(ROOT/'web/node_modules'), GOMAXPROCS='1', AGENT_BROWSER_HOME=str(runtime/'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(output))
    assets = files(env)
    report = {'passed': False, 'nativeRuntimeObserved': False, 'clientSha256': sha(assets['/scene.js'][0]), 'sceneSha256': sha(assets['/scene.w3x'][0]), 'screenshots': {}, 'samples': []}
    session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'terrain-gaps'], cwd=runtime, env=env, text=True).strip()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path not in assets:
                self.send_error(404)
                return
            data, mime = assets[self.path]
            self.send_response(200)
            self.send_header('Content-Type', mime)
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *args):
            pass

    def browser(*parts):
        command = ['agent-browser', '--session', session, '--profile', str(runtime / 'profile'), *map(str, parts)]
        response = subprocess.run(command, env=env, cwd=runtime, capture_output=True, text=True, timeout=120)
        if response.returncode:
            raise RuntimeError(response.stderr or response.stdout)
        return response.stdout.strip()

    def evaluate(code):
        encoded = base64.b64encode(code.encode()).decode()
        return json.loads(browser('eval', '-b', encoded, '--json'))['data']['result']

    server = HTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        browser('set', 'viewport', 960, 720)
        browser('open', 'http://127.0.0.1:'+str(server.server_port)+'/')
        browser('wait', '[data-ready],[data-failed]', '--timeout', 60000)
        assert not evaluate('document.body.dataset.failed'), evaluate('document.body.dataset.failed')
        report['info'] = evaluate('window.terrainGaps.info()')
        assert not report['info']['unresolved']
        cases = views()
        for start in range(0, len(cases), 30):
            report['samples'].extend(evaluate('window.terrainGaps.scan('+json.dumps(cases[start:start+30])+')'))
        for detail in DETAILS:
            sample = evaluate('window.terrainGaps.display('+json.dumps(detail)+')')
            report['samples'].append(sample)
            name = detail[0]+'.png'
            browser('screenshot', output / name)
            report['screenshots'][name] = sha((output / name).read_bytes())
        for layer in ['dry', 'water']:
            report[layer] = {
                'affected': sum(view[layer]['empty'] > 0 for view in report['samples']),
                'missing': sum(view[layer]['empty'] for view in report['samples']),
                'edge': sum(view[layer]['edge'] for view in report['samples']),
                'maximumRun': max(view[layer]['maxRun'] for view in report['samples']),
            }
        report['passed'] = not report['dry']['missing'] and not report['water']['missing']
    except Exception:
        report['error'] = traceback.format_exc()
    finally:
        try:
            browser('close')
        finally:
            server.shutdown()
            server.server_close()
            (output/'browser.json').write_text(json.dumps(report, indent=2)+'\n')
    print(json.dumps({key: report.get(key) for key in ['passed', 'info', 'dry', 'water', 'error']}))
    return report['passed']


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--offline', action='store_true')
    args = parser.parse_args()
    output = OUT / 'final'
    output.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT, prefix='session-') as workspace:
        env = dict(os.environ, HOME=workspace, TMPDIR=workspace, XDG_CACHE_HOME=workspace, XDG_CONFIG_HOME=workspace, NODE_PATH=str(ROOT/'web/node_modules'), GOMAXPROCS='1')
        subprocess.run(['python3', '-B', ROOT/'games/dota/tests/terrain_gap_source_e2e.py'], cwd=ROOT, env=env, check=True)
        code = subprocess.check_output([ROOT/'web/node_modules/.bin/esbuild', ROOT/'games/dota/tests/terrain_gap_geometry.mjs', '--bundle', '--platform=node', '--format=cjs', '--log-level=warning'], cwd=ROOT, env=env)
        subprocess.run(['node', '--input-type=commonjs'], input=code, cwd=ROOT, env=env, check=True)
        if args.offline:
            return
        passed = run(output, Path(workspace))
    raise SystemExit(0 if passed else 1)


if __name__ == '__main__':
    main()
