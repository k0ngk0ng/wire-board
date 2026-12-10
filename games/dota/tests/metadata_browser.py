from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import subprocess
import threading

root = Path(__file__).resolve().parents[3]
output = root / '.local/dota/validation/cdn/worker'
for path in [output, output / 'tmp', output / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(output / 'tmp'), XDG_CONFIG_HOME=str(output / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
source = (root / 'web/src/game-api/resident-worker.ts').read_text()
report = {'passed': False, 'scope': 'Actual sealed resident-worker metadata requests; loopback only', 'variants': {}}
state = {'body': b'', 'metadataRequests': 0}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        name = self.path.split('?')[0]
        if name == '/resident-worker.js':
            body, mime = state['body'], 'text/javascript'
        elif name == '/dota-delivery.json':
            state['metadataRequests'] += 1
            body, mime = json.dumps({'version': state['metadataRequests']}).encode(), 'application/json'
        else:
            body, mime = b'<title>DotA delivery metadata probe</title>', 'text/html'
        self.send_response(200)
        for key, value in {'Content-Type': mime, 'Content-Length': str(len(body)), 'Cache-Control': 'no-store', 'Service-Worker-Allowed': '/'}.items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)


server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
thread = threading.Thread(target=server.serve_forever, daemon=True)
thread.start()
try:
    for variant, text in [('before', source.replace('"/dota-delivery.json", ', '')), ('after', source)]:
        compile = subprocess.run(['node', '-e', 'const fs=require("node:fs"),esbuild=require("./web/node_modules/esbuild");process.stdout.write(esbuild.transformSync(fs.readFileSync(0,"utf8"),{loader:"ts",target:"chrome110",format:"iife",legalComments:"none"}).code)'], cwd=root, env=env, input=text, text=True, capture_output=True, check=True)
        state.update(body=compile.stdout.encode(), metadataRequests=0)
        profile = output / (variant + '-profile')
        profile.mkdir(parents=True, exist_ok=True)
        session = 'dota-cdn-worker-' + variant

        def browser(*args):
            run = subprocess.run(['agent-browser', '--session', session, '--profile', str(profile), *args], cwd=root, env=env, text=True, capture_output=True)
            if run.returncode:
                raise RuntimeError(run.stderr or run.stdout)
            return run.stdout.strip()

        def ev(expression):
            return json.loads(browser('eval', expression, '--json'))['data']['result']

        try:
            browser('open', 'http://127.0.0.1:' + str(server.server_port))
            ev('navigator.serviceWorker.register("/resident-worker.js").then(()=>true)')
            browser('wait', '--fn', '!!navigator.serviceWorker.controller')
            ev('(()=>{window.command=payload=>new Promise((resolve,reject)=>{const c=new MessageChannel();c.port1.onmessage=({data})=>data.ok?resolve(data):reject(Error(data.error));navigator.serviceWorker.controller.postMessage(payload,[c.port2])});return true})()')
            rounds = ev('(async()=>{const rounds=[];for(let i=0;i<3;i++){const lease="round-"+i;await command({type:"begin",lease,build:"same-build",origins:[location.origin],resources:[]});await command({type:"seal",lease});const r=await fetch("/dota-delivery.json?round="+i,{cache:"no-store"});rounds.push({status:r.status,version:r.ok?(await r.json()).version:null,residentBytes:r.headers.get("X-Wire-Board-Bytes"),missing:(await fetch("/dota/missing.pack.gz")).status})}return rounds})()')
            report['variants'][variant] = {'rounds': rounds, 'metadataRequests': state['metadataRequests']}
            assert all(row['missing'] == 504 for row in rounds)
            if variant == 'before':
                assert all(row['status'] == 504 for row in rounds) and state['metadataRequests'] == 0
            else:
                assert all(row['status'] == 200 and row['version'] == index + 1 and row['residentBytes'] is None for index, row in enumerate(rounds))
                assert state['metadataRequests'] == 3
        finally:
            subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
            shutil.rmtree(profile, ignore_errors=True)
    report['passed'] = True
finally:
    server.shutdown()
    server.server_close()
    (output / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
