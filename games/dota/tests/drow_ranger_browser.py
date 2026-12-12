import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/drow-ranger/browser'
for folder in [out, out / 'profile', out / 'tmp', out / 'config', out / 'socket']:
    folder.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR='socket', AGENT_BROWSER_NO_VERSION_CHECK='1')
session = None
host = None
opened = False


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=out, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def wait(source):
    browser('wait', '--fn', source, '--timeout', 20000)


def view():
    return ev('(()=>{const s=window.heroEffectsTest.inspect();return {frame:s.frame,started:s.started,hero:s.hero,target:s.target,ranged:s.ranged,heroStats:s.heroStats,effects:s.effects,checksum:s.checksum,errors:s.errors}})()')


def reset(skills):
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.configureSkills(' + json.dumps(skills) + ')')
    ev('window.heroEffectsTest.nearbyEnemy(600)')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    return view()


def command(slot):
    return ev('window.heroEffectsTest.inspectAbilityCommand(' + str(slot) + ')')


def stats(ident):
    return ev('window.heroEffectsTest.inspectUnitStats(' + str(ident) + ')')


def operations():
    return ev('window.heroEffectsTest.inspectOperations()')


def pixels(model, minimum=10, capture=None):
    wait('(()=>{const s=window.heroEffectsTest.inspect().effects;return [...s.flights,...s.attachments,...s.statuses,...s.skillEffects,...s.bursts].some(v=>v.path===' + json.dumps(model) + '&&v.painted)})()')
    if capture:
        value = ev('(()=>{const result=window.heroEffectsTest.visualPixels(' + json.dumps(model) + ');return {result,image:document.querySelector("main canvas").toDataURL("image/png")}})()')
        image = base64.b64decode(value['image'].split(',', 1)[1])
        (out / capture).write_bytes(image)
        result = value['result']
    else:
        result = ev('window.heroEffectsTest.visualPixels(' + json.dumps(model) + ')')
    assert result['pixels'] > minimum, result
    return result


def position(slot):
    return ev('(()=>{const b=document.querySelector("[data-command=cast-' + str(slot) + ']"),r=b.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),width:Math.round(r.width),height:Math.round(r.height),viewport:[innerWidth,innerHeight]}})()')


def click(point, button='left'):
    browser('mouse', 'move', point['x'], point['y'])
    browser('mouse', 'down', button)
    browser('mouse', 'up', button)


