import sys
sys.dont_write_bytecode = True
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/razor/browser'
for folder in [out, out / 'profile', out / 'tmp', out / 'config', out / 'socket']:
    folder.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR='socket', AGENT_BROWSER_NO_VERSION_CHECK='1', PYTHONDONTWRITEBYTECODE='1')
session = None
host = None
host_errors = None
opened = False
report = {'passed': False, 'scope': 'Original-map Three.js Razor real PC/trusted touch HUD casts, original body/portrait/icons/MDX/lightning/audio pixels and actual match impacts', 'clockProfile': 'Explicit50ms fixture logic with natural browser model rendering; existing-enemy fixture targeting; not Warcraft III runtime', 'nativeRuntimeObserved': False, 'nativeScreenshotParityObserved': False, 'releaseReady': False, 'stage': 'main-original-assets', 'cases': [], 'viewports': []}



@contextmanager
def phase(stage):
    report['stage'] = stage
    try:
        yield
    except (AssertionError, RuntimeError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
        failure = {'stage': stage, 'message': str(error), 'traceback': traceback.format_exc()}
        try:
            failure['state'] = inspect()
            capture('failure-' + stage)
        except (RuntimeError, ValueError, KeyError, subprocess.TimeoutExpired):
            pass
        report.setdefault('phaseFailures', []).append(failure)
    finally:
        try:
            report.setdefault('phaseSounds', {})[stage] = {'events': inspect()['soundEvents'], 'played': inspect()['playedSounds']}
        except (RuntimeError, ValueError, KeyError, subprocess.TimeoutExpired):
            pass


def browser(*args, source=None):
    if session is None:
        raise RuntimeError('Razor browser session is not initialized')
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], input=source, cwd=out, env=env, capture_output=True, text=True, timeout=75)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', '--stdin', '--json', source=source))['data']['result']


def api(name, *args):
    return ev('window.heroEffectsTest[' + json.dumps(name) + '](' + ','.join(json.dumps(value) for value in args) + ')')


def inspect():
    return api('inspect')


def wait(source):
    browser('wait', '--fn', source, '--timeout', 25000)


def capture(name):
    (out / (name + '.snapshot.json')).write_text(browser('snapshot', '-i', '--json') + '\n')
    browser('screenshot', out / (name + '.png'))


def pixels(model, minimum=10):
    if model not in ['hero', 'portrait', 'lightning']:
        wait('window.heroEffectsTest.inspect().effects.attachments.some(value=>value.path===' + json.dumps(model) + ')')
    wait('window.heroEffectsTest.visualPixels(' + json.dumps(model) + ').pixels>' + str(minimum))
    value = api('visualPixels', model)
    assert value['pixels'] > minimum, value
    return value


def command(slot):
    value = api('inspectAbilityCommand', slot)
    assert value['originalPixelsMatch'], value
    return value


def click_command(slot):
    value = command(slot)
    assert not value['disabled'], value
    browser('snapshot', '-i')
    browser('find', 'role', 'button', 'click', '--name', value['name'])


def touch_command(slot, cancel=False):
    value = command(slot)
    assert not value['disabled'], value
    point = ev('(()=>{const r=document.querySelector(' + json.dumps('[data-command="cast-' + str(slot) + '"]') + ').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),left:Math.round(r.left),top:Math.round(r.top),right:Math.round(r.right),bottom:Math.round(r.bottom),width:Math.round(r.width),height:Math.round(r.height)}})()')
    width, height = ev('[innerWidth,innerHeight]')
    assert point['width'] > 0 and point['height'] > 0 and point['left'] >= 0 and point['top'] >= 0 and point['right'] <= width and point['bottom'] <= height, point
    events = [{'type': 'touchStart', 'points': [{'x': point['x'], 'y': point['y'], 'id': 1}]}, {'type': 'touchCancel' if cancel else 'touchEnd', 'points': []}]
    run = subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), 'gesture', json.dumps(events)], cwd=root, env=env, capture_output=True, text=True, timeout=30)
    assert run.returncode == 0, run.stderr or run.stdout
    return point


def prepare(skills, distance=300):
    api('reset')
    api('configureSkills', skills)
    api('nearbyEnemy', distance)
    api('setEnemyHealth', 2000000)
    api('pauseCombat')


def stats(ident):
    return api('inspectUnitStats', ident)


def operations():
    return api('inspectOperations')


def events():
    return api('inspectEvents')


