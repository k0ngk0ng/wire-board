import json
import os
from pathlib import Path
import shutil
import subprocess
import time
from urllib.request import Request, urlopen

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/summoned-units/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-owned-unit-controls'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def click(point, button='left'):
    browser('mouse', 'move', *map(round, point))
    browser('mouse', 'down', button)
    browser('mouse', 'up', button)


def wait(source):
    browser('wait', '--fn', source, '--timeout', 20000)


def fixture():
    with urlopen(origin + '/fixture') as response:
        return json.load(response)


def wait_operation(kind, unit, after):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        state = fixture()
        if any(value['type'] == kind and value.get('unit') == unit and value['sequence'] > after and value['frame'] <= state['state']['frame'] for value in state['operations']):
            return state
        time.sleep(0.05)
    raise TimeoutError('Missing actual owned unit operation: ' + kind)


def touch(point):
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), origin, str(round(point[0])), str(round(point[1]))], cwd=root, env=env, check=True, capture_output=True)


report = {'passed': False, 'scope': 'Actual client, original command panel, mouse/touch owned unit controls and operation-only stream', 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/summoned_units_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 60000)
    assert not ev('document.querySelector("main").dataset.dotaError')
    browser('press', 'Home')
    wait('window.dota.inspect().visibleObjects.some(value=>value.kind==="summoned"&&value.type==="osp4")')
    ward = ev('window.dota.inspect().visibleObjects.find(value=>value.kind==="summoned"&&value.type==="osp4")')
    click(ward['screen'])
    wait('document.querySelector("main").dataset.selected?.startsWith("creep-")')
    ward = ev('window.dota.inspect().visibleObjects.find(value=>value.id===document.querySelector("main").dataset.selected)')
    assert ward['type'] == 'osp4'
    report['wardCommands'] = ev('Array.from(document.querySelectorAll(".dota-commands button")).map(value=>({command:value.dataset.command,grid:value.style.gridArea,disabled:value.disabled}))')
    assert any(value['command'] == 'attack' and value['grid'] == '1 / 4' for value in report['wardCommands'])
    assert not any(value['command'] == 'move' for value in report['wardCommands'])
    browser('press', 'a')
    wait('window.dota.inspect().targeting.intent==="attack"&&["target","enemy"].includes(window.dota.inspect().targeting.mode)')
    click(ev('window.dota.inspect().visibleObjects.find(value=>value.kind==="hero"&&value.team===1).screen'))
    wait_operation('unitAttack', ward['battleId'], 0)
    browser('press', 'h')
    wait_operation('unitHold', ward['battleId'], 0)
    state = fixture()
    assert any(value['type'] == 'unitAttack' and value['unit'] == ward['battleId'] and value['bytes'] == 20 for value in state['operations'])
    report['wardState'] = next(value for value in state['state']['units'] if value['id'] == ward['battleId'])
    assert report['wardState']['order']['type'] == 'hold'
    browser('screenshot', out / 'original-ward-command-panel.png')
    courier = ev('window.dota.inspect().visibleObjects.find(value=>value.kind==="summoned"&&value.type==="n00I")')
    report['courierBeforeSelection'] = courier
    report['courierHit'] = ev('window.dota.inspectPick(' + json.dumps(courier['selectionScreen'][0]) + ',' + json.dumps(courier['selectionScreen'][1]) + ')')
    click(courier['selectionScreen'])
    for dy in [0, 8, 16, 24]:
        if ev('document.querySelector("main").dataset.selected') == courier['id']:
            break
        click([courier['screen'][0], courier['screen'][1] + dy])
        if ev('document.querySelector("main").dataset.selected') == courier['id']:
            break
    wait('document.querySelector("main").dataset.selected===' + json.dumps(courier['id']))
    assert ev('!!document.querySelector("[data-command=move]")')
    browser('press', 'm')
    destination = ev('window.dota.inspectTerrain(-1080,1000).screen')
    click(destination)
    wait_operation('unitMove', courier['battleId'], 0)
    browser('press', 's')
    wait_operation('unitStop', courier['battleId'], 0)
    with urlopen(Request(origin + '/kill-owner', data=b'', method='POST')) as response:
        assert response.status == 200
    wait('window.dota.inspect().hero.hp===0')
    previous = fixture()['operations'][-1]['sequence']
    browser('press', 'h')
    wait_operation('unitHold', courier['battleId'], previous)
    report['deadOwnerState'] = fixture()
    assert report['deadOwnerState']['operations'][-1]['unit'] == courier['battleId']
    assert all(value['bytes'] <= 20 for value in report['deadOwnerState']['operations'])
    report['touch'] = []
    for width, height in [(844, 390), (1024, 768)]:
        browser('set', 'viewport', width, height)
        before = fixture()
        previous = before['operations'][-1]['sequence']
        old_unit = next(value for value in before['state']['units'] if value['id'] == courier['battleId'])
        touch(ev('window.dota.inspectTerrain(-960,1100).screen'))
        state = wait_operation('unitMove', courier['battleId'], previous)
        deadline = time.monotonic() + 5
        moved = 0
        while time.monotonic() < deadline:
            current = next(value for value in fixture()['state']['units'] if value['id'] == courier['battleId'])
            moved = round(((current['x'] - old_unit['x']) ** 2 + (current['y'] - old_unit['y']) ** 2) ** 0.5)
            if moved >= 32 * 256:
                break
            time.sleep(0.05)
        assert moved >= 32 * 256
        hold = ev('(()=>{const box=document.querySelector("[data-command=hold]").getBoundingClientRect();return [box.x+box.width/2,box.y+box.height/2]})()')
        touch(hold)
        held = wait_operation('unitHold', courier['battleId'], state['operations'][-1]['sequence'])
        report['touch'].append({'viewport': [width, height], 'movedFixed256': moved, 'lastOperation': held['operations'][-1]})
        browser('screenshot', out / ('owned-courier-touch-' + str(width) + '.png'))
    report['network'] = ev('window.dota.inspect().network')
    report['lateAssetRequests'] = ev('window.dota.inspect().lateAssetRequests')
    assert report['lateAssetRequests'] == 0
    report['errors'] = ev('window.dota.inspect().errors')
    assert not report['errors'], report['errors']
    browser('screenshot', out / 'courier-control-with-dead-owner.png')
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.dota.inspect()')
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
