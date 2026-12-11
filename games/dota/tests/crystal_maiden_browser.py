import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/crystal-maiden/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-crystal-maiden-effects'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def painted(model):
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(value=>value.path===' + json.dumps(model) + '&&value.painted&&value.elapsedMs>=400)')


data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
report = {'passed': False, 'scope': 'Actual classic Crystal Maiden original Nova, Frostbite, aura and channeled field models with native WAV loop, stop and restored desired sound', 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=crystalMaiden')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('snapshot', '-i')
    browser('click', 'main canvas')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().audioState==="running"')
    ev('window.heroEffectsTest.setEnemyHealth(1000000)')
    ev('window.heroEffectsTest.learnAura()')
    ev('window.heroEffectsTest.advance(5)')
    report['aura'] = ev('window.heroEffectsTest.inspect()')
    assert any(value['path'] == data['abilities']['AHab']['effect']['model'] for value in report['aura']['effects']['attachments'])
    ev('window.heroEffectsTest.castPoint(0,600,0)')
    ev('window.heroEffectsTest.pauseCombat()')
    nova = data['abilities']['A1E9']['effect']['model']
    painted(nova)
    report['nova'] = ev('window.heroEffectsTest.inspect()')
    report['novaPixels'] = ev('window.heroEffectsTest.visualPixels(' + json.dumps(nova) + ')')
    assert report['novaPixels']['pixels'] > 30, report['novaPixels']
    browser('screenshot', out / 'original-crystal-nova.png')
    ev('window.heroEffectsTest.castSkill(1)')
    ev('window.heroEffectsTest.pauseCombat()')
    frostbite = data['abilities']['A04C']['buff']['model']
    painted(frostbite)
    report['frostbite'] = ev('window.heroEffectsTest.inspect()')
    assert report['frostbite']['target']['skillState']['roots']
    assert report['frostbite']['target']['stunUntil'] <= report['frostbite']['frame']
    report['frostbitePixels'] = ev('window.heroEffectsTest.visualPixels(' + json.dumps(frostbite) + ')')
    assert report['frostbitePixels']['pixels'] > 30, report['frostbitePixels']
    browser('screenshot', out / 'original-frostbite.png')
    ev('window.heroEffectsTest.castSkill(3)')
    ev('window.heroEffectsTest.advance(6)')
    field = data['abilities']['A03R']['casterEffect']['model']
    painted(field)
    report['field'] = ev('window.heroEffectsTest.inspect()')
    assert report['field']['hero']['skillState']['channel']
    assert any(value['path'] == data['abilities']['A03R']['explosionEffect']['model'] for value in report['field']['effects']['attachments'])
    report['fieldPixels'] = ev('window.heroEffectsTest.visualPixels(' + json.dumps(field) + ')')
    assert report['fieldPixels']['pixels'] > 30, report['fieldPixels']
    report['sound'] = ev('window.heroEffectsTest.inspectLoops()')
    assert len(report['sound']['loops']) == 1 and report['sound']['loops'][0]['key'] == 'crystalMaidenField'
    assert report['sound']['loops'][0]['nativeLoop']
    browser('screenshot', out / 'original-freezing-field.png')
    checksum = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.stopSound("crystalMaiden:DC")')
    assert not ev('window.heroEffectsTest.inspectLoops().loops')
    ev('window.heroEffectsTest.advance(2)')
    ev('window.heroEffectsTest.restore()')
    assert ev('window.heroEffectsTest.inspect().checksum') == checksum
    assert len(ev('window.heroEffectsTest.inspectLoops().loops')) == 1
    ev('window.heroEffectsTest.moveHero(100,0)')
    report['stopped'] = ev('window.heroEffectsTest.inspect()')
    assert not report['stopped']['hero']['skillState'].get('channel')
    assert not ev('window.heroEffectsTest.inspectLoops().loops')
    assert not report['stopped']['errors'], report['stopped']['errors']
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
