import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/layout/browser'
for directory in [out, out / 'profile', out / 'tmp', out / 'config', out / 'sockets']:
    directory.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str((out / 'sockets').relative_to(root)), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'lay'], cwd=root, env=env, capture_output=True, text=True, check=True).stdout.strip()
host = None
log = (out / 'host.stderr.log').open('w')
frame_offset = [0, 0]
frame_url = None
parent_url = None
report = {'passed': False, 'scope': 'Real production DotA client original window and widened full-screen frame, bounded backing, translated mouse/touch/targeting/minimap/lock/full-screen and iframe input', 'stage': 'pre-implementation-layout', 'cases': [], 'viewports': [], 'nativeRuntimeObserved': False, 'releaseReady': False}


def browser(*args, source=None):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], input=source, cwd=root, env=env, capture_output=True, text=True, timeout=75)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    if frame_url is not None:
        run = subprocess.run(['node', 'games/dota/tests/layout_frame_eval.mjs', browser('get', 'cdp-url'), parent_url, frame_url], input=source, cwd=root, env=env, capture_output=True, text=True, timeout=20)
        if run.returncode:
            raise RuntimeError(run.stderr or run.stdout)
        return json.loads(run.stdout)
    return json.loads(browser('eval', '--stdin', '--json', source=source))['data']['result']


def wait(source, timeout=25000):
    if frame_url is not None:
        end = time.monotonic() + timeout / 1000
        while time.monotonic() < end:
            if ev(source) is True:
                return
            time.sleep(0.05)
        raise TimeoutError('Production iframe condition did not become true: ' + source)
    browser('wait', '--fn', source, '--timeout', timeout)


def state():
    return ev('window.dota.inspect()')


def click(point, button='left'):
    browser('mouse', 'move', round(point[0] + frame_offset[0]), round(point[1] + frame_offset[1]))
    browser('mouse', 'down', button)
    browser('mouse', 'up', button)


def point(selector):
    return ev('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()')


def touch(events):
    mapped = [{'type': event['type'], 'points': [dict(item, x=round(item['x'] + frame_offset[0]), y=round(item['y'] + frame_offset[1])) for item in event['points']]} for event in events]
    run = subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), 'gesture', json.dumps(mapped)], cwd=root, env=env, capture_output=True, text=True, timeout=30)
    assert run.returncode == 0, run.stderr or run.stdout


def tap(position):
    touch([{'type': 'touchStart', 'points': [{'x': position[0], 'y': position[1], 'id': 1}]}, {'type': 'touchEnd', 'points': []}])


def ready():
    wait('document.querySelector("main").dataset.dotaReady==="true"||document.querySelector("main").dataset.dotaError==="true"', 60000)
    assert not ev('document.querySelector("main").dataset.dotaError'), ev('document.querySelector(".dota-loading").textContent')


def geometry():
    return ev('(()=>{const r=document.querySelector(".dota-game").getBoundingClientRect(),c=document.querySelector(".dota-world"),m=document.querySelector(".dota-minimap").getBoundingClientRect(),rect=n=>{const r=n.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(v=>Math.round(v*256));},logical=n=>{const q=n.getBoundingClientRect();return [Math.round((q.x-r.x)*1600/r.width*64),Math.round((q.y-r.y)*1200/r.height*64),Math.round(q.width*1600/r.width*64),Math.round(q.height*1200/r.height*64)];};return {frame:rect(document.querySelector(".dota-game")),world:rect(c),hud:rect(document.querySelector(".dota-hud")),bars:rect(document.querySelector(".dota-unit-bars")),minimap:rect(document.querySelector(".dota-minimap")),healthTextFrame64:logical(document.querySelector(".dota-health")),manaTextFrame64:logical(document.querySelector(".dota-mana")),buttons:[...document.querySelectorAll(".dota-commands button,.dota-inventory button")].map(rect),viewport:[innerWidth,innerHeight],backing:[c.width,c.height]}})()')


