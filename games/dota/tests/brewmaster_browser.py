import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import traceback

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/brewmaster/browser'
DEVICES = {'pc': [1280, 960], 'phone-landscape': [844, 390], 'phone-portrait': [390, 844], 'pad-landscape': [1024, 768], 'pad-portrait': [768, 1024]}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
args = parser.parse_args()
OUT.mkdir(parents=True, exist_ok=True)
assets = ROOT / '.local/dota/assets'
combat_raw = (assets / 'combat.json').read_bytes()
manifest_raw = (assets / 'manifest.json').read_bytes()
manifest, combat = json.loads(manifest_raw), json.loads(combat_raw)
report = {'passed': False, 'scope': 'Real Brewmaster HUD, trusted input and compact operation loopback in a stepped DotaMatch with Scepter and controlled unit positions before Split. Touch with a held Shift key also uses keyboard input.', 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'combatSha256': hashlib.sha256(combat_raw).hexdigest(), 'manifestSha256': hashlib.sha256(manifest_raw).hexdigest(), 'cases': []}


def browser(*parts):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(directory / 'profile'), *map(str, parts)], cwd=directory, env=env, capture_output=True, text=True, timeout=160)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def evaluate(source):
    return json.loads(browser('eval', '-b', base64.b64encode(source.encode()).decode(), '--json'))['data']['result']


def call(method, *values):
    owner = 'bashProbe' if method in ['inspectBash', 'inspectIcons', 'measureDynamic'] else 'registeredEffects'
    if method in ['splitSetup', 'spiritState', 'spiritAim', 'waitSpirit', 'pointAim']:
        owner = 'brewProbe'
    return evaluate('window.' + owner + '.' + method + '(' + ','.join(map(json.dumps, values)) + ')')


