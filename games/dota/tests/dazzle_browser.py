import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/dazzle/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-dazzle-effects'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def painted(path):
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(value=>value.path===' + json.dumps(path) + '&&value.painted&&value.elapsedMs>=100)')


data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
report = {'passed': False, 'scope': 'Actual original Dazzle poison proxy/death, pre-life Grave with allied countdown, original Wave lightning and Weave art/checkpoint', 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=dazzle')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('click', 'main canvas')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.nearbyEnemy(0,400)')
    ev('window.heroEffectsTest.castSkill(0)')
    ev('window.heroEffectsTest.pauseCombat()')
    report['poison'] = ev('window.heroEffectsTest.inspect().effects.attachments')
    projectile = data['abilities']['A2X6']['projectile']['unit']['model']
    assert any(value['path'] == projectile and value['key'].startswith('dazzle:1:projectile:') and value['sequence'].lower() == 'stand' for value in report['poison'])
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(value=>value.path===' + json.dumps(projectile) + '&&value.painted)')
    report['poisonPixels'] = ev('window.heroEffectsTest.visualPixels(' + json.dumps(projectile) + ')')
    assert report['poisonPixels']['pixels'] > 5
    browser('screenshot', out / 'original-poison-touch-flight.png')
    ev('window.heroEffectsTest.advance(8)')
    report['poisonDeath'] = ev('window.heroEffectsTest.inspect().effects.attachments')
    assert any(value['path'] == projectile and 'death' in value['sequence'].lower() for value in report['poisonDeath'])
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.setHeroHealth(100)')
    ev('window.heroEffectsTest.castSkill(1,"self")')
    ev('window.heroEffectsTest.pauseCombat()')
    report['graveDamage'] = ev('window.heroEffectsTest.hurtHero(500)')
    assert report['graveDamage']['amount'] == 500 and report['graveDamage']['after'] >= 100
    ev('window.heroEffectsTest.advance(1)')
    assert ev('window.heroEffectsTest.inspect().hero.hp') >= 100
    assert ev('window.heroEffectsTest.inspect().hero.skillState.nativeReals[243]') == 0
    report['countdown'] = ev('window.heroEffectsTest.inspect().texts')
    assert any(value['color'] == 'rgb(160, 0, 255)' and value['opacityThousandths'] > 0 for value in report['countdown'])
    grave = data['abilities']['A10L']['effect']['model']
    painted(grave)
    report['gravePixels'] = ev('window.heroEffectsTest.visualPixels(' + json.dumps(grave) + ')')
    assert report['gravePixels']['pixels'] > 10
    browser('screenshot', out / 'original-grave-and-allied-countdown.png')
    checksum = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.restore()')
    assert ev('window.heroEffectsTest.inspect().checksum') == checksum
    ev('window.heroEffectsTest.advance(100)')
    assert ev('window.heroEffectsTest.inspect().hero.skillState.nativeIntegers[2485]') == 2
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.setEnemyTeam(0)')
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.setHeroHealth(1000)')
    ev('window.heroEffectsTest.setEnemyCurrentHealth(1000)')
    ev('window.heroEffectsTest.castSkill(2,"self")')
    ev('window.heroEffectsTest.pauseCombat()')
    report['wave'] = ev('window.heroEffectsTest.inspect()')
    assert report['wave']['hero']['hp'] > 1000 and report['wave']['target']['hp'] > 1000
    assert any(value['type'] == 'SPLK' for value in report['wave']['effects']['lightnings'])
    report['wavePixels'] = ev('window.heroEffectsTest.visualPixels("lightning")')
    assert report['wavePixels']['pixels'] > 30
    browser('screenshot', out / 'original-shadow-wave.png')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.castPoint(3,200,0)')
    ev('window.heroEffectsTest.pauseCombat()')
    proxy = data['abilities']['A10Q']['proxy']['model']
    painted(proxy)
    report['weave'] = ev('window.heroEffectsTest.inspect().effects.attachments')
    assert any(value['path'] == proxy and value['scale'] == 3 for value in report['weave'])
    report['weavePixels'] = ev('window.heroEffectsTest.visualPixels(' + json.dumps(proxy) + ')')
    assert report['weavePixels']['pixels'] > 30
    browser('screenshot', out / 'original-weave.png')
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
