import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/juggernaut/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-yurnero-original-effects'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
report = {'passed': False, 'scope': 'Actual original Yurnero Spin loop, original movable healing ward and aura/loop, shared native critical and Omnislash attack/Blink/weapon model', 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=juggernaut')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('click', 'main canvas')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.nearbyEnemy(180)')
    ev('window.heroEffectsTest.castSkill(0)')
    ev('window.heroEffectsTest.pauseCombat()')
    report['fury'] = ev('window.heroEffectsTest.inspectUnitAppearance(0)')
    assert report['fury']['sequence'] == data['abilities']['A05G']['bodySequence']['name']
    assert report['fury']['oneShot'] is False
    browser('wait', '--fn', 'window.heroEffectsTest.inspectUnitAppearance(0).elapsedMs>=650')
    report['furyPixels'] = ev('window.heroEffectsTest.visualPixels("hero")')
    assert report['furyPixels']['pixels'] > 30
    browser('screenshot', out / 'original-looping-blade-fury.png')
    ev('window.heroEffectsTest.advance(100)')
    assert ev('window.heroEffectsTest.inspect().hero.skillState.nativeIntegers[4252]') == 2
    assert 'Spin' not in ev('window.heroEffectsTest.inspectUnitAppearance(0).sequence')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.setHeroHealth(1000)')
    ev('window.heroEffectsTest.castPoint(1,100,0)')
    ev('window.heroEffectsTest.pauseCombat()')
    report['ward'] = ev('window.heroEffectsTest.inspectSummons()')[0]
    assert report['ward']['unit']['hp'] == 500
    assert report['ward']['unit']['definition']['moveSpeed'] == 450
    assert report['ward']['unit']['definition']['nativeAbilityIds'] == ['A04R', 'A058']
    aura = data['abilities']['A047']['aura']['buff']['model']
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(value=>value.path===' + json.dumps(aura) + '&&value.painted)')
    report['auraPixels'] = ev('window.heroEffectsTest.visualPixels(' + json.dumps(aura) + ')')
    assert report['auraPixels']['pixels'] > 20
    assert any(value['key'] == 'juggernautHealingWard' and value['nativeLoop'] for value in ev('window.heroEffectsTest.inspectLoops().loops'))
    browser('screenshot', out / 'original-healing-ward-and-aura.png')
    ward_id = report['ward']['unit']['id']
    old = [report['ward']['unit']['x'], report['ward']['unit']['y']]
    ev('window.heroEffectsTest.moveSummon(' + str(ward_id) + ',0,120)')
    ev('window.heroEffectsTest.advance(8)')
    current = ev('window.heroEffectsTest.inspectSummons()')[0]['unit']
    assert [current['x'], current['y']] != old
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.nearbyEnemy(100)')
    ev('window.heroEffectsTest.primeNativeCritical("A00K",19)')
    report['critical'] = {'frame': ev('window.heroEffectsTest.attackUntil("critical")'), 'counter': ev('window.heroEffectsTest.inspect().hero.skillState.nativeCriticalPrd.A00K.counter')}
    assert report['critical']['counter'] == 1
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.castSkill(3)')
    ev('window.heroEffectsTest.advance(1)')
    report['omni'] = ev('window.heroEffectsTest.inspectPresentation()')
    assert report['omni']['hero']['invulnerable']
    assert report['omni']['heroOpacityByte'] == 125
    weapon = data['abilities']['A0M1']['weaponEffect']['model']
    assert any(value['path'] == weapon for value in ev('window.heroEffectsTest.inspect().effects.attachments'))
    ev('window.heroEffectsTest.advance(8)')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(value=>value.path===' + json.dumps(weapon) + '&&value.painted&&value.elapsedMs>=200)')
    report['omniWeaponPixels'] = ev('window.heroEffectsTest.visualPixels(' + json.dumps(weapon) + ')')
    assert report['omniWeaponPixels']['pixels'] > 5
    browser('screenshot', out / 'original-omnislash-weapon.png')
    ev('window.heroEffectsTest.advance(40)')
    assert not ev('window.heroEffectsTest.inspect().hero.invulnerable')
    assert ev('window.heroEffectsTest.inspectPresentation().heroOpacityByte') == 255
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
