import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/anti-mage/browser'
sockets = root / '.local/dota/tmp'
for path in [out / 'profile', out / 'tmp', out / 'config', sockets]:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(sockets), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-antimage-effects'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
report = {'passed': False, 'scope': 'Actual classic Blink with original h06K body, native source transparency/time scale and original Mana Void in Three.js', 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=antiMage')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('snapshot', '-i')
    browser('click', 'main canvas')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().audioState==="running"')
    report['before'] = ev('window.heroEffectsTest.inspectPresentation()')
    ev('window.heroEffectsTest.castPoint(1,1000,0)')
    ev('window.heroEffectsTest.pauseCombat()')
    report['blink'] = ev('window.heroEffectsTest.inspectPresentation()')
    assert report['blink']['heroOpacityByte'] == 0
    assert report['blink']['hero']['x'] - report['before']['hero']['x'] == 1000 * 256
    assert len(report['blink']['shadows']) == 1
    assert report['blink']['shadows'][0]['path'] == data['abilities']['AEbl']['shadow']['model']
    assert 'throw' in report['blink']['shadows'][0]['sequence'].lower()
    report['pixels'] = ev('window.heroEffectsTest.visualPixels("unit")')
    assert report['pixels']['pixels'] > 30, report['pixels']
    browser('screenshot', out / 'original-blink-shadow.png')
    ev('window.heroEffectsTest.advance(10)')
    report['fading'] = ev('window.heroEffectsTest.inspectPresentation()')
    assert 0 < report['fading']['heroOpacityByte'] < 255
    checksum = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.advance(2)')
    ev('window.heroEffectsTest.restore()')
    assert ev('window.heroEffectsTest.inspectPresentation().checksum') == checksum
    assert ev('window.heroEffectsTest.inspectPresentation().heroOpacityByte') == report['fading']['heroOpacityByte']
    ev('window.heroEffectsTest.advance(16)')
    report['finished'] = ev('window.heroEffectsTest.inspectPresentation()')
    assert report['finished']['heroOpacityByte'] == 255
    assert not report['finished']['shadows']
    ev('window.heroEffectsTest.setEnemyMana(0)')
    ev('window.heroEffectsTest.castSkill(3)')
    report['void'] = ev('window.heroEffectsTest.inspect()')
    assert report['void']['target']['stunUntil'] > report['void']['frame']
    assert report['void']['hero']['skillState']['antiMage']['effects']
    browser('screenshot', out / 'original-mana-void.png')
    assert not report['void']['errors'], report['void']['errors']
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.heroEffectsTest?.inspectPresentation()')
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
