import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/bane/browser'
for folder in [out, out / 'profile', out / 'tmp', out / 'config', out / 'cache', out / 'socket']:
    folder.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), XDG_CACHE_HOME=str(out / 'cache'), AGENT_BROWSER_SOCKET_DIR='socket', AGENT_BROWSER_NO_VERSION_CHECK='1')
session = None
host = None
host_errors = None
opened = False
report = {'passed': False, 'scope': 'Bane original-map Three.js GPU model/portrait/icon pixels, original WebAudio loop and actual PC/keyboard/CDP touch compact commands', 'clockProfile': 'Explicit50ms logical fixture frames with natural MDX/WebAudio rendering; not WarcraftIII native runtime', 'nativeRuntimeObserved': False, 'nativeScreenshotParityObserved': False, 'releaseReady': False, 'stage': 'main-assets', 'cases': [], 'buttons': [], 'touch': []}


def browser(*args, source=None):
    if session is None:
        raise RuntimeError('Bane browser session is not initialized')
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], input=source, cwd=out, env=env, capture_output=True, text=True, timeout=75)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', '--stdin', '--json', source=source))['data']['result']


def view():
    return ev('window.heroEffectsTest.inspect()')


def wait(source):
    browser('wait', '--fn', source, '--timeout', 25000)


def reset(skills):
    ev('window.heroEffectsTest.resumeVisuals()')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.configureSkills(' + json.dumps(skills) + ')')
    ev('window.heroEffectsTest.nearbyEnemy(200,0)')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    return view()


def command(slot):
    item = ev('window.heroEffectsTest.inspectAbilityCommand(' + str(slot) + ')')
    assert item['originalPixelsMatch'] and not item['disabled'], item
    return item


def operations():
    return ev('window.heroEffectsTest.inspectOperations()')


def events(begin=0):
    return ev('window.heroEffectsTest.inspectEvents(' + str(begin) + ')')


def pixels(path, minimum=10):
    ev('window.heroEffectsTest.freezeVisuals(250)')
    if path not in ['hero', 'portrait']:
        wait('(()=>{const e=window.heroEffectsTest.inspect().effects;return [...e.attachments,...e.flights,...e.statuses,...e.skillEffects,...e.bursts].some(v=>v.path===' + json.dumps(path) + '&&v.painted)})()')
    measured = ev('window.heroEffectsTest.visualPixels(' + json.dumps(path) + ')')
    assert measured['pixels'] > minimum, measured
    return measured


def checkpoint():
    saved = ev('window.heroEffectsTest.save()')
    ev('window.heroEffectsTest.advance(2)')
    ev('window.heroEffectsTest.restore()')
    assert view()['checksum'] == saved
    return saved


def touch(slot):
    command(slot)
    point = ev('(()=>{const r=document.querySelector("[data-command=cast-' + str(slot) + ']").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),width:Math.round(r.width),height:Math.round(r.height),viewport:[innerWidth,innerHeight]}})()')
    assert 0 < point['x'] < point['viewport'][0] and 0 < point['y'] < point['viewport'][1], point
    run = subprocess.run(['node', str(root / 'games/dota/tests/touch_input.mjs'), browser('get', 'cdp-url'), browser('get', 'url'), str(point['x']), str(point['y'])], cwd=out, env=env, capture_output=True, text=True, timeout=30)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return point


def dispatch(slot, mode='pc'):
    item = command(slot)
    previous = len(operations())
    if mode == 'touch':
        point = touch(slot)
    elif mode == 'keyboard':
        browser('press', 't')
        point = None
    else:
        browser('find', 'role', 'button', 'click', '--name', item['name'])
        point = None
    values = operations()[previous:]
    assert len(values) == 1 and values[0]['type'] == ('abilityOrder' if slot == 5 else 'cast') and values[0]['arg'] == slot, values
    assert values[0]['bytes'] <= 20, values
    if slot == 5:
        assert values[0]['bytes'] == 12, values
    return {'command': item, 'operation': values[0], 'touch': point}


