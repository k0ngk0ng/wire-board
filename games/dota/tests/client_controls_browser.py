import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/client-controls'
RED = '--red' in sys.argv
for path in [OUT, OUT / 'profile', OUT / 'tmp', OUT / 'config', OUT / 'socket']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(OUT / 'tmp'), XDG_CONFIG_HOME=str(OUT / 'config'), AGENT_BROWSER_SOCKET_DIR='socket', AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'ctl'], cwd=OUT, env=env, check=True, capture_output=True, text=True).stdout.strip()


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(OUT / 'profile'), *map(str, args)], cwd=OUT, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', '-b', base64.b64encode(source.encode()).decode(), '--json'))['data']['result']


def wait(source, timeout=20000):
    browser('wait', '--fn', source, '--timeout', timeout)


def fixture(query=''):
    with urlopen(origin + '/fixture' + query) as response:
        return json.load(response)


def click(point, button='left'):
    browser('mouse', 'move', *map(round, point))
    browser('mouse', 'down', button)
    browser('mouse', 'up', button)


def drag(first, second):
    browser('mouse', 'move', *map(round, first))
    browser('mouse', 'down', 'left')
    browser('mouse', 'move', *map(round, second), '--duration', 250, '--steps', 12)
    browser('mouse', 'up', 'left')


def selected():
    return ev('window.dota.inspect().selection?.units??[]')


def box_all():
    points = ev('window.dota.inspect().visibleObjects.filter(value=>value.battleId&&value.hp>0).map(value=>value.selectionScreen)')
    assert len(points) >= 5, points
    drag([min(p[0] for p in points)-45, min(p[1] for p in points)-55], [max(p[0] for p in points)+45, max(p[1] for p in points)+55])


def reset():
    fixture('?reset=1')
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 60000)
    assert not ev('document.querySelector("main").dataset.dotaError')
    browser('mouse', 'move', *ev('(()=>{const r=document.querySelector(".dota-game").getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/4)]})()'))
    browser('press', 'F1')
    browser('press', 'Escape')
    wait('window.dota.inspect().match?.hero?.points===3')


def case(name, execute):
    item = {'name': name, 'passed': False}
    try:
        reset()
        execute(item)
        item['errors'] = ev('window.dota.inspect().errors')
        assert not item['errors'], item['errors']
        item['passed'] = True
    except (AssertionError, RuntimeError, KeyError, ValueError) as error:
        item['error'] = str(error)
    try:
        item['state'] = ev('({camera:window.dota.inspect().camera,selection:window.dota.inspect().selection,targeting:window.dota.inspect().targeting,input:window.dota.inspect().input})')
        browser('screenshot', OUT / (('red-' if RED else '') + name + '.png'))
    except (RuntimeError, ValueError):
        pass
    report['cases'].append(item)


def pc_box(item):
    before = ev('window.dota.inspect().camera.target.map(value=>Math.round(value*256))')
    box_all()
    item['cameraBefore'] = before
    item['cameraAfter'] = ev('window.dota.inspect().camera.target.map(value=>Math.round(value*256))')
    assert before == item['cameraAfter'], 'PC left drag moved camera'
    assert selected() == own_ids, (selected(), own_ids)
    click(ev('window.dota.inspectTerrain(-800,1200).screen'), 'right')
    wait('window.dota.inspect().network.maxPayloadBytes<=20')
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        current = fixture()
        moves = [op for op in current['operations'] if op['type'] in ['move', 'unitMove']]
        moved = {op.get('unit', own_ids[0]) for op in moves}
        if moved == set(own_ids):
            units = [unit for unit in current['state']['units'] if unit['id'] in own_ids]
            if all(abs(unit['y']-1000*256) > 30*256 for unit in units if unit['kind'] == 'summoned'):
                item['operations'], item['units'] = moves, units
                break
        time.sleep(.1)
    assert item.get('operations'), 'All selected real units must execute the move'
    browser('press', 's')
    wait('window.dota.inspect().network.maxPayloadBytes<=20')
    stops = fixture()['operations']
    assert {op.get('unit', own_ids[0]) for op in stops if op['type'] in ['stop', 'unitStop']} == set(own_ids)


