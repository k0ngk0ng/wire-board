import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/viper/browser'
for folder in [out, out / 'profile', out / 'tmp', out / 'config', out / 'cache', out / 'socket']:
    folder.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), XDG_CACHE_HOME=str(out / 'cache'), AGENT_BROWSER_SOCKET_DIR='socket', AGENT_BROWSER_NO_VERSION_CHECK='1')
session = None
host = None
host_errors = None
opened = False
report = {'passed': False, 'scope': 'Classic6.83d Viper original-map Three.js body/portrait/BLP/missile/attachment/audio pixels with actual PC and trusted phone/Pad touch HUD commands', 'clockProfile': 'Explicit50ms DotaMatch fixture frames with natural browser MDX rendering; controlled fixture setup and legal match operations', 'nativeRuntimeObserved': False, 'nativeScreenshotParityObserved': False, 'releaseReady': False, 'stage': 'source-assets', 'cases': [], 'buttons': [], 'touch': []}


def browser(*args, source=None):
    if session is None:
        raise RuntimeError('Viper browser session is not initialized')
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], input=source, cwd=out, env=env, capture_output=True, text=True, timeout=75)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', '--stdin', '--json', source=source))['data']['result']


def wait(source):
    browser('wait', '--fn', source, '--timeout', 20000)


def stage(value):
    report['stage'] = value
    print(json.dumps({'stage': value}), flush=True)


def state():
    return ev('window.heroEffectsTest.inspect()')


def reset(skills, distance=500):
    ev('window.heroEffectsTest.resumeVisuals();window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.configureSkills(' + json.dumps(skills) + ')')
    ev('window.heroEffectsTest.nearbyEnemy(' + str(distance) + ')')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    return state()


def command(slot):
    return ev('window.heroEffectsTest.inspectAbilityCommand(' + str(slot) + ')')


def stats(ident):
    return ev('window.heroEffectsTest.inspectUnitStats(' + str(ident) + ')')


def events(kind=None):
    values = ev('window.heroEffectsTest.inspectEvents()')
    return values if kind is None else [value for value in values if value['kind'] == kind]


def operations():
    return ev('window.heroEffectsTest.inspectOperations()')


def last_operation(previous, kind):
    values = operations()[previous:]
    assert len(values) == 1 and values[0]['type'] == kind, values
    return values[0]


def click_command(slot):
    item = command(slot)
    assert not item['disabled'], item
    browser('find', 'role', 'button', 'click', '--name', item['name'])


def advance(count):
    assert isinstance(count, int) and count >= 0, count
    ev('window.heroEffectsTest.advance(' + str(count) + ')')


def advance_until(source, maximum=60):
    return ev('(()=>{for(let n=0;n<' + str(maximum) + '&&!(' + source + ');n++)window.heroEffectsTest.advance(1);if(!(' + source + '))throw Error("Viper browser rule milestone missing");return window.heroEffectsTest.inspect().frame})()')


def pixels(model, minimum=0):
    if model not in ['hero', 'portrait', 'hero-shadow']:
        wait('(()=>{const e=window.heroEffectsTest.inspect().effects;return [...e.flights,...e.attachments,...e.statuses,...e.skillEffects,...e.bursts].some(v=>v.path===' + json.dumps(model) + '&&v.painted)})()')
    wait('window.heroEffectsTest.visualPixels(' + json.dumps(model) + ').pixels>' + str(minimum))
    result = ev('window.heroEffectsTest.visualPixels(' + json.dumps(model) + ')')
    assert result['pixels'] > minimum, result
    return result


def native_sound(event):
    try:
        browser('wait', '--fn', 'window.heroEffectsTest.inspect().soundEvents.some(value=>value.event===' + json.dumps(event) + ')', '--timeout', 1500)
    except RuntimeError as error:
        if 'Wait timed out' not in str(error):
            raise
    values = [value for value in state()['soundEvents'] if value['event'] == event]
    assert all(value['key'] == 'model:' + event for value in values), values
    report.setdefault('nativeSoundSamples', []).append({'event': event, 'records': values})
    return values