def real_cast(slot, touch=False):
    before = inspect()
    previous = len(operations())
    if touch:
        point = touch_command(slot)
    else:
        click_command(slot)
        point = None
    after = inspect()
    dispatched = operations()[previous:]
    assert len(dispatched) == 1 and dispatched[0]['type'] == 'cast' and dispatched[0]['actor'] == 0 and dispatched[0]['arg'] == slot and dispatched[0]['bytes'] <= 20, dispatched
    assert after['hero']['mana'] == before['hero']['mana'] - [12500, 5000, 0, 10000][slot], (before['hero']['mana'], after['hero']['mana'])
    assert after['hero']['cooldowns'][slot] > after['frame'], after['hero']['cooldowns']
    api('pauseCombat')
    return {'beforeFrame': before['frame'], 'afterFrame': after['frame'], 'operation': dispatched[0], 'touchPoint': point}


try:
    expected = json.loads((out.parent / 'data.json').read_bytes())
    combat_bytes = (root / '.local/dota/assets/combat.json').read_bytes()
    data = json.loads(combat_bytes)
    manifest = json.loads((root / '.local/dota/assets/manifest.json').read_bytes())
    assert 'razor' in data['heroes'], 'Root must prepare complete main original Razor assets before browser acceptance'
    hero = data['heroes']['razor']
    assert hero['id'] == 'E002' and hero['abilities'] == expected['heroSpec']['abilities']
    field, link, current, storm = [data['abilities'][ident] for ident in hero['abilities']]
    required = {hero['model'], hero['portrait'], hero['icon'], field['proxy']['model'], field['tailEffect']['model'], field['hitEffect']['model'], link['proxy']['model'], link['lightning']['texture'], current['auraEffect']['model'], current['hitEffect']['model'], current['purge']['buff']['model'], current['lightning']['texture'], storm['proxy']['model'], storm['lightning']['texture'], storm['hitEffect']['model']}
    for ability in [field, link, current, storm]:
        required.update([ability['icon'], ability['researchIcon']])
    missing = sorted(value for value in required if value not in manifest['assets'])
    assert not missing, {'missingOriginalResources': missing}
    required_sounds = {event: data['modelSounds'][event] for event in ['AHMF', 'KFAR', 'MFAR', 'APRG', 'AOLB', 'DREV']}
    for event, definition in required_sounds.items():
        assert definition['available'] and definition['key'] in data['sounds'], (event, definition)
        for path in data['sounds'][definition['key']]:
            assert path in manifest['assets'], (event, path)
    report['combatSha256'] = hashlib.sha256(combat_bytes).hexdigest()
    report['mainAssetHeroCount'] = len(data['heroes'])
    report['requiredOriginalResources'] = {value: manifest['assets'][value]['sha256'] for value in sorted(required)}
    report['requiredOriginalSounds'] = required_sounds
    report['pendingNativeChecks'] = expected['pendingNativeChecks']
    session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'rz'], cwd=out, env=env, capture_output=True, text=True, check=True).stdout.strip()
    host_errors = (out / 'host.stderr.log').open('w')
    host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=host_errors, text=True)
    origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:'), origin
    report['origin'] = origin
    report['stage'] = 'browser-loading'
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=razor')
    opened = True
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    (out / 'initial.snapshot.json').write_text(browser('snapshot', '-i', '--json') + '\n')
    required_getters = ['inspectForm', 'learnSkill', 'learnActorSkill', 'castActorSkill', 'inspectUnitStats', 'inspectOperations', 'inspectEvents']
    assert ev('(' + json.dumps(required_getters) + ').every(key=>typeof window.heroEffectsTest[key]==="function")'), required_getters
    ev('window.razorNativeEvents=[];for(const type of ["pointerdown","pointerup","pointercancel","click"])document.addEventListener(type,event=>window.razorNativeEvents.push({type:event.type,trusted:event.isTrusted,pointerType:event.pointerType??null,command:event.target.closest?.("[data-command]")?.dataset.command??null}))')
    browser('click', 'main canvas')
    wait('window.heroEffectsTest.inspect().audioState==="running"')
    baseline_requests = ev('performance.getEntriesByType("resource").length')
    report['stage'] = 'original-body-portrait-and-command-pixels'
    report['commands'] = []
    for slot in range(4):
        value = command(slot)
        assert value['grid'] == '3 / ' + str(slot + 1) and value['disabled'] == (slot == 2), value
        report['commands'].append(value)
    appearance = api('inspectForm', 0)
    assert appearance['body']['model'] == hero['model'] and appearance['portrait']['path'] == hero['portrait'], appearance
    assert appearance['portrait']['independentInstance'] and appearance['portrait']['independentSkeleton'], appearance
    assert appearance['portrait']['sequence'].lower().startswith('portrait'), appearance
    report['appearance'] = {'render': appearance, 'bodyPixels': pixels('hero'), 'portraitPixels': pixels('portrait')}
    capture('original-body-portrait-icons')
    report['cases'].append('original-revenant-body-independent-portrait-native-icon-pixels-grid-and-passive-command')
    with phase('pc-plasma-field'):
        prepare([1, 0, 0, 0])
        report['plasmaCommand'] = real_cast(0)
        api('advance', 10)
        report['fieldPixels'] = pixels(field['proxy']['model'])
        report['tailPixels'] = pixels(field['tailEffect']['model'])
        capture('original-plasma-outward')
        initial_hits = [value for value in events() if value['kind'] == 'plasmaHit' and value['target'] == inspect()['target']['id']]
        saved = api('save')
        api('advance', 2)
        api('restore')
        assert inspect()['checksum'] == saved
        report['restoredFieldPixels'] = pixels(field['proxy']['model'])
        api('advance', 38)
        hits = initial_hits + [value for value in events() if value['kind'] == 'plasmaHit' and value['target'] == inspect()['target']['id']]
        assert len(hits) == 2 and [value['phase'] for value in hits] == ['outward', 'inward'], hits
        assert inspect()['target']['hp'] < 2000000 and not inspect()['hero']['skillState']['razor']['fields']
        report['plasmaHits'] = hits
        capture('original-plasma-two-pass-impact')
        report['cases'].append('actual-pc-plasma-native-model-tail-pixels-two-phase-hit-and-mid-field-checkpoint')
    with phase('pc-static-link'):
        prepare([0, 1, 0, 0])
        before = inspect()
        before_source, before_target = stats(before['hero']['id']), stats(before['target']['id'])
        report['linkCommand'] = real_cast(1)
        api('advance', 20)
        linked = inspect()
        assert linked['heroStats']['min'] == before_source['min'] + 7 and stats(linked['target']['id'])['min'] == before_target['min'] - 7
        lines = [value for value in linked['effects']['lightnings'] if value['type'] == 'CLSB']
        assert lines and all(value['texture'] == link['lightning']['texture'] and value['width'] == 30 and value['finite'] for value in lines), lines
        report['linkPixels'] = pixels('lightning', 20)
        report['linkEndpointPixels'] = pixels(link['proxy']['model'])
        assert all(value['uvFinite'] and value['positionFinite'] for value in api('inspectLightningUV'))
        saved = api('save')
        api('advance', 1)
        api('restore')
        assert inspect()['checksum'] == saved
        capture('original-static-link-and-attack-transfer')
        api('nearbyEnemy', 701)
        api('advance', 1)
        assert not any(value['type'] == 'CLSB' for value in inspect()['effects']['lightnings'])
        assert inspect()['heroStats']['min'] == before_source['min'] + 7
        report['cases'].append('actual-pc-static-link-original-clsb-endpoint-pixels-live-attack-transfer-and-distance-break')
    with phase('pc-unstable-current'):
        prepare([0, 0, 0, 0])
        api('learnSkill', 2)
        api('advance', 1)
        assert inspect()['hero']['skillState']['razor']['currentRegistered']
        assert any(value['ability'] == 'A1E6' and value['moveBasisPoints'] == 400 for value in inspect()['hero']['skillState']['speedBonuses'])
        report['auraPixels'] = pixels(current['auraEffect']['model'])
        api('learnActorSkill', 1, 3)
        before = inspect()
        api('castActorSkill', 1, 3, 0)
        api('pauseCombat')
        report['purgePixels'] = pixels(current['purge']['buff']['model'])
        report['currentLightningPixels'] = pixels('lightning', 10)
        api('advance', 8)
        after = inspect()
        assert after['target']['hp'] < before['target']['hp']
        impacts = [value for value in events() if value['kind'] == 'unstableCurrentImpact']
        assert impacts and impacts[-1]['damageSource'] != after['hero']['id'] and impacts[-1]['amount'] > 0, impacts
        report['currentImpacts'] = impacts
        capture('original-unstable-current-purge-and-aura')
        report['cases'].append('real-learn-and-enemy-assassinate-pipeline-triggers-original-purge-lightning-aura-and-proxy-damage')
    with phase('pc-eye-of-the-storm'):
        report['storms'] = []
        for scepter in [False, True]:
            prepare([0, 0, 0, 1])
            if scepter:
                api('equipScepter')
            before = inspect()
            armor = stats(before['target']['id'])['armor100']
            entry = {'scepter': scepter, 'command': real_cast(3)}
            api('advance', 2)
            entry['stormPixels'] = pixels(storm['proxy']['model'])
            entry['lightningPixels'] = pixels('lightning', 20)
            assert any(value['type'] == 'FORK' and value['texture'] == storm['lightning']['texture'] and value['width'] == 50 for value in inspect()['effects']['lightnings'])
            initial_strikes = [value for value in events() if value['kind'] == 'stormStrike']
            saved = api('save')
            api('advance', 1)
            api('restore')
            assert inspect()['checksum'] == saved
            api('advance', 15)
            after = inspect()
            assert after['target']['hp'] < before['target']['hp'] and stats(after['target']['id'])['armor100'] < armor
            strikes = initial_strikes + [value for value in events() if value['kind'] == 'stormStrike']
            assert [value['evaluation'] for value in strikes[:2]] == [1, 11 if scepter else 14], strikes
            entry['strikes'] = strikes
            capture('original-eye-storm-' + ('scepter' if scepter else 'normal'))
            api('advance', 600)
            assert not inspect()['hero']['skillState']['razor']['storms'] and stats(after['target']['id'])['armor100'] == armor
            report['storms'].append(entry)
        report['cases'].append('actual-normal-scepter-eye-original-outlandstorm-fork-pixels-delayed-physical-hits-armor-and-cleanup')
    with phase('phone-pad-trusted-touch'):
        for label, width, height in [('phone-portrait', 390, 844), ('phone-landscape', 844, 390), ('pad-portrait', 768, 1024), ('pad-landscape', 1024, 768)]:
            browser('set', 'viewport', width, height)
            view = {'name': label, 'size': [width, height], 'casts': []}
            for slot, skills in [(0, [1, 0, 0, 0]), (1, [0, 1, 0, 0]), (3, [0, 0, 0, 1])]:
                prepare(skills)
                view['casts'].append(real_cast(slot, True))
                api('advance', 4)
                if slot == 0:
                    view['fieldPixels'] = pixels(field['proxy']['model'], 0)
                elif slot == 1:
                    view['linkPixels'] = pixels('lightning', 0)
                else:
                    view['stormPixels'] = pixels(storm['proxy']['model'], 0)
                capture('original-' + label + '-skill-' + str(slot))
            prepare([1, 0, 0, 0])
            previous = len(operations())
            touch_command(0, True)
            assert len(operations()) == previous
            report['viewports'].append(view)
        report['cases'].append('phone-pad-both-orientations-real-trusted-touch-three-active-skills-pixels-and-cancel-without-cast')
    report['stage'] = 'original-model-sound-playback'
    final = inspect()
    report['nativeInput'] = ev('window.razorNativeEvents')
    assert any(value['trusted'] and value['pointerType'] == 'mouse' for value in report['nativeInput'])
    assert any(value['trusted'] and value['pointerType'] == 'touch' for value in report['nativeInput'])
    assert not ev('String(window.getSelection())')
    report['sounds'] = {'events': final['soundEvents'], 'played': final['playedSounds'], 'variants': final['soundVariants']}
    assert final['playedSounds'] > 0 and final['audioState'] == 'running'
    all_sound_events = [event for value in report.get('phaseSounds', {}).values() for event in value['events']]
    assert any(value['event'] == 'AOLB' for value in all_sound_events), all_sound_events
    assert any(value['event'] in ['AHMF', 'APRG', 'KFAR', 'MFAR'] for value in all_sound_events), all_sound_events
    assert all(value['count'] == value['expected'] for value in final['soundVariants'])
    report['gameplayResourceRequests'] = ev('performance.getEntriesByType("resource").length') - baseline_requests
    assert report['gameplayResourceRequests'] == 0, report['gameplayResourceRequests']
    report['errors'] = final['errors']
    assert not report['errors'], report['errors']
    report['screenshots'] = {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in out.glob('original-*.png')}
    report['cases'].append('actual-unlocked-original-snd-playback-decoded-variants-no-late-downloads-no-browser-errors')
    assert not report.get('phaseFailures'), [(value['stage'], value['message']) for value in report.get('phaseFailures', [])]
    report['stage'] = 'complete'
    report['passed'] = True
except BaseException as error:
    report['failure'] = str(error)
    report['traceback'] = traceback.format_exc()
    raise
finally:
    if opened and not report['passed']:
        try:
            report['last'] = inspect()
            report['console'] = browser('console')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError, subprocess.TimeoutExpired):
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    if session:
        subprocess.run(['agent-browser', '--session', session, 'close'], cwd=out, env=env, capture_output=True)
    if host and host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    if host_errors:
        host_errors.close()
    for name in ['profile', 'tmp', 'config', 'socket']:
        shutil.rmtree(out / name, ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