def self_end(mode):
    reset([0, 0, 4, 0])
    ev('window.heroEffectsTest.castSkill(2,"self")')
    before = view()
    assert before['hero']['skillState']['baneNightmare']['endAvailable'] and before['hero']['invulnerable']
    cancel = command(5)
    assert cancel['grid'] == '3 / 3' and 'Nightmare' in cancel['name'], cancel
    viewport = ev('[innerWidth,innerHeight]')
    browser('screenshot', out / ('original-' + mode + '-' + 'x'.join(map(str, viewport)) + '-self-sleep-cancel-command.png'))
    receipt = dispatch(5, mode)
    after = view()
    assert not after['hero']['skillState'].get('baneNightmare') and not after['hero'].get('invulnerable')
    assert after['hero']['cooldowns'][2] == before['hero']['cooldowns'][2] and after['hero']['mana'] == before['hero']['mana']
    assert not any(value['kind'] in ['cast', 'spellStart', 'spellEffect', 'spellEndCast'] for value in events() if value['n'] > max((item['n'] for item in before.get('events', [])), default=0) and value['frame'] > before['frame'])
    restored = ev('window.heroEffectsTest.inspectAbilityCommand(2)')
    assert restored['originalPixelsMatch'] and restored['disabled'] and restored['grid'] == '3 / 3', restored
    assert not ev('Boolean(document.querySelector("[data-command=cast-5]"))')
    return {'viewport': viewport, 'before': before['hero'], 'after': after['hero'], 'dispatch': receipt}