def skill_count(item):
    item['before'] = ev('document.querySelector("[data-command=skills] .dota-command-count")?.textContent??null')
    assert item['before'] == '3', 'Red skill plus must show unspent points'
    browser('click', '[data-command=skills]')
    browser('wait', '[data-command=learn-0]')
    assert not ev('!!document.querySelector("[data-command^=learn-] .dota-command-count")')
    browser('click', '[data-command=learn-0]')
    wait('window.dota.inspect().match.hero.points===2')
    assert ev('!!document.querySelector("[data-command=learn-0]:enabled")')
    assert ev('document.querySelector(".dota-hero-icon [data-hero-points=count]")?.textContent') == '2'
    for remaining in [1, 0]:
        browser('wait', '[data-command=learn-0]')
        browser('click', '[data-command=learn-0]')
        wait('window.dota.inspect().match.hero.points===' + str(remaining))
    browser('wait', '[data-command=skills]')
    assert not ev('!!document.querySelector("[data-command=skills] .dota-command-count")')
    item['learnOperations'] = [op for op in fixture()['operations'] if op['type'] == 'learn']
    assert len(item['learnOperations']) == 3 and all('queue' not in op for op in item['learnOperations'])


def portrait_focus(item):
    browser('keydown', 'ArrowLeft')
    wait('Math.abs(window.dota.inspect().camera.target[0]+960)>200')
    browser('keyup', 'ArrowLeft')
    browser('click', '.dota-portrait-focus')
    wait('Math.abs(window.dota.inspect().camera.target[0]-window.dota.inspect().hero.x)<1')
    item['camera'] = ev('window.dota.inspect().camera')


def control_group(item):
    box_all()
    assert selected() == own_ids
    before = len(fixture()['operations'])
    browser('press', 'Control+1')
    object_point = ev('window.dota.inspect().visibleObjects.find(value=>value.battleId===' + str(own_ids[1]) + ').selectionScreen')
    click(object_point)
    assert selected() == [own_ids[1]]
    browser('keydown', 'ArrowLeft')
    wait('Math.abs(window.dota.inspect().camera.target[0]+960)>200')
    browser('keyup', 'ArrowLeft')
    browser('press', '1')
    wait('window.dota.inspect().selection?.units?.length===3')
    assert selected() == own_ids
    assert len(fixture()['operations']) == before, 'Local selection and camera must not emit operations'
    assert abs(ev('window.dota.inspect().camera.target[0]') + 960) < 1


def shift_selection(item):
    box_all()
    assert selected() == own_ids
    point = ev('window.dota.inspect().visibleObjects.find(value=>value.battleId===' + str(own_ids[1]) + ').selectionScreen')
    browser('keydown', 'Shift')
    click(point)
    browser('keyup', 'Shift')
    assert selected() == [own_ids[0], own_ids[2]]
    browser('keydown', 'Shift')
    click(point)
    browser('keyup', 'Shift')
    assert selected() == own_ids


def attack_cursor(item):
    browser('press', 'a')
    wait('window.dota.inspect().targeting.intent==="attack"')
    item['pixels'] = ev('(()=>{const rgba=document.querySelector(".dota-cursor").getContext("2d").getImageData(0,0,32,32).data;let count=0;for(let i=3;i<rgba.length;i+=4)if(rgba[i])count++;return count})()')
    assert item['pixels'] > 0, 'Original A reticle must contain visible pixels'
    click(ev('(()=>{const node=document.querySelector(".dota-unit-details"),r=node.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()'))
    assert ev('window.dota.inspect().targeting.mode') == 'target'


def cancel_selection(item):
    browser('set', 'viewport', 1280, 720)
    first = ev('(()=>{const r=document.querySelector(".dota-game").getBoundingClientRect();return [r.left+r.width*.3,r.top+r.height*.25]})()')
    second = [first[0]+160, first[1]+90]
    browser('mouse', 'move', *map(round, first))
    browser('mouse', 'down', 'left')
    browser('mouse', 'move', *map(round, second), '--steps', 8)
    assert ev('document.querySelector(".dota-selection-box")?.hidden===false')
    browser('press', 'Escape')
    assert ev('document.querySelector(".dota-selection-box")?.hidden&&window.dota.inspect().input.pointers===0'), 'Escape must cancel an active selection gesture'
    browser('mouse', 'up', 'left')
    before = ev('({camera:window.dota.inspect().camera.target.map(value=>Math.round(value*256)),selection:window.dota.inspect().selection})')
    drag([20, 120], [70, 170])
    after = ev('({camera:window.dota.inspect().camera.target.map(value=>Math.round(value*256)),selection:window.dota.inspect().selection})')
    assert before == after, 'Letterbox input must not alter camera or selection'
    browser('mouse', 'move', *map(round, first))
    browser('mouse', 'down', 'left')
    browser('mouse', 'move', *map(round, second), '--steps', 8)
    browser('tab', 'new', origin + '/rules')
    browser('tab', 't1')
    assert ev('document.querySelector(".dota-selection-box").hidden&&window.dota.inspect().input.pointers===0'), 'Real tab blur must release an active selection'
    browser('mouse', 'up', 'left')
    browser('tab', 'close', 't2')
    browser('mouse', 'move', *map(round, first))
    browser('mouse', 'down', 'left')
    browser('mouse', 'move', *map(round, second), '--steps', 8)
    browser('set', 'viewport', 1200, 800)
    wait('document.querySelector(".dota-selection-box").hidden&&window.dota.inspect().input.pointers===0')
    browser('mouse', 'up', 'left')
    assert not fixture()['operations']


