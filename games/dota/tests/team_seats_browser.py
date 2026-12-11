import json
import os
from pathlib import Path
import shutil
import subprocess
import time
from urllib.request import urlopen

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/team-seats/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-ten-seat-ui'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def wait(source):
    browser('wait', '--fn', source, '--timeout', 20000)


def click(point, button='left'):
    browser('mouse', 'move', *map(round, point))
    browser('mouse', 'down', button)
    browser('mouse', 'up', button)


def touch(point):
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), str(round(point[0])), str(round(point[1]))], cwd=root, env=env, check=True, capture_output=True)


def fixture():
    with urlopen(origin + '/fixture') as response:
        return json.load(response)


def operation(actor, kind, previous):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        state = fixture()
        accepted = [value for value in state['operations'] if value['actor'] == actor and value['type'] == kind and value['sequence'] > previous and value['frame'] <= state['state']['frame']]
        if accepted:
            return accepted[-1]
        time.sleep(0.05)
    raise TimeoutError('Missing real seat operation ' + str(actor) + ':' + kind)


def moved(unit, before):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        current = next(value for value in fixture()['state']['units'] if value['id'] == unit)
        squared = (current['x'] - before[0]) ** 2 + (current['y'] - before[1]) ** 2
        if squared >= (32 * 256) ** 2:
            return current
        time.sleep(0.05)
    raise TimeoutError('Accepted seat unit did not move ' + str(unit))


report = {'passed': False, 'scope': 'Real ten-seat client faction fog, own hero/courier HUD, desktop and CDP touch operations for seats4and9 and reload recovery', 'cases': [], 'platformRoomObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/team_seats_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    for actor, key in [(4, 'warlock'), (9, 'axe')]:
        browser('set', 'viewport', 1280, 720)
        browser('open', origin + '?room=seat-' + str(actor))
        browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 60000)
        assert not ev('document.querySelector("main").dataset.dotaError'), ev('document.querySelector(".dota-loading").textContent')
        wait('window.dota.inspect().network.actor===' + str(actor))
        assert ev('window.dota.inspect().match.hero.key') == key
        browser('press', 'F1')
        wait('document.querySelector("main").dataset.selected===' + json.dumps(key))
        assert ev('!!document.querySelector("[data-command=move]")')
        assert ev('window.dota.inspectVision(-960,832).state') == 2
        assert not ev('window.dota.inspect().errors'), ev('window.dota.inspect().errors')
        previous = fixture()['state']['sequences'][actor]
        browser('press', 'h')
        held = operation(actor, 'hold', previous)
        assert held['actor'] == actor and held['bytes'] <= 20
        state = fixture()
        courier = state['couriers'][str(actor)]
        selected = ev('window.dota.inspect().visibleObjects.find(value=>value.battleId===' + str(courier) + ')')
        assert selected, state
        click(selected['selectionScreen'])
        wait('document.querySelector("main").dataset.selected===' + json.dumps(selected['id']))
        assert ev('!!document.querySelector("[data-command=move]")')
        previous = fixture()['state']['sequences'][actor]
        browser('press', 'h')
        held = operation(actor, 'unitHold', previous)
        assert held['unit'] == courier
        report['cases'].append({'actor': actor, 'key': key, 'desktop': held})
        current = next(value for value in fixture()['state']['units'] if value['id'] == courier)
        previous = fixture()['state']['sequences'][actor]
        browser('press', 'm')
        destination = [-960, 1100] if actor == 4 else [-560, 1100]
        click(ev('window.dota.inspectTerrain(' + ','.join(map(str, destination)) + ').screen'))
        move = operation(actor, 'unitMove', previous)
        browser('mouse', 'move', 640, 240)
        moved(courier, [current['x'], current['y']])
        report['cases'].append({'actor': actor, 'desktopMove': move})
        for width, height in [(844, 390), (1024, 768)]:
            browser('set', 'viewport', width, height)
            browser('mouse', 'move', width // 2, height // 3)
            previous = fixture()['state']['sequences'][actor]
            control = ev('(()=>{const b=document.querySelector("[data-command=stop]").getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()')
            touch(control)
            stopped = operation(actor, 'unitStop', previous)
            assert stopped['unit'] == courier and stopped['bytes'] == 16
            report['cases'].append({'actor': actor, 'viewport': [width, height], 'touch': stopped})
            current = next(value for value in fixture()['state']['units'] if value['id'] == courier)
            previous = fixture()['state']['sequences'][actor]
            destination = ([-1080, 1000] if actor == 4 else [-450, 1000]) if width == 844 else ([-960, 1100] if actor == 4 else [-560, 1100])
            touch(ev('window.dota.inspectTerrain(' + ','.join(map(str, destination)) + ').screen'))
            move = operation(actor, 'unitMove', previous)
            moved(courier, [current['x'], current['y']])
            report['cases'].append({'actor': actor, 'viewport': [width, height], 'touchMove': move})
            browser('screenshot', out / ('seat-' + str(actor) + '-' + str(width) + '.png'))
        browser('reload')
        browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 60000)
        wait('window.dota.inspect().network.actor===' + str(actor))
        assert ev('window.dota.inspect().match.hero.key') == key
        assert ev('window.dota.inspect().lateAssetRequests') == 0
        assert not ev('window.dota.inspect().errors'), ev('window.dota.inspect().errors')
    state = fixture()
    assert all(value['bytes'] <= 20 and value['actor'] in [4, 9] for value in state['operations'])
    report['operations'] = state['operations']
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
