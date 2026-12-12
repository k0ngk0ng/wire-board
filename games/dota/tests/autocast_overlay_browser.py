import base64
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
from urllib.request import urlopen

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/autocast/overlay/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dota-frame'], cwd=root, env=env, check=True, capture_output=True, text=True).stdout.strip()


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


def click(point, button='left'):
    browser('mouse', 'move', *map(round, point))
    browser('mouse', 'down', button)
    browser('mouse', 'up', button)


def point():
    return ev('(()=>{const r=document.querySelector("[data-command=cast-2]").getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')


def frame():
    return ev('window.dota.inspectAutocast(2)')


def alpha_image(name):
    data = ev('document.querySelector(".dota-autocast-overlay").toDataURL()')
    (out / name).write_bytes(base64.b64decode(data.split(',')[1]))


def open_fixture(hero='sven', omit_model=False):
    host = subprocess.Popen(['node', 'games/dota/tests/autocast_overlay_host.mjs'], cwd=root, env=dict(env, DOTA_OVERLAY_HERO=hero, DOTA_OVERLAY_OMIT_MODEL='1' if omit_model else '0'), stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    address = host.stdout.readline().strip()
    if not address:
        raise RuntimeError(host.stderr.read())
    return host, address


def start(address):
    browser('open', address)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 60000)
    assert not ev('document.querySelector("main").dataset.dotaError')
    browser('press', 'F1')


