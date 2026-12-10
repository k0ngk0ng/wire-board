import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/luna/browser'
sockets = root / '.local/dota/tmp'
for path in [out / 'profile', out / 'tmp', out / 'config', sockets]:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(sockets), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-luna-effects'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


report = {'passed': False, 'scope': 'Real manual Luna commands and source-built original models on an isolated Three.js original-map fixture', 'cases': []}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=luna')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    ev('window.heroEffectsTest.setupLich()')
    ev('window.heroEffectsTest.castSkill(0)')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(item=>item.path==="effects\\\\eclipse.mdx"&&item.painted)')
    report['beam'] = ev('window.heroEffectsTest.inspect()')
    assert report['beam']['target']['stunUntil'] > report['beam']['frame']
    browser('screenshot', out / 'lucent-beam.png')
    ev('window.heroEffectsTest.hideEnemies()')
    ev('window.heroEffectsTest.castSkill(3)')
    assert ev('window.heroEffectsTest.inspect().night')
    browser('wait', '--fn', 'window.heroEffectsTest.visualPixels("ground").pixels>30')
    report['ground'] = ev('window.heroEffectsTest.inspect()')
    report['pixels'] = ev('window.heroEffectsTest.visualPixels("ground")')
    assert report['pixels']['pixels'] > 30, report['pixels']
    assert any(item['kind'] == 'ground' and item['target'] == 0 and item['sequence'].lower() == 'birth' for item in report['ground']['effects']['attachments'])
    checksum = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.advance(4)')
    ev('window.heroEffectsTest.restore()')
    assert ev('window.heroEffectsTest.inspect().checksum') == checksum
    report['screenshotSampleMs'] = ev('window.heroEffectsTest.freezeVisuals(200)')
    browser('screenshot', out / 'eclipse-ground.png')
    ev('window.heroEffectsTest.resumeVisuals()')
    ev('window.heroEffectsTest.advance(30)')
    report['released'] = ev('window.heroEffectsTest.inspect()')
    assert any(item['kind'] == 'ground' and item['sequence'].lower() == 'death' for item in report['released']['effects']['attachments'])
    ev('window.heroEffectsTest.freezeVisuals(200)')
    browser('screenshot', out / 'eclipse-death.png')
    ev('window.heroEffectsTest.resumeVisuals()')
    ev('window.heroEffectsTest.advance(210)')
    report['expired'] = ev('window.heroEffectsTest.inspect()')
    assert not any(item['path'] == r'effects\eclipse.mdx' for item in report['expired']['effects']['attachments'])
    assert not report['expired']['night']
    assert not report['expired']['errors'], report['expired']['errors']
    report.update(passed=True, cases=['original-target-beam-and-stun', 'absolute-ground-miss-model', 'native-birth-without-stand-loop', 'same-frame-gpu-pixel-proof', 'mid-effect-checkpoint', 'two-second-death-sequence', 'night-and-effect-expiration'])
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
