import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/windrunner/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', out / 'cache']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), XDG_CACHE_HOME=str(out / 'cache'), AGENT_BROWSER_SOCKET_DIR=str(out.parent), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = None
host = None
report = {'passed': False, 'scope': 'Actual independent Three.js original-map Windrunner spell rendering and real PC/touch HUD dispatch; authenticated original WC3 native runtime remains unobserved', 'nativeRuntimeObserved': False, 'releaseReady': False, 'cases': [], 'buttons': [], 'stage': 'source-assets'}


def browser(*args, source=None):
    if session is None:
        raise RuntimeError('Windrunner browser session is not initialized')
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], input=source, cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', '--stdin', '--json', source=source))['data']['result']


def state():
    return ev('window.heroEffectsTest.inspect()')


def code_receipt():
    game = root / 'games/dota'
    paths = [*sorted((game / 'web').glob('*.mjs')), *sorted((game / 'shared').glob('*.mjs')), game / 'shared/hero-kits/registry.mjs', game / 'shared/hero-kits/windrunner.mjs', game / 'build/windrunner_data.py', game / 'tests/hero_effects_scene.mjs', game / 'tests/hero_effects_host.mjs', Path(__file__).resolve()]
    return {str(path.relative_to(root)): hashlib.sha256(path.read_bytes()).hexdigest() for path in paths}


def reset(skills=None):
    ev('window.heroEffectsTest.resumeVisuals()')
    ev('window.heroEffectsTest.reset()')
    if skills is not None:
        ev('window.heroEffectsTest.configureSkills(' + json.dumps(skills) + ')')


def pixels(path, minimum=10):
    ev('window.heroEffectsTest.resumeVisuals()')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(value=>value.path===' + json.dumps(path) + '&&value.painted&&value.elapsedMs>=150)')
    measured = ev('window.heroEffectsTest.visualPixels(' + json.dumps(path) + ')')
    assert measured['pixels'] > minimum, measured
    return measured


def lightning_pixels():
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.lightnings.some(value=>value.type==="MFPB"&&value.finite&&value.painted)')
    measured = ev('window.heroEffectsTest.visualPixels("lightning")')
    assert measured['pixels'] > 10, measured
    return measured


def flight_pixels(path):
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.flights.some(value=>value.path===' + json.dumps(path) + '&&value.painted)')
    measured = ev('window.heroEffectsTest.visualPixels(' + json.dumps(path) + ')')
    assert measured['pixels'] > 10, measured
    return measured


def checkpoint():
    saved = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.advance(2)')
    ev('window.heroEffectsTest.restore()')
    assert state()['checksum'] == saved
    return saved


def touch(slot, viewport):
    browser('set', 'viewport', *viewport)
    browser('wait', '--fn', '(()=>{const canvas=document.querySelector(".dota-world");return canvas.width*canvas.clientHeight===canvas.height*canvas.clientWidth})()', '--timeout', 5000)
    geometry = ev('(()=>{const canvas=document.querySelector(".dota-world");return {width:canvas.width,height:canvas.height,clientWidth:canvas.clientWidth,clientHeight:canvas.clientHeight}})()')
    assert geometry['width'] * geometry['clientHeight'] == geometry['height'] * geometry['clientWidth'], geometry
    button = ev('window.heroEffectsTest.inspectAbilityCommand(' + str(slot) + ')')
    assert button['originalPixelsMatch'] and not button['disabled'], button
    point = ev('(()=>{const button=document.querySelector("[data-command=cast-' + str(slot) + ']");const box=button.getBoundingClientRect();return [Math.round(box.x+box.width/2),Math.round(box.y+box.height/2)]})()')
    run = subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), *map(str, point)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return {'viewport': list(viewport), 'point': point, 'button': button, 'geometry': geometry}