def checkpoint():
    saved = ev('window.heroEffectsTest.save()')
    advance(1)
    played_before_restore = state()['playedSounds']
    ev('window.heroEffectsTest.restore()')
    restored = state()
    assert restored['checksum'] == saved
    assert restored['playedSounds'] == played_before_restore, {'playedBeforeRestore': played_before_restore, 'playedAfterRestore': restored['playedSounds']}
    report.setdefault('checkpointAudio', []).append({'checksum': saved, 'playedBeforeRestore': played_before_restore, 'playedAfterRestore': restored['playedSounds']})
    return saved


def position(slot):
    return ev('(()=>{const r=document.querySelector("[data-command=cast-' + str(slot) + ']").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),width:Math.round(r.width),height:Math.round(r.height)}})()')


def right_click(point):
    browser('mouse', 'move', point['x'], point['y'])
    browser('mouse', 'down', 'right')
    browser('mouse', 'up', 'right')


def gesture(point, duration=80, finish='touchEnd', move=None):
    actions = [{'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchStart', 'touchPoints': [{'x': point['x'], 'y': point['y'], 'id': 1}]}}]
    if move:
        actions.append({'delayMs': 100, 'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchMove', 'touchPoints': [{'x': point['x'] + move[0], 'y': point['y'] + move[1], 'id': 1}]}})
    actions.append({'delayMs': duration, 'method': 'Input.dispatchTouchEvent', 'params': {'type': finish, 'touchPoints': []}})
    result = subprocess.run(['node', 'games/dota/tests/autocast_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), json.dumps(actions)], cwd=root, env=env, capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stderr or result.stdout


def autocast_frame():
    value = ev('window.heroEffectsTest.inspectAutocastCommand(0)')
    assert value['model'] == r'ui\feedback\autocast\ui-modalbuttonon.mdx' and value['painted'] and value['pixels'] > 0, value
    return value


try:
    expected = json.loads((out.parent / 'data.json').read_bytes())
    combat_path = root / '.local/dota/assets/combat.json'
    manifest_path = root / '.local/dota/assets/manifest.json'
    data = json.loads(combat_path.read_bytes())
    manifest = json.loads(manifest_path.read_bytes())
    report['assetHeroCount'] = len(data['heroes'])
    assert 'viper' in data['heroes'], 'Main original assets must contain registered EC77 Viper before browser acceptance'
    hero = data['heroes']['viper']
    assert hero['id'] == 'EC77' and hero['abilities'] == ['A09V', 'A1A3', 'A0MM', 'A080'], hero
    poison, toxin, skin, strike = [data['abilities'][ident] for ident in hero['abilities']]
    required = sorted(set([hero['model'], hero['portrait'], hero['icon'], hero['shadow']['texture'], poison['projectile']['model'], poison['buff']['model'], skin['effect']['model'], skin['buff']['model'], strike['projectile']['model'], strike['buff']['model'], strike['scepter']['nativeItem']['icon'], r'ui\feedback\autocast\ui-modalbuttonon.mdx', *[data['abilities'][ident]['icon'] for ident in hero['abilities']], *[data['abilities'][ident]['researchIcon'] for ident in hero['abilities']], *[path for value in expected['modelAudio'].values() for path in value['paths']]]))
    missing = [path for path in required if path not in manifest['assets']]
    report['missingOriginalResources'] = missing
    assert not missing, missing
    report['source'] = {'combatSha256': hashlib.sha256(combat_path.read_bytes()).hexdigest(), 'manifestSha256': hashlib.sha256(manifest_path.read_bytes()).hexdigest(), 'requiredOriginalResources': {path: manifest['assets'][path]['sha256'] for path in required}}
    report['pendingNativeChecks'] = expected['pendingNativeChecks']
    session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'viper'], cwd=out, env=env, check=True, capture_output=True, text=True).stdout.strip()
    report['session'] = session
    host_errors = (out / 'host.stderr.log').open('w')
    host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=host_errors, text=True)
    origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:'), (out / 'host.stderr.log').read_text()
    report['origin'] = origin
    stage('browser-loading')
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=viper')
    opened = True
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    (out / 'initial-snapshot.txt').write_text(browser('snapshot', '-i') + '\n')
    getters = ['inspectForm', 'learnSkill', 'inspectUnitStats', 'inspectEvents', 'inspectOperations', 'inspectAutocastCommand', 'equipItem']
    assert ev('(' + json.dumps(getters) + ').every(key=>typeof window.heroEffectsTest[key]==="function")'), getters
    browser('click', 'main canvas')
    wait('window.heroEffectsTest.inspect().audioState==="running"')
    baseline = ev('performance.getEntriesByType("resource").length')
    ev('window.viperNativeEvents=[];for(const name of ["pointerdown","pointerup","pointercancel","contextmenu","click"])document.addEventListener(name,event=>window.viperNativeEvents.push({type:name,trusted:event.isTrusted,pointerType:event.pointerType??null,prevented:event.defaultPrevented,command:event.target.closest?.("[data-command]")?.dataset.command??null}))')
    stage('original-body-portrait-icons')
    for slot in range(4):
        item = command(slot)
        assert item['originalPixelsMatch'] and item['grid'] == '3 / ' + str(slot + 1), item
        assert item['disabled'] == (slot in [1, 2]), item
        report['buttons'].append(item)
    rendered = ev('window.heroEffectsTest.inspectForm(0)')
    appearance = ev('window.heroEffectsTest.inspectUnitAppearance(0)')
    assert rendered['body']['model'] == hero['model'] and rendered['portrait']['path'] == hero['portrait'], rendered
    assert rendered['portrait']['independentInstance'] and rendered['portrait']['independentSkeleton'], rendered
    assert rendered['portrait']['sequence'].lower().startswith('portrait'), rendered
    assert appearance['vertexColor'] == [75, 255, 25] and appearance['scaleMilli'] == 1200 and appearance['heightAboveTerrainFixed'] == 150 * 256, appearance
    report['originalBody'] = {'render': rendered, 'appearance': appearance, 'bodyPixels': pixels('hero', 30), 'portraitPixels': pixels('portrait', 30), 'shadowPixels': pixels('hero-shadow')}
    browser('screenshot', out / 'pc-original-viper-body-portrait-shadow-icons.png')
    report['cases'].append('original-netherdragon-independent-portrait-hover150-tint-shadow-gpu-pixels-and-original-four-button-blps')
    stage('ordinary-attack')
    before = reset([0, 0, 0, 0])
    ev('window.heroEffectsTest.attackUntil("strike")')
    ev('window.heroEffectsTest.pauseCombat()')
    flights = ev('window.heroEffectsTest.inspectOrdinaryFlights()')
    assert len(flights) == 1 and flights[0]['projectile']['model'] == hero['projectile'] and not flights[0].get('viperPoison'), flights
    assert flights[0]['projectile']['speed'] == 1200 and flights[0]['projectile']['arcBasisPoints'] == 1500 and flights[0]['projectile']['launchZ'] == 150, flights
    advance(1)
    report['ordinaryAttack'] = {'flight': flights[0], 'pixels': pixels(hero['projectile']), 'launchSounds': native_sound('AICB'), 'checksum': checkpoint()}
    browser('screenshot', out / 'pc-original-orbvenom-ordinary-flight.png')
    advance(12)
    assert state()['target']['hp'] < before['target']['hp'] and not state()['target']['skillState'].get('viperPoison')
    report['ordinaryAttack']['impactSounds'] = native_sound('MPAH')
    report['cases'].append('ordinary1200orbvenom-original150height015arc-flight-impact-native-snd-and-midflight-checkpoint')
    stage('manual-poison-attack')
    before = reset([4, 0, 0, 0])
    target_stats = stats(before['target']['id'])
    previous = len(operations())
    click_command(0)
    report['manualPoisonOperation'] = last_operation(previous, 'cast')
    assert report['manualPoisonOperation']['bytes'] == 16
    ev('window.heroEffectsTest.pauseCombat()')
    flights = ev('window.heroEffectsTest.inspectOrdinaryFlights()')
    assert len(flights) == 1 and flights[0]['viperPoison'] == {'rank': 4, 'manual': True}, flights
    assert flights[0]['projectile']['model'] == poison['projectile']['model'] and flights[0]['projectile']['speed'] == 1500 and flights[0]['projectile']['launchZ'] == 150, flights
    assert state()['hero']['mana'] == before['hero']['mana'] - 2000
    advance(1)
    report['poisonFlight'] = {'flight': flights[0], 'pixels': pixels(poison['projectile']['model']), 'launchSounds': native_sound('ACRL'), 'checkpoint': checkpoint()}
    browser('screenshot', out / 'pc-original-corrosivebreath-poison-flight.png')
    advance_until('!!window.heroEffectsTest.inspect().target.skillState.viperPoison')
    impact = state()
    record = impact['hero']['skillState']['viper']['poisons'][0]
    report['poisonBirth'] = {'pixels': pixels(poison['buff']['model']), 'impactSounds': native_sound('ACRH'), 'nativeBuffSound': native_sound('MCDA')}
    advance(16)
    poisoned = state()
    modifier = next(value for value in poisoned['target']['skillState']['slows'] if value['buff'] == 'B06D')
    assert modifier['moveBasisPoints'] == 4000 and modifier['attackBasisPoints'] == 4000, modifier
    current_stats = stats(poisoned['target']['id'])
    assert current_stats['speed'] == max(100, target_stats['speed'] * 6000 // 10000) and current_stats['interval'] > target_stats['interval'], current_stats
    report['poisonImpact'] = {'state': poisoned, 'stats': current_stats, 'pixels': pixels(poison['buff']['model']), 'checkpoint': checkpoint()}
    browser('screenshot', out / 'pc-original-poisonsting-dual-slow.png')
    advance(record['next'] - state()['frame'] - 1)
    assert not events('viperPoisonTick')
    advance(1)
    assert len(events('viperPoisonTick')) == 1 and events('viperPoisonTick')[0]['amount'] == 2800
    advance(record['until'] - state()['frame'])
    assert len(events('viperPoisonTick')) == 2 and not state()['hero']['skillState']['viper']['poisons']
    assert not any(value['buff'] == 'B06D' for value in state()['target']['skillState']['slows'])
    report['cases'].append('real-PC-manual-poison-single1500physical-flight-original-poisonsting-pixels-dual-slow-two-ticks-cleanup-and-reconstruction')
    stage('nethertoxin-capture')
    before = reset([0, 4, 0, 0])
    ev('window.heroEffectsTest.setEnemyCurrentHealth(1600000)')
    base_stats = stats(before['hero']['id'])
    ev('window.heroEffectsTest.attackUntil("strike")')
    captured = state()
    toxin_event = events('viperNethertoxin')[-1]
    assert toxin_event['life'] == 1600000 and toxin_event['maximumLife'] == 2000000 and toxin_event['amount'] == 20, toxin_event
    assert captured['heroStats']['min'] == base_stats['min'] + 20 and captured['heroStats']['max'] == base_stats['max'] + 20
    command(1)
    report['nethertoxin'] = {'event': toxin_event, 'stats': captured['heroStats'], 'hud': ev('document.querySelector(".dota-unit-details").innerText')}
    browser('screenshot', out / 'pc-original-nethertoxin-start-captured-bonus.png')
    end = captured['hero']['skillState']['viper']['toxinResets'][0]
    advance(end - state()['frame'] - 1)
    assert state()['hero']['skillState']['viper']['toxinDamage'] == 20
    advance(1)
    assert state()['hero']['skillState']['viper']['toxinDamage'] == 0 and state()['heroStats']['min'] == base_stats['min']
    report['cases'].append('original-passive-nethertoxin80percent-equality-start-capture-flat20damage-hud-and350ms-removal')
    stage('corrosive-skin')
    before = reset([0, 0, 1, 0])
    ev('window.heroEffectsTest.learnSkill(2)')
    ev('window.heroEffectsTest.configureSkills([0,0,4,0])')
    target_stats = stats(before['target']['id'])
    settled = ev('window.heroEffectsTest.hurtHero(10000,"magic")')
    assert settled['amount'] == 5625, settled
    current = state()
    entry = current['hero']['skillState']['viper']['skins'][0]
    assert entry['rank'] == 4 and entry['target'] == current['target']['id']
    advance(16)
    current = state()
    arts = [value for value in current['effects']['attachments'] if value['path'] == skin['effect']['model']]
    assert set(value['attachment'].strip().lower().split()[0] for value in arts) == {'chest', 'origin'}, arts
    slow = next(value for value in current['target']['skillState']['slows'] if value['buff'] == 'B0EA')
    assert slow['moveBasisPoints'] == 2500 and slow['attackBasisPoints'] == 2500, slow
    assert stats(current['target']['id'])['speed'] == max(100, target_stats['speed'] * 7500 // 10000)
    report['corrosiveSkin'] = {'damage': settled, 'effects': arts, 'pixels': pixels(skin['effect']['model']), 'checkpoint': checkpoint()}
    browser('screenshot', out / 'pc-original-corrosive-skin-chest-origin.png')
    advance(entry['next'] - state()['frame'])
    assert len(events('viperSkinTick')) == 1 and events('viperSkinTick')[0]['amount'] == 2500
    advance(80)
    assert len(events('viperSkinTick')) == 4 and not state()['hero']['skillState']['viper']['skins']
    assert not any(value['buff'] == 'B0EA' for value in state()['target']['skillState']['slows'])
    report['cases'].append('original-real-learn-skin-aidd5625damage-retaliatory-native-chest-origin-pixels-four-ticks-and-strict-cleanup')
    stage('viper-strike')
    report['strikes'] = []
    for scepter in [False, True]:
        before = reset([0, 0, 0, 3], 600 if scepter else 500)
        if scepter:
            ev('window.heroEffectsTest.equipItem(' + json.dumps(strike['scepter']['nativeItem']['id']) + ',0)')
            before = state()
        previous = len(operations())
        click_command(3)
        operation = last_operation(previous, 'cast')
        assert operation['bytes'] == 16
        ev('window.heroEffectsTest.pauseCombat()')
        launched = state()
        assert launched['hero']['x'] == before['hero']['x'] and launched['hero']['y'] == before['hero']['y']
        assert before['hero']['mana'] - launched['hero']['mana'] == (12500 if scepter else 25000)
        assert launched['hero']['cooldowns'][3] == launched['frame'] + (240 if scepter else 600)
        advance(1)
        value = {'scepter': scepter, 'operation': operation, 'flightPixels': pixels(strike['projectile']['model']), 'launchSounds': native_sound('AESM'), 'flightCheckpoint': checkpoint()}
        browser('screenshot', out / ('pc-original-viper-strike-' + ('scepter' if scepter else 'normal') + '-flight.png'))
        advance_until('!!window.heroEffectsTest.inspect().target.skillState.viperStrike')
        entry = state()['hero']['skillState']['viper']['strikes'][0]
        value['originalBirthPixels'] = pixels(strike['buff']['model'])
        value['originalBirthSound'] = native_sound('AESH')
        advance(7)
        art = next(item for item in state()['effects']['attachments'] if item['path'] == strike['buff']['model'])
        assert art['attachment'].strip().lower().startswith('overhead'), art
        value['overheadPixels'] = pixels(strike['buff']['model'])
        value['slowSteps'] = []
        value['tickEvents'] = []
        previous_tick = 0
        for n in range(1, 6):
            at = entry['beginUs'] // 50000 + n * 20
            advance(at - state()['frame'] - 1)
            modifier = next(item for item in state()['target']['skillState']['slows'] if item['buff'] == 'B001')
            assert modifier['moveBasisPoints'] == 8000 * (5100 - 1000 * (n - 1)) // 5100
            advance(1)
            modifier = next(item for item in state()['target']['skillState']['slows'] if item['buff'] == 'B001')
            expected_slow = 8000 * (5100 - 1000 * n) // 5100
            assert modifier['moveBasisPoints'] == expected_slow and modifier['attackBasisPoints'] == expected_slow, modifier
            observed_ticks = [item for item in events('viperStrikeTick') if item['n'] > previous_tick]
            assert len(observed_ticks) == 1 and observed_ticks[0]['frame'] == at and observed_ticks[0]['amount'] == 14500, observed_ticks
            previous_tick = observed_ticks[0]['n']
            value['tickEvents'].append(observed_ticks[0])
            value['slowSteps'].append({'frame': state()['frame'], 'basisPoints': expected_slow})
            if n == 1:
                value['attachmentCheckpoint'] = checkpoint()
                browser('screenshot', out / ('pc-original-viper-strike-' + ('scepter' if scepter else 'normal') + '-slow.png'))
        assert len(value['tickEvents']) == 5 and all(item['amount'] == 14500 for item in value['tickEvents'])
        advance(entry['until'] - state()['frame'] - 1)
        assert state()['target']['skillState']['viperStrike']
        advance(1)
        assert not state()['hero']['skillState']['viper']['strikes']
        assert not any(item['buff'] == 'B001' for item in state()['target']['skillState']['slows'])
        report['strikes'].append(value)
    report['cases'].append('real-PC-normal-and-I0M7-scepter-strike-original-missile-overhead-pixels-cost-range-clock-five-stepped-slows-and-original-AESM')
    stage('manual-touch-four-viewports')
    report['manualTouch'] = []
    for label, width, height in [('phone-portrait', 390, 844), ('phone-landscape', 844, 390), ('pad-portrait', 768, 1024), ('pad-landscape', 1024, 768)]:
        browser('set', 'viewport', width, height)
        before = reset([1, 0, 0, 1], 200)
        command(0)
        point = position(0)
        assert 0 < point['x'] < width and 0 < point['y'] < height and point['width'] > 0 and point['height'] > 0, point
        previous = len(operations())
        gesture(point)
        manual = last_operation(previous, 'cast')
        assert manual['bytes'] == 16 and manual['arg'] == 0
        ev('window.heroEffectsTest.pauseCombat()')
        advance(1)
        arrow_pixels = pixels(poison['projectile']['model'])
        browser('screenshot', out / (label + '-manual-original-poison.png'))
        reset([0, 0, 0, 1], 200)
        command(3)
        previous = len(operations())
        gesture(position(3))
        ultimate = last_operation(previous, 'cast')
        assert ultimate['bytes'] == 16 and ultimate['arg'] == 3
        ev('window.heroEffectsTest.pauseCombat()')
        advance(1)
        strike_pixels = pixels(strike['projectile']['model'])
        advance_until('!!window.heroEffectsTest.inspect().target.skillState.viperStrike')
        advance(7)
        overhead_pixels = pixels(strike['buff']['model'])
        report['manualTouch'].append({'viewport': label, 'size': [width, height], 'fixtureDistance': 200, 'button': point, 'manual': manual, 'orbPixels': arrow_pixels, 'ultimate': ultimate, 'strikePixels': strike_pixels, 'overheadPixels': overhead_pixels, 'bodyPixels': pixels('hero'), 'portraitPixels': pixels('portrait')})
        browser('screenshot', out / (label + '-manual-original-viper-strike.png'))
    report['cases'].append('trusted-phone-pad-both-orientations-manual-poison-strike-and-original-body-portrait-feedback')
    browser('set', 'viewport', 1280, 720)
    stage('desktop-autocast')
    before = reset([1, 0, 0, 0])
    command(0)
    previous = len(operations())
    right_click(position(0))
    wait('window.heroEffectsTest.inspect().hero.skillState.viper.autocast===true')
    enabled = last_operation(previous, 'autocastOn')
    assert enabled['bytes'] == 12 and state()['hero']['mana'] == before['hero']['mana'] and state()['hero']['order'] == before['hero']['order']
    native_frame = autocast_frame()
    ev('window.heroEffectsTest.attackUntil("strike")')
    ev('window.heroEffectsTest.pauseCombat()')
    flight = ev('window.heroEffectsTest.inspectOrdinaryFlights()')[0]
    assert flight['viperPoison'] == {'rank': 1, 'manual': False} and state()['hero']['mana'] == before['hero']['mana'] - 2000, flight
    advance(1)
    report['desktopAutocast'] = {'enabled': enabled, 'frame': native_frame, 'flight': flight, 'flightPixels': pixels(poison['projectile']['model']), 'checkpoint': checkpoint()}
    browser('screenshot', out / 'pc-original-poison-autocast-frame-flight.png')
    previous = len(operations())
    right_click(position(0))
    wait('window.heroEffectsTest.inspect().hero.skillState.viper.autocast===false')
    disabled = last_operation(previous, 'autocastOff')
    assert disabled['bytes'] == 12
    report['desktopAutocast']['disabled'] = disabled
    report['cases'].append('trusted-PC-contextmenu12byte-on-off-original-mdx-autocast-frame-and-real-auto-physical-orb')
    stage('trusted-touch-four-viewports')
    for label, width, height in [('phone-portrait', 390, 844), ('phone-landscape', 844, 390), ('pad-portrait', 768, 1024), ('pad-landscape', 1024, 768)]:
        browser('set', 'viewport', width, height)
        before = reset([1, 0, 0, 1], 200)
        command(0)
        point = position(0)
        assert 0 < point['x'] < width and 0 < point['y'] < height and point['width'] > 0 and point['height'] > 0, point
        previous = len(operations())
        gesture(point, duration=650)
        wait('window.heroEffectsTest.inspect().hero.skillState.viper.autocast===true')
        enabled = last_operation(previous, 'autocastOn')
        assert enabled['bytes'] == 12 and state()['hero']['mana'] == before['hero']['mana']
        native_frame = autocast_frame()
        previous = len(operations())
        gesture(position(0))
        manual = last_operation(previous, 'cast')
        assert manual['bytes'] == 16 and manual['arg'] == 0
        ev('window.heroEffectsTest.pauseCombat()')
        advance(1)
        orb_pixels = pixels(poison['projectile']['model'])
        browser('screenshot', out / (label + '-original-poison-autocast.png'))
        previous = len(operations())
        gesture(position(0), duration=650)
        wait('window.heroEffectsTest.inspect().hero.skillState.viper.autocast===false')
        disabled = last_operation(previous, 'autocastOff')
        assert disabled['bytes'] == 12
        previous = len(operations())
        gesture(position(0), duration=100, finish='touchCancel')
        assert len(operations()) == previous
        gesture(position(0), duration=650, move=[-30, 0])
        assert len(operations()) == previous
        reset([0, 0, 0, 1], 200)
        command(3)
        previous = len(operations())
        gesture(position(3))
        ultimate = last_operation(previous, 'cast')
        assert ultimate['bytes'] == 16 and ultimate['arg'] == 3
        ev('window.heroEffectsTest.pauseCombat()')
        advance(1)
        strike_pixels = pixels(strike['projectile']['model'])
        advance_until('!!window.heroEffectsTest.inspect().target.skillState.viperStrike')
        advance(7)
        overhead_pixels = pixels(strike['buff']['model'])
        report['touch'].append({'viewport': label, 'size': [width, height], 'fixtureDistance': 200, 'button': point, 'enabled': enabled, 'frame': native_frame, 'manual': manual, 'orbPixels': orb_pixels, 'disabled': disabled, 'ultimate': ultimate, 'strikePixels': strike_pixels, 'overheadPixels': overhead_pixels, 'bodyPixels': pixels('hero'), 'portraitPixels': pixels('portrait')})
        browser('screenshot', out / (label + '-original-viper-strike.png'))
    report['cases'].append('trusted-phone-pad-both-orientations-hold-tap-cancel-move-poison-and-strike-original-body-portrait-feedback')
    report['maxOperationBytes'] = max(value['bytes'] for value in operations())
    assert report['maxOperationBytes'] <= 20
    report['nativeEvents'] = ev('window.viperNativeEvents')
    assert any(value['type'] == 'contextmenu' and value['trusted'] and value['prevented'] for value in report['nativeEvents'])
    assert any(value['type'] == 'pointerdown' and value['trusted'] and value['pointerType'] == 'touch' for value in report['nativeEvents'])
    assert not ev('String(window.getSelection())')
    current = state()
    report['sounds'] = {'events': current['soundEvents'], 'played': current['playedSounds'], 'variants': current['soundVariants'], 'audioState': current['audioState']}
    assert current['audioState'] == 'running' and current['playedSounds'] > 0
    assert all(item['count'] == item['expected'] for item in current['soundVariants'])
    assert report['poisonBirth']['nativeBuffSound']
    report['missingNativeSoundEvents'] = [value['event'] for value in report['nativeSoundSamples'] if not value['records']]
    assert not report['missingNativeSoundEvents'], report['missingNativeSoundEvents']
    report['gameplayResourceRequests'] = ev('performance.getEntriesByType("resource").length') - baseline
    assert report['gameplayResourceRequests'] == 0
    report['errors'] = current['errors']
    assert not report['errors'], report['errors']
    report['screenshots'] = {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in out.glob('*.png') if path.name.startswith(('pc-original-', 'phone-', 'pad-'))}
    report['passed'] = True
    stage('complete')
except BaseException as error:
    report['error'] = str(error)
    report['traceback'] = traceback.format_exc()
    raise
finally:
    if opened and not report['passed']:
        try:
            report['last'] = state()
            report['lastEvents'] = events()
            report['console'] = browser('console')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError, subprocess.TimeoutExpired):
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    if session:
        subprocess.run(['agent-browser', '--session', session, 'close'], cwd=out, env=env, capture_output=True, timeout=30)
    if host and host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    if host_errors:
        host_errors.close()
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
