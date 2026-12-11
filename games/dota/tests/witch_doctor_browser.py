import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/witch-doctor/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-voljin-effects'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def pixels(path, minimum):
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(value=>value.path===' + json.dumps(path) + '&&value.painted)')
    result = ev('window.heroEffectsTest.visualPixels(' + json.dumps(path) + ')')
    assert result['pixels'] > minimum, result
    return result


data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
report = {'passed': False, 'scope': 'Actual original Witch Doctor bottle flight/stun, real no-refill Restoration button on/off/healing, Maledict/text/death and Scepter Ward ordinary secondary projectile GPU pixels in ten-seat scene', 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=witchDoctor&players=10')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    assert ev('window.heroEffectsTest.inspectActor(9).actor') == 9
    browser('click', 'main canvas')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.nearbyEnemy(400)')
    ev('window.heroEffectsTest.nearbyActor(2,550,0)')
    ev('window.heroEffectsTest.castSkill(0)')
    ev('window.heroEffectsTest.pauseCombat()')
    ev('window.heroEffectsTest.advance(2)')
    bottle = data['abilities']['A0NM']['initialBolt']['projectile']['model']
    report['bottlePixels'] = pixels(bottle, 5)
    browser('screenshot', out / 'original-bouncing-bottle.png')
    ev('window.heroEffectsTest.advance(7)')
    report['caskTarget'] = ev('window.heroEffectsTest.inspect().target')
    assert report['caskTarget']['stunUntil'] > ev('window.heroEffectsTest.inspect().frame')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.setHeroHealth(1000)')
    report['inactiveButton'] = ev('window.heroEffectsTest.inspectAbilityCommand(1)')
    assert not report['inactiveButton']['active'] and report['inactiveButton']['originalPixelsMatch']
    browser('click', '[data-command="cast-1"]')
    report['activeButton'] = ev('window.heroEffectsTest.inspectAbilityCommand(1)')
    assert report['activeButton']['active'] and report['activeButton']['originalPixelsMatch']
    assert data['abilities']['A0NE']['toggle']['deactivateName'] in report['activeButton']['name']
    assert report['inactiveButton']['grid'] == report['activeButton']['grid']
    ev('window.heroEffectsTest.advance(10)')
    assert ev('window.heroEffectsTest.inspect().hero.hp') > 1000
    aura = data['abilities']['A0NE']['buff']['model']
    report['restorationPixels'] = pixels(aura, 10)
    browser('screenshot', out / 'original-restoration-and-off-button.png')
    ev('window.heroEffectsTest.setHeroMana(100)')
    report['lowManaOff'] = ev('window.heroEffectsTest.inspectAbilityCommand(1)')
    assert report['lowManaOff']['active'] and not report['lowManaOff']['disabled']
    browser('click', '[data-command="cast-1"]')
    report['offButton'] = ev('window.heroEffectsTest.inspectAbilityCommand(1)')
    assert not report['offButton']['active'] and report['offButton']['originalPixelsMatch']
    assert not ev('window.heroEffectsTest.inspect().hero.skillState.witchDoctor.restoration.active')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.castPoint(2,200,0)')
    ev('window.heroEffectsTest.pauseCombat()')
    ev('window.heroEffectsTest.hurtEnemy(20000)')
    maledict = data['abilities']['A0NO']['effect']['model']
    report['maledictPixels'] = pixels(maledict, 10)
    ev('window.heroEffectsTest.advance(80)')
    report['maledictText'] = ev('window.heroEffectsTest.inspect().texts')
    assert any(value['color'] == 'rgb(68, 0, 187)' for value in report['maledictText'])
    browser('screenshot', out / 'original-maledict-and-damage-text.png')
    checksum = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.restore()')
    assert ev('window.heroEffectsTest.inspect().checksum') == checksum
    ev('window.heroEffectsTest.advance(160)')
    report['maledictDeath'] = ev('window.heroEffectsTest.inspect().effects.attachments')
    assert any(value['path'] == maledict and 'death' in value['sequence'].lower() for value in report['maledictDeath'])
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.configureSkills([1,1,1,3])')
    ev('window.heroEffectsTest.equipScepter()')
    for actor in range(1, 6):
        ev('window.heroEffectsTest.nearbyActor(' + str(actor) + ',' + str(180 + actor * 80) + ',' + str(60 * (actor % 2)) + ')')
    ev('window.heroEffectsTest.castPoint(3,100,0)')
    report['caster'] = ev('window.heroEffectsTest.inspectUnitAppearance(0)')
    assert 'victory' in report['caster']['sequence'].lower()
    ev('window.heroEffectsTest.advance(40)')
    report['ward'] = ev('window.heroEffectsTest.inspectSummons()')[0]
    assert report['ward']['unit']['key'] == 'o00X' and report['ward']['unit']['ownerActor'] == 0
    assert report['ward']['sequence'].lower().startswith('stand'), report['ward']['sequence']
    for _ in range(12):
        if ev('window.heroEffectsTest.inspectOrdinaryFlights().some(value=>value.secondary)'):
            break
        ev('window.heroEffectsTest.advance(1)')
    report['wardFlights'] = ev('window.heroEffectsTest.inspectOrdinaryFlights()')
    assert any(value['secondary'] for value in report['wardFlights'])
    report['secondaryPixels'] = ev('window.heroEffectsTest.visualPixels("secondary")')
    assert report['secondaryPixels']['pixels'] > 5, report['secondaryPixels']
    report['wardPixels'] = ev('window.heroEffectsTest.visualPixels("summoned")')
    assert report['wardPixels']['pixels'] > 30
    browser('screenshot', out / 'original-death-ward-secondary-projectiles.png')
    ev('window.heroEffectsTest.pauseCombat()')
    ev('window.heroEffectsTest.advance(1)')
    assert all(value['unit']['hp'] == 0 for value in ev('window.heroEffectsTest.inspectSummons()'))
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
