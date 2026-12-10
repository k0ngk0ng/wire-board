import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/stun'
sockets = root / '.local/dota/tmp'
for path in [out / 'profile', out / 'tmp', out / 'config', sockets]:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(sockets), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-stun'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


report = {'passed': False, 'scope': 'Isolated original-map Three.js skill rendering and lifecycle fixture'}
host = subprocess.Popen(['node', 'games/dota/tests/shadow_host.mjs', '--stun'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    browser('set', 'viewport', 1280, 720)
    browser('open', origin)
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    assert ev('typeof window.stunTest') == 'object'
    browser('screenshot', out / 'before-stun.png')
    report['impactFrame'] = ev('window.stunTest.cast()')
    browser('wait', '--fn', 'window.stunTest.inspect().statuses.some(s=>s.target===2&&s.painted&&s.opacity>=.8)')
    report['stunned'] = ev('window.stunTest.inspect()')
    report['attachment'] = ev('window.stunTest.expectedAttachment()')
    report['pixels'] = ev('window.stunTest.statusPixels()')
    assert report['pixels']['pixels'] > 70 and report['pixels']['maximum'] > 80, report['pixels']
    status = next(s for s in report['stunned']['statuses'] if s['target'] == 2)
    assert status['path'] == r'abilities\spells\human\thunderclap\thunderclaptarget.mdx'
    assert status['attachment'].lower().startswith('overhead')
    assert [round(v * 1000) for v in status['world']] == [round(v * 1000) for v in report['attachment']['world']]
    assert status['scale'] == report['attachment']['scale']
    browser('screenshot', out / 'original-stun-overhead.png')
    ev('window.stunTest.advance(39)')
    report['beforeDeadline'] = ev('window.stunTest.inspect()')
    assert report['beforeDeadline']['statuses']
    ev('window.stunTest.advance(1)')
    assert not ev('window.stunTest.inspect().statuses')
    browser('screenshot', out / 'stun-expired.png')
    ev('window.stunTest.restore()')
    browser('wait', '--fn', 'window.stunTest.inspect().statuses.some(s=>s.painted)')
    report['restored'] = ev('window.stunTest.inspect()')
    ev('window.stunTest.hide()')
    assert not ev('window.stunTest.inspect().statuses')
    ev('window.stunTest.restore()')
    ev('window.stunTest.kill()')
    assert not ev('window.stunTest.inspect().statuses')
    ev('window.stunTest.reset()')
    ev('window.stunTest.cast()')
    browser('wait', '--fn', 'window.stunTest.inspect().statuses.some(s=>s.painted)')
    report['reapplied'] = ev('window.stunTest.inspect()')
    assert len(report['reapplied']['statuses']) == 1
    assert not report['reapplied']['errors'], report['reapplied']['errors']
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.stunTest?.inspect()')
            report['console'] = browser('console')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError):
            pass
    (out / 'browser.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    if host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'cases': ['original-overhead', 'deadline', 'restore', 'fog', 'death', 'reapply']}))
