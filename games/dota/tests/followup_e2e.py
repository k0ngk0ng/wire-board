import json
import os
from pathlib import Path
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/followup'
OUT.mkdir(parents=True, exist_ok=True)
for part in ('profile', 'tmp', 'config'):
    (OUT / part).mkdir(exist_ok=True)
sockets = ROOT / '.local/dota/tmp'
sockets.mkdir(exist_ok=True)
env = dict(os.environ, TMPDIR=str(OUT / 'tmp'), XDG_CONFIG_HOME=str(OUT / 'config'), AGENT_BROWSER_SOCKET_DIR=str(sockets), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'df'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(OUT / 'profile'), *map(str, args)], cwd=ROOT, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout


def evaluate(source):
    result = json.loads(browser('eval', source, '--json'))
    if not result['success']:
        raise ValueError(result)
    return result['data']['result']


def click_at(x, y, button='left'):
    browser('mouse', 'move', x, y)
    browser('mouse', 'down', button)
    browser('mouse', 'up', button)


def sample_frames():
    return evaluate('(async()=>{const first=window.dota.inspect().frame;const start=performance.now();await new Promise(resolve=>setTimeout(resolve,2500));return {fps:(window.dota.inspect().frame-first)*1000/(performance.now()-start),stats:window.dota.inspect()}})()')


