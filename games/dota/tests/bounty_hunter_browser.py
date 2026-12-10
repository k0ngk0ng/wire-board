import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/bounty-hunter/browser'
sockets = root / '.local/dota/tmp'
for path in [out / 'profile', out / 'tmp', out / 'config', sockets]:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(sockets), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-bounty-effects'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
report = {'passed': False, 'scope': 'Actual Bounty Hunter original-map casts, target-team visual audience, native-source floating text and explicit original audio', 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=bountyHunter')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('snapshot', '-i')
    browser('click', 'main canvas')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().audioState==="running"')
    ev('window.heroEffectsTest.castSkill(3)')
    ev('window.heroEffectsTest.pauseCombat()')
    model = data['abilities']['A0B4']['effect']['model']
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(a=>a.path===' + json.dumps(model) + '&&a.painted)')
    report['track'] = ev('window.heroEffectsTest.inspect()')
    assert any(value['path'] == model for value in report['track']['effects']['attachments'])
    report['targetTeamEffects'] = ev('window.heroEffectsTest.viewEffects(1)')
    assert not any(value['path'] == model for value in report['targetTeamEffects']['attachments'])
    browser('screenshot', out / 'track-original-model.png')
    report['goldEvents'] = ev('window.heroEffectsTest.killEnemy()')
    report['gold'] = ev('window.heroEffectsTest.inspect()')
    assert len(report['goldEvents']) == 1 and report['goldEvents'][0]['amount'] == 200
    assert any(text['text'] == '+200' and text['color'] == 'rgb(255, 220, 0)' for text in report['gold']['texts'])
    report['foreignGold'] = ev('window.heroEffectsTest.foreignGold()')
    assert report['foreignGold']['before'] == report['foreignGold']['after']
    browser('screenshot', out / 'track-original-gold.png')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.castSkill(2)')
    ev('window.heroEffectsTest.pauseCombat()')
    ev('window.heroEffectsTest.advance(25)')
    report['wind'] = ev('window.heroEffectsTest.inspect()')
    assert report['wind']['hero']['skillState']['invisibility'][0]['enabled']
    assert any(sound['key'] == 'bountyHunterWindWalk' for sound in report['wind']['explicitSounds'])
    report['backstabEvents'] = ev('window.heroEffectsTest.attackFromWind()')
    report['backstab'] = ev('window.heroEffectsTest.inspect()')
    assert any(event['kind'] == 'windWalkBackstab' for event in report['backstabEvents'])
    assert any(text['text'] == '30' and text['color'] == 'rgb(216, 0, 0)' for text in report['backstab']['texts'])
    browser('screenshot', out / 'windwalk-original-number.png')
    assert not report['backstab']['errors'], report['backstab']['errors']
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
