import json
import os
from pathlib import Path
import shutil
import subprocess
import time
from urllib.request import urlopen

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/autocast/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dota-autocast'], cwd=root, env=env, check=True, capture_output=True, text=True).stdout.strip()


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


def reset():
    fixture('?reset=1')
    wait('window.dota.inspect().match.hero.cooldowns[2]<=window.dota.inspect().match.frame')


def click(point, button='left'):
    browser('mouse', 'move', *map(round, point))
    browser('mouse', 'down', button)
    browser('mouse', 'up', button)


def point():
    return ev('(()=>{const r=document.querySelector("[data-command=cast-2]").getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')


def records(previous, kind=None):
    values = [value for value in fixture()['operations'] if value['sequence'] > previous]
    return [value for value in values if kind is None or value['type'] == kind]


def order(previous, kind):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        values = records(previous, kind)
        if values:
            return values[-1]
        time.sleep(0.03)
    raise TimeoutError('No native browser command ' + kind)


def gesture(points, duration=650, finish='touchEnd', move=None, async_run=False):
    actions = [{'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchStart', 'touchPoints': points}}]
    if move:
        actions.append({'delayMs': 100, 'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchMove', 'touchPoints': move}})
    actions.append({'delayMs': duration, 'method': 'Input.dispatchTouchEvent', 'params': {'type': finish, 'touchPoints': []}})
    args = ['node', 'games/dota/tests/autocast_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), json.dumps(actions)]
    if async_run:
        return subprocess.Popen(args, cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    subprocess.run(args, cwd=root, env=env, check=True, capture_output=True)


def actions(values):
    subprocess.run(['node', 'games/dota/tests/autocast_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), json.dumps(values)], cwd=root, env=env, check=True, capture_output=True)


source = json.loads((root / '.local/dota/validation/autocast/source.json').read_text())
report = {'passed': False, 'scope': 'Native PC and CDP touch production-client gestures and original On/Off BLPs in explicit generic original-map Sven fixture; lifecycle blur is synthetic', 'cases': [], 'originalOnOffBodiesIdentical': source['onOffBodiesIdentical']}
host = subprocess.Popen(['node', 'games/dota/tests/autocast_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 60000)
    assert not ev('document.querySelector("main").dataset.dotaError')
    browser('press', 'F1')
    wait('!!document.querySelector("[data-command=cast-2]")')
    ev('window.autocastNative=[];for(const name of ["pointerdown","pointerup","pointercancel","contextmenu","click","visibilitychange"])document.addEventListener(name,event=>window.autocastNative.push({type:name,trusted:event.isTrusted,pointerType:event.pointerType??null,prevented:event.defaultPrevented,hidden:document.hidden,command:event.target.closest?.("[data-command]")?.dataset.command??null}))')
    icon = ev('document.querySelector("[data-command=cast-2] canvas").toDataURL()')
    previous = fixture()['state']['sequences'][0]
    click(point(), 'right')
    report['cases'].append(order(previous, 'autocastOn'))
    wait('document.querySelector("[data-command=cast-2]").getAttribute("aria-pressed")==="true"')
    assert ev('document.querySelector("[data-command=cast-2]").dataset.autocastModel') == source['autocastFrame']['model']
    assert (ev('document.querySelector("[data-command=cast-2] canvas").toDataURL()') == icon) == source['onOffBodiesIdentical']
    assert not records(previous, 'cast')
    fixture('?cooldown=1')
    previous = fixture()['state']['sequences'][0]
    click(point(), 'right')
    report['cases'].append(order(previous, 'autocastOff'))
    assert ev('document.querySelector("[data-command=cast-2] canvas").toDataURL()') == icon
    reset()
    previous = fixture()['state']['sequences'][0]
    click(point())
    wait('window.dota.inspect().targeting.intent==="cast"')
    click(ev('window.dota.inspect().visibleObjects.find(value=>value.kind==="hero"&&value.team===0).selectionScreen'))
    report['manualDesktop'] = order(previous, 'cast')
    wait('window.dota.inspect().match.hero.cooldowns[2]>window.dota.inspect().match.frame')
    browser('screenshot', out / 'desktop-original-autocast-icons.png')
    reset()
    browser('set', 'viewport', 844, 390)
    browser('mouse', 'move', 422, 180)
    browser('press', 'F1')
    x, y = point()
    previous = fixture()['state']['sequences'][0]
    gesture([{'x': x, 'y': y, 'id': 1}], duration=80)
    wait('window.dota.inspect().targeting.intent==="cast"')
    target = ev('window.dota.inspect().visibleObjects.find(value=>value.kind==="hero"&&value.team===0).selectionScreen')
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), *map(lambda value: str(round(value)), target)], cwd=root, env=env, check=True, capture_output=True)
    report['manualTouch'] = order(previous, 'cast')
    reset()
    previous = fixture()['state']['sequences'][0]
    gesture([{'x': x, 'y': y, 'id': 2}])
    report['cases'].append(order(previous, 'autocastOn'))
    assert len(records(previous)) == 1 and not records(previous, 'cast')
    previous = fixture()['state']['sequences'][0]
    running = gesture([{'x': x, 'y': y, 'id': 3}], duration=900, async_run=True)
    time.sleep(0.2)
    fixture('?rebuild=1')
    running.communicate(timeout=5)
    assert running.returncode == 0
    report['cases'].append(order(previous, 'autocastOff'))
    assert len(records(previous)) == 1
    for case, options in [('move-cancel', {'move': [{'x': x - 30, 'y': y, 'id': 4}]}), ('native-cancel', {'finish': 'touchCancel', 'duration': 100})]:
        previous = fixture()['state']['sequences'][0]
        gesture([{'x': x, 'y': y, 'id': 4}], **options)
        assert not records(previous), case
    previous = fixture()['state']['sequences'][0]
    running = gesture([{'x': x, 'y': y, 'id': 5}], duration=900, async_run=True)
    time.sleep(0.2)
    fixture('?hidden=1')
    running.communicate(timeout=5)
    assert running.returncode == 0 and not records(previous)
    fixture('?hidden=0')
    wait('!!document.querySelector("[data-command=cast-2]")')
    previous = fixture()['state']['sequences'][0]
    running = gesture([{'x': x, 'y': y, 'id': 6}], duration=900, async_run=True)
    time.sleep(0.2)
    ev('window.dispatchEvent(new Event("blur"))')
    running.communicate(timeout=5)
    assert running.returncode == 0 and not records(previous)
    previous = fixture()['state']['sequences'][0]
    actions([{'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y, 'id': 7}]}}, {'delayMs': 100, 'method': 'fixtureHide', 'params': {}}, {'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchEnd', 'touchPoints': []}}])
    assert not records(previous)
    previous = fixture()['state']['sequences'][0]
    second = {'x': x + 2, 'y': y, 'id': 8}
    actions([{'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y, 'id': 7}, second]}}, {'delayMs': 650, 'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchEnd', 'touchPoints': [second]}}, {'delayMs': 100, 'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchEnd', 'touchPoints': []}}])
    report['cases'].append(order(previous, 'autocastOn'))
    assert len(records(previous)) == 1
    assert all(value['bytes'] == 12 and value['arg'] == 2 for value in report['cases'])
    assert report['manualDesktop']['bytes'] == 16 and report['manualTouch']['bytes'] == 16
    report['nativeEvents'] = ev('window.autocastNative')
    assert any(value['trusted'] and value['type'] == 'contextmenu' and value['prevented'] for value in report['nativeEvents'])
    assert any(value['trusted'] and value['pointerType'] == 'touch' for value in report['nativeEvents'])
    assert any(value['trusted'] and value['type'] == 'visibilitychange' and value['hidden'] for value in report['nativeEvents'])
    assert not ev('String(window.getSelection())')
    assert not ev('window.dota.inspect().errors'), ev('window.dota.inspect().errors')
    assert ev('window.dota.inspect().lateAssetRequests') == 0
    browser('screenshot', out / 'touch-hold-original-autocast.png')
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.dota?.inspect()')
            report['nativeEvents'] = ev('window.autocastNative??[]')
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
