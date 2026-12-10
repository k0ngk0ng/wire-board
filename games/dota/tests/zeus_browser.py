import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/zeus/browser'
sockets = root / '.local/dota/tmp'
for path in [out / 'profile', out / 'tmp', out / 'config', sockets]:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(sockets), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-zeus-effects'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


report = {'passed': False, 'scope': 'Actual Zeus cast pipeline and original native lightning texture/settings in an isolated Three.js original-map fixture', 'cases': []}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=zeus')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    ev('window.heroEffectsTest.setupLich()')
    report['initial'] = ev('window.heroEffectsTest.inspect()')
    assert 'alternate' in report['initial']['animation'].lower()
    assert 'alternate' in report['initial']['portraitAnimation'].lower()
    ev('window.heroEffectsTest.castSkill(0)')
    ev('window.heroEffectsTest.advance(20)')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.lightnings.length>=2')
    report['arc'] = ev('window.heroEffectsTest.inspect()')
    links = report['arc']['effects']['lightnings']
    assert {link['type'] for link in links} == {'CLPB', 'CLSB'}
    assert {link['width'] for link in links} == {30, 50}
    assert all(link['texture'] == r'replaceabletextures\weather\lightning.blp' for link in links)
    assert all(link['segments'] >= 1 and link['finite'] for link in links)
    report['pixels'] = ev('window.heroEffectsTest.visualPixels("lightning")')
    assert report['pixels']['pixels'] > 30 and report['pixels']['maximum'] > 30, report['pixels']
    browser('screenshot', out / 'arc-lightning.png')
    checksum = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.advance(2)')
    ev('window.heroEffectsTest.restore()')
    assert ev('window.heroEffectsTest.inspect().checksum') == checksum
    assert sorted(link['key'] for link in ev('window.heroEffectsTest.inspect().effects.lightnings')) == sorted(link['key'] for link in links)
    ev('window.heroEffectsTest.advance(60)')
    assert not ev('window.heroEffectsTest.inspect().effects.lightnings')
    ev('window.heroEffectsTest.castSkill(1)')
    ev('window.heroEffectsTest.advance(5)')
    report['bolt'] = ev('window.heroEffectsTest.inspect()')
    assert report['bolt']['hero']['skillState']['zeus']['effects']
    browser('screenshot', out / 'lightning-bolt.png')
    assert not report['bolt']['errors'], report['bolt']['errors']
    report.update(passed=True, cases=['original-alternate-body-and-portrait', 'original-textured-primary-secondary-lightning', 'finite-endpoint-geometry', 'same-frame-gpu-pixels', 'checkpoint-without-state-mutation', 'expiration', 'original-bolt-model'])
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
