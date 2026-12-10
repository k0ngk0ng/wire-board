from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import os
from pathlib import Path
import subprocess
import shutil
import sys
import threading

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/followup'
for name in ('terrain-profile', 'tmp', 'config'):
    (out / name).mkdir(parents=True, exist_ok=True)
sockets = root / '.local/dota/tmp'
sockets.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(sockets), AGENT_BROWSER_NO_VERSION_CHECK='1', NODE_PATH=str(root / 'web/node_modules'))

def bundle(entry, target, output_format):
    return subprocess.check_output([root / 'web/node_modules/.bin/esbuild', 'games/dota/tests/' + entry, '--bundle', '--platform=' + target, '--format=' + output_format, '--log-level=warning'], cwd=root, env=env)

subprocess.run(['node', '--input-type=commonjs'], cwd=root, env=env, check=True, input=bundle('terrain_e2e.mjs', 'node', 'cjs'))
(out / 'terrain-scene.js').write_bytes(bundle('terrain_scene.mjs', 'browser', 'esm'))

class Handler(SimpleHTTPRequestHandler):
    def send_head(self):
        if self.path == '/':
            data, mime = b'<html><body style="margin:0"><canvas></canvas><script type="module" src="/bundle.js"></script></body></html>', 'text/html'
        elif self.path == '/bundle.js':
            data, mime = (out / 'terrain-scene.js').read_bytes(), 'text/javascript'
        elif self.path.startswith('/assets/') and '/' not in self.path[8:]:
            data, mime = (root / '.local/dota/assets' / self.path[8:]).read_bytes(), 'application/octet-stream'
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', len(data))
        self.end_headers()
        return BytesIO(data)
    def log_message(self, *_):
        pass

server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dota-terrain'], cwd=root, env=env, text=True).strip()
def browser(*args):
    return subprocess.check_output(['agent-browser', '--session', session, '--profile', str(out / 'terrain-profile'), *args], cwd=root, env=env, text=True)
try:
    browser('set', 'viewport', '960', '600')
    browser('open', 'http://127.0.0.1:' + str(server.server_port))
    browser('wait', '[data-ready="true"]', '--timeout', '60000')
    label = sys.argv[1] if len(sys.argv) > 1 else 'after'
    if label not in ('before', 'after'):
        raise ValueError('Unknown screenshot phase')
    browser('screenshot', str(out / ('river-' + label + '.png')))
    record = browser('eval', 'window.terrainTest', '--json')
    (out / ('river-' + label + '.json')).write_text(record + '\n')
    print(record)
finally:
    browser('close')
    server.shutdown()
    server.server_close()
    shutil.rmtree(out / 'terrain-profile', ignore_errors=True)
    (out / 'terrain-scene.js').unlink(missing_ok=True)
