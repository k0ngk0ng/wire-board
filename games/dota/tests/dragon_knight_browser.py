import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/dragon-knight/browser'
for path in [out, out / 'profile', out / 'tmp', out / 'config', out / 'sockets']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str((out / 'sockets').relative_to(root)), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = None
host = None
host_errors = None
report = {'passed': False, 'scope': 'Classic6.83d Dragon Knight original human/three dragon bodies, portraits, shadows, skills and ordinary missiles through actual PC/touch HUD actions', 'stage': 'preflight', 'cases': [], 'forms': [], 'viewports': [], 'nativeRuntimeObserved': False, 'nativeScreenshotParityObserved': False, 'releaseReady': False}


def browser(*args, input_text=None):
    if session is None:
        raise RuntimeError('Dragon Knight browser session is not initialized')
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], input=input_text, cwd=root, env=env, capture_output=True, text=True, timeout=75)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', '--stdin', '--json', input_text=source))['data']['result']


def inspect():
    return ev('window.heroEffectsTest.inspect()')


def render_state():
    return ev('window.heroEffectsTest.inspectForm(0)')


def pixels(phase):
    value = ev('window.heroEffectsTest.visualPixels(' + json.dumps(phase) + ')')
    assert value['pixels'] > 10, value
    return value


def wait_model(path, group='attachments'):
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects[' + json.dumps(group) + '].some(value=>value.path===' + json.dumps(path) + '&&value.painted)', '--timeout', 25000)


def click_command(slot):
    button = ev('window.heroEffectsTest.inspectAbilityCommand(' + str(slot) + ')')
    assert not button['disabled'], button
    browser('find', 'role', 'button', 'click', '--name', button['name'])


def touch_command(slot):
    button = ev('window.heroEffectsTest.inspectAbilityCommand(' + str(slot) + ')')
    assert not button['disabled'], button
    point = ev('(()=>{const b=document.querySelector(' + json.dumps('[data-command="cast-' + str(slot) + '"]') + ').getBoundingClientRect();return [Math.round(b.x+b.width/2),Math.round(b.y+b.height/2)]})()')
    run = subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), str(point[0]), str(point[1])], cwd=root, env=env, capture_output=True, text=True, timeout=30)
    assert run.returncode == 0, run.stderr or run.stdout


def configure_form(rank):
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.configureSkills([1,1,4,1])')
    ev('window.heroEffectsTest.learnSkill(3)')
    ev('window.heroEffectsTest.configureSkills([1,1,4,' + str(rank) + '])')
    ev('window.heroEffectsTest.nearbyEnemy(100)')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')


def assert_form(value, expected):
    definition = value['definition']
    assert definition['id'] == expected['id'], value
    for key in ['model', 'portrait', 'range', 'moveSpeed', 'baseAttackTimeMs', 'baseAttackPointMs', 'attackProjectileSpeed', 'defaultFlyHeightFixed', 'weaponVisual']:
        assert definition[key] == expected[key], (key, definition[key], expected[key])
    assert value['body']['model'] == expected['model'], value
    assert value['portrait']['path'] == expected['portrait'], value
    assert value['portrait']['independentInstance'] and value['portrait']['independentSkeleton'], value
    assert value['portrait']['sequence'].lower().startswith('portrait'), value
    shadow = next(record for record in value['shadows'] if record['key'] == 'dragonKnight')
    for key in ['texture', 'width', 'height', 'onWater']:
        assert shadow[key] == expected['shadow'][key], shadow
    assert round((shadow['x'] - shadow['left']) * 1000) == expected['shadow']['offsetX'] * 1000, shadow
    assert round((shadow['y'] - shadow['bottom']) * 1000) == expected['shadow']['offsetY'] * 1000, shadow