def gesture(point, duration=650, finish='touchEnd', move=None):
    values = [{'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchStart', 'touchPoints': [{'x': point['x'], 'y': point['y'], 'id': 1}]}}]
    if move:
        values.append({'delayMs': 100, 'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchMove', 'touchPoints': [{'x': point['x'] + move[0], 'y': point['y'] + move[1], 'id': 1}]}})
    values.append({'delayMs': duration, 'method': 'Input.dispatchTouchEvent', 'params': {'type': finish, 'touchPoints': []}})
    subprocess.run(['node', 'games/dota/tests/autocast_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), json.dumps(values)], cwd=root, env=env, check=True, capture_output=True)


def last_operation(previous, kind):
    values = operations()[previous:]
    assert len(values) == 1 and values[0]['type'] == kind, values
    return values[0]


def autocast_frame():
    result = ev('window.heroEffectsTest.inspectAutocastCommand(0)')
    assert result['model'] == r'ui\feedback\autocast\ui-modalbuttonon.mdx', result
    assert result['painted'] and result['pixels'] > 0, result
    return result


def cleared_autocast_frame():
    expression = '(()=>{const canvas=document.querySelector(".dota-autocast-overlay"),body=canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data;let pixels=0;for(let index=3;index<body.length;index+=4)if(body[index]>0)pixels++;return {hidden:canvas.hidden,pixels}})()'
    wait('(()=>{const state=' + expression + ';return state.hidden&&state.pixels===0})()')
    return ev(expression)


report = {'passed': False, 'scope': 'Original-map Three.js Drow Ranger GPU pixels, real desktop/contextmenu and CDP touch autocast commands, native HUD and checkpoint restoration', 'clockProfile': 'Explicit50ms logical fixture frames with natural browser MDX rendering; not WarcraftIII runtime', 'nativeRuntimeObserved': False, 'cases': [], 'buttons': [], 'touch': []}
try:
    combat_bytes = (root / '.local/dota/assets/combat.json').read_bytes()
    data = json.loads(combat_bytes)
    manifest = json.loads((root / '.local/dota/assets/manifest.json').read_bytes())
    report['mainAssetHeroCount'] = len(data['heroes'])
    report['combatSha256'] = hashlib.sha256(combat_bytes).hexdigest()
    assert 'drowRanger' in data['heroes'], 'Main original assets must include registered Drow Ranger before browser acceptance'
    frost = data['abilities']['A026']
    gust = data['abilities']['A2WF']
    aura = data['abilities']['A2O2']
    required = [data['heroes']['drowRanger']['model'], frost['projectile']['model'], gust['projectile']['model'], gust['silence']['buff']['model'], aura['buff']['model'], r'ui\feedback\autocast\ui-modalbuttonon.mdx']
    assert all(value in manifest['assets'] for value in required), [value for value in required if value not in manifest['assets']]
    report['requiredOriginalModels'] = {value: manifest['assets'][value]['sha256'] for value in required}
    session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dota-drow'], cwd=out, env=env, check=True, capture_output=True, text=True).stdout.strip()
    host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=drowRanger')
    opened = True
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    (out / 'initial-snapshot.txt').write_text(browser('snapshot', '-i') + '\n')
    required_getters = ['learnSkill', 'inspectUnitStats', 'inspectOperations', 'inspectAutocastCommand']
    assert ev('(' + json.dumps(required_getters) + ').every(key=>typeof window.heroEffectsTest[key]==="function")'), required_getters
    baseline = ev('performance.getEntriesByType("resource").length')
    ev('window.drowNativeEvents=[];for(const name of ["pointerdown","pointerup","pointercancel","contextmenu","click"])document.addEventListener(name,event=>window.drowNativeEvents.push({type:name,trusted:event.isTrusted,pointerType:event.pointerType??null,prevented:event.defaultPrevented,command:event.target.closest?.("[data-command]")?.dataset.command??null}))')
    for slot in range(4):
        item = command(slot)
        assert item['originalPixelsMatch'] and item['grid'] == '3 / ' + str(slot + 1), item
        assert item['disabled'] == (slot == 3), item
        report['buttons'].append(item)
    browser('click', 'main canvas')
    wait('window.heroEffectsTest.inspect().platformAudio.unlocked===true')
    report['platformAudio'] = ev('window.heroEffectsTest.inspect().platformAudio')
    assert report['platformAudio']['prepared'] > 0 and not report['platformAudio']['errors']
    report['heroPixels'] = ev('window.heroEffectsTest.visualPixels("hero")')
    assert report['heroPixels']['pixels'] > 30, report['heroPixels']
    before = reset([1, 0, 0, 0])
    target_base = stats(before['target']['id'])
    ev('window.heroEffectsTest.castSkill(0)')
    ev('window.heroEffectsTest.pauseCombat()')
    flight = ev('window.heroEffectsTest.inspectOrdinaryFlights()')
    assert len(flight) == 1 and flight[0]['projectile']['model'] == frost['projectile']['model'], flight
    assert flight[0]['projectile']['speed'] == 1500 and flight[0]['projectile']['arcBasisPoints'] == 1500, flight
    assert view()['target']['hp'] == before['target']['hp']
    ev('window.heroEffectsTest.advance(2)')
    report['frostFlightPixels'] = pixels(frost['projectile']['model'])
    saved = ev('window.heroEffectsTest.save()')
    browser('screenshot', out / 'original-frost-arrow-flight.png')
    ev('window.heroEffectsTest.advance(2)')
    ev('window.heroEffectsTest.restore()')
    assert view()['checksum'] == saved
    report['restoredFrostPixels'] = pixels(frost['projectile']['model'])
    ev('window.heroEffectsTest.advance(10)')
    after = view()
    assert after['target']['hp'] < before['target']['hp']
    assert any(value['buff'] == 'BHca' and value['moveBasisPoints'] == 1500 and value['attackBasisPoints'] == 0 for value in after['target']['skillState']['slows'])
    assert stats(after['target']['id'])['speed'] == max(100, target_base['speed'] * 8500 // 10000)
    report['frostImpact'] = {'frame': after['frame'], 'targetHp': after['target']['hp'], 'slows': after['target']['skillState']['slows'], 'speed': stats(after['target']['id'])['speed'], 'restoredChecksum': saved}
    browser('screenshot', out / 'original-frost-arrow-impact-slow.png')
    report['cases'].append('original1500cold-arrow-real-physical-flight-gpu-pixels-impact-only-movement-slow-and-checkpoint')
    reset([0, 1, 0, 0])
    ev('window.heroEffectsTest.nearbyEnemy(300)')
    ev('window.heroEffectsTest.castPoint(1,900,0)')
    ev('window.heroEffectsTest.pauseCombat()')
    first = view()
    ev('window.heroEffectsTest.advance(1)')
    moving = view()
    assert moving['hero']['skillState']['drowRanger']['waves'][0]['x'] > first['hero']['skillState']['drowRanger']['waves'][0]['x']
    assert moving['target']['hp'] == 2000000 and moving['target']['stunUntil'] <= moving['frame']
    assert any(value['buff'] == 'B07V' for value in moving['target']['skillState']['silences'])
    report['gustPixels'] = pixels(gust['projectile']['model'], capture='original-gust-gpu-frame.png')
    report['silencePixels'] = pixels(gust['silence']['buff']['model'])
    browser('screenshot', out / 'original-gust-wave-and-silence.png')
    saved = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.advance(2)')
    ev('window.heroEffectsTest.restore()')
    assert view()['checksum'] == saved
    report['restoredGustPixels'] = pixels(gust['projectile']['model'], capture='original-restored-gust-gpu-frame.png')
    restored = view()
    restored_wave = restored['hero']['skillState']['drowRanger']['waves'][0]
    restored_visual = next(value for value in restored['effects']['attachments'] if value['path'] == gust['projectile']['model'])
    assert [round(value * 256) for value in restored_visual['world'][:2]] == [restored_wave['proxy']['x'], restored_wave['proxy']['y']]
    recovery = restored['effects']['particles']
    assert recovery['recoveredInstances'] > 0 and 0 < recovery['recoverySamples'] <= recovery['historyBudgetSamples'], recovery
    report['gustHistoryRecovery'] = recovery
    ev('window.heroEffectsTest.advance(30)')
    pushed = view()
    assert pushed['target']['x'] > moving['target']['x']
    assert not pushed['hero']['skillState']['drowRanger']['waves'] and not pushed['hero']['skillState']['drowRanger']['pushes']
    assert pushed['target']['hp'] == 2000000
    assert pushed['effects']['particles']['recoverySamples'] == recovery['recoverySamples']
    wait('(()=>{const state=window.heroEffectsTest.inspect().effects.particles;return state.ribbonPoints===0&&state.retiringInstances===0})()')
    report['gustAfterNativeLifetime'] = view()['effects']['particles']
    report['gustPush'] = {'from': [moving['target']['x'], moving['target']['y']], 'to': [pushed['target']['x'], pushed['target']['y']], 'silences': pushed['target']['skillState']['silences'], 'restoredChecksum': saved}
    browser('screenshot', out / 'original-gust-pushed-silenced-target.png')
    ev('window.heroEffectsTest.advance(80)')
    assert not view()['target']['skillState']['silences']
    report['cases'].append('original-moving-n0ni-gust-pixels-no-damage-independent-push-overhead-silence-and-restoration')
    reset([0, 0, 1, 0])
    ev('window.heroEffectsTest.learnAura()')
    ev('window.heroEffectsTest.advance(2)')
    passive = view()
    ranged_base = stats(passive['ranged']['id'])['min']
    command(2)
    browser('click', '[data-command="cast-2"]')
    ev('window.heroEffectsTest.pauseCombat()')
    active = view()
    assert active['hero']['skillState']['drowRanger']['aura']['active']
    assert stats(active['ranged']['id'])['min'] == ranged_base + active['hero']['skillState']['drowRanger']['aura']['damage']
    assert any(value['path'] == aura['buff']['model'] and value['target'] == active['ranged']['id'] for value in active['effects']['attachments'])
    report['trueshotPixels'] = pixels(aura['buff']['model'])
    report['activeTrueshot'] = {'heroStats': active['heroStats'], 'rangedMinBefore': ranged_base, 'rangedMinActive': stats(active['ranged']['id'])['min'], 'state': active['hero']['skillState']['drowRanger']['aura']}
    assert command(2)['originalPixelsMatch']
    browser('screenshot', out / 'original-trueshot-active-ranged-creep.png')
    ev('window.heroEffectsTest.advance(603)')
    assert not view()['hero']['skillState']['drowRanger']['aura']['active']
    assert stats(active['ranged']['id'])['min'] == ranged_base
    report['cases'].append('real-original-trueshot-button-active-ranged-native-creep-damage-aura-pixels-and30second-removal')
    reset([0, 0, 0, 1])
    ev('window.heroEffectsTest.nearbyEnemy(426)')
    ev('window.heroEffectsTest.learnSkill(3)')
    ev('window.heroEffectsTest.advance(2)')
    far = view()
    command(3)
    assert far['heroStats']['AGI'] == ev('Array.from(document.querySelector("[data-unit-field=agi]").innerText.matchAll(/[+-]?[0-9]+/g), x=>Number(x[0])).reduce((a,b)=>a+b)')
    browser('screenshot', out / 'original-marksmanship-agility-active.png')
    ev('window.heroEffectsTest.nearbyEnemy(425)')
    ev('window.heroEffectsTest.advance(2)')
    near = view()
    assert far['heroStats']['AGI'] - near['heroStats']['AGI'] == 40
    assert far['heroStats']['min'] - near['heroStats']['min'] == 40
    assert far['heroStats']['armor100'] - near['heroStats']['armor100'] == 40 * data['heroes']['drowRanger']['armorPerAgilityHundredths']
    assert far['heroStats']['interval'] < near['heroStats']['interval']
    command(3)
    assert near['heroStats']['AGI'] == ev('Array.from(document.querySelector("[data-unit-field=agi]").innerText.matchAll(/[+-]?[0-9]+/g), x=>Number(x[0])).reduce((a,b)=>a+b)')
    report['marksmanship'] = {'far': far['heroStats'], 'near': near['heroStats'], 'hud': ev('document.querySelector(".dota-unit-details").innerText')}
    browser('screenshot', out / 'original-marksmanship-disabled-proximity.png')
    report['cases'].append('registered-marksmanship425boundary-derived-attributes-damage-armor-ias-and-painted-native-hud')
    before = reset([1, 0, 0, 0])
    command(0)
    previous = len(operations())
    click(position(0), 'right')
    wait('window.heroEffectsTest.inspect().hero.skillState.drowRanger.autocast===true')
    report['desktopAutocastOn'] = last_operation(previous, 'autocastOn')
    assert report['desktopAutocastOn']['bytes'] == 12
    assert view()['hero']['mana'] == before['hero']['mana']
    assert view()['hero']['order'] == before['hero']['order']
    report['desktopAutocastFrame'] = autocast_frame()
    browser('screenshot', out / 'original-desktop-cold-arrow-autocast-frame.png')
    previous = len(operations())
    click(position(0), 'right')
    wait('window.heroEffectsTest.inspect().hero.skillState.drowRanger.autocast===false')
    report['desktopAutocastOff'] = last_operation(previous, 'autocastOff')
    assert report['desktopAutocastOff']['bytes'] == 12
    report['desktopAutocastOffFrame'] = cleared_autocast_frame()
    report['cases'].append('real-desktop-contextmenu-native12byte-autocast-orders-and-original-mdx-frame-pixels')
    for label, width, height in [('phone-landscape', 844, 390), ('phone-portrait', 390, 844), ('pad-landscape', 1024, 768), ('pad-portrait', 768, 1024)]:
        browser('set', 'viewport', width, height)
        before = reset([1, 0, 0, 0])
        command(0)
        point = position(0)
        assert 0 < point['x'] < width and 0 < point['y'] < height and point['width'] > 0 and point['height'] > 0, point
        previous = len(operations())
        gesture(point)
        wait('window.heroEffectsTest.inspect().hero.skillState.drowRanger.autocast===true')
        enabled = last_operation(previous, 'autocastOn')
        assert enabled['bytes'] == 12 and view()['hero']['mana'] == before['hero']['mana']
        native_frame = autocast_frame()
        previous = len(operations())
        gesture(position(0), duration=80)
        manual = last_operation(previous, 'cast')
        assert manual['bytes'] == 16 and manual['arg'] == 0
        ev('window.heroEffectsTest.pauseCombat()')
        ev('window.heroEffectsTest.advance(2)')
        arrow_pixels = pixels(frost['projectile']['model'], 0)
        browser('screenshot', out / ('original-' + label + '-cold-arrow-autocast.png'))
        previous = len(operations())
        gesture(position(0))
        wait('window.heroEffectsTest.inspect().hero.skillState.drowRanger.autocast===false')
        disabled = last_operation(previous, 'autocastOff')
        assert disabled['bytes'] == 12
        disabled_frame = cleared_autocast_frame()
        previous = len(operations())
        gesture(position(0), duration=100, finish='touchCancel')
        assert len(operations()) == previous
        gesture(position(0), move=[-30, 0])
        assert len(operations()) == previous
        report['touch'].append({'viewport': label, 'button': point, 'enabled': enabled, 'manual': manual, 'disabled': disabled, 'frame': native_frame, 'disabledFrame': disabled_frame, 'arrowPixels': arrow_pixels})
    report['cases'].append('phone-pad-both-orientations-trusted-touch-hold-short-tap-cancel-move-original-frame-and-arrow-pixels')
    report['nativeEvents'] = ev('window.drowNativeEvents')
    assert any(value['type'] == 'contextmenu' and value['trusted'] and value['prevented'] for value in report['nativeEvents'])
    assert any(value['type'] == 'pointerdown' and value['trusted'] and value['pointerType'] == 'touch' for value in report['nativeEvents'])
    assert not ev('String(window.getSelection())')
    report['gameplayResourceRequests'] = ev('performance.getEntriesByType("resource").length') - baseline
    assert report['gameplayResourceRequests'] == 0
    report['errors'] = view()['errors']
    assert not report['errors'], report['errors']
    report['screenshots'] = {value.name: hashlib.sha256(value.read_bytes()).hexdigest() for value in out.glob('original-*.png')}
    report['passed'] = True
except Exception as error:
    report['failure'] = str(error)
    raise
finally:
    if opened and not report['passed']:
        try:
            report['last'] = view()
            report['console'] = browser('console')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError):
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    if session:
        subprocess.run(['agent-browser', '--session', session, 'close'], cwd=out, env=env, capture_output=True)
    if host and host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