try:
    expected = json.loads((out.parent / 'data.json').read_bytes())
    combat_path = root / '.local/dota/assets/combat.json'
    manifest_path = root / '.local/dota/assets/manifest.json'
    data = json.loads(combat_path.read_bytes())
    manifest = json.loads(manifest_path.read_bytes())
    report['mainAssetHeroes'] = list(data['heroes'])
    assert 'bane' in data['heroes'], 'Main authenticated assets do not contain Bane; wait for root31 extraction'
    hero = data['heroes']['bane']
    assert hero['id'] == expected['heroSpec']['id'] and hero['abilities'] == expected['heroSpec']['abilities']
    assert data['abilities']['A02Q']['nativeFirstDamageUs'] == 10000 and data['abilities']['A02Q']['magicImmuneTargetsAllowed']
    models = {'curse': data['abilities']['A2OI']['effect']['model'], 'sap': data['abilities']['A0GK']['effect']['model'], 'sapMissile': data['abilities']['A0GK']['projectile']['model'], 'sleep': data['abilities']['A04Y']['buff']['model'], 'sleepSpecial': data['abilities']['A04Y']['pauseBuff']['model'], 'grip': data['abilities']['A02Q']['targetBuff']['model']}
    sound_paths = data['sounds']['baneNightmare']
    required = sorted(set([hero['model'], hero['portrait'], hero['projectile'], *models.values(), *sound_paths, *[data['abilities'][ident]['icon'] for ident in [*hero['abilities'], 'A2O9']]]))
    missing = [path for path in required if path not in manifest['assets']]
    assert not missing, {'missingOriginalResources': missing}
    report['source'] = {'combatSha256': hashlib.sha256(combat_path.read_bytes()).hexdigest(), 'manifestSha256': hashlib.sha256(manifest_path.read_bytes()).hexdigest(), 'models': models, 'soundPaths': sound_paths, 'resources': {path: manifest['assets'][path]['sha256'] for path in required}}
    session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dota-bane'], cwd=out, env=env, capture_output=True, text=True, check=True).stdout.strip()
    report['session'] = session
    host_errors = (out / 'host.stderr.log').open('w')
    host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=host_errors, text=True)
    origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:'), origin
    report['origin'] = origin
    report['stage'] = 'browser-loading'
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=bane&players=10')
    opened = True
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    (out / 'initial-snapshot.txt').write_text(browser('snapshot', '-i') + '\n')
    required_getters = ['inspectForm', 'inspectUnitStats', 'inspectEvents', 'inspectOperations', 'issueActorOrder']
    assert ev('(' + json.dumps(required_getters) + ').every(key=>typeof window.heroEffectsTest[key]==="function")'), required_getters
    ev('window.baneNativeEvents=[];for(const name of ["pointerdown","pointerup","keydown"])document.addEventListener(name,event=>window.baneNativeEvents.push({type:name,trusted:event.isTrusted,pointerType:event.pointerType??null,key:event.key??null,command:event.target.closest?.("[data-command]")?.dataset.command??null}))')
    browser('click', 'main canvas')
    wait('window.heroEffectsTest.inspect().audioState==="running"')
    report['stage'] = 'original-body-portrait-icons'
    appearance = ev('window.heroEffectsTest.inspectUnitAppearance(0)')
    assert appearance['model'] == hero['model'] and appearance['vertexColor'] == [150, 255, 150] and appearance['scaleMilli'] == 1500
    assert appearance['heightAboveTerrainFixed'] == 30 * 256
    assert all(value == [588, 1000, 588] for value in appearance['materialColorsMilli']), appearance
    form = ev('window.heroEffectsTest.inspectForm(0)')
    assert form['portrait']['path'] == hero['portrait'] and form['portrait']['independentInstance'] and form['portrait']['independentSkeleton'], form
    assert form['portrait']['sequence'].lower().startswith('portrait'), form
    for slot in range(4):
        item = command(slot)
        assert item['grid'] == '3 / ' + str(slot + 1), item
        report['buttons'].append(item)
    report['bodyPortrait'] = {'appearance': appearance, 'form': form, 'bodyPixels': pixels('hero'), 'portraitPixels': pixels('portrait')}
    browser('screenshot', out / 'original-pc-body-portrait-icons.png')
    report['cases'].append('original-voidwalker-tint-scale-flyheight-independent-portrait-and-four-native-BLP-command-pixels')
    ev('performance.setResourceTimingBufferSize(10000);performance.clearResourceTimings();0')
    report['stage'] = 'pc-enfeeble'
    before = reset([4, 0, 0, 0])
    base_stats = ev('window.heroEffectsTest.inspectUnitStats(' + str(before['target']['id']) + ')')
    report['pcEnfeeble'] = dispatch(0)
    ev('window.heroEffectsTest.advance(1)')
    after_stats = ev('window.heroEffectsTest.inspectUnitStats(' + str(before['target']['id']) + ')')
    assert after_stats['min'] == base_stats['min'] - 120 and after_stats['max'] == base_stats['max'] - 120
    report['pcEnfeeble']['pixels'] = pixels(models['curse'])
    report['pcEnfeeble']['checkpoint'] = checkpoint()
    browser('screenshot', out / 'original-pc-enfeeble-curse.png')
    report['cases'].append('real-PC-enfeeble-command-flat120-damage-original-overhead-curse-GPU-pixels-and-restoration')
    report['stage'] = 'pc-brain-sap'
    before = reset([0, 4, 0, 0])
    ev('window.heroEffectsTest.setHeroHealth(10000)')
    report['pcBrainSap'] = dispatch(1)
    after = view()
    assert before['target']['hp'] - after['target']['hp'] == 30000 and after['hero']['hp'] == 40000
    report['pcBrainSap']['impactPixels'] = pixels(models['sap'])
    report['pcBrainSap']['missilePixels'] = pixels(models['sapMissile'])
    browser('screenshot', out / 'original-pc-brain-sap-absorb.png')
    report['cases'].append('real-PC-brain-sap-immediate300-pure-damage-full-separate-heal-original-origin-and-declared-missile-pixels')
    report['stage'] = 'pc-nightmare-loop-wake'
    reset([0, 0, 4, 0])
    report['pcNightmare'] = dispatch(2)
    asleep = view()
    assert asleep['target']['invulnerable'] and asleep['target']['skillState']['baneNightmare']
    report['pcNightmare']['sleepPixels'] = pixels(models['sleep'])
    report['pcNightmare']['specialPixels'] = pixels(models['sleepSpecial'])
    loops = ev('window.heroEffectsTest.inspectLoops()')
    assert len(loops['loops']) == 1 and loops['loops'][0]['key'] == 'baneNightmare' and loops['loops'][0]['nativeLoop'] and loops['loops'][0]['gainMilli'] > 0 and loops['loops'][0]['durationMs'] > 0, loops
    wait('window.heroEffectsTest.inspectLoops().audioMs>' + str(loops['audioMs'] + 80))
    report['pcNightmare']['audio'] = loops
    report['pcNightmare']['checkpoint'] = checkpoint()
    assert len(ev('window.heroEffectsTest.inspectLoops().loops')) == 1
    browser('screenshot', out / 'original-pc-nightmare-snore-loop.png')
    ev('window.heroEffectsTest.advance(20)')
    assert not view()['target']['invulnerable']
    ev('window.heroEffectsTest.hurtEnemy(100)')
    assert not view()['target']['skillState'].get('baneNightmare') and not ev('window.heroEffectsTest.inspectLoops().loops')
    report['cases'].append('real-PC-nightmare-original-two-sleep-models-native-WAV-running-loop-checkpoint-and-positive-damage-wake')
    report['stage'] = 'pc-nightmare-attack-transfer'
    reset([0, 0, 2, 0])
    dispatch(2)
    ev('window.heroEffectsTest.advance(20)')
    ev('window.heroEffectsTest.attackUntil("nightmare")')
    transferred = view()
    transfer = next(value for value in transferred['hero']['skillState']['bane']['nightmares'] if value['target'] == transferred['hero']['id'])
    assert transfer['rank'] == 2 and transfer['caster']['definition']['id'] == 'e00E' and transfer['until'] == transferred['frame'] + 100
    assert not transferred['target']['skillState'].get('baneNightmare') and transferred['hero']['invulnerable']
    report['attackTransfer'] = {'entry': transfer, 'sleepPixels': pixels(models['sleep'])}
    browser('screenshot', out / 'original-pc-nightmare-transferred-to-bane.png')
    report['attackTransfer']['end'] = dispatch(5)
    assert not view()['hero']['skillState'].get('baneNightmare')
    report['cases'].append('actual-attack-start-full-rank-nightmare-original-owner-proxy-transfer-model-pixels-and-real12B-self-end')
    report['stage'] = 'pc-grip'
    reset([0, 0, 0, 1])
    ev('window.heroEffectsTest.setEnemyMana(50000)')
    report['pcGrip'] = dispatch(3)
    assert view()['hero']['skillState']['channel']['slot'] == 3
    ev('window.heroEffectsTest.advance(20)')
    grip_events = [value for value in events() if value['kind'] in ['fiendsGripDamage', 'fiendsGripMana']]
    assert any(value['kind'] == 'fiendsGripDamage' and value['amount'] > 0 for value in grip_events) and any(value['kind'] == 'fiendsGripMana' and value['amount'] > 0 for value in grip_events), grip_events
    assert ev('window.heroEffectsTest.inspectUnitAppearance(1).paused')
    report['pcGrip']['pixels'] = pixels(models['grip'])
    report['pcGrip']['events'] = grip_events
    report['pcGrip']['checkpoint'] = checkpoint()
    browser('screenshot', out / 'original-pc-fiends-grip.png')
    ev('window.heroEffectsTest.moveHero(50,0)')
    assert not view()['hero']['skillState'].get('channel') and not ev('window.heroEffectsTest.inspectUnitAppearance(1).paused')
    report['cases'].append('real-PC-native-grip-channel-Possession-pixels-damage-maxmana-steal-checkpoint-and-order-interruption')
    report['stage'] = 'pc-scepter-retaliation'
    reset([0, 0, 2, 1])
    ev('window.heroEffectsTest.equipScepter()')
    ev('window.heroEffectsTest.nearbyActor(2,100,80)')
    dispatch(3)
    ev('window.heroEffectsTest.issueActorOrder(2,"attack",{target:window.heroEffectsTest.inspect().hero.id})')
    for _ in range(25):
        ev('window.heroEffectsTest.advance(1)')
        if ev('Boolean(window.heroEffectsTest.inspectActor(2).skillState.baneNightmare)'):
            break
    attacker = ev('window.heroEffectsTest.inspectActor(2)')
    reflected_values = [value for value in view()['hero']['skillState']['bane']['nightmares'] if value['target'] == attacker['id']]
    assert reflected_values, {'actor': attacker, 'operations': operations()}
    reflected = reflected_values[0]
    assert reflected['rank'] == 2 and reflected['caster']['definition']['id'] == 'e00E' and reflected['ownerActor'] == 0 and view()['hero']['skillState']['channel']
    report['scepterRetaliation'] = {'entry': reflected, 'sleepPixels': pixels(models['sleep']), 'gripPixels': pixels(models['grip'])}
    browser('screenshot', out / 'original-pc-scepter-grip-retaliation.png')
    report['cases'].append('real-ten-seat-enemy-attack-through-compact-order-triggers-scepter-original-proxy-nightmare-during-grip')
    report['stage'] = 'pc-self-end'
    report['pcSelfEnd'] = self_end('pc')
    report['keyboardSelfEnd'] = self_end('keyboard')
    report['cases'].append('real-mouse-and-trusted-T-nightmare-end12B-no-spell-events-no-mana-or-original-cooldown-reset')
    for width, height in [(844, 390), (390, 844), (1024, 768), (768, 1024)]:
        report['stage'] = 'touch-' + str(width) + 'x' + str(height)
        browser('set', 'viewport', width, height)
        entry = {'viewport': [width, height], 'skills': []}
        for slot, path in [(0, models['curse']), (1, models['sap']), (2, models['sleep']), (3, models['grip'])]:
            ranks = [0, 0, 0, 0]
            ranks[slot] = 1
            before = reset(ranks)
            if slot == 1:
                ev('window.heroEffectsTest.setHeroHealth(10000)')
            receipt = dispatch(slot, 'touch')
            if slot in [0, 3]:
                ev('window.heroEffectsTest.advance(1)')
            after = view()
            if slot == 0:
                assert after['target']['skillState']['baneEnfeeble']['rank'] == 1
            elif slot == 1:
                assert after['target']['hp'] < before['target']['hp'] and after['hero']['hp'] == 19000
            elif slot == 2:
                assert after['target']['skillState']['baneNightmare'] and ev('window.heroEffectsTest.inspectLoops().loops.length') == 1
            else:
                assert after['hero']['skillState']['channel'] and ev('window.heroEffectsTest.inspectUnitAppearance(1).paused') and after['target']['hp'] < before['target']['hp']
            receipt['pixels'] = pixels(path)
            entry['skills'].append(receipt)
            browser('screenshot', out / ('original-touch-' + str(width) + 'x' + str(height) + '-skill-' + str(slot) + '.png'))
        entry['selfEnd'] = self_end('touch')
        entry['bodyPixels'] = pixels('hero')
        entry['portraitPixels'] = pixels('portrait')
        browser('screenshot', out / ('original-touch-' + str(width) + 'x' + str(height) + '-end-awake.png'))
        report['touch'].append(entry)
    report['cases'].append('trusted-phone-pad-both-orientations-all-four-original-spells-and12B-self-end-with-visible-native-models-and-portrait')
    report['stage'] = 'network-and-native-events'
    report['nativeEvents'] = ev('window.baneNativeEvents')
    assert any(value['trusted'] and value['pointerType'] == 'touch' for value in report['nativeEvents'])
    assert any(value['trusted'] and value['type'] == 'keydown' and value['key'].lower() == 't' for value in report['nativeEvents'] if value['key'])
    report['operations'] = operations()
    assert all(value['bytes'] <= 20 for value in report['operations'])
    report['gameplayResources'] = ev('performance.getEntriesByType("resource").map(e=>({name:e.name,type:e.initiatorType,transferSize:e.transferSize,encodedBodySize:e.encodedBodySize}))')
    assert not report['gameplayResources'], report['gameplayResources']
    report['errors'] = view()['errors']
    assert not report['errors'], report['errors']
    report['screenshots'] = {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in out.glob('original-*.png')}
    report['passed'] = True
    report['stage'] = 'complete'
except BaseException as error:
    report['error'] = repr(error)
    report['traceback'] = traceback.format_exc()
    raise
finally:
    if opened and not report['passed']:
        try:
            report['last'] = view()
            report['console'] = browser('console')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError, subprocess.TimeoutExpired):
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    if session is not None:
        subprocess.run(['agent-browser', '--session', session, 'close'], cwd=out, env=env, capture_output=True)
    if host is not None and host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    if host_errors is not None:
        host_errors.close()
    for name in ['profile', 'tmp', 'config', 'cache', 'socket']:
        shutil.rmtree(out / name, ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'stage': report['stage'], 'cases': report['cases']}))
