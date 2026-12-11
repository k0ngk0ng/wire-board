import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/warlock/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-warlock-effects'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def pixels(path, minimum):
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(value=>value.path===' + json.dumps(path) + '&&value.painted)')
    result = ev('window.heroEffectsTest.visualPixels(' + json.dumps(path) + ')')
    assert result['pixels'] > minimum, result
    return result


data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
report = {'passed': False, 'scope': 'Actual original Warlock Bonds/hostile and friendly Word/Upheaval and infernal models, spell animation fallback, checkpoint and independent golem movement', 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=warlock')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('click', 'main canvas')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.castSkill(0)')
    report['bonds'] = ev('window.heroEffectsTest.inspect().effects.lightnings')
    assert any(value['type'] == 'CLPB' for value in report['bonds'])
    report['bondsLightningPixels'] = ev('window.heroEffectsTest.visualPixels("lightning")')
    assert report['bondsLightningPixels']['pixels'] > 10
    ev('window.heroEffectsTest.advance(2)')
    report['cursePixels'] = pixels(data['abilities']['A0J5']['effect']['model'], 5)
    browser('screenshot', out / 'original-fatal-bonds.png')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.castSkill(1)')
    ev('window.heroEffectsTest.pauseCombat()')
    before = ev('window.heroEffectsTest.inspect().target.hp')
    ev('window.heroEffectsTest.advance(20)')
    assert ev('window.heroEffectsTest.inspect().target.hp') < before
    report['hostileWordPixels'] = pixels(data['abilities']['A0AS']['damage']['effect']['model'], 10)
    browser('screenshot', out / 'original-hostile-shadow-word.png')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.setHeroHealth(1000)')
    ev('window.heroEffectsTest.castSkill(1,"self")')
    ev('window.heroEffectsTest.pauseCombat()')
    ev('window.heroEffectsTest.advance(20)')
    assert ev('window.heroEffectsTest.inspect().hero.hp') > 1000
    report['friendlyWordPixels'] = pixels(data['abilities']['A0AS']['heal']['effect']['model'], 10)
    browser('screenshot', out / 'original-friendly-shadow-word.png')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.castPoint(2,200,0)')
    report['upheavalCaster'] = ev('window.heroEffectsTest.inspectUnitAppearance(0)')
    assert report['upheavalCaster']['unit']['action'] == 'spell,channel'
    assert report['upheavalCaster']['sequence'] == 'Spell', report['upheavalCaster']['sequence']
    ev('window.heroEffectsTest.advance(10)')
    report['upheaval'] = ev('window.heroEffectsTest.inspect()')
    assert report['upheaval']['hero']['skillState']['channel']['slot'] == 2
    assert any(value['scale'] == 10 for value in report['upheaval']['effects']['attachments'])
    report['upheavalPixels'] = pixels(data['abilities']['A06P']['proxy']['model'], 30)
    browser('screenshot', out / 'original-upheaval-and-spell-animation.png')
    checksum = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.restore()')
    assert ev('window.heroEffectsTest.inspect().checksum') == checksum
    ev('window.heroEffectsTest.pauseCombat()')
    assert not ev('window.heroEffectsTest.inspect().hero.skillState.channel')
    ev('window.heroEffectsTest.advance(5)')
    assert not ev('window.heroEffectsTest.inspect().hero.skillState.warlock.upheavals')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.castPoint(3,200,0)')
    report['rainPixels'] = pixels(data['abilities']['S008']['birthEffect']['model'], 30)
    ev('window.heroEffectsTest.advance(20)')
    report['infernal'] = ev('window.heroEffectsTest.inspectSummons()')[0]
    assert report['infernal']['unit']['key'] == 'n00U'
    assert report['infernal']['model'] == data['summonedUnits']['n00U']['model']
    assert report['infernal']['unit']['definition']['spellResistances'] == [{'ability': 'A03A', 'damageTakenBasisPoints': 6700}]
    report['infernalPixels'] = ev('window.heroEffectsTest.visualPixels("summoned")')
    assert report['infernalPixels']['pixels'] > 30
    browser('screenshot', out / 'original-rain-and-infernal.png')
    infernal = report['infernal']['unit']
    ev('window.heroEffectsTest.moveSummon(' + str(infernal['id']) + ',0,180)')
    ev('window.heroEffectsTest.advance(10)')
    moved = ev('window.heroEffectsTest.inspectSummons()')[0]['unit']
    assert [moved['x'], moved['y']] != [infernal['x'], infernal['y']]
    report['errors'] = ev('window.heroEffectsTest.inspect().errors')
    assert not report['errors'], report['errors']
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.heroEffectsTest?.inspect()')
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
