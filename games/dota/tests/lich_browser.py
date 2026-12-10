import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/lich/browser'
sockets = root / '.local/dota/tmp'
for path in [out / 'profile', out / 'tmp', out / 'config', sockets]:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(sockets), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-lich-effects'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


report = {'passed': False, 'scope': 'Manual original Lich commands in an isolated original-map Three.js fixture; autocast remains separate', 'cases': []}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=lich')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    ev('window.heroEffectsTest.setupLich()')
    ev('window.heroEffectsTest.castSkill(0)')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(item=>item.painted)')
    report['nova'] = ev('window.heroEffectsTest.inspect()')
    assert report['nova']['target']['skillState']['slows']
    browser('screenshot', out / 'nova.png')
    ev('window.heroEffectsTest.castSkill(1,"ally")')
    report['armor'] = ev('window.heroEffectsTest.inspect()')
    assert report['armor']['ranged']['skillState']['armorBonuses'][0]['armorHundredths'] == 300
    browser('screenshot', out / 'armor.png')
    ev('window.heroEffectsTest.castSkill(2,"ally")')
    report['ritual'] = ev('window.heroEffectsTest.inspect()')
    assert report['ritual']['ranged']['hp'] == 0
    text = report['ritual']['texts'][-1]
    assert text['text'].startswith('+') and text['text'].endswith(' Mana')
    assert text['color'] == 'rgb(127, 191, 255)' and not text['hidden'], text
    browser('screenshot', out / 'dark-ritual.png')
    ev('window.heroEffectsTest.castSkill(3)')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(item=>item.kind==="projectile"&&item.painted)')
    report['flight'] = ev('window.heroEffectsTest.inspect()')
    before = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.advance(3)')
    ev('window.heroEffectsTest.restore()')
    assert ev('window.heroEffectsTest.inspect().checksum') == before
    browser('screenshot', out / 'chain-flight.png')
    report['impacts'] = ev('window.heroEffectsTest.runChain()')
    assert len(report['impacts']) == 11, report['impacts']
    assert not ev('window.heroEffectsTest.inspect().effects.attachments.some(item=>item.kind==="projectile")')
    report['final'] = ev('window.heroEffectsTest.inspect()')
    assert not report['final']['errors'], report['final']['errors']
    report.update(passed=True, cases=['original-nova-cold-attachment', 'friendly-armor-command', 'sacrifice-native-mana-text', 'original-scripted-chain-flight', 'midflight-checkpoint', 'eleven-impact-lifecycle'])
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