try:
    combat_path = root / '.local/dota/assets/combat.json'
    manifest_path = root / '.local/dota/assets/manifest.json'
    data = json.loads(combat_path.read_bytes())
    manifest = json.loads(manifest_path.read_bytes())
    report['assetHeroCount'] = len(data['heroes'])
    assert 'windrunner' in data['heroes'], 'Main authenticated assets do not contain Windrunner; wait for the root31 preparation'
    skills = data['abilities']
    models = {'shackle': skills['A12J']['projectile']['definition']['model'], 'power': skills['A12K']['projectile']['definition']['model'], 'tornado': skills['A14I']['effect']['model'], 'stun': skills['A12J']['stunBuff']['model'], 'attack': data['heroes']['windrunner']['projectile']}
    required = [data['heroes']['windrunner']['model'], skills['A12J']['lightning']['texture'], *models.values(), *[skills[ident]['icon'] for ident in data['heroes']['windrunner']['abilities']]]
    missing = [path for path in required if path not in manifest['assets']]
    assert not missing, {'missingOriginalResources': missing}
    report['source'] = {'combatSha256': hashlib.sha256(combat_path.read_bytes()).hexdigest(), 'manifestSha256': hashlib.sha256(manifest_path.read_bytes()).hexdigest(), 'models': models, 'requiredResources': required}
    report['codeBefore'] = code_receipt()
    identity = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', ''], cwd=root, env=env, capture_output=True, text=True)
    if identity.returncode:
        raise RuntimeError(identity.stderr or identity.stdout)
    session = identity.stdout.strip()
    report['session'] = session
    report['stage'] = 'browser-initialization'
    host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=windrunner&players=10')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    report['initialSnapshot'] = browser('snapshot', '-i')
    available = ev('["inspectEvents","inspectOperations","enemyAttackUntil"].filter(key=>typeof window.heroEffectsTest[key]!=="function")')
    assert not available, {'missingRootFixtureGetters': available}
    for slot in range(4):
        button = ev('window.heroEffectsTest.inspectAbilityCommand(' + str(slot) + ')')
        assert button['originalPixelsMatch'] and button['grid'] == '3 / ' + str(slot + 1) and not button['disabled'], button
        report['buttons'].append(button)
    browser('click', 'main canvas')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().audioState==="running"')
    report['initialResourceEntries'] = ev('performance.getEntriesByType("resource").length')
    ev('performance.setResourceTimingBufferSize(10000);performance.clearResourceTimings();0')
    report['stage'] = 'shackle-unit-link'
    reset([1, 0, 0, 0])
    ev('window.heroEffectsTest.nearbyEnemy(200,0)')
    ev('window.heroEffectsTest.nearbyActor(2,500,0)')
    ev('window.heroEffectsTest.inspectAbilityCommand(0)')
    browser('click', '[data-command="cast-0"]')
    ev('window.heroEffectsTest.advance(2)')
    report['shackleArrowPixels'] = pixels(models['shackle'])
    browser('screenshot', out / 'pc-original-cold-arrow.png')
    ev('window.heroEffectsTest.advance(2)')
    dual = state()
    secondary = ev('window.heroEffectsTest.inspectActor(2)')
    assert dual['target']['stunUntil'] > dual['frame'] and secondary['stunUntil'] == dual['target']['stunUntil'], dual
    report['unitLinkPixels'] = lightning_pixels()
    report['unitLink'] = dual['hero']['skillState']['windrunner']['links']
    report['stunPixels'] = pixels(models['stun'])
    report['unitLinkCheckpoint'] = checkpoint()
    browser('screenshot', out / 'pc-original-unit-shackle.png')
    report['cases'].append('actual-PC-original-command-coldarrow-two-organic-stuns-MFPB-pixels-and-checkpoint')
    report['stage'] = 'shackle-tree-link'
    reset([1, 0, 0, 0])
    ev('window.heroEffectsTest.hideEnemies()')
    tree = ev('window.heroEffectsTest.setupTree("line")')
    ev('[2,3,4,5].forEach(actor=>window.heroEffectsTest.nearbyActor(actor,2000,2000))')
    hero = state()['hero']
    offset = [(tree['x'] - hero['x']) // 512, (tree['y'] - hero['y']) // 512]
    ev('window.heroEffectsTest.nearbyEnemy(' + ','.join(map(str, offset)) + ')')
    report['treeTargeting'] = ev('window.heroEffectsTest.inspectTargeting(0)')
    assert report['treeTargeting']['canCast'], report['treeTargeting']
    ev('window.heroEffectsTest.castSkill(0)')
    ev('window.heroEffectsTest.advance(4)')
    bound = state()
    assert any(link['tree'] == tree['id'] for link in bound['hero']['skillState']['windrunner']['links']), bound
    report['treeLinkPixels'] = lightning_pixels()
    report['boundTree'] = ev('window.heroEffectsTest.inspectTree()')
    assert report['boundTree']['staticVisible']
    browser('screenshot', out / 'pc-original-tree-shackle.png')
    report['cases'].append('original-live-map-tree-binding-preserves-tree-and-paints-static-MFPB-link')
    report['stage'] = 'powershot-channel-flight'
    reset([0, 1, 0, 0])
    ev('window.heroEffectsTest.nearbyEnemy(600,0)')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.inspectAbilityCommand(1)')
    browser('click', '[data-command="cast-1"]')
    assert state()['hero']['skillState']['channel']['slot'] == 1
    ev('window.heroEffectsTest.advance(10)')
    report['chargeCheckpoint'] = checkpoint()
    ev('window.heroEffectsTest.advance(10)')
    ev('window.heroEffectsTest.pauseCombat()')
    ev('window.heroEffectsTest.advance(2)')
    power = state()
    assert any(entry['chargeUs'] == 1000000 and entry['active'] for entry in power['hero']['skillState']['windrunner']['powers']), power
    report['powerArrowPixels'] = pixels(models['power'])
    report['powerFlightCheckpoint'] = checkpoint()
    browser('screenshot', out / 'pc-original-full-power-shot.png')
    report['cases'].append('actual-PC-point-command-one-second-channel-original-ballista65height-and-channel-flight-restore')
    report['stage'] = 'powershot-original-tree-destruction'
    reset([0, 1, 0, 0])
    ev('window.heroEffectsTest.hideEnemies()')
    tree = ev('window.heroEffectsTest.setupTree()')
    ev('[2,3,4,5].forEach(actor=>window.heroEffectsTest.nearbyActor(actor,2000,2000))')
    hero = state()['hero']
    direction = [round((tree['x'] - hero['x']) * 4 / 256), round((tree['y'] - hero['y']) * 4 / 256)]
    ev('window.heroEffectsTest.nearbyEnemy(600,600)')
    ev('window.heroEffectsTest.castPoint(1,' + ','.join(map(str, direction)) + ')')
    ev('window.heroEffectsTest.advance(20)')
    ev('window.heroEffectsTest.pauseCombat()')
    ev('window.heroEffectsTest.advance(3)')
    cut = ev('window.heroEffectsTest.inspectTree()')
    assert not cut['staticVisible'] and cut['sequence'].lower().startswith('death') and any(entry['id'] == tree['id'] for entry in cut['destroyed']), cut
    report['cutTreePixels'] = ev('window.heroEffectsTest.visualPixels("tree")')
    assert report['cutTreePixels']['pixels'] > 10, report['cutTreePixels']
    report['cutTree'] = cut
    report['cutTreeCheckpoint'] = checkpoint()
    assert not ev('window.heroEffectsTest.inspectTree().staticVisible')
    browser('screenshot', out / 'pc-original-powershot-felled-tree.png')
    report['cases'].append('powershot-real-RJI-tree-death-original-MDX-pixels-and-restored-map-pathing-state')
    report['stage'] = 'windrunner-original-body-and-evasion'
    reset([0, 0, 4, 0])
    ev('window.heroEffectsTest.nearbyEnemy(300,0)')
    before = ev('window.heroEffectsTest.inspectPresentation()')
    base_speed = state()['heroStats']['speed']
    ev('window.heroEffectsTest.inspectAbilityCommand(2)')
    browser('click', '[data-command="cast-2"]')
    wind = ev('window.heroEffectsTest.inspectPresentation()')
    assert wind['heroOpacityByte'] == before['heroOpacityByte'] == 255, wind
    assert wind['materialOpacityThousandths'] == before['materialOpacityThousandths'], wind
    assert state()['heroStats']['speed'] == min(522, (base_speed * 15000 + 5000) // 10000)
    ev('window.heroEffectsTest.enemyAttackUntil("miss",80)')
    missed = ev('window.heroEffectsTest.inspectEvents(0).filter(event=>event.kind==="miss"&&event.reason==="evasion")')
    assert any(event['target'] == state()['hero']['id'] for event in missed), missed
    report['windrunPixels'] = pixels(models['tornado'])
    report['windrunOpacity'] = {'before': before['heroOpacityByte'], 'during': wind['heroOpacityByte'], 'materialBefore': before['materialOpacityThousandths'], 'materialDuring': wind['materialOpacityThousandths'], 'source': 'BK4/BY4 grant native spellbooks and Tornado; neither changes body opacity or invisibility'}
    report['windrunMisses'] = missed
    report['windrunCheckpoint'] = checkpoint()
    browser('screenshot', out / 'pc-original-windrunner-evade.png')
    report['cases'].append('actual-PC-Windrunner50percent-speed-original-unchanged-body-opacity-Tornado-and-real-physical-evasion')
    report['stage'] = 'focus-fire-original-attacks'
    reset([0, 0, 0, 1])
    ev('window.heroEffectsTest.nearbyEnemy(300,0)')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.setEnemyCurrentHealth(1000000)')
    ordinary_interval = state()['heroStats']['interval']
    ev('window.heroEffectsTest.inspectAbilityCommand(3)')
    browser('click', '[data-command="cast-3"]')
    ev('window.heroEffectsTest.advance(5)')
    report['focusOrdinaryFlights'] = ev('window.heroEffectsTest.inspectOrdinaryFlights()')
    assert report['focusOrdinaryFlights']
    report['focusArrowPixels'] = flight_pixels(models['attack'])
    browser('screenshot', out / 'pc-original-focus-fire-arrows.png')
    ev('window.heroEffectsTest.attackUntil("windrunnerFocusRefund")')
    focus = state()
    assert focus['heroStats']['interval'] < ordinary_interval and focus['hero']['skillState']['windrunner']['focus'][0]['refundBasisPoints'] == 5000
    report['focusPixels'] = pixels(models['tornado'])
    report['focusRefunds'] = ev('window.heroEffectsTest.inspectEvents(0).filter(event=>event.kind==="windrunnerFocusRefund")')
    assert report['focusRefunds'] and any(event['refundedHundredths'] > 0 for event in report['focusRefunds'])
    report['focusCheckpoint'] = checkpoint()
    browser('screenshot', out / 'pc-original-focus-fire.png')
    report['cases'].append('actual-PC-Focus-Fire-native-ArrowMissile-attack-speed-and-original-hand-Tornado-with-source-life-refund')
    report['stage'] = 'touch-landscape-shackleshot'
    reset([1, 0, 0, 0])
    ev('window.heroEffectsTest.nearbyEnemy(200,0)')
    ev('window.heroEffectsTest.nearbyActor(2,500,0)')
    report['touchShackle'] = touch(0, [844, 390])
    ev('window.heroEffectsTest.advance(4)')
    assert state()['target']['stunUntil'] > state()['frame']
    report['touchShacklePixels'] = lightning_pixels()
    browser('screenshot', out / 'touch-landscape-original-shackleshot.png')
    report['stage'] = 'touch-landscape-powershot'
    reset([0, 1, 0, 0])
    ev('window.heroEffectsTest.nearbyEnemy(500,0)')
    report['touchPower'] = touch(1, [844, 390])
    assert state()['hero']['skillState']['channel']['slot'] == 1
    ev('window.heroEffectsTest.advance(20)')
    ev('window.heroEffectsTest.pauseCombat()')
    ev('window.heroEffectsTest.advance(2)')
    report['touchPowerPixels'] = pixels(models['power'])
    browser('screenshot', out / 'touch-landscape-original-powershot.png')
    report['stage'] = 'touch-portrait-windrunner'
    reset([0, 0, 1, 0])
    report['touchWindrun'] = touch(2, [390, 844])
    assert state()['hero']['skillState']['windrunner']['winds']
    report['touchWindrunPixels'] = pixels(models['tornado'])
    browser('screenshot', out / 'touch-portrait-original-windrunner.png')
    report['stage'] = 'touch-tablet-upgraded-focus'
    reset([0, 0, 0, 3])
    ev('window.heroEffectsTest.nearbyEnemy(300,0)')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.equipScepter()')
    report['touchFocus'] = touch(3, [1024, 768])
    ev('window.heroEffectsTest.advance(3)')
    upgraded = state()['hero']['skillState']['windrunner']['focus'][0]
    assert upgraded['scepter'] and upgraded['refundBasisPoints'] == 0
    report['touchFocusPixels'] = pixels(models['tornado'])
    browser('screenshot', out / 'touch-tablet-original-scepter-focus.png')
    report['cases'].append('real-CDP-touch-all-four-original-skills-landscape-unit-and-point-portrait-Windrunner-tablet-Scepter-Focus')
    report['stage'] = 'resource-and-error-verification'
    report['gameplayResources'] = ev('performance.getEntriesByType("resource").map(entry=>({name:entry.name,type:entry.initiatorType,transferSize:entry.transferSize,encodedBodySize:entry.encodedBodySize}))')
    report['gameplayResourceRequests'] = len(report['gameplayResources'])
    report['gameplayTransferBytes'] = sum(entry['transferSize'] for entry in report['gameplayResources'])
    assert report['gameplayResourceRequests'] == 0 and report['gameplayTransferBytes'] == 0, report['gameplayResources']
    report['operations'] = ev('window.heroEffectsTest.inspectOperations()')
    report['maxOperationBytes'] = max(operation['bytes'] for operation in report['operations'])
    assert report['maxOperationBytes'] <= 20
    report['errors'] = state()['errors']
    assert not report['errors'], report['errors']
    report['codeAfter'] = code_receipt()
    report['changedSourcesDuringRun'] = sorted(path for path in set(report['codeBefore']) | set(report['codeAfter']) if report['codeBefore'].get(path) != report['codeAfter'].get(path))
    assert not report['changedSourcesDuringRun'], report['changedSourcesDuringRun']
    report['passed'] = True
    report['stage'] = 'complete'
except Exception as error:
    report['failure'] = str(error)
    raise
finally:
    if host is not None:
        if not report['passed']:
            try:
                report['last'] = state()
                report['console'] = browser('console')
                browser('screenshot', out / 'failure.png')
            except (RuntimeError, ValueError, KeyError):
                pass
        subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
        if host.poll() is None:
            host.terminate()
            host.wait(timeout=10)
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'stage': report['stage'], 'cases': report['cases']}))
