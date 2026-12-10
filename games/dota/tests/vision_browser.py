import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/vision'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-vision'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


report = {'passed': False, 'scope': 'Original-map rendering and isolated low/high-ground fixtures; not native engine pixel equivalence'}
host = subprocess.Popen(['node', 'games/dota/tests/shadow_host.mjs'], cwd=root, env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
try:
    origin = host.stdout.readline().strip()
    browser('set', 'viewport', 1280, 720)
    browser('open', origin)
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    report['base'] = ev('window.shadowTest.inspect()')
    assert report['base']['rooted']
    assert all('alternate' in r['sequence'].lower() for r in report['base']['rooted'])
    assert report['base']['fog']['masked'] == 0
    assert report['base']['fog']['dim'] > 0
    browser('screenshot', out / 'rooted-base.png')
    ev('window.shadowTest.camera(4000,2000)')
    report['fogPixel'] = ev('window.shadowTest.pixel(4000,2000)')
    assert sum(report['fogPixel']['color'][:3]) > 0
    browser('screenshot', out / 'partial-mask-gray.png')
    pair = json.loads((out / 'rules.json').read_text())['pair']
    arguments = json.dumps(pair['low']) + ',' + json.dumps(pair['high'])
    report['lowGround'] = ev('window.shadowTest.setupVision(' + arguments + ')')
    assert not report['lowGround']['visible']
    assert not report['lowGround']['rendered']
    browser('screenshot', out / 'low-ground-hidden.png')
    report['highGround'] = ev('window.shadowTest.setupVision(' + arguments + ',true)')
    assert report['highGround']['visible'] and report['highGround']['rendered']
    browser('screenshot', out / 'high-ground-visible.png')
    report['sharedVision'] = ev('window.shadowTest.setupVision(' + arguments + ',false,true)')
    assert report['sharedVision']['visible'] and report['sharedVision']['rendered']
    browser('screenshot', out / 'shared-high-ground-vision.png')
    report['errors'] = ev('window.shadowTest.inspect().errors')
    assert not report['errors'], report['errors']
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['console'] = browser('console')
            browser('screenshot', out / 'failure.png')
        except RuntimeError:
            pass
    (out / 'browser.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    if host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed']}))
