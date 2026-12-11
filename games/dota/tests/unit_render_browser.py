import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/unit-render/browser'
for directory in [out, out / 'profile', out / 'tmp', out / 'config', out / 'sockets']:
    directory.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str((out / 'sockets').relative_to(root)), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'urender'], cwd=root, env=env, capture_output=True, text=True, check=True).stdout.strip()
log = (out / 'host.log').open('w')
host = subprocess.Popen(['node', 'games/dota/tests/unit_render_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
report = {'passed': False, 'scope': 'Real original-map DotaMatch/NativeModels/Battlefield WebGL scene for source e00Q/o019/h0CP and registered Axe RIBB body; hero kits are not substituted or locally registered', 'cases': [], 'nativeRuntimeObserved': False, 'releaseReady': False}


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True, timeout=90)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


try:
    origin = host.stdout.readline().strip()
    browser('set', 'viewport', 1280, 960)
    browser('open', origin)
    browser('wait', '--fn', 'document.querySelector("main").dataset.unitRenderReady==="true"||document.querySelector("main").dataset.unitRenderError==="true"', '--timeout', 90000)
    assert not ev('document.querySelector("main").dataset.unitRenderError'), ev('document.querySelector(".dota-loading").textContent')
    cloud_ids = ev('window.unitRenderTest.spawnClouds()')
    clouds = ev('window.unitRenderTest.step(20)')
    report['clouds'] = clouds
    for unit in clouds['units']:
        if unit['id'] not in cloud_ids:
            continue
        assert unit['body']['timeScaleMilli'] == 0 and unit['body']['elapsedMs'] == 0, unit
        assert unit['body']['geosets'] == 0 and unit['body']['sourcePre2'] == 1, unit
        assert unit['body']['boundEmitters'] == 1 and unit['body']['particles'] >= 59 and unit['body']['painted'], unit
        assert unit['body']['scaleMilli'] == 3000 and not unit['hidden'] and not unit['paused'] and not unit['invulnerable'], unit
    proof = ev('window.unitRenderTest.pixels(' + json.dumps(cloud_ids) + ')')
    report['cloudPixels'] = proof
    assert proof['pixels'] > 20, proof
    browser('screenshot', out / 'original-frozen-birth-four-smoke-clouds.png')
    report['cases'].append('four-real-e00q-frozen-original-birth-sixty-per-second-particles-and-painted-gpu-pixels')
    wall = ev('window.unitRenderTest.runWall(800,' + json.dumps(cloud_ids) + ')')
    report['cloudWallClock'] = wall
    assert wall['wallUs'] >= 800000 and wall['renderUs'] >= 200000, wall
    assert wall['checksumBefore'] == wall['checksumAfter'] and all(model['sameInstance'] and model['animationDeltaUs'] == 0 for model in wall['models']), wall
    assert wall['particleAgeDeltaMs'] == wall['emitterClockDeltaMs'] and wall['emitterClockDeltaMs'] > 0, wall
    report['cases'].append('real-raf-wall-clock-advances-original-particle-lifetime-while-native-zero-model-and-match-stay-frozen')
    empty = ev('window.unitRenderTest.spawnEmpty()')
    report['empty'] = empty
    assert empty['state']['body'] is None and empty['state']['hp'] == 20000 and not empty['state']['hidden'], empty
    assert empty['state']['nativeSight'] == {'day': 1800, 'night': 800} and empty['state']['nativeAbilities'] == ['A04R', 'Aloc'], empty
    assert empty['before'] < 2 and empty['after'] == 2, empty
    assert all(record['id'] != empty['id'] for record in ev('window.unitRenderTest.inspect().shadows.records'))
    origin_effect = ev('window.unitRenderTest.originEffect(' + str(empty['id']) + ')')
    report['originEffect'] = origin_effect
    assert origin_effect['position'] == origin_effect['expected'], origin_effect
    report['cases'].append('real-o019-has-no-drawable-body-or-shadow-but-keeps-native-life-and-new-shared-vision-with-real-origin-effect')
    spirit_id = ev('window.unitRenderTest.spawnSpirit()')
    ev('window.unitRenderTest.step(5)')
    spirit = next(unit for unit in ev('window.unitRenderTest.inspect().units') if unit['id'] == spirit_id)
    report['spirit'] = spirit
    assert spirit['body']['boundEmitters'] == 3 and spirit['body']['particles'] > 0 and spirit['body']['scaleMilli'] == 1500 and spirit['body']['heightFixed'] == 65 * 256, spirit
    report['cases'].append('original-h0cp-unit-body-owns-source-pre2-and-native-scale-flyheight')
    pudge_id = ev('window.unitRenderTest.spawnPudgeProxy()')
    before_pudge = next(unit for unit in ev('window.unitRenderTest.inspect().units') if unit['id'] == pudge_id)
    ev('window.unitRenderTest.step(12)')
    pudge = next(unit for unit in ev('window.unitRenderTest.inspect().units') if unit['id'] == pudge_id)
    report['pudge'] = {'before': before_pudge, 'after': pudge}
    assert pudge['body']['timeScaleMilli'] == 750 and pudge['body']['elapsedMs'] - before_pudge['body']['elapsedMs'] == 450, pudge
    assert not pudge['paused'] and not pudge['hidden'] and pudge['hp'] > 0, pudge
    wall_pudge = ev('window.unitRenderTest.runWall(600,[' + str(pudge_id) + '])')
    report['pudge']['wallClock'] = wall_pudge
    assert wall_pudge['wallUs'] >= 600000 and wall_pudge['models'][0]['animationDeltaUs'] == wall_pudge['models'][0]['expectedDeltaUs'], wall_pudge
    assert wall_pudge['checksumBefore'] == wall_pudge['checksumAfter'], wall_pudge
    report['cases'].append('original-h0bb-canonical-native750-scales-animation600wall-ms-to450model-ms-without-pause')
    ev('window.unitRenderTest.attack()')
    ribbon_frames = []
    for index in range(30):
        state = ev('window.unitRenderTest.step(1)')
        if state['hero']['body']['ribbonPoints'] > 1:
            ribbon_frames.append({'frame': state['frame'], 'hero': state['hero'], 'particles': state['particles']})
    report['ribbonFrames'] = ribbon_frames
    assert ribbon_frames, ev('window.unitRenderTest.inspect()')
    report['operations'] = ev('window.unitRenderTest.inspect().operations')
    assert any(operation['type'] == 'attack' and operation['bytes'] == 16 for operation in report['operations'])
    browser('screenshot', out / 'original-axe-attack-body-ribbon-and-particles.png')
    report['cases'].append('real-encoded-axe-attack-renders-original-unit-ribb-on-original-skeleton')
    pure = ev('window.unitRenderTest.renderPure()')
    assert pure['before'] == pure['after'], pure
    ev('window.unitRenderTest.checkpoint()')
    before = ev('window.unitRenderTest.inspect()')
    ev('window.unitRenderTest.remove(' + json.dumps(cloud_ids) + ')')
    retired = ev('window.unitRenderTest.step(35)')
    assert all(unit['id'] not in cloud_ids for unit in retired['units'])
    restored = ev('window.unitRenderTest.restore()')
    report['restored'] = restored
    for unit in restored['units']:
        if unit['id'] in cloud_ids:
            assert unit['body']['elapsedMs'] == 0 and unit['body']['timeScaleMilli'] == 0 and unit['body']['boundEmitters'] == 1, unit
    assert len({unit['body']['uuid'] for unit in restored['units'] if unit['id'] in cloud_ids}) == 4
    report['cases'].append('render-purity-removeunit-source-lifetime-pool-and-checkpoint-restore-keep-four-unique-frozen-clouds')
    enemy = ev('window.unitRenderTest.viewEnemy()')
    assert all(unit['body'] is None for unit in enemy['units'] if unit['id'] in cloud_ids)
    owner = ev('window.unitRenderTest.viewOwner()')
    assert all(unit['body']['boundEmitters'] == 1 for unit in owner['units'] if unit['id'] in cloud_ids)
    assert not owner['errors'], owner['errors']
    report['cases'].append('real-team-fog-drops-and-rebinds-original-bodies-without-hiding-or-removing-match-units')
    browser('screenshot', out / 'restored-original-smoke-and-empty-vision-unit.png')
    report['passed'] = True
except BaseException as error:
    report.update({'error': str(error), 'traceback': traceback.format_exc()})
    try:
        browser('screenshot', out / 'failure.png')
    except BaseException:
        pass
    raise
finally:
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    if host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    log.close()
    for name in ['profile', 'tmp', 'config', 'sockets']:
        shutil.rmtree(out / name, ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
