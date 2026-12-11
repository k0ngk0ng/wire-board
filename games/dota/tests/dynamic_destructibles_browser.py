import json
import math
import os
from pathlib import Path
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/dynamic-destructibles/render'
for directory in [out, out / 'browser/profile', out / 'browser/tmp', out / 'browser/config', out / 's']:
    directory.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'browser/tmp'), XDG_CONFIG_HOME=str(out / 'browser/config'), AGENT_BROWSER_SOCKET_DIR=str((out / 's').relative_to(root)), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'fiss'], cwd=root, env=env, capture_output=True, text=True, check=True).stdout.strip()
log = (out / 'host.log').open('w')
host = subprocess.Popen(['node', 'games/dota/tests/dynamic_destructibles_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
report = {'passed': False, 'scope': 'Independent real original-map Match/NativeModels/Battlefield/WebGL temporary B000 and B005 renderer; source-backed manager creation, accelerated50ms deadline sampling, no local hero registration or native-runtime claim', 'nativeRuntimeObserved': False, 'releaseReady': False, 'cases': []}
browser_started = False


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'browser/profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True, timeout=90)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def evaluate(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


try:
    origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:'), 'Original renderer fixture host failed before browser launch; see host.log'
    browser_started = True
    browser('set', 'viewport', 1280, 960)
    browser('open', origin)
    browser('wait', '--fn', 'document.querySelector("main").dataset.dynamicRenderReady==="true"||document.querySelector("main").dataset.dynamicRenderError==="true"', '--timeout', 60000)
    assert not evaluate('document.querySelector("main").dataset.dynamicRenderError'), evaluate('document.querySelector(".dota-loading").textContent')
    state = evaluate('window.dynamicRenderTest.createPattern()')
    report['initial'] = state
    assert not state['errors'] and len(state['records']) == len(state['ruleRecords']) == 24, state
    assert len({row['uuid'] for row in state['records']}) == 24
    for source in state['source']:
        model = next(row for row in state['records'] if row['id'] == source['id'])
        assert model['model'] == r'doodads\barrens\rocks\barrensfissure\barrensfissure0.mdx' and model['geosets'] > 0, model
        assert model['scaleBasisPoints'] == 5000 and model['positionFixed'] == [source['x'], source['y'], source['heightFixed']], model
        assert model['facingMilliRadians'] == math.floor(source['facingMilliDegrees'] * math.pi / 180 + 0.5), model
        assert model['sequence'].lower() == 'stand' and model['phase'] == 'alive', model
    proof = evaluate('window.dynamicRenderTest.pixels()')
    report['originalPixels'] = proof
    assert proof['models'] == 24 and proof['pixels'] > 100, proof
    browser('screenshot', out / 'original-fissure24-pc.png')
    report['cases'].append('twenty-four-original-b000-unique-native-models-half-scale-absolute-terrain-xy-facing-and-same-frame-gpu-pixel-proof')
    for name, width, height in [('phone', 390, 844), ('pad', 1024, 768)]:
        browser('set', 'viewport', width, height)
        state = evaluate('window.dynamicRenderTest.resize()')
        assert len(state['records']) == 24 and all(row['scaleBasisPoints'] == 5000 for row in state['records']), state
        assert all(row['positionFixed'] == next(value['positionFixed'] for value in report['initial']['records'] if value['id'] == row['id']) for row in state['records'])
        browser('screenshot', out / ('original-fissure24-' + name + '.png'))
    browser('set', 'viewport', 1280, 960)
    evaluate('window.dynamicRenderTest.resize()')
    assert evaluate('window.dynamicRenderTest.badTeam()')
    enemy = evaluate('window.dynamicRenderTest.viewSeat(3)')
    assert enemy['team'] == 1 and len(enemy['records']) == 0, enemy
    observer = evaluate('window.dynamicRenderTest.viewSeat(-1)')
    assert len(observer['records']) == 24, observer
    report['cases'].append('pc-phone-pad-original-frame-transforms-and-seat3-to-faction1-vision-versus-observer-contract')
    checksum = evaluate('window.dynamicRenderTest.checkpoint()')
    removed = evaluate('window.dynamicRenderTest.removeOne()')
    assert len(removed['records']) == 23 and all(row['sequence'].lower() == 'stand' for row in removed['records']), removed
    restored = evaluate('window.dynamicRenderTest.restore()')
    assert restored['checksum'] == checksum and len(restored['records']) == 24 and len({row['uuid'] for row in restored['records']}) == 24, restored
    before = evaluate('window.dynamicRenderTest.step(159)')
    report['beforeRemove'] = before
    assert len(before['records']) == 24 and all(row['elapsedMs'] == 7950 for row in before['records']), before
    browser('screenshot', out / 'original-fissure-before8000ms.png')
    after = evaluate('window.dynamicRenderTest.step(1)')
    report['afterRemove'] = after
    assert len(after['records']) == len(after['ruleRecords']) == 0, after
    browser('screenshot', out / 'original-fissure-after8000ms.png')
    report['cases'].append('real-json-model-identity-restoration-explicit-remove-and-exact159-160frame-eight-second-remove-without-death-model')
    evaluate('window.dynamicRenderTest.restore()')
    dead_owner = evaluate('window.dynamicRenderTest.killOwner()')
    assert len(dead_owner['records']) == 24, dead_owner
    assert len(evaluate('window.dynamicRenderTest.step(160)')['records']) == 0
    tree = evaluate('window.dynamicRenderTest.spawnTree()')
    assert len(tree['records']) == 1 and tree['records'][0]['replaceableTextures'] == {'31': r'replaceabletextures\lordaerontree\lordaeronsummertree.blp'}, tree
    killed = evaluate('window.dynamicRenderTest.killTree()')
    report['killedTree'] = killed
    assert killed['ruleRecords'][0]['hp'] == 0 and killed['records'][0]['phase'] == 'death' and killed['records'][0]['sequence'].lower() == 'death', killed
    tree_pixels = evaluate('window.dynamicRenderTest.pixels()')
    report['treePixels'] = tree_pixels
    assert tree_pixels['pixels'] > 20, tree_pixels
    report['treeDeath500ms'] = evaluate('window.dynamicRenderTest.step(10)')
    assert report['treeDeath500ms']['records'][0]['elapsedMs'] == 500 and report['treeDeath500ms']['records'][0]['sequence'].lower() == 'death'
    browser('screenshot', out / 'original-b005-death-with-source-texture.png')
    assert len(evaluate('window.dynamicRenderTest.step(49)')['records']) == 1
    assert len(evaluate('window.dynamicRenderTest.step(1)')['records']) == 0
    pure = evaluate('window.dynamicRenderTest.renderPure()')
    assert pure['before'] == pure['after'], pure
    assert not evaluate('window.dynamicRenderTest.inspect().errors')
    report['cases'].append('owner-death-does-not-remove-fissure-original-b005-replaceable31-death-keeps-remove-clock-and-render-purity')
    report['passed'] = True
except Exception:
    report['error'] = traceback.format_exc()
finally:
    if browser_started:
        try:
            browser('close')
        except Exception as error:
            report['closeError'] = str(error)
    host.terminate()
    try:
        host.wait(timeout=10)
    except subprocess.TimeoutExpired:
        host.kill()
        host.wait(timeout=10)
    log.close()
    (out / 'browser.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'error': report.get('error')}))
raise SystemExit(0 if report['passed'] else 1)
