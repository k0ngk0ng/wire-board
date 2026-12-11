import sys
sys.dont_write_bytecode = True
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/ogre-magi/browser'
for path in [out, out / 'profile', out / 'tmp', out / 'config', out / 'socket']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR='socket', AGENT_BROWSER_NO_VERSION_CHECK='1', PYTHONDONTWRITEBYTECODE='1')
session = None
host = None
parser = argparse.ArgumentParser()
parser.add_argument('--stage', choices=['all', 'fireblast', 'ignite', 'bloodlust', 'autocast', 'multicast', 'scepter', 'touch'], default='all')
selection = parser.parse_args().stage
report = {'passed': False, 'fullBrowserRun': selection == 'all', 'completeBrowserPassed': False, 'requestedStage': selection, 'scope': 'Actual original Ogre Magi on the shared original-map Three.js scene, PC/native CDP touch HUD operations, original MDX autocast frame, independent fixed-rank Scepter and body/portrait restoration', 'nativeRuntimeObserved': False, 'cases': [], 'buttons': [], 'bodyRanks': [], 'stage': 'original-resource-admission'}


def browser(*args, source=None):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], input=source, cwd=out, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', '--stdin', '--json', source=source))['data']['result']


def api(name, *args):
    return ev('window.heroEffectsTest[' + json.dumps(name) + '](' + ','.join(json.dumps(value) for value in args) + ')')


def wait(source):
    browser('wait', '--fn', source, '--timeout', 20000)


def snapshot(name):
    (out / (name + '.snapshot.json')).write_text(browser('snapshot', '-i', '--json') + '\n')
    browser('screenshot', out / (name + '.png'))


def point(slot):
    return ev('(()=>{const r=document.querySelector("[data-command=cast-' + str(slot) + ']").getBoundingClientRect(),left=Math.round(r.x),top=Math.round(r.y),width=Math.round(r.width),height=Math.round(r.height),right=Math.round(r.right),bottom=Math.round(r.bottom);if(width<=0||height<=0||left<0||top<0||right>innerWidth||bottom>innerHeight)throw Error("Original command is outside the viewport");return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')


def click(slot, button='left'):
    x, y = point(slot)
    browser('mouse', 'move', x, y)
    browser('mouse', 'down', button)
    browser('mouse', 'up', button)