def assert_geometry(value):
    x, y, width, height = value['frame']
    assert width * 3 == height * 4, value
    assert x >= 0 and y >= 0 and x + width <= value['viewport'][0] * 256 and y + height <= value['viewport'][1] * 256, value
    assert abs(x * 2 + width - value['viewport'][0] * 256) <= 2, value
    assert abs(y * 2 + height - value['viewport'][1] * 256) <= 2, value
    for key in ['world', 'hud', 'bars']:
        assert value[key] == value['frame'], (key, value)
    assert value['minimap'][2] == value['minimap'][3], value
    assert value['healthTextFrame64'] == [27440, 73177, 10000, 1520], value
    assert value['manaTextFrame64'] == [27440, 75040, 10000, 1520], value
    for button in value['buttons']:
        assert abs(button[2] - button[3]) <= 2, button
    assert value['backing'][0] * 3 == value['backing'][1] * 4 and value['backing'][0] * value['backing'][1] <= 1600 * 1200, value


def select_sniper():
    tavern = ev('window.dota.inspect().taverns.find(value=>value.type==="n01N").screen')
    click(tavern)
    wait('!!document.querySelector("[data-command=pick-sniper]:enabled")')
    click(point('[data-command=pick-sniper]'))
    wait('window.dota.inspect().match?.hero?.key==="sniper"&&window.dota.inspect().match.phase==="playing"')
    browser('press', 'Home')
    browser('press', 'o')
    wait('!!document.querySelector("[data-command=learn-0]")')
    click(point('[data-command=learn-0]'))
    wait('window.dota.inspect().match.hero.skills[0]===1')
    browser('press', 'h')


