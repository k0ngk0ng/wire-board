import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/shadow-shaman/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-rhasta-original-effects'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


report = {'passed': False, 'scope': 'Actual original Rhasta four spells, finite LEAS texture UVs, native Serpent Ward body, missile, birth/death and checkpoint', 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=shadowShaman')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('click', 'main canvas')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.nearbyEnemy(250)')
    ev('window.heroEffectsTest.castSkill(0)')
    report['shockPixels'] = ev('window.heroEffectsTest.visualPixels("lightning")')
    assert report['shockPixels']['pixels'] > 30
    browser('screenshot', out / 'original-ether-shock.png')
    ev('window.heroEffectsTest.castSkill(1)')
    report['hex'] = ev('window.heroEffectsTest.inspectUnitAppearance(1)')
    assert report['hex']['model'].endswith('easterchicken\\easterchicken.mdx')
    assert report['hex']['unit']['skillState']['hexes'][-1]['form']['moveSpeed'] == 100
    ev('window.heroEffectsTest.advance(26)')
    ev('window.heroEffectsTest.castSkill(2)')
    report['shacklesUV'] = ev('window.heroEffectsTest.inspectLightningUV()')
    assert any(value['type'] == 'LEAS' for value in report['shacklesUV'])
    assert all(value['uvFinite'] and value['positionFinite'] for value in report['shacklesUV'])
    report['shacklesPixels'] = ev('window.heroEffectsTest.visualPixels("lightning")')
    assert report['shacklesPixels']['pixels'] > 30
    assert ev('window.heroEffectsTest.inspectLoops().loops.length') == 1
    browser('screenshot', out / 'original-shackles.png')
    ev('window.heroEffectsTest.moveHero(0,50)')
    assert ev('window.heroEffectsTest.inspectLoops().loops.length') == 0
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.nearbyEnemy(600)')
    ev('window.heroEffectsTest.castPoint(3,200,0)')
    report['wardsAtBirth'] = ev('window.heroEffectsTest.inspectSummons()')
    assert len(report['wardsAtBirth']) == 10
    assert any('birth' in value['sequence'].lower() for value in report['wardsAtBirth'])
    report['wardPixels'] = ev('window.heroEffectsTest.visualPixels("summoned")')
    assert report['wardPixels']['pixels'] > 30
    browser('screenshot', out / 'original-ward-birth.png')
    ev('window.heroEffectsTest.advance(8)')
    report['flights'] = ev('window.heroEffectsTest.inspect().effects.flights')
    assert any(value['path'].endswith('serpentwardmissile\\serpentwardmissile.mdx') for value in report['flights'])
    browser('screenshot', out / 'original-ward-projectiles.png')
    ward_id = report['wardsAtBirth'][0]['unit']['id']
    ev('window.heroEffectsTest.killSummon(' + str(ward_id) + ')')
    report['corpse'] = ev('window.heroEffectsTest.inspect().effects.attachments.filter(value=>value.phase==="corpse")')
    assert any(value['source'] == ward_id and 'death' in value['sequence'].lower() for value in report['corpse'])
    ev('window.heroEffectsTest.advance(20)')
    assert not any(value['unit']['id'] == ward_id for value in ev('window.heroEffectsTest.inspectSummons()'))
    checksum = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.restore()')
    assert ev('window.heroEffectsTest.inspect().checksum') == checksum
    assert any(value['source'] == ward_id for value in ev('window.heroEffectsTest.inspect().effects.attachments.filter(value=>value.phase==="corpse")'))
    browser('screenshot', out / 'original-ward-death-recovered.png')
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