def gesture(slot, duration=80, finish='touchEnd', move=False):
    x, y = point(slot)
    actions = [{'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y, 'id': 1}]}}]
    if move:
        actions.append({'delayMs': 100, 'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchMove', 'touchPoints': [{'x': x - 30, 'y': y, 'id': 1}]}})
    actions.append({'delayMs': duration, 'method': 'Input.dispatchTouchEvent', 'params': {'type': finish, 'touchPoints': []}})
    subprocess.run(['node', 'games/dota/tests/autocast_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), json.dumps(actions)], cwd=root, env=env, check=True, capture_output=True)


def pixels(art, elapsed=0):
    path = art['model']
    wait('window.heroEffectsTest.inspect().effects.attachments.some(value=>value.path===' + json.dumps(path) + '&&value.painted&&value.elapsedMs>=' + str(elapsed) + ')')
    result = api('visualPixels', path)
    assert result['pixels'] > 10, result
    return result


def frame_pixels(slot):
    wait('(()=>{const value=window.heroEffectsTest.inspectAutocastFrame(' + str(slot) + ');return value.enabled&&value.painted&&value.pixels>10})()')
    before = api('inspect')['checksum']
    result = api('inspectAutocastFrame', slot)
    assert result['painted'] and result['pixels'] > 10 and result['sourceEmitters'] > 0 and result['gpuPaints'] > 0, result
    assert api('inspect')['checksum'] == before
    return result


def command(slot, recipient='enemy'):
    result = api('inspectAbilityCommand', slot, recipient)
    assert result['originalPixelsMatch'], result
    return result


def prepare(skills, distance=200):
    api('reset')
    api('configureSkills', skills)
    api('nearbyEnemy', distance)
    api('setEnemyHealth', 2000000)
    api('pauseCombat')


def physics(body):
    return {key: body[key] for key in ['radius', 'collision', 'range', 'sight', 'pathingDisabled']}


def operations(previous=0):
    return api('inspectOperations')[previous:]


def toggle(slot, enabled, touch=False):
    before = api('inspect')
    previous = len(operations())
    if touch:
        gesture(slot, 650)
    else:
        click(slot, 'right')
    current = command(slot, 'self')
    after = api('inspect')
    entries = operations(previous)
    assert len(entries) == 1, entries
    assert entries[0]['type'] == ('autocastOn' if enabled else 'autocastOff') and entries[0]['bytes'] == 12 and entries[0]['arg'] == slot, entries
    assert current['active'] == enabled, current
    assert before['hero']['mana'] == after['hero']['mana'] and before['hero']['cooldowns'] == after['hero']['cooldowns'], (before['hero'], after['hero'])
    assert before['hero']['order'] == after['hero']['order'], (before['hero']['order'], after['hero']['order'])
    return entries[0]


try:
    data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
    expected = json.loads((root / '.local/dota/validation/ogre-magi/candidate/combat.json').read_bytes())
    manifest = json.loads((root / '.local/dota/assets/manifest.json').read_bytes())
    native = expected['heroes']['ogreMagi']
    abilities = expected['abilities']
    scepter_id = abilities['A2KQ']['scepter']['itemIds'][0]
    frame_model = 'ui\\feedback\\autocast\\ui-modalbuttonon.mdx'
    required = {native['model'], native['portrait'], native['icon'], frame_model}
    required.update(abilities[ident]['icon'] for ident in native['abilities'] + ['A2KQ'])
    required.add(abilities['A04W']['effect']['model'])
    required.add(abilities['A011']['projectile']['model'])
    for ident, key in [('A04W', 'stunBuff'), ('A011', 'buff'), ('A083', 'buff')]:
        required.update(art['model'] for art in abilities[ident][key]['models'])
    autocast = abilities['A083']['autocast']
    required.update([autocast['activateIcon'], autocast['deactivateIcon']])
    missing = sorted(path for path in required if path not in manifest['assets'])
    report['resources'] = {'mainHeroCount': len(data['heroes']), 'authenticatedHeroPresent': data['heroes'].get('ogreMagi', {}).get('id') == 'Hmkg', 'missing': missing, 'required': sorted(required)}
    assert report['resources']['authenticatedHeroPresent'] and not missing, report['resources']
    assert data['heroes']['ogreMagi']['abilities'] == ['A04W', 'A011', 'A083', 'A088']
    report['resources']['sha256'] = {path: manifest['assets'][path]['sha256'] for path in sorted(required)}
    report['originalOnOffBodiesIdentical'] = manifest['assets'][autocast['activateIcon']]['sha256'] == manifest['assets'][autocast['deactivateIcon']]['sha256']
    assert report['originalOnOffBodiesIdentical']
    session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dota-ogre'], cwd=out, env=env, check=True, capture_output=True, text=True).stdout.strip()
    report['session'] = session
    host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    report['stage'] = 'original-map-and-fixture-readiness'
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=ogreMagi')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    required_getters = ['equipItem', 'setSeed', 'inspectBody', 'inspectAutocastFrame', 'inspectOperations']
    assert ev('(' + json.dumps(required_getters) + ').every(name=>typeof window.heroEffectsTest[name]==="function")'), required_getters
    report['readyResourceRequestCountBeforeClear'] = ev('performance.getEntriesByType("resource").length')
    ev('performance.setResourceTimingBufferSize(20000);performance.clearResourceTimings();window.ogreResourceTimingOverflows=0;performance.addEventListener("resourcetimingbufferfull",()=>window.ogreResourceTimingOverflows++);')
    baseline = ev('performance.getEntriesByType("resource").length')
    assert baseline == 0
    report['resourceTimingCapacity'] = 20000
    report['readyResourceRequestCount'] = baseline
    report['resourceMeasurementBoundary'] = 'ready-complete-before-all-commands-clear-old-timings-and-expand-capacity'
    ev('window.ogreNative=[];for(const name of ["pointerdown","pointerup","pointercancel","contextmenu","click"])document.addEventListener(name,event=>window.ogreNative.push({type:name,trusted:event.isTrusted,pointerType:event.pointerType??null,prevented:event.defaultPrevented,command:event.target.closest?.("[data-command]")?.dataset.command??null}))')
    for slot in range(4):
        button = command(slot)
        assert button['grid'] == '3 / ' + str(slot + 1) and button['disabled'] == (slot == 3), button
        report['buttons'].append(button)
    original_body = api('inspectBody', 'hero')
    assert original_body['model'] == native['model'] and original_body['portraitModel'] == native['portrait'], original_body
    assert original_body['modelScaleBasisPoints'] == 10000, original_body
    snapshot('desktop-original-ogre-command-grid')
    report['cases'].append('original-hmkg-body-portrait-and-four-native-command-icons-grid-and-passive-admission')

    if selection in ('all', 'fireblast'):
        report['stage'] = 'desktop-native-fireblast'
        prepare([1, 0, 0, 0])
        command(0)
        previous = len(operations())
        click(0)
        api('pauseCombat')
        api('advance', 1)
        state = api('inspect')
        assert state['target']['hp'] < 2000000 and state['target']['stunBuff'] == 'BPSE', state['target']
        assert operations(previous)[0]['type'] == 'cast' and operations(previous)[0]['bytes'] == 16
        report['fireblastPixels'] = pixels(abilities['A04W']['effect'], 150)
        report['fireblastStunPixels'] = pixels(abilities['A04W']['stunBuff']['models'][0])
        snapshot('desktop-original-fireblast-hit-and-stun')
        report['cases'].append('trusted-pc-native-fireblast-command-damages-stuns-and-paints-original-impact-and-stun-models')

    if selection in ('all', 'ignite'):
        report['stage'] = 'original-ignite-flight-and-six-anchors'
        prepare([0, 1, 0, 0])
        command(1)
        click(1)
        api('pauseCombat')
        api('advance', 1)
        report['igniteProjectilePixels'] = pixels(abilities['A011']['projectile'])
        snapshot('desktop-original-ignite-projectile')
        api('advance', 3)
        report['igniteBuffPixels'] = pixels(abilities['A011']['buff']['models'][0], 150)
        burning = [entry for entry in api('inspect')['effects']['attachments'] if entry['path'] == abilities['A011']['buff']['models'][0]['model']]
        assert len(burning) == 6, burning
        api('advance', 20)
        assert api('inspect')['target']['hp'] < 2000000
        snapshot('desktop-original-ignite-six-attachments')
        report['cases'].append('original-bat-troll-projectile-and-six-native-burning-anchors-render-before-normal-dot')

    if selection in ('all', 'bloodlust'):
        report['stage'] = 'four-bloodlust-body-ranks-and-restoration'
        for rank, factor in enumerate([11000, 11500, 12000, 12500], 1):
            prepare([0, 0, rank, 0])
            before = api('inspectBody', 'hero')
            command(2, 'self')
            click(2)
            api('pauseCombat')
            api('advance', 2)
            for art in abilities['A083']['buff']['models']:
                pixels(art, 100)
            enlarged = api('inspectBody', 'hero')
            assert enlarged['modelScaleBasisPoints'] == factor and enlarged['scaleMillionths'] == before['baseScaleMillionths'] * factor // 10000, (before, enlarged)
            assert enlarged['portraitScaleMillionths'] == before['portraitScaleMillionths'] and physics(enlarged) == physics(before), (before, enlarged)
            assert enlarged['attachmentOwnerScalesMillionths'] and all(value == enlarged['scaleMillionths'] for value in enlarged['attachmentOwnerScalesMillionths']), enlarged
            assert api('visualPixels', 'hero')['pixels'] > 10
            saved = api('save')
            api('restore')
            assert api('inspect')['checksum'] == saved and api('inspectBody', 'hero')['scaleMillionths'] == enlarged['scaleMillionths']
            snapshot('desktop-original-bloodlust-rank-' + str(rank))
            api('advance', 600)
            restored = api('inspectBody', 'hero')
            assert restored['modelScaleBasisPoints'] == 10000 and restored['scaleMillionths'] == before['scaleMillionths'], (before, restored)
            assert restored['portraitScaleMillionths'] == before['portraitScaleMillionths'] and physics(restored) == physics(before), (before, restored)
            report['bodyRanks'].append({'rank': rank, 'factor': factor, 'before': before, 'enlarged': enlarged, 'restored': restored, 'checkpoint': saved})
        snapshot('desktop-original-bloodlust-body-restored')
        report['cases'].append('four-real-bloodlust-body-and-attachment-scales-preserve-portrait-and-physics-through-checkpoint-and-expiry')

    if selection in ('all', 'autocast'):
        report['stage'] = 'desktop-original-autocast-frame-and-real-derived-cast'
        prepare([0, 0, 1, 0])
        command(2, 'self')
        click(2)
        api('pauseCombat')
        command(2, 'self')
        icon = ev('document.querySelector("[data-command=cast-2] canvas").toDataURL()')
        report['desktopAutocastOn'] = toggle(2, True)
        assert ev('document.querySelector("[data-command=cast-2] canvas").toDataURL()') == icon
        checksum = api('inspect')['checksum']
        frame = frame_pixels(2)
        assert frame['model'] == frame_model and frame['enabled'] and frame['pixels'] > 10, frame
        assert api('inspect')['checksum'] == checksum
        report['autocastFramePixels'] = frame
        wait('(()=>{const value=window.heroEffectsTest.inspectAutocastFrame(2);return value.animationMs>' + str(frame['animationMs'] + 100) + '&&value.pixelChecksum!==' + json.dumps(frame['pixelChecksum']) + '})()')
        report['autocastAnimatedPixels'] = frame_pixels(2)
        saved = api('save')
        api('restore')
        assert api('inspect')['checksum'] == saved and command(2, 'self')['active']
        cooldown = api('inspect')['hero']['cooldowns'][2]
        api('advance', 450)
        state = api('inspect')
        assert state['hero']['cooldowns'][2] > cooldown and any(value['target'] == state['ranged']['id'] for value in state['hero']['skillState']['ogreMagi']['bloodlusts']), state['hero']['skillState']['ogreMagi']
        command(2, 'self')
        snapshot('desktop-original-mdx-autocast-frame-and-derived-bloodlust')
        report['desktopAutocastOff'] = toggle(2, False)
        off_frame = api('inspectAutocastFrame', 2)
        assert not off_frame['enabled'] and off_frame['pixels'] == 0, off_frame
        report['cases'].append('pc-right-click12byte-native-orders-paint-original-mdx-frame-with-identical-blps-and-derived-normal-bloodlust-survives-checkpoint')

    if selection in ('all', 'multicast'):
        report['stage'] = 'native-multicast-red-label'
        prepare([1, 0, 0, 3])
        api('setSeed', 1)
        command(0)
        click(0)
        api('pauseCombat')
        api('advance', 20)
        state = api('inspect')
        assert state['hero']['skillState']['ogreMagi']['multicastStats']['double'] == 1
        assert any(tag['text'] == '2x MULTICAST!' and tag['color'] == 'rgb(255, 0, 0)' and not tag['hidden'] for tag in state['texts']), state['texts']
        snapshot('desktop-original-two-times-multicast-label')
        report['cases'].append('real-declared-uniform-roll-produces-original-red-multicast-label-and-multiple-native-blasts')

    if selection in ('all', 'scepter'):
        report['stage'] = 'fixed-one-level-scepter-and-availability'
        prepare([0, 0, 0, 0])
        api('equipItem', scepter_id)
        api('setHeroMana', 30000)
        button = command(5)
        assert button['grid'] == '2 / 3' and not button['disabled'] and 'Unrefined Fireblast' in button['name'], button
        assert api('inspect')['hero']['skills'] == [0, 0, 0, 0]
        previous = len(operations())
        click(5)
        api('pauseCombat')
        api('advance', 1)
        state = api('inspect')
        assert state['hero']['mana'] == 12000 and state['target']['hp'] == 1979375, state
        assert operations(previous)[0]['arg'] == 5 and operations(previous)[0]['bytes'] == 16
        cooldown = state['hero']['cooldowns'][5]
        api('equipItem', None)
        lost = api('inspect')['hero']
        report['scepterAfterLoss'] = {'mana': lost['mana'], 'maxMana': lost['maxMana'], 'hp': lost['hp'], 'maxHp': lost['maxHp'], 'cooldown': lost['cooldowns'][5]}
        assert lost['mana'] >= 0 and lost['hp'] >= 0, report['scepterAfterLoss']
        assert not ev('document.querySelector("[data-command=cast-5]")')
        assert api('inspect')['hero']['cooldowns'][5] == cooldown and 'A2KQ' in api('inspect')['hero']['nativeAbilities']
        api('equipItem', scepter_id)
        assert command(5)['disabled'] and api('inspect')['hero']['cooldowns'][5] == cooldown
        saved = api('save')
        api('equipItem', None)
        api('restore')
        assert api('inspect')['checksum'] == saved and command(5)['disabled']
        snapshot('desktop-original-unrefined-fixed-rank-and-retained-cooldown')
        report['cases'].append('zero-learned-skills-original-fixed-level-scepter-command-deals275charges60percent-and-hides-without-removal-or-cd-reset')

    if selection in ('all', 'touch'):
        report['stage'] = 'trusted-touch-short-hold-cancel-and-fixed-rank'
        browser('set', 'viewport', 844, 390)
        prepare([0, 0, 1, 0])
        command(2, 'self')
        previous = len(operations())
        gesture(2)
        api('pauseCombat')
        assert operations(previous)[0]['type'] == 'cast' and operations(previous)[0]['bytes'] == 16
        command(2, 'self')
        report['touchAutocastOn'] = toggle(2, True, True)
        report['touchAutocastFramePixels'] = frame_pixels(2)
        snapshot('phone-landscape-native-long-hold-mdx-autocast-frame')
        report['touchAutocastOff'] = toggle(2, False, True)
        for finish, move in [('touchEnd', True), ('touchCancel', False)]:
            previous = len(operations())
            gesture(2, 650 if move else 100, finish, move)
            assert not operations(previous)
        prepare([0, 0, 0, 0])
        api('equipItem', scepter_id)
        api('setHeroMana', 30000)
        command(5)
        previous = len(operations())
        gesture(5)
        api('pauseCombat')
        api('advance', 1)
        assert api('inspect')['hero']['mana'] == 12000 and api('inspect')['target']['hp'] == 1979375
        assert operations(previous)[0]['arg'] == 5 and operations(previous)[0]['bytes'] == 16
        snapshot('phone-landscape-original-fixed-level-unrefined')
        for label, width, height in [('phone-portrait', 390, 844), ('pad', 1024, 768)]:
            browser('set', 'viewport', width, height)
            prepare([0, 0, 1, 0])
            command(2, 'self')
            previous = len(operations())
            gesture(2)
            api('pauseCombat')
            assert operations(previous)[0]['type'] == 'cast'
            assert api('inspectBody', 'hero')['modelScaleBasisPoints'] == 11000
            snapshot(label + '-original-bloodlust-touch')
        report['cases'].append('trusted-cdp-touch-short-manual-long-autocast-move-cancel-native-cancel-and-zero-learned-fixed-scepter-work-on-phone-and-pad')
    report['nativeEvents'] = ev('window.ogreNative')
    if selection == 'all':
        assert any(value['trusted'] and value['type'] == 'contextmenu' and value['prevented'] for value in report['nativeEvents'])
        assert any(value['trusted'] and value['pointerType'] == 'touch' for value in report['nativeEvents'])
    assert not ev('String(window.getSelection())')
    report['gameplayResourceRequests'] = ev('performance.getEntriesByType("resource").length') - baseline
    assert report['gameplayResourceRequests'] == 0
    report['resourceTimingOverflows'] = ev('window.ogreResourceTimingOverflows')
    assert report['resourceTimingOverflows'] == 0
    report['errors'] = api('inspect')['errors']
    assert not report['errors'], report['errors']
    report['operations'] = operations()
    assert all(value['bytes'] <= 20 for value in report['operations'])
    report['stage'] = 'complete'
    report['passed'] = True
    report['completeBrowserPassed'] = selection == 'all'
except BaseException as error:
    report['failure'] = {'type': type(error).__name__, 'message': str(error)}
    raise
finally:
    if session and not report['passed']:
        try:
            report['last'] = api('inspect')
            browser('screenshot', out / ('failure.png' if selection == 'all' else 'failure-' + selection + '.png'))
        except (RuntimeError, ValueError, KeyError):
            pass
    (out / ('result.json' if selection == 'all' else 'result-' + selection + '.json')).write_text(json.dumps(report, indent=2) + '\n')
    if session:
        subprocess.run(['agent-browser', '--session', session, 'close'], cwd=out, env=env, capture_output=True)
    if host is not None and host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    for path in ['profile', 'tmp', 'config', 'socket']:
        shutil.rmtree(out / path, ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'completeBrowserPassed': report['completeBrowserPassed'], 'requestedStage': selection, 'cases': len(report['cases'])}))
