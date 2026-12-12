import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/minimap'
for path in [out / 'profile', out / 'tmp', out / 'config', out / 'cache']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), XDG_CACHE_HOME=str(out / 'cache'), AGENT_BROWSER_SOCKET_DIR=str(out), AGENT_BROWSER_NO_VERSION_CHECK='1')
identity = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', ''], cwd=root, env=env, capture_output=True, text=True)
if identity.returncode:
    raise RuntimeError(identity.stderr or identity.stdout)
session = identity.stdout.strip()
source_paths = [root / 'games/dota' / relative for relative in ['web/minimap.mjs', 'web/model.mjs', 'web/battlefield.mjs', 'web/world.mjs', 'web/input.mjs', 'web/hud.mjs', 'tests/minimap_browser.py', 'tests/minimap_scene.mjs', 'tests/minimap_host.mjs', 'tests/minimap_scenarios.md']]
report = {'passed': False, 'scope': 'Original BLP full terrain, preview thin fog, real main-camera HUD-excluded minimap footprint and actual desktop/touch camera input in the independent production Three.js scene', 'nativeRuntimeObserved': False, 'nativeFogAlphaObserved': False, 'releaseReady': False, 'cases': [], 'stage': 'initialization'}
host = None


def browser(*args, source=None):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], input=source, cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', '--stdin', '--json', source=source))['data']['result']


def inspect():
    return ev('window.minimapTest.inspect()')


def map_image(name):
    encoded = ev('window.minimapTest.image()').split(',', 1)[1]
    (out / name).write_bytes(base64.b64decode(encoded))


def footprint():
    view = inspect()
    assert view['minimap'] is not None, 'Production Battlefield has not connected DotaMinimap'
    reference = ev('window.minimapTest.projectReference()')
    assert reference['maximumErrorFixed'] <= 1024 and reference['points'] >= 4, reference
    assert max(reference['hudAlphas']) == 0, reference
    pixels = ev('window.minimapTest.borderPixels()')
    assert pixels['pixels'] > 30, pixels
    polygon = view['minimap']['viewport']['clippedMapFixed']
    assert len(polygon) >= 3 and all(0 <= coordinate <= 65536 for point in polygon for coordinate in point), polygon
    area = abs(sum(point[0] * polygon[(index + 1) % len(polygon)][1] - point[1] * polygon[(index + 1) % len(polygon)][0] for index, point in enumerate(polygon)))
    center = [sum(point[axis] for point in polygon) // len(polygon) for axis in [0, 1]]
    return {'view': view['minimap']['viewport'], 'reference': reference, 'pixels': pixels, 'twiceAreaFixedSquared': area, 'averageMapFixed': center}


def touch(gesture):
    run = subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), 'gesture', json.dumps(gesture)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)