def queue_orders(item):
    current = fixture()
    first, second = current['queueTargets'][:2]
    box_all()
    assert selected() == own_ids
    click(ev('window.dota.inspectTerrain(' + ','.join(map(str, first)) + ').screen'), 'right')
    browser('press', 'm')
    browser('keydown', 'Shift')
    click(ev('window.dota.inspectTerrain(' + ','.join(map(str, second)) + ').screen'))
    assert ev('window.dota.inspect().targeting.intent') == 'move'
    browser('keyup', 'Shift')
    wait('window.dota.inspect().targeting.intent===null')
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        current = fixture()
        queued = [op for op in current['operations'] if op.get('queue')]
        if len(queued) == len(own_ids):
            break
        time.sleep(.1)
    item['operations'] = current['operations']
    item['queues'] = current['queues']
    assert {op.get('unit', own_ids[0]) for op in queued} == set(own_ids)
    assert all(op['actor'] == current['actor'] and op['opcode'] & 128 and op['bytes'] <= 20 for op in queued)
    assert all(not op['opcode'] & 128 for op in current['operations'] if not op.get('queue'))
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        current = fixture()
        started = {event['source'] for event in current['queueTrace'] if event['kind'] == 'queuedOrderStart'}
        units = [unit for unit in current['state']['units'] if unit['id'] in own_ids]
        final = queued[-1]
        arrived = all((unit['x']-final['x']*256)**2+(unit['y']-final['y']*256)**2 <= (128*256)**2 for unit in units)
        if started == set(own_ids) and arrived:
            break
        time.sleep(.1)
    item['queueTrace'], item['finalUnits'] = current['queueTrace'], units
    assert started == set(own_ids), 'Every selected real unit must start its authoritative queued order'
    assert arrived, 'Every selected real unit must finish at the queued destination'


def numpad_item(item):
    before = len(fixture()['operations'])
    browser('press', 'Numpad1')
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        current = fixture()
        if len(current['operations']) > before:
            break
        time.sleep(.1)
    item['operations'] = current['operations'][before:]
    assert any(op['type'] == 'use' and op['arg'] == 4 and not op.get('queue') for op in item['operations'])
    assert not ev('Object.keys(window.dota.inspect().controlGroups).length')


def cooldown_mask(item):
    browser('press', 'Shift+o')
    browser('wait', '[data-command=learn-0]')
    browser('click', '[data-command=learn-0]')
    wait('window.dota.inspect().match.hero.skills[0]===1')
    browser('click', '[data-command=back]')
    browser('click', '[data-command=cast-0]')
    wait('window.dota.inspect().targeting.intent==="cast"')
    click(ev('window.dota.inspect().visibleObjects.find(value=>value.kind==="hero"&&value.team===1).selectionScreen'))
    wait('window.dota.inspectCooldown("ability",0).maskPixels>0')
    item['cooldown'] = ev('window.dota.inspectCooldown("ability",0)')
    assert item['cooldown']['painted']
    assert not ev('!!document.querySelector("[data-command=cast-0] .dota-command-count")')
    assert all(not op.get('queue') for op in fixture()['operations'] if op['type'] == 'learn')


def touch_gesture(events):
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), 'gesture', json.dumps(events)], cwd=ROOT, env=env, check=True, capture_output=True)


