import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/omniknight/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-purist-effects'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def pixels(path, minimum, elapsed=0):
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(value=>value.path===' + json.dumps(path) + '&&value.painted&&value.elapsedMs>=' + str(elapsed) + ')')
    result = ev('window.heroEffectsTest.visualPixels(' + json.dumps(path) + ')')
    assert result['pixels'] > minimum, result
    return result


data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
report = {'passed': False, 'scope': 'Actual original Purist purification/Repel/Degen/Guardian art and pure healing burst, timed normalized immunity, native1000armor25regen and checkpoint', 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=omniknight')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('click', 'main canvas')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.advance(2)')
    report['degenCasterPixels'] = pixels(data['abilities']['A06A']['effect']['model'], 10)
    report['degenTargetPixels'] = pixels(data['abilities']['A06A']['buff']['model'], 5)
    browser('screenshot', out / 'original-degen-aura.png')
    ev('window.heroEffectsTest.setHeroHealth(1000)')
    before = ev('window.heroEffectsTest.inspect().target.hp')
    ev('window.heroEffectsTest.castSkill(0,"self")')
    ev('window.heroEffectsTest.pauseCombat()')
    assert ev('window.heroEffectsTest.inspect().hero.hp') > 1000
    assert ev('window.heroEffectsTest.inspect().target.hp') < before
    report['purificationPixels'] = pixels(data['abilities']['A08N']['effect']['model'], 10, 350)
    browser('screenshot', out / 'original-purification.png')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.castSkill(1,"self")')
    ev('window.heroEffectsTest.pauseCombat()')
    report['repelDamage'] = ev('window.heroEffectsTest.hurtHero(5000,"magic")')
    assert report['repelDamage']['amount'] == 0
    ev('window.heroEffectsTest.advance(10)')
    report['repelPixels'] = pixels(data['abilities']['A08V']['buff']['model'], 10)
    browser('screenshot', out / 'original-repel.png')
    checksum = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.restore()')
    assert ev('window.heroEffectsTest.inspect().checksum') == checksum
    ev('window.heroEffectsTest.advance(110)')
    assert ev('window.heroEffectsTest.hurtHero(5000,"magic").amount') > 0
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.setHeroHealth(1000)')
    ev('window.heroEffectsTest.castSkill(3)')
    ev('window.heroEffectsTest.pauseCombat()')
    report['guardianDamage'] = ev('window.heroEffectsTest.hurtHero(10000,"physical")')
    assert 0 < report['guardianDamage']['amount'] < 1000
    assert report['guardianDamage']['after'] > 0
    report['guardianRingPixels'] = pixels(data['abilities']['A0ER']['casterEffect']['model'], 10)
    ev('window.heroEffectsTest.advance(20)')
    report['guardianBuffPixels'] = pixels(data['abilities']['A0ER']['buff']['model'], 10)
    assert ev('window.heroEffectsTest.inspect().hero.hp') > 1000
    browser('screenshot', out / 'original-guardian-armor-and-regeneration.png')
    ev('window.heroEffectsTest.advance(100)')
    assert ev('window.heroEffectsTest.hurtHero(10000,"physical").amount') > 1000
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
