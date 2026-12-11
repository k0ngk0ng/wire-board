import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/portrait-underlay'
for path in [out, out / 'profile', out / 'tmp', out / 'config', out / 'socket']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR='socket', AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'pur'], cwd=out, env=env, check=True, capture_output=True, text=True).stdout.strip()


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=out, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


report = {'passed': False, 'scope': 'Actual production HUD underlay preserves authenticated FDF portrait alpha and the native independent portrait aspect', 'nativeRuntimeObserved': False}
host = None
errors = (out / 'host.log').open('w')
try:
    expected = []
    for x, y in [(450, 1020), (500, 1020), (550, 1020), (450, 1080), (500, 1080), (550, 1080)]:
        tile = root / '.local/dota/validation/native-ui-layout/images' / ('tile0' + str(x // 512 + 1) + '.rgba')
        body = tile.read_bytes()
        index = ((y - 688) * 512 + x % 512) * 4
        rgba = list(body[index:index + 4])
        assert rgba == [0, 0, 0, 0]
        expected.append({'x': x, 'y': y, 'rgba': rgba, 'tileSha256': hashlib.sha256(body).hexdigest()})
    host = subprocess.Popen(['node', 'games/dota/tests/cooldown_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=errors, text=True)
    origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:')
    browser('set', 'viewport', 1280, 960)
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 60000)
    assert not ev('document.querySelector("main").dataset.dotaError')
    browser('press', 'F1')
    report['samples'] = ev('(' + json.dumps(expected) + ').map(sample=>({...sample,actual:Array.from(document.querySelector(".dota-hud").getContext("2d").getImageData(sample.x,sample.y,1,1).data)}))')
    report['layout'] = ev('window.dota.inspectLayout()')
    browser('screenshot', out / 'production-portrait.png')
    assert all(sample['rgba'] == sample['actual'] for sample in report['samples']), report['samples']
    assert report['layout']['portraitAspectMillionths'] == 1051402
    report['passed'] = True
finally:
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=out, env=env, capture_output=True)
    if host is not None and host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    errors.close()
    for path in [out / 'profile', out / 'tmp', out / 'config', out / 'socket']:
        shutil.rmtree(path, ignore_errors=True)
print(json.dumps({'passed': report['passed']}))