report = {'passed': False, 'scope': 'Actual original MDX emitter animation and visible pixels on generic source-A083 Sven fixture plus original Drow Marksmanship HUD stats; no native Warcraft runtime parity claim', 'frames': [], 'drow': []}
host = None
try:
    host, origin = open_fixture()
    browser('set', 'viewport', 1280, 720)
    start(origin)
    wait('!!document.querySelector("[data-command=cast-2]")')
    assert ev('typeof window.dota.inspectAutocast') == 'function'
    assert not frame()['enabled'] and frame()['pixels'] == 0
    click(point(), 'right')
    wait('window.dota.inspectAutocast(2).painted&&window.dota.inspectAutocast(2).pixels>0')
    first = frame()
    assert first['model'] == r'ui\feedback\autocast\ui-modalbuttonon.mdx'
    assert first['sequence'] == 'Stand' and first['sourceEmitters'] == 4
    assert first['emitted'] > 0 and first['gpuPaints'] > 0
    assert first['texturePaths'] == [r'textures\herolevel-particle.blp']
    report['frames'].append(first)
    alpha_image('native-frame-a.png')
    wait('window.dota.inspectAutocast(2).animationMs>=' + str(first['animationMs'] + 450))
    second = frame()
    assert second['pixelChecksum'] != first['pixelChecksum']
    report['frames'].append(second)
    alpha_image('native-frame-b.png')
    serial = second['instance']
    ev('window.overlayBeforeNativeLevel=document.querySelector("[data-command=cast-2]")')
    fixture('?nativeLevel=2')
    wait('window.overlayBeforeNativeLevel!==document.querySelector("[data-command=cast-2]")&&document.querySelector("[data-command=cast-2]")?.dataset.abilityLevel==="2"')
    assert frame()['instance'] == serial and frame()['animationMs'] >= second['animationMs']
    wait('window.dota.inspectAutocast(2).animationMs>=' + str(second['animationMs'] + 1800))
    looped = frame()
    assert looped['instance'] == serial and looped['sequence'] == 'Stand' and looped['pixels'] > 0
    assert looped['emitted'] > second['emitted'] and looped['pixelChecksum'] != second['pixelChecksum']
    report['frames'].append(looped)
    alpha_image('native-frame-loop.png')
    browser('screenshot', out / 'desktop-original-mdx-frame.png')
    click(point(), 'right')
    wait('!window.dota.inspectAutocast(2).enabled&&window.dota.inspectAutocast(2).pixels===0')
    browser('screenshot', out / 'desktop-disabled-native-frame.png')
    for width, height in [(844, 390), (320, 640)]:
        browser('set', 'viewport', width, height)
        browser('mouse', 'move', round(width / 2), round(height / 3))
        browser('press', 'F1')
        x, y = point()
        actions = [{'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y, 'id': 1}]}}, {'delayMs': 650, 'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchEnd', 'touchPoints': []}}]
        subprocess.run(['node', 'games/dota/tests/autocast_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), json.dumps(actions)], cwd=root, env=env, check=True, capture_output=True)
        wait('window.dota.inspectAutocast(2).enabled&&window.dota.inspectAutocast(2).painted&&window.dota.inspectAutocast(2).pixels>0')
        visible = frame()
        assert visible['button']['width'] > 0 and visible['button']['height'] > 0
        assert ev('getComputedStyle(document.querySelector(".dota-autocast-overlay")).pointerEvents') == 'none'
        report['frames'].append(visible)
        browser('screenshot', out / ('touch-' + str(width) + '-native-frame.png'))
        browser('press', 'o')
        wait('!document.querySelector("[data-command=cast-2]")&&window.dota.inspectAutocast(2).pixels===0')
        browser('press', 'Escape')
        wait('window.dota.inspectAutocast(2).enabled&&window.dota.inspectAutocast(2).painted')
        fixture('?hidden=1')
        wait('!document.querySelector("[data-command=cast-2]")&&window.dota.inspectAutocast(2).pixels===0')
        fixture('?hidden=0')
        wait('window.dota.inspectAutocast(2).enabled&&window.dota.inspectAutocast(2).painted')
        x, y = point()
        subprocess.run(['node', 'games/dota/tests/autocast_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), json.dumps([{'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y, 'id': 1}]}}, {'delayMs': 650, 'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchEnd', 'touchPoints': []}}])], cwd=root, env=env, check=True, capture_output=True)
        wait('!window.dota.inspectAutocast(2).enabled&&window.dota.inspectAutocast(2).pixels===0')
    assert ev('window.dota.inspect().lateAssetRequests') == 0
    assert not ev('window.dota.inspect().errors')
    host.terminate()
    host.wait(timeout=10)
    host, origin = open_fixture('drowRanger')
    browser('set', 'viewport', 1280, 720)
    start(origin)
    before = None
    for distance in [426, 425, 424, 426, 425, 426]:
        fixture('?distance=' + str(distance))
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            state = fixture()
            hero = next(value for value in state['state']['units'] if value['id'] == 1)
            applied = hero['skillState']['drowRanger']['marksmanship']['appliedRank']
            if applied == (1 if distance > 425 else 0):
                break
            time.sleep(0.03)
        else:
            raise TimeoutError('Original Drow Marksmanship did not poll distance ' + str(distance))
        expected = state['stats']['AGI']
        wait('Array.from(document.querySelector("[data-unit-field=agi]")?.innerText.matchAll(/[+-]?[0-9]+/g)??[], x=>Number(x[0])).reduce((a,b)=>a+b,0)===' + json.dumps(expected))
        if before is None:
            before = {'skills': hero['skills'], 'level': hero['level'], 'points': hero['points'], 'inventory': hero['inventory']}
        assert {'skills': hero['skills'], 'level': hero['level'], 'points': hero['points'], 'inventory': hero['inventory']} == before
        report['drow'].append({'distance': distance, 'appliedRank': applied, 'agility': expected, 'nativeLevels': state['nativeLevels']})
    assert report['drow'][0]['agility'] > report['drow'][1]['agility']
    browser('screenshot', out / 'original-drow-derived-agility.png')
    assert not ev('window.dota.inspect().errors')
    assert ev('window.dota.inspect().lateAssetRequests') == 0
    host.terminate()
    host.wait(timeout=10)
    host, origin = open_fixture(omit_model=True)
    browser('open', origin)
    browser('wait', '[data-dota-error="true"]', '--timeout', 60000)
    assert not ev('document.querySelector("main").dataset.dotaReady')
    report['missingModelError'] = ev('document.querySelector(".dota-loading").textContent')
    assert '自动施法' in report['missingModelError'] and '模型' in report['missingModelError']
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
    if host is not None and host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed']}))
