import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/shadow-fiend/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-shadow-fiend-effects'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def pixels(art, elapsed=0):
    path = art['model']
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(value=>value.path===' + json.dumps(path) + '&&value.painted&&value.elapsedMs>=' + str(elapsed) + ')')
    result = ev('window.heroEffectsTest.visualPixels(' + json.dumps(path) + ')')
    assert result['pixels'] > 10, result
    return result


data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
report = {'passed': False, 'scope': 'Actual original Shadow Fiend three razes, soul flight/collection, Presence and Requiem models, six native buttons and real PC/touch casts', 'nativeRuntimeObserved': False, 'buttons': [], 'razes': []}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=shadowFiend')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    baseline = ev('performance.getEntriesByType("resource").length')
    for command, position in [(0, '3 / 1'), (1, '2 / 2'), (2, '2 / 3'), (3, '3 / 4'), (5, '3 / 2'), (6, '3 / 3')]:
        button = ev('window.heroEffectsTest.inspectAbilityCommand(' + str(command) + ')')
        assert button['originalPixelsMatch'] and button['grid'] == position, button
        assert button['disabled'] == (command in [1, 2]), button
        report['buttons'].append(button)
    for command, ability_id in [(0, 'A0EY'), (5, 'A0FH'), (6, 'A0F0')]:
        ev('window.heroEffectsTest.reset()')
        ev('window.heroEffectsTest.faceHero(0)')
        ev('window.heroEffectsTest.nearbyEnemy(' + str(data['abilities'][ability_id]['distance']) + ')')
        ev('window.heroEffectsTest.setEnemyHealth(2000000)')
        ev('window.heroEffectsTest.inspectAbilityCommand(' + str(command) + ')')
        browser('click', '[data-command="cast-' + str(command) + '"]')
        assert ev('window.heroEffectsTest.inspect().target.hp') < 2000000
        report['razes'].append({'command': command, 'pixels': pixels(data['abilities'][ability_id]['effect'], 150)})
        browser('screenshot', out / ('original-shadowraze-' + str(command) + '.png'))
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.advance(2)')
    report['presenceCasterPixels'] = pixels(data['abilities']['A0FU']['effect'])
    report['presenceTargetPixels'] = pixels(data['abilities']['A0FU']['buff'])
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.killEnemy()')
    ev('window.heroEffectsTest.advance(1)')
    report['soulFlightPixels'] = pixels(data['abilities']['A0BR']['travel']['effect'], 150)
    checksum = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.restore()')
    assert ev('window.heroEffectsTest.inspect().checksum') == checksum
    ev('window.heroEffectsTest.advance(10)')
    assert ev('window.heroEffectsTest.inspect().hero.skillState.nativeAbilityLevels.A0CQ') == 13
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.inspectAbilityCommand(3)')
    browser('click', '[data-command="cast-3"]')
    assert ev('window.heroEffectsTest.inspect().hero.skillState.shadowFiend.waves.length') == 6
    report['requiemPixels'] = pixels(data['abilities']['A29J']['projectile']['effect'], 150)
    report['cripplePixels'] = pixels(data['abilities']['A29J']['cripple']['buff'], 150)
    report['requiemSound'] = ev('window.heroEffectsTest.inspect().explicitSounds.filter(value=>value.key==="shadowFiendRequiem"||value.key==="shadowFiendCripple")')
    assert any(value['key'] == 'shadowFiendRequiem' for value in report['requiemSound']), report['requiemSound']
    browser('screenshot', out / 'original-requiem-and-cripple.png')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.faceHero(0)')
    ev('window.heroEffectsTest.nearbyEnemy(450)')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.inspectAbilityCommand(5)')
    browser('set', 'viewport', 844, 390)
    point = ev('(()=>{const b=document.querySelector("[data-command=cast-5]").getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()')
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), str(round(point[0])), str(round(point[1]))], cwd=root, env=env, check=True, capture_output=True)
    assert ev('window.heroEffectsTest.inspect().target.hp') < 2000000
    browser('screenshot', out / 'original-shadow-fiend-touch-middle-raze.png')
    report['gameplayResourceRequests'] = ev('performance.getEntriesByType("resource").length') - baseline
    assert report['gameplayResourceRequests'] == 0
    report['errors'] = ev('window.heroEffectsTest.inspect().errors')
    assert not report['errors'], report['errors']
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.heroEffectsTest?.inspect()')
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
