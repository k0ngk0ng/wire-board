import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/lion/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-lion-original-effects'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def painted(model):
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(value=>value.path===' + json.dumps(model) + '&&value.painted&&value.elapsedMs>=200)')


data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
report = {'passed': False, 'scope': 'Actual classic Lion native tint, sampled Impale height, original Chicken Hex, SiphonMana loop/lightning and Finger model', 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    assert 'lion' in data['heroes']
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=lion')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('snapshot', '-i')
    browser('click', 'main canvas')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().audioState==="running"')
    ev('window.heroEffectsTest.setEnemyHealth(1000000)')
    report['original'] = ev('window.heroEffectsTest.inspectUnitAppearance(0)')
    assert report['original']['vertexColor'] == [50, 100, 255]
    assert all(value == [196, 392, 1000] for value in report['original']['materialColorsMilli'])
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.castPoint(0,700,0)')
    ev('window.heroEffectsTest.pauseCombat()')
    ev('window.heroEffectsTest.advance(2)')
    report['airborne'] = ev('window.heroEffectsTest.inspectUnitAppearance(1)')
    assert report['airborne']['paused']
    assert report['airborne']['heightAboveTerrainFixed'] == report['airborne']['unit']['skillState']['nativeFlyHeightFixed']
    assert report['airborne']['heightAboveTerrainFixed'] > 0
    browser('screenshot', out / 'original-impale-airborne.png')
    ev('window.heroEffectsTest.advance(10)')
    report['landed'] = ev('window.heroEffectsTest.inspectUnitAppearance(1)')
    assert not report['landed']['paused'] and report['landed']['heightAboveTerrainFixed'] == 0
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.castSkill(1)')
    ev('window.heroEffectsTest.pauseCombat()')
    report['hex'] = ev('window.heroEffectsTest.inspectUnitAppearance(1)')
    chicken = data['abilities']['A0MN']['forms']['ground'][0]
    assert report['hex']['model'] == chicken['model']
    assert report['hex']['scaleMilli'] == 1550 and report['hex']['vertexColor'] == [255, 255, 255]
    assert report['hex']['unit']['key'] == 'sniper'
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(value=>value.path.includes("polymorphdoneground")&&value.elapsedMs>=1100)')
    report['hexAfterTransform'] = ev('window.heroEffectsTest.inspectUnitAppearance(1)')
    assert report['hexAfterTransform']['model'] == chicken['model']
    browser('screenshot', out / 'original-chicken-hex.png')
    ev('window.heroEffectsTest.advance(51)')
    report['restored'] = ev('window.heroEffectsTest.inspectUnitAppearance(1)')
    assert report['restored']['model'] == data['heroes']['sniper']['model']
    assert report['restored']['vertexColor'] == data['heroes']['sniper']['vertexColor']
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.setEnemyMana(50000)')
    ev('window.heroEffectsTest.castSkill(2)')
    ev('window.heroEffectsTest.advance(4)')
    report['drain'] = ev('window.heroEffectsTest.inspect()')
    assert report['drain']['hero']['skillState']['channel']
    assert any(value['type'] == 'DRAM' for value in report['drain']['effects']['lightnings'])
    assert ev('window.heroEffectsTest.inspectLoops().loops.length') == 1
    caster = data['abilities']['A02N']['casterBuff']['model']
    painted(caster)
    browser('screenshot', out / 'original-mana-drain.png')
    ev('window.heroEffectsTest.moveHero(100,0)')
    assert not ev('window.heroEffectsTest.inspectLoops().loops')
    ev('window.heroEffectsTest.castSkill(3)')
    report['finger'] = ev('window.heroEffectsTest.inspect()')
    assert any(value['type'] == 'AFOD' for value in report['finger']['effects']['lightnings'])
    report['fingerPixels'] = ev('window.heroEffectsTest.visualPixels("lightning")')
    assert report['fingerPixels']['pixels'] > 30
    browser('screenshot', out / 'original-finger-of-death.png')
    assert not report['finger']['errors'], report['finger']['errors']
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