def run_case(value):
    mobile = value['device'] != 'pc'
    prefix = value['device']
    value.update({'selections': [], 'masks': [], 'spiritCasts': [], 'targets': []})

    def click(point):
        if mobile:
            subprocess.run(['node', str(ROOT / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=directory, env=env, check=True, timeout=30)
        else:
            browser('mouse', 'move', *point)
            browser('mouse', 'down', 'left')
            browser('mouse', 'up', 'left')

    def button(command):
        selector = '[data-command="' + command + '"]:not([disabled])'
        browser('wait', selector, '--timeout', 8000)
        click(evaluate('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()'))

    def cast(slot):
        if mobile:
            button('cast-' + str(slot))
        else:
            browser('press', spells[slot]['hotkey'].lower())
        if slot == 1:
            click(call('aim', 'unit'))
        event = call('awaitEvent', 'cast', slot)
        assert event['skill'] == slot and event['source'] == selection['source']
        value['casts'].append(event)

    def sample(artifact):
        path = artifact['model']
        pixels = call('measure', path)
        assert pixels['pixels'] >= 4 and pixels['maximum'] > 12, pixels
        value['effects'].append(dict(**pixels, model=path, sha256=manifest['assets'][path]['sha256']))
        return pixels

    def capture(label):
        filename = OUT / (prefix + '-' + label + '.png')
        browser('screenshot', filename)
        assert filename.stat().st_size > 1000
        value['screenshots'].append(filename.name)

    def select_spirit(unit, expected, hold=False):
        click(call('spiritAim', unit))
        browser('wait', '--fn', 'window.dota.inspect().selection.units.includes(' + str(unit) + ')', '--timeout', 4000)
        record = call('spiritState', unit)
        assert record['selected'] == unit
        icons = record['icons']
        assert [row['abilityId'] for row in icons] == expected, record
        assert [row['command'] for row in icons] == list(range(len(expected)))
        assert all(row['channels'] == 0 and row['pixels'] > 0 and row['icon'] in manifest['assets'] for row in icons)
        assert all(row['disabled'] == (row['until'] > record['frame']) for row in icons)
        assert len({row['grid'] for row in icons}) == len(expected)
        assert len({tuple(row['center']) for row in icons}) == len(expected)
        value['selections'].append({'unit': unit, 'frame': record['frame'], 'icons': icons})
        if hold:
            button('hold')
        return record

    def command(unit, slot, queued=False):
        before = call('spiritState', unit)
        descriptor = next(item for item in before['available'] if item['command'] == slot)
        assert descriptor['until'] <= before['frame']
        key = combat['abilities'][descriptor['abilityId']]['hotkey'].lower()
        if mobile:
            button('unit-cast-' + str(slot))
        else:
            browser('press', key)
        if descriptor['target'] != 'none':
            point = call('pointAim') if descriptor['target'] == 'point' else call('aim', 'unit')
            if not mobile:
                browser('mouse', 'move', *point)
            browser('wait', '--fn', 'window.dota.inspect().targeting.intent==="owned"', '--timeout', 4000)
            value['targets'].append({'ability': descriptor['abilityId'], 'point': point, 'targeting': evaluate('window.dota.inspect().targeting')})
            if queued:
                browser('keydown', 'Shift')
            try:
                click(point)
            finally:
                if queued:
                    browser('keyup', 'Shift')
        after = call('spiritState', unit)
        assert len(after['operations']) == len(before['operations']) + 1
        op = after['operations'][-1]
        assert op['unit'] == unit and op['arg'] == slot and op.get('queue', False) == queued, op
        assert op['type'] == {'none': 'unitAbilityOrder', 'unit': 'unitAbilityTarget', 'point': 'unitAbilityPoint'}[descriptor['target']]
        assert op['bytes'] == (16 if descriptor['target'] == 'none' else 20)
        if descriptor['target'] == 'unit':
            assert op['target'] == selection['target']
        if descriptor['target'] == 'point':
            assert abs(op['x'] + 660) <= 30 and abs(op['y'] - 832) <= 30
        return after

    def release(unit, ability):
        event = call('waitSpirit', unit, 'brewmasterOwnedCast', ability)
        assert event['source'] == unit and event['ability'] == ability
        value['spiritCasts'].append(event)
        return event

    def mask(unit, slot, event):
        expression = 'window.dota.inspectCooldown("owned",' + str(slot) + ')'
        browser('wait', '--fn', expression + '.maskPixels>0', '--timeout', 5000)
        sample_data = evaluate(expression)
        assert sample_data['abilityId'] == event['ability'] and sample_data['known']
        assert sample_data['beginFrame'] == event['frame']
        assert sample_data['durationMs'] == combat['abilities'][event['ability']]['levels'][event['rank'] - 1]['cooldownMs']
        assert sample_data['remainingMs'] > 0 and sample_data['gpuPaints'] > 0 and sample_data['maskPixels'] > 0
        assert ':' + str(unit) + ':owned:' in sample_data['identity']
        assert not sample_data['errors']
        value['masks'].append(sample_data)
        return sample_data

    chosen = call('reset', 'brewmaster')
    assert chosen['type'] == hero['tavern']
    click(chosen['tavern'])
    button('pick-brewmaster')
    selection = call('arrange')
    assert selection['hero'] == 'brewmaster'
    value['heroPixels'] = call('measureDynamic', selection['source'])
    assert value['heroPixels']['model'] == hero['model']
    button('skills')
    for slot in range(4):
        button('learn-' + str(slot))
    button('back')
    browser('wait', '[data-command="cast-0"] canvas', '--timeout', 8000)
    value['icons'] = call('inspectIcons')
    assert all(icon['pixels'] > 0 and icon['channels'] == 0 and icon['passive'] == icon['disabled'] for icon in value['icons'])
    cast(0)
    sample(spells[0]['effect'])
    sample(spells[0]['buff'])
    capture('clap')
    cast(1)
    sample(spells[1]['projectile'])
    value['haze'] = call('awaitEvent', 'brewmasterHaze', 1)
    sample(spells[1]['buff'])
    capture('haze')
    value['cooldown'] = evaluate('window.dota.inspectCooldown("ability",1)')
    assert value['cooldown']['maskPixels'] > 0
    value['setup'] = call('splitSetup')
    assert value['setup']['ability'] == 'A1B6'
    cast(3)
    split = call('awaitEvent', 'brewmasterSplit', 3)
    value['split'] = split
    assert split['scepter']
    sample(spells[3]['special'])
    value['summons'] = [call('measureDynamic', ident) for ident in split['units']]
    assert [row['model'] for row in value['summons']] == [combat['summonedUnits'][key]['model'] for key in spells[3]['levels'][0]['units']]
    sample(spells[3]['fire'])
    capture('split')
    fire, storm, earth = split['units']
    storm_skills = ['Adsm', 'ACcy', 'ANwk', 'Acdh']
    earth_skills = ['ACtb', 'A06M']
    select_spirit(earth, earth_skills, True)
    select_spirit(fire, [], True)
    capture('fire')
    select_spirit(storm, storm_skills, True)
    command(storm, 1)
    queued = value['queued'] = command(storm, 0, True)
    assert queued['cast']['id'] == 'ACcy' and queued['cast']['releaseAt'] > queued['frame']
    assert [entry['type'] for entry in queued['queue']] == ['unitAbilityPoint']
    assert [row['kind'] for row in queued['keys'] if row['trusted'] and row['key'] == 'Shift'][-2:] == ['keydown', 'keyup']
    capture('queued')
    restored = call('replay', 3)
    assert restored['expected'] == restored['actual'] and restored['originalSha256'] == restored['restoredSha256']
    value['replayed'] = len(restored['actual'])
    cyclone = release(storm, 'ACcy')
    call('step', 2)
    if call('spiritState', storm)['selected'] != storm:
        select_spirit(storm, storm_skills)
    sample(combat['abilities']['ACcy']['effect'])
    value['lifted'] = call('spiritState', storm)
    assert value['lifted']['paused'] and value['lifted']['height'] > 0
    assert value['lifted']['cast']['id'] == 'Adsm' and not value['lifted']['queue']
    started = next(row for row in value['lifted']['events'] if row['kind'] == 'queuedOrderStart')
    assert started['n'] > cyclone['n'] and started['type'] == 'unitAbilityPoint'
    previous = mask(storm, 1, cyclone)
    capture('cyclone')
    dispel = release(storm, 'Adsm')
    assert dispel['frame'] > cyclone['frame']
    sample(combat['abilities']['Adsm']['effect'])
    assert not call('spiritState', storm)['paused']
    mask(storm, 0, dispel)
    capture('dispel')
    command(storm, 3)
    haze = release(storm, 'Acdh')
    sample(spells[1]['projectile'])
    call('waitSpirit', storm, 'brewmasterHaze')
    mask(storm, 3, haze)
    select_spirit(earth, earth_skills)
    assert evaluate('window.dota.inspectCooldown("owned",1).maskPixels') == 0
    command(earth, 0)
    boulder = release(earth, 'ACtb')
    sample(combat['abilities']['ACtb']['projectile'])
    call('waitSpirit', earth, 'brewmasterBoulder')
    sample(combat['abilities']['ACtb']['buff'])
    mask(earth, 0, boulder)
    capture('boulder')
    command(earth, 1)
    clap = release(earth, 'A06M')
    sample(spells[0]['effect'])
    mask(earth, 1, clap)
    capture('earth')
    select_spirit(storm, storm_skills)
    assert mask(storm, 1, cyclone)['identity'] == previous['identity']
    command(storm, 2)
    wind = release(storm, 'ANwk')
    call('step', 12)
    assert call('spiritState', storm)['invisible']
    mask(storm, 2, wind)
    capture('wind')
    trace = call('trace')
    value['trace'] = trace
    assert [op['type'] for op in trace['operations']] == ['pick'] + ['learn'] * 4 + ['cast'] * 3 + ['unitHold'] * 3 + ['unitAbilityTarget', 'unitAbilityPoint', 'unitAbilityTarget', 'unitAbilityTarget', 'unitAbilityOrder', 'unitAbilityOrder']
    assert not any(row['kind'] in ['queuedOrderRejected', 'rejected'] for row in call('spiritState', storm)['events'])
    assert all(op['bytes'] <= 20 for op in trace['operations'])
    assert trace['pointers'] and all(event['trusted'] and event['kind'] == ('touch' if mobile else 'mouse') for event in trace['pointers'])
    if not mobile:
        assert {'c', 'd', 'r', 'w', 'e', 'shift'} <= {item['key'] for item in trace['keys'] if item['trusted']}
    assert not trace['errors'] and trace['lateAssetRequests'] == 0
    value['passed'] = True


with tempfile.TemporaryDirectory(dir=OUT, prefix='session-') as temporary:
    directory = Path(temporary)
    for name in ['profile', 'tmp', 'cache', 'config', 'home', 's']:
        (directory / name).mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, HOME=str(directory / 'home'), TMPDIR=str(directory / 'tmp'), AGENT_BROWSER_HOME=str(directory / 'home'), XDG_CACHE_HOME=str(directory / 'cache'), XDG_CONFIG_HOME=str(directory / 'config'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(OUT), AGENT_BROWSER_NO_VERSION_CHECK='1')
    host = None
    opened = False
    try:
        hero = combat['heroes']['brewmaster']
        spells = [combat['abilities'][ability] for ability in hero['abilities']]
        assert all(path in manifest['assets'] for path in combat['heroKits']['brewmaster']['resources'])
        session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'brewmaster'], cwd=directory, env=env, text=True).strip()
        with (OUT / 'host.log').open('w') as log:
            host = subprocess.Popen(['node', str(ROOT / 'games/dota/tests/brewmaster_browser_host.mjs')], cwd=directory, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
            host_info = json.loads(host.stdout.readline())
            origin = host_info['origin']
            assert host_info['combatSha256'] == report['combatSha256'] and host_info['manifestSha256'] == report['manifestSha256']
            report['clientSha256'] = host_info['clientSha256']
        assert origin.startswith('http://127.0.0.1:')
        browser('set', 'viewport', *DEVICES[args.devices[0]])
        opened = True
        browser('open', origin)
        browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
        assert not evaluate('document.querySelector("main").dataset.dotaError'), evaluate('document.querySelector(".dota-loading")?.textContent ?? document.querySelector("main").dataset.dotaError')
        endpoint = browser('get', 'cdp-url')
        for device in args.devices:
            width, height = DEVICES[device]
            browser('set', 'viewport', width, height)
            browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 8000)
            record = {'passed': False, 'device': device, 'viewport': [width, height], 'effects': [], 'casts': [], 'screenshots': []}
            report['cases'].append(record)
            try:
                run_case(record)
            except Exception:
                record['error'] = traceback.format_exc()
                record['diagnostics'] = call('trace')
                browser('screenshot', OUT / (device + '-failure.png'))
                raise
            finally:
                (OUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
            print(json.dumps({'device': device, 'passed': True}), flush=True)
        report['passed'] = True
    except Exception:
        report['error'] = traceback.format_exc()
    finally:
        if opened:
            try:
                browser('close')
            except Exception:
                report['closeError'] = traceback.format_exc()
        if host:
            host.terminate()
            host.wait(timeout=20)
        (OUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({key: report.get(key) for key in ['passed', 'combatSha256', 'error']}))
raise SystemExit(0 if report['passed'] else 1)
