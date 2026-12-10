import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/axe/browser'
sockets = root / '.local/dota/tmp'
for path in [out / 'profile', out / 'tmp', out / 'config', sockets]:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(sockets), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-axe-effects'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


report = {'passed': False, 'scope': 'Actual Axe attack and spell pipeline with original model sequences, attachments and explicit FC sound in an original-map browser fixture', 'cases': [], 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=axe')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('snapshot', '-i')
    browser('click', 'main canvas')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().audioState==="running"')
    ev('window.heroEffectsTest.setupAxe()')
    report['initial'] = ev('window.heroEffectsTest.inspect()')
    assert all(value['count'] == value['expected'] for value in report['initial']['soundVariants']), 'All original variants must be locally decoded before readiness'
    ev('window.heroEffectsTest.triggerHelix()')
    report['spin'] = ev('window.heroEffectsTest.inspect()')
    assert 'spin' in report['spin']['animation'].lower(), report['spin']['animation']
    browser('screenshot', out / 'counter-helix.png')
    start = report['spin']['hero']['x']
    ev('window.heroEffectsTest.moveHero(150,0)')
    ev('window.heroEffectsTest.advance(2)')
    report['movingSpin'] = ev('window.heroEffectsTest.inspect()')
    assert 'spin' in report['movingSpin']['animation'].lower()
    assert report['movingSpin']['hero']['x'] > start
    checksum = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.advance(1)')
    ev('window.heroEffectsTest.restore()')
    assert ev('window.heroEffectsTest.inspect().checksum') == checksum
    assert 'spin' in ev('window.heroEffectsTest.inspect().animation').lower()
    ev('window.heroEffectsTest.advance(14)')
    assert 'spin' not in ev('window.heroEffectsTest.inspect().animation').lower()
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.setupAxe()')
    ev('window.heroEffectsTest.castSkill(0)')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(a=>a.painted)')
    report['call'] = ev('window.heroEffectsTest.inspect()')
    assert report['call']['target']['order']['type'] == 'attack'
    assert not report['call']['target']['stunUntil']
    browser('screenshot', out / 'berserkers-call.png')
    ev('window.heroEffectsTest.prepareCulling()')
    ev('window.heroEffectsTest.castSkill(3)')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().explicitSounds.some(s=>s.key==="axeCulling")')
    report['culling'] = ev('window.heroEffectsTest.inspect()')
    assert report['culling']['target']['hp'] == 0
    assert len([sound for sound in report['culling']['explicitSounds'] if sound['key'] == 'axeCulling']) == 1
    assert any('axeultimsbuff' in art['path'] for art in report['culling']['effects']['attachments'])
    report['cullingPixels'] = ev('window.heroEffectsTest.visualPixels("war3mapimported\\\\axeultimsfx_01.mdx")')
    assert report['cullingPixels']['pixels'] > 30, report['cullingPixels']
    browser('screenshot', out / 'culling-blade.png')
    ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.restore()')
    assert len(ev('window.heroEffectsTest.inspect().explicitSounds.filter(s=>s.key==="axeCulling")')) == 1
    assert not report['culling']['errors'], report['culling']['errors']
    report.update(passed=True, cases=['predecoded-all-original-variants', 'original-spin-with-real-movement', 'mid-spin-checkpoint-and-expiration', 'unstunned-forced-attack-and-original-call-models', 'original-fc-audio-and-a2kd-overhead', 'recovery-does-not-repeat-explicit-audio'])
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
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