def touch_pan(item):
    item['samples'] = []
    for width, height in [(390, 844), (844, 390), (1024, 768), (768, 1024)]:
        browser('set', 'viewport', width, height)
        wait('window.dota.inspectLayout().viewport[0]===' + str(width) + '&&window.dota.inspectLayout().viewport[1]===' + str(height))
        browser('press', 'F1')
        before = ev('window.dota.inspect().camera.target.map(value=>Math.round(value*256))')
        points = ev('(()=>{const r=document.querySelector(".dota-game").getBoundingClientRect();return [[r.left+r.width*.4,r.top+r.height*.28],[r.left+r.width*.58,r.top+r.height*.4]]})()')
        ev('window.controlsTrusted=[];document.querySelector(".dota-world").addEventListener("pointerup",event=>window.controlsTrusted.push({type:event.pointerType,trusted:event.isTrusted}),{once:true})')
        touch_gesture([{'type': 'touchStart', 'points': [{'x': points[0][0], 'y': points[0][1], 'id': 1}]}, {'type': 'touchMove', 'points': [{'x': points[1][0], 'y': points[1][1], 'id': 1}]}, {'type': 'touchEnd', 'points': []}])
        after = ev('window.dota.inspect().camera.target.map(value=>Math.round(value*256))')
        assert before != after, 'Native touch drag must pan the camera'
        assert ev('document.querySelector(".dota-selection-box").hidden&&window.dota.inspect().input.pointers===0')
        trusted = ev('window.controlsTrusted')
        assert trusted and all(sample['trusted'] and sample['type'] == 'touch' for sample in trusted)
        assert not fixture()['operations'], 'Touch pan must not issue an order'
        distance_before = ev('Math.round(window.dota.inspect().camera.distance*1000)')
        pinch = ev('(()=>{const r=document.querySelector(".dota-game").getBoundingClientRect();return [[r.left+r.width*.35,r.top+r.height*.28],[r.left+r.width*.65,r.top+r.height*.28],[r.left+r.width*.25,r.top+r.height*.28],[r.left+r.width*.75,r.top+r.height*.28]]})()')
        if distance_before <= 1000000:
            midpoint = (pinch[0][0]+pinch[1][0])/2
            pinch[2][0] = (pinch[0][0]+midpoint)/2
            pinch[3][0] = (pinch[1][0]+midpoint)/2
        touch_gesture([{'type': 'touchStart', 'points': [{'x': pinch[0][0], 'y': pinch[0][1], 'id': 1}, {'x': pinch[1][0], 'y': pinch[1][1], 'id': 2}]}, {'type': 'touchMove', 'points': [{'x': pinch[2][0], 'y': pinch[2][1], 'id': 1}, {'x': pinch[3][0], 'y': pinch[3][1], 'id': 2}]}, {'type': 'touchEnd', 'points': []}])
        distance_after = ev('Math.round(window.dota.inspect().camera.distance*1000)')
        assert distance_before != distance_after, 'Native two-finger pinch must still zoom'
        assert not fixture()['operations']
        browser('screenshot', OUT / ('touch-' + str(width) + 'x' + str(height) + '.png'))
        item['samples'].append({'viewport': [width, height], 'before': before, 'after': after, 'trusted': trusted, 'pinchDistanceMilli': [distance_before, distance_after]})


report = {'passed': False, 'scope': 'Actual production client desktop selection, original skill count, control groups and focus with real authoritative multi-unit orders', 'cases': [], 'red': RED, 'sourceHashes': {name: hashlib.sha256((ROOT / 'games/dota/web' / name).read_bytes()).hexdigest() for name in ['client.mjs', 'input.mjs', 'targeting.mjs', 'hud.mjs', 'style.css', 'module.tsx']}}
host = None
errors = (OUT / ('red-host.log' if RED else 'host.log')).open('w')
try:
    host = subprocess.Popen(['node', 'games/dota/tests/client_controls_host.mjs'], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=errors, text=True)
    origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:'), origin
    report['origin'] = origin
    browser('set', 'viewport', 1280, 960)
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 60000)
    assert not ev('document.querySelector("main").dataset.dotaError')
    own_ids = fixture()['ownUnits']
    selected_case = next((arg.split('=', 1)[1] for arg in sys.argv if arg.startswith('--case=')), None)
    for name, execute in [('pc-box-real-multi-order', pc_box), ('original-skill-points', skill_count), ('portrait-camera-focus', portrait_focus), ('local-control-group-camera', control_group), ('shift-selection-toggle', shift_selection), ('original-attack-reticle', attack_cursor), ('cancel-and-letterbox', cancel_selection), ('shift-authoritative-queue', queue_orders), ('numpad-native-item', numpad_item), ('original-cooldown-mask', cooldown_mask), ('native-touch-pan-devices', touch_pan)]:
        if selected_case and selected_case != name:
            continue
        case(name, execute)
    report['errors'] = ev('window.dota.inspect().errors')
    if not selected_case:
        browser('open', origin + '/rules')
        rules_text = browser('get', 'text', 'body')
        assert all(word in rules_text for word in ['左键', '拖框', 'Shift', 'Ctrl+0–9', '中下头像', 'NumPad', '7 和 8、4 和 5、1 和 2', '控制器设置', '未绑定的技能沿用英雄原键', '单指拖动移屏', '双指缩放'])
        report['rulesText'] = rules_text
        browser('screenshot', OUT / 'production-rules.png')
    report['passed'] = all(item['passed'] for item in report['cases']) and not report['errors']
finally:
    (OUT / ('red.json' if RED else 'browser.json')).write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=OUT, env=env, capture_output=True)
    if host is not None and host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    errors.close()
    for name in ['profile', 'tmp', 'config', 'socket']:
        shutil.rmtree(OUT / name, ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'cases': [{'name': value['name'], 'passed': value['passed'], 'error': value.get('error')} for value in report['cases']]}, ensure_ascii=False))
assert report['passed']