try:
    host = subprocess.Popen(['node', 'games/dota/tests/layout_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
    origin = host.stdout.readline().strip()
    configuration = json.loads(host.stdout.readline())
    report['urls'] = configuration
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '/?practice=layout-main')
    ready()
    first = geometry()
    report['first'] = first
    assert_geometry(first)
    report['cases'].append('production-original-frame-and-native-square-layers')
    select_sniper()
    report['stage'] = 'resize-without-game-or-avatar-reset'
    initial = ev('window.dota.inspectLayout()')
    probe = ev('(()=>{const h=window.dota.inspect().hero;return [h.x+128,h.y+128]})()')
    projection = ev('window.dota.inspectTerrain(' + json.dumps(probe[0]) + ',' + json.dumps(probe[1]) + ').frameScreen')
    for width, height in [(1600, 1200), (1280, 720), (1920, 1080), (390, 844), (844, 390), (768, 1024), (1024, 768)]:
        before = ev('window.dota.inspectLayout()')
        browser('set', 'viewport', width, height)
        wait('window.dota.inspectLayout().viewport[0]===innerWidth&&window.dota.inspectLayout().viewport[1]===innerHeight')
        value = geometry()
        assert_geometry(value)
        layout = ev('window.dota.inspectLayout()')
        assert layout['logical'] == [1600, 1200] and layout['cameraAspectMillionths'] == 1333333, layout
        assert layout['portraitAspectMillionths'] == 1051402, layout
        assert layout['bodyInstance'] == initial['bodyInstance'] and layout['bodySkeleton'] == initial['bodySkeleton'], layout
        assert layout['portraitInstance'] == initial['portraitInstance'] and layout['portraitSkeleton'] == initial['portraitSkeleton'], layout
        assert layout['portraitAnimationMs'] >= before['portraitAnimationMs'], layout
        assert ev('window.dota.inspectTerrain(' + json.dumps(probe[0]) + ',' + json.dumps(probe[1]) + ').frameScreen') == projection
        assert state()['match']['round'] == 1 and state()['match']['hero']['skills'][0] == 1
        first_frame = state()['frame']
        wait('window.dota.inspect().frame>=' + str(first_frame + 24))
        sampled = state()
        samples = min(120, sampled['frame'] - first_frame)
        performance = sampled['performance']
        for key in ['cpuUs', 'frameIntervalsUs', 'drawCallsPerFrame']:
            performance[key] = performance[key][-samples:]
        performance['sampleWindowFrames'] = samples
        report['viewports'].append({'viewport': [width, height], 'geometry': value, 'layout': layout, 'performance': performance})
        browser('screenshot', out / ('production-fit-' + str(width) + 'x' + str(height) + '.png'))
    report['cases'].append('same-world-camera-avatars-and-logical-projection-through-seven-uniform-viewports')
    report['stage'] = 'letterbox-and-scaled-commands'
    browser('set', 'viewport', 390, 844)
    wait('window.dota.inspectLayout().viewport[0]===390')
    bounds = geometry()['frame']
    bar = [195, max(1, bounds[1] // 512)]
    browser('press', 'm')
    previous = state()['input']['sequence']
    selected = state()['selection']
    camera = state()['camera']
    click(bar)
    tap(bar)
    assert state()['input']['sequence'] == previous and state()['selection'] == selected and state()['targeting']['intent'] == 'move'
    assert state()['camera']['target'] == camera['target'] and state()['camera']['distance'] == camera['distance']
    assert ev('window.dota.inspectPick(' + str(bar[0]) + ',' + str(bar[1]) + ')') is None
    browser('press', 'Escape')
    own = ev('window.dota.inspect().visibleObjects.find(value=>value.kind==="hero"&&value.team===0).selectionScreen')
    tap(own)
    assert state()['selection']['battleId'] == 1
    before = state()['network']['position']
    destination = ev('window.dota.inspectTerrain(' + str(round(before[0] + 160)) + ',' + str(round(before[1] + 80)) + ').screen')
    click(point('[data-command=move]'))
    tap(destination)
    wait('Math.round(Math.hypot(window.dota.inspect().network.position[0]-(' + str(before[0]) + '),window.dota.inspect().network.position[1]-(' + str(before[1]) + ')))>30')
    browser('press', 'h')
    browser('press', 'Home')
    click(point('[data-command=cast-0]'))
    wait('window.dota.inspect().targeting.intent==="groundCast"')
    hero = state()['hero']
    target = ev('window.dota.inspectTerrain(' + str(round(hero['x'] + 120)) + ',' + str(round(hero['y'] + 80)) + ').screen')
    tap(target)
    wait('window.dota.inspect().match.events.some(value=>value.kind==="cast"&&value.skill===0)')
    assert state()['targeting']['intent'] is None
    mini = point('.dota-minimap')
    expected_mini = ev('(()=>{const r=document.querySelector(".dota-minimap").getBoundingClientRect();return [-8192+(' + str(round(mini[0])) + '-r.left)*16384/r.width,8192-(' + str(round(mini[1])) + '-r.top)*16384/r.height].map(value=>Math.round(value*256))})()')
    click(mini)
    assert [round(value * 256) for value in state()['camera']['target']] == expected_mini
    browser('press', 'Home')
    previous = state()['input']['sequence']
    click(point('[data-command=move]'))
    mini_target = ev('(()=>{const h=window.dota.inspect().hero,r=document.querySelector(".dota-minimap").getBoundingClientRect();return [r.x+r.width*(8192+h.x+120)/16384,r.y+r.height*(8192-h.y-120)/16384]})()')
    tap(mini_target)
    wait('window.dota.inspect().input.sequence>' + str(previous))
    browser('press', 'h')
    browser('press', 'Home')
    report['cases'].append('black-margins-never-select-or-send-and-real-translated-hero-ground-targeting-minimap-commands')
    report['stage'] = 'trusted-touch-and-edge-scrolling'
    for width, height in [(844, 390), (390, 844), (1024, 768)]:
        browser('set', 'viewport', width, height)
        wait('window.dota.inspectLayout().viewport[0]===innerWidth')
        click(point('[data-command=camera-reset]'))
        r = geometry()['frame']
        x, y = (r[0] + r[2] * 2 // 5) / 256, (r[1] + r[3] // 3) / 256
        camera = state()['camera']
        touch([{'type': 'touchStart', 'points': [{'x': x, 'y': y, 'id': 1}]}, {'type': 'touchMove', 'points': [{'x': x + 30, 'y': y + 10, 'id': 1}]}, {'type': 'touchEnd', 'points': []}])
        dragged = state()['camera']
        assert dragged['target'] != camera['target']
        touch([{'type': 'touchStart', 'points': [{'x': x - 20, 'y': y, 'id': 1}, {'x': x + 20, 'y': y, 'id': 2}]}, {'type': 'touchMove', 'points': [{'x': x - 35, 'y': y, 'id': 1}, {'x': x + 35, 'y': y, 'id': 2}]}, {'type': 'touchEnd', 'points': []}])
        assert round(state()['camera']['distance']) != round(dragged['distance'])
        touch([{'type': 'touchStart', 'points': [{'x': x, 'y': y, 'id': 1}]}, {'type': 'touchMove', 'points': [{'x': x + 15, 'y': y, 'id': 1}]}, {'type': 'touchCancel', 'points': []}])
        assert state()['input']['pointers'] == 0
        browser('press', 'Home')
    subprocess.run(['node', 'games/dota/tests/layout_pointer_mode.mjs', browser('get', 'cdp-url'), browser('get', 'url')], cwd=root, env=env, check=True, capture_output=True)
    browser('set', 'viewport', 1280, 720)
    wait('window.dota.inspectLayout().viewport[0]===1280')
    r = geometry()['frame']
    start = state()['camera']['target']
    browser('mouse', 'move', round(r[0] / 256 + 1), round((r[1] + r[3] // 3) / 256))
    wait('window.dota.inspect().camera.target[0]<' + str(start[0] - 30))
    browser('mouse', 'move', 2, 360)
    stopped = state()['camera']['target']
    frame = state()['frame']
    wait('window.dota.inspect().frame>' + str(frame + 3))
    assert state()['camera']['target'] == stopped
    report['cases'].append('trusted-touch-drag-pinch-cancel-and-frame-edge-scroll-stops-in-margin')
    report['stage'] = 'native-fullscreen-and-pointer-lock'
    browser('press', 'Home')
    initial = ev('window.dota.inspectLayout()')
    click(point('[data-command=fullscreen]'))
    wait('window.dota.inspect().camera.fullscreen')
    wait('window.dota.inspectLayout().logical[0]===Math.max(1600,Math.ceil(600*innerWidth/innerHeight)*2)')
    wide = geometry()
    assert wide['frame'] == wide['world'] == wide['hud'] == wide['bars'], wide
    assert wide['minimap'][2] == wide['minimap'][3] and all(abs(button[2]-button[3]) <= 2 for button in wide['buttons']), wide
    report['fullscreen'] = wide
    browser('screenshot', out / 'production-fullscreen.png')
    assert ev('window.dota.inspectLayout().bodySkeleton') == initial['bodySkeleton']
    browser('press', 'Escape')
    wait('!window.dota.inspect().camera.fullscreen&&window.dota.inspectLayout().logical[0]===1600')
    assert_geometry(geometry())
    click(point('[data-command=pointer-lock]'))
    wait('window.dota.inspect().camera.locked')
    before = state()['input']['virtual']
    browser('mouse', 'move', 700, 350)
    wait('JSON.stringify(window.dota.inspect().input.virtual)!==' + json.dumps(json.dumps(before, separators=(',', ':'))))
    virtual = state()['input']['virtual']
    assert 0 <= virtual['x'] < state()['layout']['logical'][0] and 0 <= virtual['y'] < 1200
    browser('press', 'Escape')
    wait('!window.dota.inspect().camera.locked')
    report['cases'].append('native-game-viewport-fullscreen-and-logical-virtual-cursor-without-avatar-reset')
    report['stage'] = 'offset-iframe-production-client'
    browser('open', configuration['embedded'])
    wait('!!document.querySelector("#layout-game")')
    frame_offset = ev('(()=>{const r=document.querySelector("#layout-game").getBoundingClientRect();return [r.left,r.top]})()')
    browser('frame', '#layout-game')
    parent_url = configuration['embedded']
    frame_url = origin + '/?practice=layout-iframe'
    ready()
    assert_geometry(geometry())
    select_sniper()
    before = state()['input']['sequence']
    click(point('[data-command=move]'))
    hero = state()['hero']
    target = ev('window.dota.inspectTerrain(' + str(round(hero['x'] + 100)) + ',' + str(round(hero['y'] + 80)) + ').screen')
    click(target)
    wait('window.dota.inspect().input.sequence>' + str(before))
    assert not state()['errors']
    report['iframe'] = {'offset': frame_offset, 'geometry': geometry(), 'layout': ev('window.dota.inspectLayout()')}
    browser('frame', 'main')
    frame_url = None
    browser('screenshot', out / 'production-offset-iframe.png')
    report['cases'].append('unmodified-production-client-inside-nonzero-offset-iframe-uses-the-same-frame-input-contract')
    report['stage'] = 'complete'
    report['passed'] = True
except BaseException as error:
    report['error'] = str(error)
    report['traceback'] = traceback.format_exc()
    raise
finally:
    if not report['passed']:
        try:
            report['last'] = state()
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError, subprocess.TimeoutExpired):
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    if host is not None and host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    log.close()
    for name in ['profile', 'tmp', 'config', 'sockets']:
        shutil.rmtree(out / name, ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