host = subprocess.Popen(['node', 'games/dota/build/serve.mjs', '--port', '0'], cwd=ROOT, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
url = host.stdout.readline().strip()
report = {'url': url, 'passed': False}
try:
    browser('set', 'viewport', 1280, 720)
    browser('open', url)
    browser('wait', '[data-dota-ready="true"], [data-dota-error="true"]', '--timeout', 60000)
    assert evaluate('document.querySelector("main").dataset.dotaError') is None, evaluate('document.querySelector(".dota-loading").textContent')
    sample = sample_frames()
    report['sample'] = sample
    (OUT / 'sample.json').write_text(json.dumps(sample, indent=2) + '\n')
    taverns = sample['stats'].get('taverns', [])
    assert len(taverns) == 12, 'All original taverns must be selectable'
    for tavern in taverns:
        click_at(*tavern['screen'])
        assert evaluate('document.querySelector("main").dataset.selected') == tavern['id'], tavern
        assert evaluate('document.querySelector(".dota-unit-name").textContent') == tavern['name']
        assert evaluate('window.dota.inspect().selectionVisible') is True
        assert evaluate('document.querySelector(".dota-unit-tip").textContent') == tavern['name']
    strength = next(item for item in taverns if item['id'] == 'tavern-strength')
    click_at(*strength['screen'])
    browser('screenshot', OUT / 'taverns.png')
    cursor = evaluate('getComputedStyle(document.querySelector(".dota-world")).cursor')
    assert 'blob:' in cursor or 'data:image/' in cursor
    assert '8 0' in cursor
    browser('click', '[data-command="pointer-lock"]')
    browser('wait', '--fn', 'document.pointerLockElement === document.querySelector(".dota-world")')
    other = next(item for item in taverns if item['type'] == 'n01P')
    click_at(*other['screen'])
    assert evaluate('document.querySelector("main").dataset.selected') == other['id']
    assert evaluate('getComputedStyle(document.querySelector(".dota-cursor")).display') != 'none'
    browser('press', 'Escape')
    browser('wait', '--fn', 'document.pointerLockElement === null')
    click_at(*strength['screen'])
    camera = evaluate('window.dota.inspect().camera')
    browser('mouse', 'move', 1275, 250)
    browser('wait', '--fn', 'window.dota.inspect().camera.target[0] > ' + str(camera['target'][0] + 50))
    pan = sample_frames()
    assert pan['stats']['camera']['target'][0] > camera['target'][0] + 1000
    assert pan['fps'] >= 50, pan['fps']
    assert max(pan['stats']['performance']['drawCallsPerFrame']) <= 350
    report['pan'] = pan
    browser('mouse', 'move', 640, 250)
    assert evaluate('document.fullscreenElement === null') is True
    report['edgeScroll'] = evaluate('window.dota.inspect().camera')
    browser('press', 'Home')
    browser('click', '[data-command="pick-sven"]')
    browser('wait', '[data-selected="sven"]')
    browser('screenshot', OUT / 'sven.png')
    minimap = evaluate('(() => {const {x,y,width,height}=document.querySelector(".dota-minimap").getBoundingClientRect();return {x,y,width,height}})()')
    click_at(round(minimap['x'] + (8192-5300)*minimap['width']/16384), round(minimap['y'] + (8192+5400)*minimap['height']/16384))
    poses = {}
    for building, backdrop in [('MoonWell', 2), ('HuntersHall', 3)]:
        inspect = 'window.dota.inspectModel("buildings/nightelf/' + building + '/' + building + '.mdx")'
        browser('wait', '--fn', inspect + '.visibleInstances > 0')
        pose = evaluate(inspect)
        assert pose['sequence'] == 'Stand' and pose['visibleGeosets'] and backdrop not in pose['visibleGeosets'], pose
        poses[building] = pose
    report['buildingPoses'] = poses
    browser('screenshot', OUT / 'base.png')
    click_at(round(minimap['x'] + (8192-512)*minimap['width']/16384), round(minimap['y'] + (8192+512)*minimap['height']/16384))
    browser('screenshot', OUT / 'river-game.png')
    browser('press', 'Home')
    browser('mouse', 'move', 850, 300)
    browser('mouse', 'down', 'right')
    browser('mouse', 'up', 'right')
    browser('wait', '--fn', 'Math.round(Math.hypot(window.dota.inspect().hero.x+6864,window.dota.inspect().hero.y+6784))>80')
    browser('press', 's')
    browser('wait', '--fn', 'window.dota.inspect().network.pending === 0')
    browser('mouse', 'move', 640, 250)
    before = evaluate('window.dota.inspect().camera')
    browser('mouse', 'down', 'left')
    browser('mouse', 'move', 760, 290)
    browser('mouse', 'up', 'left')
    after = evaluate('window.dota.inspect().camera')
    assert before['target'] != after['target']
    browser('click', '[data-command="fullscreen"]')
    browser('wait', '--fn', 'document.fullscreenElement !== null')
    browser('press', 'Escape')
    browser('wait', '--fn', 'document.fullscreenElement === null')
    browser('set', 'viewport', 844, 390)
    endpoint = browser('get', 'cdp-url').strip()
    before = evaluate('window.dota.inspect().camera')
    events = [{'type': 'touchStart', 'points': [{'x': 400, 'y': 170, 'id': 1}]}, {'type': 'touchMove', 'points': [{'x': 520, 'y': 210, 'id': 1}]}, {'type': 'touchEnd', 'points': []}]
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', endpoint, url, 'gesture', json.dumps(events)], cwd=ROOT, env=env, check=True)
    after = evaluate('window.dota.inspect().camera')
    assert before['target'] != after['target']
    report['touchDrag'] = {'before': before, 'after': after}
    events = [{'type': 'touchStart', 'points': [{'x': 330, 'y': 170, 'id': 1}, {'x': 510, 'y': 170, 'id': 2}]}, {'type': 'touchMove', 'points': [{'x': 290, 'y': 170, 'id': 1}, {'x': 550, 'y': 170, 'id': 2}]}, {'type': 'touchEnd', 'points': []}]
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', endpoint, url, 'gesture', json.dumps(events)], cwd=ROOT, env=env, check=True)
    zoom = evaluate('window.dota.inspect().camera')
    assert zoom['distance'] != after['distance']
    report['touchZoom'] = zoom
    before_cancel = evaluate('window.dota.inspect().hero')
    events = [{'type': 'touchStart', 'points': [{'x': 410, 'y': 140, 'id': 1}]}, {'type': 'touchMove', 'points': [{'x': 470, 'y': 180, 'id': 1}]}, {'type': 'touchCancel', 'points': []}]
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', endpoint, url, 'gesture', json.dumps(events)], cwd=ROOT, env=env, check=True)
    released = evaluate('window.dota.inspect().camera')
    browser('wait', 150)
    assert evaluate('window.dota.inspect().camera') == released and evaluate('window.dota.inspect().hero') == before_cancel
    report['touchCancelReleased'] = True
    browser('screenshot', OUT / 'touch.png')
    final = evaluate('window.dota.inspect()')
    assert final['lateAssetRequests'] == 0
    assert final['errors'] == []
    assert final['staticInstances'] == 5318 and final['modelInstances'] > final['staticInstances']
    assert sample['fps'] >= 50, sample['fps']
    assert max(sample['stats']['performance']['drawCallsPerFrame']) <= 350
    assert final['performance']['drawCalls'] <= 350, final['performance']
    report.update(passed=True, final=final)
finally:
    (OUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=ROOT, env=env, capture_output=True)
    shutil.rmtree(OUT / 'profile', ignore_errors=True)
    host.terminate()
    host.wait(timeout=10)
print(json.dumps({'passed': report['passed'], 'fps': report.get('sample', {}).get('fps')}))
