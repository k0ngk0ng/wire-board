import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/phantom-assassin/browser'
sockets = root / '.local/dota/tmp'
for path in [out / 'profile', out / 'tmp', out / 'config', sockets]:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(sockets), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-phantom-assassin-effects'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
report = {'passed': False, 'scope': 'Actual classic Phantom Assassin casts and Three.js original projectile/attachments/text, byte63 Blur and painted team minimap', 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=phantomAssassin')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('snapshot', '-i')
    browser('click', 'main canvas')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().audioState==="running"')
    ev('window.heroEffectsTest.castSkill(0)')
    ev('window.heroEffectsTest.primeDaggerCritical()')
    ev('window.heroEffectsTest.advance(2)')
    report['daggerFlight'] = ev('window.heroEffectsTest.inspect()')
    dagger_model = data['abilities']['A0YM']['projectile']['model']
    assert any(value['kind'] == 'projectile' and value['path'] == dagger_model for value in report['daggerFlight']['effects']['attachments'])
    report['daggerPixels'] = ev('window.heroEffectsTest.visualPixels("projectile")')
    assert report['daggerPixels']['pixels'] > 30, report['daggerPixels']
    checksum = ev('window.heroEffectsTest.save()')
    browser('screenshot', out / 'original-stifling-dagger.png')
    ev('window.heroEffectsTest.advance(2)')
    ev('window.heroEffectsTest.restore()')
    assert ev('window.heroEffectsTest.inspect().checksum') == checksum
    ev('window.heroEffectsTest.advance(10)')
    slow_model = data['abilities']['A0YM']['slow']['buff']['model']
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(a=>a.path===' + json.dumps(slow_model) + '&&a.painted&&a.elapsedMs>=500)')
    report['daggerImpact'] = ev('window.heroEffectsTest.inspect()')
    assert any(text['text'] == '69!' and text['color'] == 'rgb(255, 0, 0)' and not text['hidden'] for text in report['daggerImpact']['texts']), report['daggerImpact']['texts']
    report['slowPixels'] = ev('window.heroEffectsTest.visualPixels(' + json.dumps(slow_model) + ')')
    assert report['slowPixels']['pixels'] > 30, report['slowPixels']
    browser('screenshot', out / 'original-dagger-slow-and-critical.png')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.castSkill(1,"ally")')
    report['friendlyStrike'] = ev('window.heroEffectsTest.inspect()')
    assert report['friendlyStrike']['hero']['x'] == report['friendlyStrike']['ranged']['x']
    assert report['friendlyStrike']['hero']['y'] == report['friendlyStrike']['ranged']['y']
    assert not report['friendlyStrike']['hero']['skillState']['phantomAssassin']['strikes']
    strike_model = data['abilities']['A0PL']['effect']['model']
    assert any(value['path'] == strike_model for value in report['friendlyStrike']['effects']['attachments'])
    browser('screenshot', out / 'original-friendly-phantom-strike.png')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.castSkill(1)')
    report['enemyStrike'] = ev('window.heroEffectsTest.inspect()')
    assert report['enemyStrike']['hero']['x'] == report['enemyStrike']['target']['x']
    assert report['enemyStrike']['hero']['order']['type'] == 'attack'
    assert report['enemyStrike']['hero']['skillState']['phantomAssassin']['strikes']
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.learnAura()')
    ev('window.heroEffectsTest.hideEnemies()')
    ev('window.heroEffectsTest.advance(16)')
    ev('window.heroEffectsTest.pauseCombat()')
    report['blur'] = ev('window.heroEffectsTest.inspectPresentation()')
    assert report['blur']['heroOpacityByte'] == 63
    assert report['blur']['materialOpacityThousandths'] == 247
    assert report['blur']['hero']['skillState']['phantomAssassin']['blur']['minimapHiddenForEnemies']
    report['alliedMinimap'] = ev('window.heroEffectsTest.minimapPixel(0)')
    report['enemyMinimap'] = ev('window.heroEffectsTest.minimapPixel(1)')
    assert report['alliedMinimap']['ownPixels'] > 0, report['alliedMinimap']
    assert report['enemyMinimap']['enemyPixels'] == 0, report['enemyMinimap']
    browser('screenshot', out / 'original-blur-opacity.png')
    ev('window.heroEffectsTest.nearbyEnemy()')
    ev('window.heroEffectsTest.advance(16)')
    report['near'] = ev('window.heroEffectsTest.inspectPresentation()')
    assert report['near']['heroOpacityByte'] == 255
    assert not report['near']['hero']['skillState']['phantomAssassin']['blur']['minimapHiddenForEnemies']
    report['visibleEnemyMinimap'] = ev('window.heroEffectsTest.minimapPixel(1)')
    assert report['visibleEnemyMinimap']['enemyPixels'] > 0, report['visibleEnemyMinimap']
    assert not report['near']['errors'], report['near']['errors']
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.heroEffectsTest?.inspect()')
            report['console'] = browser('console')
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
