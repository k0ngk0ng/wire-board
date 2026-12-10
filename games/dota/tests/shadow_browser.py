import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/shadows'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-shadows'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


report = {'passed': False, 'scope': 'Original map rendering and isolated lifecycle fixture; no full-match claim'}
host = subprocess.Popen(['node', 'games/dota/tests/shadow_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    browser('set', 'viewport', 1280, 720)
    browser('open', origin)
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('wait', '--fn', 'window.shadowTest.inspect().units.records.some(s=>s.id===1)')
    report['base'] = ev('window.shadowTest.inspect()')
    hero_shadow = next(s for s in report['base']['units']['records'] if s['id'] == 1)
    assert hero_shadow['x'] == report['base']['hero']['x']
    assert hero_shadow['width'] == 100 and hero_shadow['height'] == 100
    assert report['base']['terrain']['maximum'] == 128
    assert any(s.get('key') == 'edry' for s in report['base']['units']['records'])
    browser('screenshot', out / 'base-corrected.png')
    report['buildingDeath'] = ev('window.shadowTest.buildingDeath()')
    assert report['buildingDeath']['changed'] > 0
    assert report['buildingDeath']['basePreserved']
    browser('screenshot', out / 'building-shadow-removed.png')
    assert ev('window.shadowTest.buildingRestore()')
    report['heroDeath'] = ev('window.shadowTest.heroDeath()')
    assert not any(s['id'] == 1 for s in report['heroDeath']['records'])
    ev('window.shadowTest.heroRestore()')
    ev('window.shadowTest.move()')
    browser('wait', '--fn', 'window.shadowTest.inspect().hero.x>-6200', '--timeout', 20000)
    report['moved'] = ev('window.shadowTest.inspect()')
    moved = next(s for s in report['moved']['units']['records'] if s['id'] == 1)
    assert moved['x'] > hero_shadow['x'] + 500
    assert moved['x'] == report['moved']['hero']['x']
    assert moved['left'] == moved['x'] - 50
    assert moved['bottom'] == moved['y'] - 50
    assert report['moved']['units']['drawCalls'] <= 2
    assert not report['moved']['errors'], report['moved']['errors']
    browser('screenshot', out / 'moving-units.png')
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
print(json.dumps({'passed': report['passed'], 'buildingDeath': report.get('buildingDeath')}))
