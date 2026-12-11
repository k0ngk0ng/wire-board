import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/ursa/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-ursa-effects'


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
report = {'passed': False, 'scope': 'Actual classic Ursa spells and attack with original WarStomp, Overpower, dual Bloodlust hands and Fury model in Three.js', 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=ursa')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('snapshot', '-i')
    browser('click', 'main canvas')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().audioState==="running"')
    ev('window.heroEffectsTest.setupAxe()')
    ev('window.heroEffectsTest.castSkill(0)')
    ev('window.heroEffectsTest.pauseCombat()')
    model = data['abilities']['A03Y']['effect']['model']
    painted(model)
    report['shock'] = ev('window.heroEffectsTest.inspect()')
    assert any(value['buff'] == 'B02G' and value['moveBasisPoints'] == 2500 for value in report['shock']['target']['skillState']['slows'])
    assert report['shock']['target']['stunUntil'] <= report['shock']['frame']
    report['shockPixels'] = ev('window.heroEffectsTest.visualPixels(' + json.dumps(model) + ')')
    assert report['shockPixels']['pixels'] > 30, report['shockPixels']
    browser('screenshot', out / 'original-earthshock.png')
    ev('window.heroEffectsTest.castSkill(1)')
    ev('window.heroEffectsTest.pauseCombat()')
    overpower_model = data['abilities']['A1P9']['effect']['model']
    painted(overpower_model)
    report['overpower'] = ev('window.heroEffectsTest.inspect()')
    assert any(value['path'] == overpower_model and 'overhead' in value['attachment'].lower() for value in report['overpower']['effects']['attachments'])
    assert report['overpower']['hero']['skillState']['ursa']['overpowers']
    browser('screenshot', out / 'original-overpower.png')
    ev('window.heroEffectsTest.castSkill(3)')
    ev('window.heroEffectsTest.pauseCombat()')
    ev('window.heroEffectsTest.advance(5)')
    enrage_model = data['abilities']['A0LC']['buff']['model']
    painted(enrage_model)
    report['enrage'] = ev('window.heroEffectsTest.inspect()')
    hands = [value for value in report['enrage']['effects']['attachments'] if value['path'] == enrage_model]
    assert any('left' in value['attachment'].lower() for value in hands), hands
    assert any('right' in value['attachment'].lower() for value in hands), hands
    assert len({tuple(round(coordinate * 1000) for coordinate in value['world']) for value in hands}) == 2
    report['enragePixels'] = ev('window.heroEffectsTest.visualPixels(' + json.dumps(enrage_model) + ')')
    assert report['enragePixels']['pixels'] > 30, report['enragePixels']
    browser('screenshot', out / 'original-enrage-hands.png')
    ev('window.heroEffectsTest.attackUntil("furyStack")')
    fury_model = data['abilities']['A2X2']['effect']['model']
    painted(fury_model)
    report['fury'] = ev('window.heroEffectsTest.inspect()')
    assert report['fury']['target']['skillState']['ursaFury']['count'] == 2
    assert any(value['path'] == fury_model for value in report['fury']['effects']['attachments'])
    checksum = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.advance(2)')
    ev('window.heroEffectsTest.restore()')
    report['restored'] = ev('window.heroEffectsTest.inspect()')
    assert report['restored']['checksum'] == checksum
    assert any(value['path'] == fury_model for value in report['restored']['effects']['attachments'])
    browser('screenshot', out / 'original-fury-swipes.png')
    assert not report['restored']['errors'], report['restored']['errors']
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