try:
    report['sourceSha256AtStart'] = {str(path.relative_to(root)): hashlib.sha256(path.read_bytes()).hexdigest() for path in source_paths}
    host = subprocess.Popen(['node', 'games/dota/tests/minimap_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin)
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    report['snapshot'] = browser('snapshot', '-i')
    browser('click', 'main canvas.dota-world')
    report['initial'] = inspect()
    report['stage'] = 'pan-work'
    report['pan'] = ev('window.minimapTest.panWork()')
    pan = report['pan']
    assert pan['changed'] > 0 and pan['checks'] > 0 and pan['viewportMoved'], pan
    assert pan['redundant'] == 0 and pan['fogBuilds'] == 0 and pan['invalidations'] == 3, pan
    assert report['initial']['originalMap']['sha256'] == 'aef8ab6857093e44119653715e37b94e06df682cb6726bc1470b1876fdeb52f8'
    (out / 'original-map.png').write_bytes(base64.b64decode(ev('window.minimapTest.originalImage()').split(',', 1)[1]))
    ev('performance.setResourceTimingBufferSize(10000);performance.clearResourceTimings();0')
    report['stage'] = 'full-terrain-unseen'
    ev('window.minimapTest.scenario("unseen")')
    report['unseen'] = ev('window.minimapTest.metrics()')
    browser('screenshot', out / 'full-terrain-unseen.png')
    map_image('unseen-map.png')
    assert report['unseen']['minimumBrightnessBasisPoints'] >= 7400 and min(report['unseen']['quadrants']) >= 20, report['unseen']
    report['fogProfile'] = inspect()['minimap']['fog']
    assert report['fogProfile']['nativeFogAlphaObserved'] is False
    report['cases'].append('original-full-map-all-four-quadrants-remain-readable-under-unseen-preview-thin-fog')
    report['stage'] = 'visible-memory-picking'
    for mode in ['visible', 'memory', 'picking']:
        ev('window.minimapTest.scenario(' + json.dumps(mode) + ')')
        metrics = ev('window.minimapTest.metrics()')
        assert metrics['minimumBrightnessBasisPoints'] >= 7400, (mode, metrics)
        report[mode] = metrics
        if mode == 'visible':
            assert metrics['identical'] * 100 >= metrics['total'] * 90
        map_image(mode + '-map.png')
    report['cases'].append('visible-terrain-equals-original-memory-and-picking-retain-the-complete-original-texture')
    ev('window.minimapTest.scenario("unseen")')
    report['stage'] = 'true-main-camera-footprint'
    report['baselineFootprint'] = footprint()
    saved = inspect()['checksum']
    drawn = ev('window.minimapTest.render()')
    assert drawn['before'] == drawn['after'] == saved
    ev('window.minimapTest.zoom(0.7)')
    report['zoomFootprint'] = footprint()
    assert report['zoomFootprint']['view']['worldFixed'] != report['baselineFootprint']['view']['worldFixed']
    assert report['zoomFootprint']['twiceAreaFixedSquared'] < report['baselineFootprint']['twiceAreaFixedSquared']
    ev('window.minimapTest.camera(4000,4000)')
    report['panFootprint'] = footprint()
    assert report['panFootprint']['view']['clippedMapFixed'] != report['zoomFootprint']['view']['clippedMapFixed']
    assert report['panFootprint']['averageMapFixed'][0] > report['zoomFootprint']['averageMapFixed'][0]
    assert report['panFootprint']['averageMapFixed'][1] < report['zoomFootprint']['averageMapFixed'][1]
    ev('window.minimapTest.camera(7800,7800)')
    report['edgeFootprint'] = footprint()
    browser('screenshot', out / 'real-camera-clipped-edge.png')
    map_image('edge-map.png')
    report['cases'].append('real-main-camera-HUD-alpha-excluded-ground-projection-roundtrip-zoom-pan-and-map-edge-clipping')
    report['stage'] = 'marker-visibility'
    report['markerVisibility'] = []
    for name, flags, visible in [('visible', {'visible': True}, True), ('unseen', {'visible': False}, False), ('invisible', {'visible': True, 'invisible': True}, False), ('locust', {'visible': True, 'locust': True}, False), ('blur', {'visible': True, 'blur': True}, False), ('observer-blur', {'visible': True, 'blur': True, 'observer': True}, True)]:
        result = ev('window.minimapTest.enemy(' + json.dumps(flags) + ')')
        assert result['rulesVisible'] is (bool(flags['visible']) and not bool(flags.get('invisible'))), (name, result)
        assert (result['enemyId'] in result['view']['markerIds']) is visible, (name, result)
        report['markerVisibility'].append({'case': name, 'enemyId': result['enemyId'], 'expectedMarker': visible, 'rulesVisible': result['rulesVisible'], 'markerIds': result['view']['markerIds']})
    report['cases'].append('full-terrain-does-not-reveal-unseen-invisible-Aloc-or-Blur-enemies-and-preserves-observer-policy')
    report['stage'] = 'desktop-continuous-minimap-pan'
    ev('window.minimapTest.scenario("unseen")')
    rect = ev('(()=>{const r=document.querySelector(".dota-minimap").getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()')
    first = [round(rect['x'] + rect['w'] * 0.25), round(rect['y'] + rect['h'] * 0.75)]
    second = [round(rect['x'] + rect['w'] * 0.65), round(rect['y'] + rect['h'] * 0.35)]
    browser('mouse', 'move', *first)
    browser('mouse', 'down', 'left')
    initial = inspect()['cameraTargetFixed']
    browser('mouse', 'move', *second)
    moved = inspect()['cameraTargetFixed']
    assert moved[0] > initial[0] and moved[1] > initial[1]
    browser('mouse', 'up', 'left')
    browser('mouse', 'move', *first)
    assert inspect()['cameraTargetFixed'] == moved
    assert not inspect()['commands']
    report['desktopPan'] = {'unit': 'world-fixed256', 'first': initial, 'moved': moved, 'released': inspect()['cameraTargetFixed']}
    report['desktopFootprint'] = footprint()
    browser('screenshot', out / 'desktop-real-view-frame.png')
    report['cases'].append('actual-desktop-native-pointer-capture-continuous-minimap-camera-pan-and-release-without-unit-orders')
    report['stage'] = 'touch-letterbox-and-cancel'
    report['devices'] = []
    for width, height in [(844, 390), (390, 844), (1024, 768), (1111, 777)]:
        browser('set', 'viewport', width, height)
        browser('wait', '--fn', 'window.minimapTest.inspect().layout.viewport[0]===' + str(width) + '&&window.minimapTest.inspect().layout.viewport[1]===' + str(height))
        ev('window.minimapTest.scenario("unseen")')
        rect = ev('(()=>{const r=document.querySelector(".dota-minimap").getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()')
        start = {'x': round(rect['x'] + rect['w'] * 0.3), 'y': round(rect['y'] + rect['h'] * 0.7), 'id': 1}
        finish = {'x': round(rect['x'] + rect['w'] * 0.7), 'y': round(rect['y'] + rect['h'] * 0.3), 'id': 1}
        touch([{'type': 'touchStart', 'points': [start]}, {'type': 'touchMove', 'points': [finish]}, {'type': 'touchEnd', 'points': []}])
        view = inspect()
        assert view['cameraTargetFixed'][0] > 0 and view['cameraTargetFixed'][1] > 0 and not view['commands']
        browser('mouse', 'move', start['x'], start['y'])
        assert inspect()['cameraTargetFixed'] == view['cameraTargetFixed']
        measured = footprint()
        report['devices'].append({'viewport': [width, height], 'layout': view['layout'], 'cameraTargetFixed': view['cameraTargetFixed'], 'releasedFixed': inspect()['cameraTargetFixed'], 'footprint': measured})
        browser('screenshot', out / ('touch-' + str(width) + 'x' + str(height) + '.png'))
        touch([{'type': 'touchStart', 'points': [start]}, {'type': 'touchMove', 'points': [finish]}, {'type': 'touchCancel', 'points': []}])
        cancelled = inspect()['cameraTargetFixed']
        browser('mouse', 'move', start['x'], start['y'])
        assert inspect()['cameraTargetFixed'] == cancelled
    report['cases'].append('real-touch-continuous-pan-end-cancel-phone-landscape-portrait-Pad-and-nonintegral-letterbox-projection')
    report['stage'] = 'pure-render-performance-and-resources'
    report['drawBudget'] = ev('window.minimapTest.bench(60)')
    assert report['drawBudget']['meanUs'] <= 3000, report['drawBudget']
    report['resources'] = ev('performance.getEntriesByType("resource").map(value=>({name:value.name,transferSize:value.transferSize}))')
    assert not report['resources'], report['resources']
    report['errors'] = inspect()['errors']
    assert not report['errors'], report['errors']
    report['sourceSha256'] = {str(path.relative_to(root)): hashlib.sha256(path.read_bytes()).hexdigest() for path in source_paths}
    assert report['sourceSha256'] == report['sourceSha256AtStart'], 'Production or test source changed during the browser run'
    report['passed'] = True
    report['stage'] = 'complete'
except Exception as error:
    report['failure'] = str(error)
    raise
finally:
    if host is not None:
        if not report['passed']:
            try:
                report['last'] = inspect()
                browser('screenshot', out / 'failure.png')
            except (RuntimeError, ValueError, KeyError):
                pass
        subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
        if host.poll() is None:
            host.terminate()
            host.wait(timeout=10)
    (out / 'browser.json').write_text(json.dumps(report, indent=2) + '\n')
    for name in ['profile', 'tmp', 'config', 'cache']:
        shutil.rmtree(out / name, ignore_errors=True)
    (out / (session + '.target')).unlink(missing_ok=True)
    if report['passed']:
        (out / 'failure.png').unlink(missing_ok=True)
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'stage': report['stage']}))
