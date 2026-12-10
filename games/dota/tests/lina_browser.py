import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/lina/browser'
sockets = root / '.local/dota/tmp'
for path in [out / 'profile', out / 'tmp', out / 'config', sockets]:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(sockets), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-lina-effects'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
report = {'passed': False, 'scope': 'Actual Lina cast pipeline, original Dragon/LSA/Laguna models and both original hand bones, source owner-only error', 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=lina')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('snapshot', '-i')
    browser('click', 'main canvas')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().audioState==="running"')
    ev('window.heroEffectsTest.learnAura()')
    ev('window.heroEffectsTest.castPoint(0)')
    ev('window.heroEffectsTest.advance(4)')
    report['dragon'] = ev('window.heroEffectsTest.inspect()')
    assert any(value['kind'] == 'projectile' and value['path'] == data['abilities']['A01F']['projectile']['model'] for value in report['dragon']['effects']['attachments'])
    hand_model = data['abilities']['A18X']['ranks'][0]['stages'][0]['buff']['model']
    hands = [value for value in report['dragon']['effects']['attachments'] if value['path'] == hand_model]
    assert any('left' in value['attachment'].lower() for value in hands), hands
    assert any('right' in value['attachment'].lower() for value in hands), hands
    assert len({tuple(round(coordinate * 1000) for coordinate in value['world']) for value in hands}) == 2
    report['dragonPixels'] = ev('window.heroEffectsTest.visualPixels("projectile")')
    assert report['dragonPixels']['pixels'] > 30, report['dragonPixels']
    browser('screenshot', out / 'dragon-and-fiery-soul.png')
    ev('window.heroEffectsTest.castPoint(1,600,0)')
    ev('window.heroEffectsTest.advance(10)')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(a=>a.path===' + json.dumps(data['abilities']['A027']['effect']['model']) + '&&a.painted)')
    report['array'] = ev('window.heroEffectsTest.inspect()')
    assert report['array']['target']['stunUntil'] > report['array']['frame']
    browser('screenshot', out / 'light-strike-array.png')
    ev('window.heroEffectsTest.castSkill(3)')
    report['laguna'] = ev('window.heroEffectsTest.inspect()')
    assert any(link['type'] == 'CLPB' for link in report['laguna']['effects']['lightnings'])
    assert report['laguna']['hero']['skillState']['lina']['soulBuffs'][0]['stack'] == 3
    report['lagunaPixels'] = ev('window.heroEffectsTest.visualPixels("lightning")')
    assert report['lagunaPixels']['pixels'] > 30, report['lagunaPixels']
    browser('screenshot', out / 'laguna-blade.png')
    checksum = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.advance(1)')
    ev('window.heroEffectsTest.restore()')
    assert ev('window.heroEffectsTest.inspect().checksum') == checksum
    report['error'] = ev('window.heroEffectsTest.immuneLaguna()')
    assert report['error']['mana'] >= report['error']['manaBefore']
    assert report['error']['cooldown'] == 0
    assert any(event['kind'] == 'interfaceError' and event['lifetimeMs'] == 2000 for event in report['error']['events'])
    report['final'] = ev('window.heroEffectsTest.inspect()')
    assert not report['final']['errors'], report['final']['errors']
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