try:
    expected = json.loads((out.parent / 'data.json').read_bytes())
    report['pendingNativeChecks'] = [*expected['pendingNativeChecks'], 'Afrb native release-versus-impact form capture remains unobserved; the current preview checks the active form at impact, independently of the shared captured ordinary weapon splash']
    data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
    assert 'dragonKnight' in data['heroes'], 'Wait for root to extract the complete registered Dragon Knight assets'
    assert data['heroes']['dragonKnight']['id'] == expected['heroSpec']['id']
    assert data['heroes']['dragonKnight']['abilities'] == expected['heroSpec']['abilities']
    report['cases'].append('complete-main-assets-contain-authenticated-original-dragon-knight')
    initialized = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dk'], cwd=root, env=env, capture_output=True, text=True, check=True)
    session = initialized.stdout.strip()
    report['session'] = session
    host_errors = (out / 'host.stderr.log').open('w')
    host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=host_errors, text=True)
    origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:'), origin
    report['origin'] = origin
    report['stage'] = 'browser-loading'
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=dragonKnight')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('snapshot', '-i')
    browser('click', 'main canvas')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().audioState==="running"')
    assert ev('["inspectForm","learnSkill","equipItem"].every(key=>typeof window.heroEffectsTest[key]==="function")'), 'Root-owned form/portrait/shadow/learn/inventory inspection ports are required'
    baseline_requests = ev('performance.getEntriesByType("resource").length')
    report['stage'] = 'original-command-and-human-pixels'
    report['buttons'] = []
    for slot in range(4):
        button = ev('window.heroEffectsTest.inspectAbilityCommand(' + str(slot) + ')')
        assert button['originalPixelsMatch'] and button['grid'] == '3 / ' + str(slot + 1), button
        assert button['disabled'] == (slot == 2), button
        report['buttons'].append(button)
    human = render_state()
    assert human['definition']['id'] == 'Hlgr' and human['body']['model'] == data['heroes']['dragonKnight']['model'], human
    assert human['portrait']['path'] == data['heroes']['dragonKnight']['portrait'], human
    assert human['portrait']['independentInstance'] and human['portrait']['independentSkeleton'], human
    report['human'] = {'render': human, 'bodyPixels': pixels('hero'), 'portraitPixels': pixels('portrait'), 'shadowPixels': pixels('hero-shadow')}
    browser('screenshot', out / 'human-original-body-portrait-shadow.png')
    report['cases'].append('original-command-grid-icons-passive-and-independent-human-body-portrait-shadow-pixels')
    report['stage'] = 'original-breathe-fire'
    ev('window.heroEffectsTest.nearbyEnemy(300)')
    ev('window.heroEffectsTest.setEnemyHealth(2000000)')
    ev('window.heroEffectsTest.castPoint(0,500,0)')
    ev('window.heroEffectsTest.advance(3)')
    ev('window.heroEffectsTest.freezeVisuals(150)')
    fire = expected['abilities']['A03F']['projectile']
    wait_model(fire['model'])
    fire_visual = next(value for value in inspect()['effects']['attachments'] if value['path'] == fire['model'])
    assert fire_visual['sequence'].lower() == 'birth', fire_visual
    report['fire'] = {'visual': fire_visual, 'pixels': pixels(fire['model'])}
    browser('screenshot', out / 'breathe-fire-original-birth.png')
    ev('window.heroEffectsTest.advance(10)')
    fire_end = next(value for value in inspect()['effects']['attachments'] if value['path'] == fire['model'])
    assert fire_end['sequence'].lower() == 'death', fire_end
    assert inspect()['target']['hp'] < 2000000
    report['cases'].append('real-point-fire-original-single-birth-to-death-model-pixels-and-hit')
    for rank, form in enumerate(expected['abilities']['A03G']['forms'], 1):
        report['stage'] = 'dragon-form-' + str(rank)
        configure_form(rank)
        ev('window.heroEffectsTest.setHeroHealth(100000)')
        click_command(1)
        ev('window.heroEffectsTest.freezeVisuals(150)')
        tail = expected['abilities']['A2AI']
        wait_model(tail['effect']['model'])
        origin_tail = next(value for value in inspect()['effects']['attachments'] if value['path'] == tail['effect']['model'])
        assert 'origin' in origin_tail['attachment'].lower(), origin_tail
        before = inspect()
        click_command(3)
        current = inspect()
        assert current['hero']['hp'] == before['hero']['hp'], (before, current)
        assert current['hero']['mana'] == before['hero']['mana'] - 5000, (before, current)
        assert current['hero']['cooldowns'][1] == before['hero']['cooldowns'][1]
        for key in ['STR', 'AGI', 'INT', 'hp', 'mana']:
            assert current['heroStats'][key] == before['heroStats'][key], key
        visible = render_state()
        assert_form(visible, form)
        ev('window.heroEffectsTest.freezeVisuals(150)')
        morph = expected['abilities']['A03G']['effect']
        wait_model(morph['model'])
        entry = {'rank': rank, 'render': visible, 'bodyPixels': pixels('hero'), 'portraitPixels': pixels('portrait'), 'shadowPixels': pixels('hero-shadow'), 'morphPixels': pixels(morph['model']), 'humanTailPixels': pixels(tail['effect']['model'])}
        saved = ev('window.heroEffectsTest.save()')
        ev('window.heroEffectsTest.advance(1)')
        ev('window.heroEffectsTest.restore()')
        assert inspect()['checksum'] == saved
        assert_form(render_state(), form)
        browser('screenshot', out / ('dragon-' + str(rank) + '-body-portrait-shadow.png'))
        ev('window.heroEffectsTest.resumeVisuals()')
        ev('window.heroEffectsTest.moveHero(160,80)')
        moving = render_state()
        assert 'walk' in moving['body']['sequence'].lower(), moving
        assert moving['portrait']['sequence'].lower().startswith('portrait'), moving
        entry['independentWalk'] = moving
        ev('window.heroEffectsTest.pauseCombat()')
        ev('window.heroEffectsTest.nearbyEnemy(400)')
        ev('window.heroEffectsTest.attackUntil("strike",true)')
        ev('window.heroEffectsTest.advance(1)')
        wait_model(form['projectile'], 'flights')
        first = next(value for value in inspect()['effects']['flights'] if value['path'] == form['projectile'])
        assert 'attack' in render_state()['body']['sequence'].lower()
        entry['missilePixels'] = pixels(form['projectile'])
        ev('window.heroEffectsTest.advance(1)')
        second = next(value for value in inspect()['effects']['flights'] if value['path'] == form['projectile'])
        assert round(second['world'][0] * 1000) > round(first['world'][0] * 1000), (first, second)
        entry['flight'] = {'first': first, 'second': second, 'raw': ev('window.heroEffectsTest.inspectOrdinaryFlights()')}
        browser('screenshot', out / ('dragon-' + str(rank) + '-original-ordinary-missile.png'))
        ev('window.heroEffectsTest.attackUntil("attackImpact")')
        impact = inspect()
        assert impact['target']['hp'] < 2000000
        assert impact['target']['skillState']['dragonKnightCorrosion']['source'] == impact['hero']['id']
        if rank == 3:
            frost = expected['abilities']['A03G']['frost']['buff']
            ev('window.heroEffectsTest.resumeVisuals()')
            wait_model(frost['model'])
            entry['frostPixels'] = pixels(frost['model'])
            browser('screenshot', out / 'blue-dragon-original-frost.png')
        ev('window.heroEffectsTest.castSkill(1)')
        ev('window.heroEffectsTest.freezeVisuals(150)')
        wait_model(tail['effect']['model'])
        head = [value for value in inspect()['effects']['attachments'] if value['path'] == tail['effect']['model'] and 'head' in value['attachment'].lower()]
        assert head, inspect()['effects']['attachments']
        entry['dragonTailPixels'] = pixels(tail['effect']['model'])
        ev('window.heroEffectsTest.advance(1)')
        wait_model(tail['stunBuff']['model'])
        entry['stunPixels'] = pixels(tail['stunBuff']['model'])
        assert inspect()['target']['stunUntil'] > inspect()['frame']
        state = inspect()
        remaining = state['hero']['skillState']['dragonKnight']['form']['until'] - state['frame']
        assert remaining > 1
        ev('window.heroEffectsTest.advance(' + str(remaining - 1) + ')')
        assert_form(render_state(), form)
        entry['lastActiveFrame'] = inspect()['frame']
        ev('window.heroEffectsTest.advance(1)')
        restored = render_state()
        assert restored['definition']['id'] == 'Hlgr' and restored['body']['model'] == human['body']['model'], restored
        assert restored['portrait']['path'] == human['portrait']['path'], restored
        entry['restored'] = restored
        browser('screenshot', out / ('dragon-' + str(rank) + '-exact-human-restoration.png'))
        report['forms'].append(entry)
    report['cases'].append('three-original-forms-portraits-shadows-independent-walk-attack-missiles-tail-frost-checkpoint-and-exact-endpoint')
    report['stage'] = 'classic-scepter-and-death'
    configure_form(3)
    scepter = next(ident for ident, item in data['itemCatalog'].items() if item['name'] == "Aghanim's Scepter (Basic)")
    ev('window.heroEffectsTest.equipItem(' + json.dumps(scepter) + ',0)')
    click_command(3)
    assert_form(render_state(), expected['abilities']['A03G']['forms'][2])
    assert len(inspect()['hero']['skills']) == len(expected['heroSpec']['abilities'])
    report['resizeTransitions'] = []
    for width, height in [(390, 844), (844, 390), (768, 1024), (1024, 768)]:
        portrait_before = render_state()['portrait']
        browser('set', 'viewport', width, height)
        browser('wait', '--fn', '(()=>{const c=document.querySelector("main canvas"),p=window.heroEffectsTest.inspectForm(0).portrait;return p&&p.cameraAspectMillionths===Math.round(c.width*0.1/(c.height*0.192)*1000000)})()')
        portrait_after = render_state()['portrait']
        assert portrait_after['key'] == portrait_before['key']
        assert portrait_after['elapsedMs'] >= portrait_before['elapsedMs']
        report['resizeTransitions'].append({'width': width, 'height': height, 'before': portrait_before, 'after': portrait_after})
        browser('screenshot', out / ('portrait-resize-' + str(width) + 'x' + str(height) + '.png'))
    report['cases'].append('active-original-portrait-resizes-through-four-viewports-without-instance-or-animation-reset')
    ev('window.heroEffectsTest.death()')
    assert render_state()['definition']['id'] == 'Hlgr'
    report['cases'].append('classic-scepter-keeps-third-original-dragon-and-death-restores-human')
    report['stage'] = 'trusted-touch-original-ui'
    for width, height in [(390, 844), (844, 390), (768, 1024), (1024, 768)]:
        browser('set', 'viewport', width, height)
        configure_form(3)
        ev('window.heroEffectsTest.inspectAbilityCommand(3)')
        before = inspect()
        touch_command(3)
        assert_form(render_state(), expected['abilities']['A03G']['forms'][2])
        assert inspect()['hero']['mana'] == before['hero']['mana'] - 5000
        touch_command(1)
        ev('window.heroEffectsTest.advance(1)')
        assert inspect()['target']['stunUntil'] > inspect()['frame']
        view = {'width': width, 'height': height, 'render': render_state(), 'bodyPixels': pixels('hero'), 'portraitPixels': pixels('portrait')}
        browser('screenshot', out / ('touch-' + str(width) + 'x' + str(height) + '-original-dragon-tail.png'))
        report['viewports'].append(view)
    report['cases'].append('trusted-phone-and-tablet-touch-portrait-landscape-original-form-tail-pixels-and-ordinary-costs')
    report['gameplayResourceRequests'] = ev('performance.getEntriesByType("resource").length') - baseline_requests
    assert report['gameplayResourceRequests'] == 0, report['gameplayResourceRequests']
    report['errors'] = inspect()['errors']
    assert not report['errors'], report['errors']
    report['stage'] = 'complete'
    report['passed'] = True
except BaseException as error:
    report['error'] = str(error)
    report['traceback'] = traceback.format_exc()
    raise
finally:
    if not report['passed'] and session is not None:
        try:
            report['last'] = inspect()
            report['console'] = browser('console')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError, subprocess.TimeoutExpired):
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    if session is not None:
        subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    if host is not None and host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    if host_errors is not None:
        host_errors.close()
    for name in ['profile', 'tmp', 'config', 'sockets']:
        shutil.rmtree(out / name, ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
