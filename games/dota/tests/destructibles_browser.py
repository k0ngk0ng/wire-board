import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/destructibles/browser'
sockets = root / '.local/dota/tmp'
for path in [out / 'profile', out / 'tmp', out / 'config', sockets]:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(sockets), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-destructibles'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


report = {'passed': False, 'scope': 'Original live map tree instance, native MDX Death, same-frame GPU pixels, recovery and reset in Three.js', 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=sven')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    report['source'] = ev('window.heroEffectsTest.setupTree()')
    report['alive'] = ev('window.heroEffectsTest.inspectTree()')
    assert report['alive']['staticVisible'] is True
    browser('screenshot', out / 'alive.png')
    assert ev('window.heroEffectsTest.killTree()') == 1
    browser('wait', '--fn', 'window.heroEffectsTest.inspectTree().staticVisible===false')
    report['dead'] = ev('window.heroEffectsTest.inspectTree()')
    assert report['dead']['sequence'].lower().startswith('death')
    report['pixels'] = ev('window.heroEffectsTest.visualPixels("tree")')
    assert report['pixels']['pixels'] > 30, report['pixels']
    browser('screenshot', out / 'native-death.png')
    checksum = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.advance(4)')
    ev('window.heroEffectsTest.restore()')
    report['restored'] = ev('window.heroEffectsTest.inspectTree()')
    assert report['restored']['checksum'] == checksum
    assert report['restored']['staticVisible'] is False
    assert report['restored']['model'] == report['dead']['model']
    ev('window.heroEffectsTest.reset()')
    report['reset'] = ev('window.heroEffectsTest.inspectTree()')
    assert report['reset']['staticVisible'] is True
    assert not report['reset']['destroyed']
    assert not report['reset']['errors'], report['reset']['errors']
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.heroEffectsTest?.inspectTree()')
            report['console'] = browser('console')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError):
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    if host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed']}))
