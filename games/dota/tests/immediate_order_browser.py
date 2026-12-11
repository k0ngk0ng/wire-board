import json
import os
from pathlib import Path
import shutil
import subprocess
import time
from urllib.request import urlopen

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/immediate-order/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dota-imm'], cwd=root, env=env, check=True, capture_output=True, text=True).stdout.strip()


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def wait(source):
    browser('wait', '--fn', source, '--timeout', 15000)


def fixture(query=''):
    with urlopen(origin + '/fixture' + query) as response:
        return json.load(response)


def order(previous):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        state = fixture()
        values = [value for value in state['operations'] if value['type'] == 'abilityOrder' and value['sequence'] > previous]
        hero = next(value for value in state['state']['units'] if value['id'] == 1)
        if values and hero['sleepUntil'] == 0 and hero['skillState']['immediateFixture'].get('awake'):
            return values[-1]
        time.sleep(0.03)
    raise TimeoutError('No immediate native order or deferred wake')


report = {'passed': False, 'scope': 'Native desktop hotkey and touch click for original A2O9 immediate order on sleeping generic Sven fixture; borrowed loaded icon, not Bane readiness', 'operations': []}
host = subprocess.Popen(['node', 'games/dota/tests/immediate_order_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 60000)
    assert not ev('document.querySelector("main").dataset.dotaError')
    browser('press', 'F1')
    wait('!!document.querySelector("[data-command=cast-5]")')
    previous = fixture()['state']['sequences'][0]
    browser('press', 't')
    report['operations'].append(order(previous))
    assert ev('window.dota.inspect().targeting.intent') is None
    assert not any(value['kind'] in ['cast', 'spellEndCast', 'immediateFixtureSpellEvent'] for value in ev('window.dota.inspect().match.events'))
    browser('screenshot', out / 'desktop-native-immediate-order.png')
    fixture('?reset=1')
    browser('set', 'viewport', 844, 390)
    browser('mouse', 'move', 422, 180)
    browser('press', 'F1')
    wait('!!document.querySelector("[data-command=cast-5]")')
    previous = fixture()['state']['sequences'][0]
    point = ev('(()=>{const r=document.querySelector("[data-command=cast-5]").getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), *map(str, point)], cwd=root, env=env, check=True, capture_output=True)
    report['operations'].append(order(previous))
    fixture('?hidden=1')
    wait('!document.querySelector("[data-command=cast-5]")')
    previous = fixture()['state']['sequences'][0]
    browser('press', 't')
    assert fixture()['state']['sequences'][0] == previous
    assert ev('window.dota.inspect().targeting.intent') is None
    fixture('?hidden=0')
    wait('!!document.querySelector("[data-command=cast-5]")')
    assert all(value['actor'] == 0 and value['bytes'] == 12 and value['arg'] == 5 for value in report['operations'])
    assert not ev('window.dota.inspect().errors'), ev('window.dota.inspect().errors')
    assert ev('window.dota.inspect().lateAssetRequests') == 0
    browser('screenshot', out / 'touch-native-immediate-order.png')
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.dota?.inspect()')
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
