import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/vengeful-spirit/browser'
sockets = root / '.local/dota/tmp'
for path in [out / 'profile', out / 'tmp', out / 'config', sockets]:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(sockets), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-venge-effects'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


report = {'passed': False, 'scope': 'Actual Vengeful Spirit spell pipeline with original missile, Wave, swap lightning, tree death and owner-only source error', 'cases': [], 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=vengefulSpirit')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('snapshot', '-i')
    browser('click', 'main canvas')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().audioState==="running"')
    ev('window.heroEffectsTest.setupTree()')
    ev('window.heroEffectsTest.learnAura()')
    ev('window.heroEffectsTest.castSkill(0)')
    report['missile'] = ev('window.heroEffectsTest.inspect()')
    assert any('frostboltmissile' in flight['path'] for flight in report['missile']['effects']['flights'])
    browser('screenshot', out / 'magic-missile.png')
    ev('window.heroEffectsTest.advance(12)')
    report['stun'] = ev('window.heroEffectsTest.inspect()')
    assert report['stun']['target']['stunUntil'] > report['stun']['frame']
    ev('window.heroEffectsTest.castPoint(1)')
    ev('window.heroEffectsTest.advance(4)')
    report['wave'] = ev('window.heroEffectsTest.inspect()')
    assert report['wave']['hero']['skillState']['vengefulSpirit']['waves']
    wave_model = json.loads((root / '.local/dota/assets/combat.json').read_bytes())['abilities']['A17O']['effect']['model']
    assert any(value['path'] == wave_model for value in report['wave']['effects']['attachments'])
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(a=>a.path===' + json.dumps(wave_model) + '&&a.painted)')
    browser('screenshot', out / 'wave-of-terror.png')
    ev('window.heroEffectsTest.castSkill(3)')
    ev('window.heroEffectsTest.advance(1)')
    report['swap'] = ev('window.heroEffectsTest.inspect()')
    links = report['swap']['effects']['lightnings']
    assert any(link['type'] == 'SPLK' for link in links), links
    report['swapPixels'] = ev('window.heroEffectsTest.visualPixels("lightning")')
    assert report['swapPixels']['pixels'] > 30, report['swapPixels']
    report['trees'] = ev('window.heroEffectsTest.inspectTree()')
    assert report['trees']['destroyed']
    assert report['trees']['staticVisible'] is False
    browser('screenshot', out / 'nether-swap.png')
    ev('window.heroEffectsTest.save()')
    checksum = report['swap']['checksum']
    ev('window.heroEffectsTest.advance(1)')
    ev('window.heroEffectsTest.restore()')
    assert ev('window.heroEffectsTest.inspect().checksum') == checksum
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.setupTree()')
    report['error'] = ev('window.heroEffectsTest.swapError()')
    assert report['error']['mana'] >= report['error']['manaBefore']
    assert report['error']['cooldown'] == report['error']['cooldownBefore']
    assert any(event['kind'] == 'interfaceError' and event['lifetimeMs'] == 2000 and event['audienceActor'] == 0 for event in report['error']['events'])
    assert any(text['text'] == 'Cannot use nether swap here' and text['color'] == 'rgb(255, 204, 0)' for text in report['error']['texts'])
    assert any(sound['key'] == 'vengeSwapError' for sound in report['error']['sounds'])
    report['foreignAudio'] = ev('window.heroEffectsTest.foreignSkillSound()')
    assert report['foreignAudio']['before'] == report['foreignAudio']['after']
    assert not ev('window.heroEffectsTest.inspect().errors'), ev('window.heroEffectsTest.inspect().errors')
    report.update(passed=True, cases=['original-missile-and-stun', 'original-wave-model', 'original-purple-splk-pixels', 'real-swap-kills-source-trees', 'checkpoint-lightning-and-tree-state', 'zero-cost-native-start-error-owner-only-audio'])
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
