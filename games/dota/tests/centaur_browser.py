import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/centaur/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-centaur-effects'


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
report = {'passed': False, 'scope': 'Actual original Centaur stomp/Double Edge/both Stampede feet rendered by Three.js with native command pixels and PC/touch casts', 'nativeRuntimeObserved': False, 'buttons': []}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=centaur')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    ev('window.heroEffectsTest.nearbyEnemy(100)')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    for slot in range(4):
        command = ev('window.heroEffectsTest.inspectAbilityCommand(' + str(slot) + ')')
        assert command['originalPixelsMatch'] and command['grid'] == '3 / ' + str(slot + 1), command
        assert command['disabled'] == (slot == 2), command
        report['buttons'].append(command)
    browser('click', '[data-command="cast-0"]')
    assert ev('window.heroEffectsTest.inspect().target.stunBuff') == 'BPSE'
    report['stompPixels'] = pixels(data['abilities']['A00S']['effect'])
    browser('screenshot', out / 'original-hoof-stomp-and-command-grid.png')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.nearbyEnemy(100)')
    ev('window.heroEffectsTest.inspectAbilityCommand(1)')
    browser('click', '[data-command="cast-1"]')
    report['doubleEdgeCasterPixels'] = pixels(data['abilities']['A2ON']['casterEffect'])
    report['doubleEdgeTargetPixels'] = pixels(data['abilities']['A2ON']['effect'])
    assert ev('window.heroEffectsTest.inspect().hero.hp') < ev('window.heroEffectsTest.inspect().hero.maxHp')
    browser('screenshot', out / 'original-double-edge-hand-and-impact.png')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.castSkill(3)')
    assert ev('window.heroEffectsTest.inspect().explicitSounds.some(value=>value.key==="centaurStampede"&&!value.spatial)')
    ev('window.heroEffectsTest.advance(2)')
    ev('window.heroEffectsTest.pauseCombat()')
    report['stampedeFeetPixels'] = pixels(data['abilities']['A2O6']['footEffects'][0], 250)
    attachments = ev('window.heroEffectsTest.inspect().effects.attachments')
    assert len([value for value in attachments if value['path'] == data['abilities']['A2O6']['footEffects'][0]['model']]) == 2
    checksum = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.restore()')
    assert ev('window.heroEffectsTest.inspect().checksum') == checksum
    browser('screenshot', out / 'original-stampede-both-feet.png')
    ev('window.heroEffectsTest.advance(76)')
    assert not ev('window.heroEffectsTest.inspect().hero.pathingDisabled')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.nearbyEnemy(100)')
    ev('window.heroEffectsTest.inspectAbilityCommand(0)')
    browser('set', 'viewport', 844, 390)
    point = ev('(()=>{const b=document.querySelector("[data-command=cast-0]").getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()')
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), str(round(point[0])), str(round(point[1]))], cwd=root, env=env, check=True, capture_output=True)
    assert ev('window.heroEffectsTest.inspect().target.stunBuff') == 'BPSE'
    browser('screenshot', out / 'original-centaur-touch-stomp.png')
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
