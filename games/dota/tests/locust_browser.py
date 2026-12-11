import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/locust/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-locust-targeting'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


report = {'passed': False, 'scope': 'Real original model raycasting, health-bar/minimap pixels and visibility under a declared native Aloc flag; not Crypt Lord kit readiness', 'cases': []}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('open', origin + '?hero=sven')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    for width, height in [(1280, 720), (844, 390)]:
        browser('set', 'viewport', width, height)
        ev('window.heroEffectsTest.reset()')
        ev('window.heroEffectsTest.nearbyEnemy(300)')
        normal = ev('window.heroEffectsTest.inspectLocustTarget(false)')
        assert normal['visible'] and normal['pickable'] and normal['barPixels'] > 0 and normal['minimapPixels'] > 0, normal
        locust = ev('window.heroEffectsTest.inspectLocustTarget(true)')
        assert locust['visible'] and locust['scriptVisible'] and not locust['pickable'], locust
        assert locust['barPixels'] == 0 and locust['minimapPixels'] == 0, locust
        assert ev('window.heroEffectsTest.visualPixels("target-hero").pixels') > 10
        browser('screenshot', out / ('locust-visible-unselectable-' + str(width) + '.png'))
        restored = ev('window.heroEffectsTest.inspectLocustTarget(false)')
        assert restored['visible'] and restored['pickable'] and restored['barPixels'] > 0 and restored['minimapPixels'] > 0, restored
        report['cases'].append({'viewport': [width, height], 'normal': normal, 'locust': locust, 'restored': restored})
    report['errors'] = ev('window.heroEffectsTest.inspect().errors')
    assert not report['errors'], report['errors']
    report['passed'] = True
finally:
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    if host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed']}))
