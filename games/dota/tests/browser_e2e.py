import json
import os
from pathlib import Path
import subprocess
import shutil
import sys

ROOT = Path(__file__).resolve().parents[3]
suite = os.environ.get('DOTA_BROWSER_SUITE', 'browser')
if suite not in ('browser', 'remote'):
    raise ValueError('Unknown browser verification suite')
OUT = ROOT / '.local/dota/validation' / suite
OUT.mkdir(parents=True, exist_ok=True)
for name in ('tmp', 'profile', 'config'):
    (OUT / name).mkdir(exist_ok=True)
socket_dir = ROOT / '.local/dota/tmp'
socket_dir.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(OUT / 'tmp'), XDG_CONFIG_HOME=str(OUT / 'config'), AGENT_BROWSER_SOCKET_DIR=str(socket_dir), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota'


def browser(*args):
    cmd = ['agent-browser', '--session', session, '--profile', str(OUT / 'profile'), *args]
    run = subprocess.run(cmd, cwd=ROOT, env=env, text=True, capture_output=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout


def evaluate(source):
    value = browser('eval', source, '--json')
    parsed = json.loads(value)
    if not parsed.get('success', True):
        raise ValueError(parsed)
    result = parsed.get('data', parsed)
    return result.get('result', result)


host = None
if len(sys.argv) == 1:
    bind_host = os.environ.get('DOTA_TEST_HOST', '127.0.0.1')
    host = subprocess.Popen(['node', 'games/dota/build/serve.mjs', '--host', bind_host, '--port', '0'], cwd=ROOT, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    url = host.stdout.readline().strip()
    if not url.startswith('http://' + bind_host + ':'):
        host.terminate()
        diagnostics = host.communicate(timeout=10)[1]
        raise RuntimeError('Unexpected listener address: ' + url + diagnostics)
else:
    url = sys.argv[1]
report = {'url': url, 'passed': False}
try:
    browser('set', 'viewport', '960', '480')
    browser('open', url)
    browser('wait', '[data-dota-ready="true"], [data-dota-error="true"]', '--timeout', '60000')
    assert evaluate('document.querySelector("main").dataset.dotaError') is None, evaluate('document.querySelector(".dota-loading").textContent')
    initial = evaluate('window.dota.inspect()')
    assert initial['terrainTiles'] == 16384
    assert initial['modelInstances'] > 100
    assert initial['sourceMap'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert initial['unresolved'] == []
    tavern = next(item for item in initial['visibleObjects'] if item['id'] == 'tavern-strength')
    browser('mouse', 'move', str(tavern['screen'][0]), str(tavern['screen'][1]))
    browser('mouse', 'down', 'left')
    browser('mouse', 'up', 'left')
    browser('wait', '[data-selected="tavern-strength"]')
    browser('screenshot', str(OUT / 'tavern.png'))
    browser('click', '[data-command="pick-sven"]')
    browser('wait', '[data-selected="sven"]')
    browser('screenshot', str(OUT / 'sven.png'))
    selected = evaluate('window.dota.inspect()')
    assert selected['hero']['hp'] == 587
    assert selected['hero']['mana'] == 182
    assert selected['portraitAnimated'] is True
    assert selected['lateAssetRequests'] == 0
    assert selected['errors'] == []
    assert selected['heroVisibleGeosets'] >= 2
    before = selected['hero']
    browser('mouse', 'move', '650', '190')
    browser('mouse', 'down', 'right')
    browser('mouse', 'up', 'right')
    browser('wait', '--fn', 'Math.round(Math.hypot(window.dota.inspect().hero.x - (' + str(before['x']) + '), window.dota.inspect().hero.y - (' + str(before['y']) + '))) > 100')
    browser('press', 's')
    browser('wait', '--fn', 'window.dota.inspect().network.pending === 0')
    browser('screenshot', str(OUT / 'walking.png'))
    walking = evaluate('window.dota.inspect()')
    assert walking['network']['maxPayloadBytes'] <= 20
    assert walking['network']['checkpoints'] == 1
    assert walking['nativeInputToFrameMs'] is not None
    assert walking['lateAssetRequests'] == 0
    assert walking['errors'] == []
    browser('set', 'viewport', '844', '390')
    candidate = evaluate("""(() => {
      const state = window.dota.inspect();
      for (let y = 105; y < 260; y += 20) for (let x = 540; x < 780; x += 20) {
        if (state.visibleObjects.every(item => Math.round(Math.hypot(x-item.screen[0],y-item.screen[1])) > 85)) return [x,y];
      }
      return null;
    })()""")
    assert candidate
    endpoint = browser('get', 'cdp-url').strip()
    touch_start = evaluate('window.dota.inspect().hero')
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', endpoint, url, str(candidate[0]), str(candidate[1])], cwd=ROOT, env=env, check=True)
    browser('wait', '--fn', 'Math.round(Math.hypot(window.dota.inspect().hero.x - (' + str(touch_start['x']) + '), window.dota.inspect().hero.y - (' + str(touch_start['y']) + '))) > 60')
    browser('click', '[data-command="stop"]')
    browser('wait', '--fn', 'window.dota.inspect().network.pending === 0')
    browser('screenshot', str(OUT / 'touch-landscape.png'))
    touch = evaluate('window.dota.inspect()')
    assert touch['lateAssetRequests'] == 0
    assert touch['errors'] == []
    report.update(initial=initial, selected=selected, walking=walking, touch=touch, passed=True)
finally:
    (OUT / 'result.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=ROOT, env=env, capture_output=True)
    shutil.rmtree(OUT / 'profile', ignore_errors=True)
    if host:
        host.terminate()
        host.wait(timeout=10)
print(json.dumps(report, ensure_ascii=False))
