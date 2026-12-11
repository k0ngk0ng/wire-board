import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/leshrac/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-leshrac-effects'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def pixels(art, elapsed=0):
    path = art['model']
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(value=>value.path===' + json.dumps(path) + '&&value.painted&&value.elapsedMs>=' + str(elapsed) + ')')
    result = ev('window.heroEffectsTest.visualPixels(' + json.dumps(path) + ')')
    assert result['pixels'] > 10, result
    return result


data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
report = {'passed': False, 'scope': 'Actual original Leshrac casts/art, independent native Nova buttons and original terrain displacement on PC/touch; native waveform remains pending', 'nativeRuntimeObserved': False, 'buttons': []}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=leshrac')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    baseline = ev('performance.getEntriesByType("resource").length')
    for slot in range(4):
        button = ev('window.heroEffectsTest.inspectAbilityCommand(' + str(slot) + ')')
        assert button['originalPixelsMatch'] and button['grid'] == '3 / ' + str(slot + 1), button
        assert not button['disabled'], button
        report['buttons'].append(button)
    browser('click', 'main canvas')
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.castSkill(1)')
    ev('window.heroEffectsTest.advance(6)')
    report['edictCasterPixels'] = pixels(data['abilities']['A20T']['castEffect'], 150)
    report['edictImpactPixels'] = pixels(data['abilities']['A20T']['effect'], 150)
    browser('screenshot', out / 'original-diabolic-edict.png')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.castSkill(2)')
    ev('window.heroEffectsTest.advance(6)')
    report['lightningTargetPixels'] = pixels(data['abilities']['A06V']['impactEffect'], 150)
    assert ev('window.heroEffectsTest.inspect().target.hp') < 2000000
    browser('screenshot', out / 'original-lightning-storm-target.png')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.inspectAbilityCommand(3)')
    browser('click', '[data-command="cast-3"]')
    active = ev('window.heroEffectsTest.inspectAbilityCommand(3)')
    assert active['active'] and active['originalPixelsMatch'] and not active['disabled'], active
    report['novaPixels'] = pixels(data['abilities']['A21F']['effect'], 150)
    ev('window.heroEffectsTest.setHeroMana(0)')
    off_start = ev('window.heroEffectsTest.inspect()')
    browser('click', '[data-command="cast-3"]')
    assert not ev('window.heroEffectsTest.inspect().hero.skillState.leshrac.nova.active')
    off_end = ev('window.heroEffectsTest.inspect()')
    regen_ticks = (off_end['frame'] - off_end['started']) // 20 - (off_start['frame'] - off_start['started']) // 20
    assert off_end['hero']['mana'] == regen_ticks * off_end['heroStats']['manaRegen']
    browser('screenshot', out / 'original-nova-zero-mana-off.png')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.nearbyEnemy(300)')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    terrain = ev('window.heroEffectsTest.terrainState()')
    ev('window.heroEffectsTest.castPoint(0,300,0)')
    assert ev('window.heroEffectsTest.inspect().target.hp') == 2000000
    ev('window.heroEffectsTest.advance(3)')
    ev('window.heroEffectsTest.freezeTerrainRipples()')
    ripple = ev('window.heroEffectsTest.inspect().effects.terrainRipples')
    assert len(ripple['active']) == 1 and ripple['changedVertices'] > 0 and ripple['maximumDisplacementMilli'] > 0, ripple
    deformed = ev('window.heroEffectsTest.terrainState()')
    assert deformed['geometry'] != terrain['geometry']
    for key in ['surface', 'uv', 'vision', 'walkable']:
        assert deformed[key] == terrain[key], (key, deformed, terrain)
    report['terrainPixels'] = ev('window.heroEffectsTest.visualPixels("terrain-ripple")')
    assert report['terrainPixels']['pixels'] > 10, report['terrainPixels']
    assert ev('window.heroEffectsTest.terrainState().geometry') == deformed['geometry']
    report['ripple'] = ripple
    saved = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.restore()')
    ev('window.heroEffectsTest.freezeTerrainRipples()')
    assert ev('window.heroEffectsTest.inspect().checksum') == saved
    assert ev('window.heroEffectsTest.terrainState().geometry') == deformed['geometry']
    browser('screenshot', out / 'original-split-earth-ground-ripple.png')
    ev('window.heroEffectsTest.advance(3)')
    assert ev('window.heroEffectsTest.terrainState().geometry') == terrain['geometry']
    assert not ev('window.heroEffectsTest.inspect().effects.terrainRipples.active')
    ev('window.heroEffectsTest.advance(1)')
    assert ev('window.heroEffectsTest.inspect().target.hp') < 2000000
    assert ev('window.heroEffectsTest.inspect().target.stunBuff') == 'BPSE'
    report['splitEarthPixels'] = pixels(data['abilities']['A06W']['effect'], 350)
    browser('screenshot', out / 'original-split-earth-delayed-stun.png')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.nearbyEnemy(200)')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.inspectAbilityCommand(3)')
    browser('set', 'viewport', 844, 390)
    point = ev('(()=>{const b=document.querySelector("[data-command=cast-3]").getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()')
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), str(round(point[0])), str(round(point[1]))], cwd=root, env=env, check=True, capture_output=True)
    assert ev('window.heroEffectsTest.inspect().hero.skillState.leshrac.nova.active')
    browser('screenshot', out / 'original-leshrac-touch-nova.png')
    report['gameplayResourceRequests'] = ev('performance.getEntriesByType("resource").length') - baseline
    assert report['gameplayResourceRequests'] == 0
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
