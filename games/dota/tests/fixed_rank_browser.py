import json
import os
from pathlib import Path
import shutil
import subprocess
import time
from urllib.request import urlopen

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/fixed-rank/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dota-fixed-rank'], cwd=root, env=env, check=True, capture_output=True, text=True).stdout.strip()


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def wait(source):
    browser('wait', '--fn', source, '--timeout', 20000)


def fixture(query=''):
    with urlopen(origin + '/fixture' + query) as response:
        return json.load(response)


def click(point):
    browser('mouse', 'move', *map(round, point))
    browser('mouse', 'down', 'left')
    browser('mouse', 'up', 'left')


def point(selector):
    return ev('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()')


def cast(previous):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        state = fixture()
        entries = [value for value in state['operations'] if value['type'] == 'cast' and value['arg'] == 5 and value['sequence'] > previous]
        hero = next(value for value in state['state']['units'] if value['id'] == 1)
        if entries and hero['cooldowns'][5] > state['state']['frame']:
            return entries[-1]
        time.sleep(0.05)
    raise TimeoutError('Missing ordinary fixed-rank targeted cast')


report = {'passed': False, 'scope': 'Real PC and touch production client with native A2KQ source command attached to explicit generic Sven fixture; borrowed loaded icon and no Ogre readiness claim', 'cases': []}
host = subprocess.Popen(['node', 'games/dota/tests/fixed_rank_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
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
    assert ev('document.querySelector("[data-command=cast-5]").style.gridArea') == '2 / 3'
    assert ev('window.dota.inspect().match.hero.skills') == [0, 0, 0, 0]
    previous = fixture()['state']['sequences'][0]
    browser('press', 'd')
    wait('window.dota.inspect().targeting.intent==="cast"')
    click(ev('window.dota.inspect().visibleObjects.find(value=>value.kind==="hero"&&value.team===1).selectionScreen'))
    report['cases'].append(cast(previous))
    cooldown = ev('window.dota.inspect().match.hero.cooldowns[5]')
    fixture('?available=0')
    wait('!document.querySelector("[data-command=cast-5]")')
    assert ev('window.dota.inspect().match.hero.cooldowns[5]') == cooldown
    previous = fixture()['state']['sequences'][0]
    browser('press', 'd')
    assert ev('window.dota.inspect().targeting.intent') is None
    assert fixture()['state']['sequences'][0] == previous
    fixture('?available=1')
    wait('!!document.querySelector("[data-command=cast-5]")')
    assert ev('window.dota.inspect().match.hero.cooldowns[5]') == cooldown
    browser('screenshot', out / 'desktop-restored-cooldown.png')
    browser('press', 'o')
    wait('!!document.querySelector("[data-command=learn-4]")')
    assert ev('document.querySelectorAll("[data-command^=learn-]").length') == 5
    browser('press', 'Escape')
    browser('set', 'viewport', 844, 390)
    browser('mouse', 'move', 422, 180)
    browser('press', 'F1')
    wait('!!document.querySelector("[data-command=cast-5]")&&!document.querySelector("[data-command=cast-5]").disabled')
    previous = fixture()['state']['sequences'][0]
    endpoint, page = browser('get', 'cdp-url'), browser('get', 'url')
    for target in [point('[data-command=cast-5]'), None]:
        if target is None:
            wait('window.dota.inspect().targeting.intent==="cast"')
            target = ev('window.dota.inspect().visibleObjects.find(value=>value.kind==="hero"&&value.team===1).selectionScreen')
        subprocess.run(['node', 'games/dota/tests/touch_input.mjs', endpoint, page, *map(lambda value: str(round(value)), target)], cwd=root, env=env, check=True, capture_output=True)
    report['cases'].append(cast(previous))
    assert all(value['actor'] == 0 and value['bytes'] == 16 for value in report['cases'])
    assert not ev('window.dota.inspect().errors'), ev('window.dota.inspect().errors')
    assert ev('window.dota.inspect().lateAssetRequests') == 0
    browser('screenshot', out / 'touch-fixed-rank-targeted-command.png')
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
