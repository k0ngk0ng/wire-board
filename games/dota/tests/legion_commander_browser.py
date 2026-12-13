import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import traceback

ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/dota'
ASSETS = BASE / 'assets'
OUT = BASE / 'validation/legion-commander/browser'
DEVICES = {'pc': (1280, 960), 'phone-landscape': (844, 390), 'phone-portrait': (390, 844), 'pad-landscape': (1024, 768), 'pad-portrait': (768, 1024)}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', choices=DEVICES, nargs='+', default=list(DEVICES))
args = parser.parse_args()
OUT.mkdir(parents=True, exist_ok=True)
runtime = Path(tempfile.mkdtemp(prefix='browser-', dir=OUT))
for folder in ('home', 'profile', 'cache', 'config', 'tmp', 's'):
    (runtime / folder).mkdir(exist_ok=True, parents=True)
env = dict(os.environ, HOME=str(runtime / 'home'), TMPDIR=str(runtime / 'tmp'), XDG_CACHE_HOME=str(runtime / 'cache'), XDG_CONFIG_HOME=str(runtime / 'config'), AGENT_BROWSER_HOME=str(runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(OUT))
session = ''
host = None
opened = False
report = {'passed': False, 'scope': 'Registered Legion Commander, local operation loopback with manually stepped frames, production HUD, Three.js and platform audio bridge', 'devices': [], 'physicalDeviceObserved': False, 'nativeRuntimeObserved': False}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def browser(*parts):
    process = subprocess.run(['agent-browser', '--session', session, '--profile', str(runtime / 'profile'), *map(str, parts)], cwd=runtime, env=env, capture_output=True, text=True, timeout=180)
    if process.returncode:
        raise RuntimeError(process.stderr or process.stdout)
    return process.stdout.strip()


def evaluate(script):
    return json.loads(browser('eval', '-b', base64.b64encode(script.encode()).decode(), '--json'))['data']['result']


def action(method, *values, api='registeredEffects'):
    return evaluate('window.' + api + '.' + method + '(' + ','.join(map(json.dumps, values)) + ')')


def probe(method, *values):
    return action(method, *values, api='legionCommanderBrowser')


def click(point, mobile):
    assert len(point) == 2 and min(point) >= 0
    if mobile:
        subprocess.run(['node', str(ROOT / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=runtime, env=env, check=True, timeout=30)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        browser('mouse', 'up', 'left')


def button(name, mobile):
    selector = '[data-command="' + name + '"]:not([disabled])'
    browser('wait', selector, '--timeout', 7000)
    point = evaluate('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
    click(point, mobile)


def screenshot(record, title):
    output = OUT / (record['device'] + '-' + title + '.png')
    browser('screenshot', output)
    record['screenshots'].append({'file': output.name, 'sha256': digest(output.read_bytes())})


def measure(record, name, slot, model, sample=None):
    if sample is None:
        sample = probe('measure', slot, model)
    record['gpu'][name] = {**sample, 'model': model, 'sha256': manifest['assets'][model]['sha256']}
    assert sample['pixels'] >= 4 and sample['maximum'] > 12 and sample['roots'] > 0, (name, sample)
    return sample


def cast(record, slot, mode, mobile):
    ability = skills[slot]
    if mobile:
        button('cast-' + str(slot), True)
    else:
        browser('press', ability['hotkey'].lower())
    before = action('trace')
    assert before['targeting']['intent'], before
    click(probe('self') if mode == 'self' else action('aim', mode), mobile)
    if slot == 0:
        model = ability['effect']['model']
        result = probe('cast', slot, model)
        event = result['event']
        measure(record, 'odds', slot, model, result['sample'])
    else:
        event = action('awaitEvent', 'cast', slot)
    assert event['skill'] == slot and event['source'] == record['initial']['source'], event
    if mode != 'ground':
        assert event['target'] == record['initial']['source' if mode == 'self' else 'target']
    mask = action('inspectCooldown', 'ability', slot, api='dota')
    assert mask['maskPixels'] > 0 and mask['untilFrame'] == event['frame'] + ability['levels'][0]['cooldownMs'] // 50, mask
    record['casts'].append({'event': event, 'maskPixels': mask['maskPixels'], 'untilFrame': mask['untilFrame'], 'targeting': before['targeting']})
    return event


def restore(record, slot):
    if slot < 2:
        key = ['model:AIVS', 'model:AINF'][slot]
        instant = probe('sameFrame', key)
        assert instant['checksum'] == instant['restored']
        assert len(instant['before']) == 1 and instant['before'] == instant['after'], instant
        record.setdefault('sameFrameSounds', {})[key] = instant
    action('step', 1)
    replay = action('replay', slot)
    assert replay['before'] == replay['restored'] and replay['expected'] == replay['actual']
    assert replay['originalSha256'] == replay['restoredSha256'] and len(replay['originalSha256']) == 6
    assert replay['visibleBefore'] == replay['visibleRestored']
    record['checkpoints'].append({'slot': slot, 'digest': replay['restoredSha256'], 'visible': replay['visibleRestored']})


def run_case(record):
    mobile = record['device'] != 'pc'
    width, height = record['viewport']
    browser('set', 'viewport', width, height)
    browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 8000)
    tavern = action('reset', 'legionCommander')
    assert tavern['type'] == hero['tavern'] == 'n01P'
    click(tavern['tavern'], mobile)
    button('pick-legionCommander', mobile)
    start = action('arrange')
    assert start['skills'] == [0, 0, 0, 0]
    probe('prepare')
    button('skills', mobile)
    for slot in range(4):
        button('learn-' + str(slot), mobile)
    button('back', mobile)
    initial = record['initial'] = probe('initial')
    assert initial['skills'] == [1, 1, 1, 1] and initial['body'] == hero['model'] and initial['portrait'] == hero['portrait']
    assert initial['bodyPixels']['pixels'] >= 4 and initial['bodyPixels']['maximum'] > 12
    assert all(icon['painted'] > 0 and icon['different'] == 0 for icon in initial['icons'])
    assert [icon['disabled'] for icon in initial['icons']] == [False, False, True, False]
    screenshot(record, 'learned')

    odds, press, courage, duel = skills
    cast(record, 0, 'ground', mobile)
    result = action('awaitEvent', 'legionOdds', 0)
    assert result['heroes'] == 1 and result['units'] == 0 and result['raw'] == 6000
    assert result['speedLevel'] == 3 and probe('state')['moveSpeedBonus'] == 900
    assert probe('state')['targetHp'] == start['targetHp'] - 4500
    field = record['gpu']['odds']
    assert [sequence.lower() for sequence in field['sequences']] == ['death']
    screenshot(record, 'odds')
    restore(record, 0)
    speed = measure(record, 'speed', 0, odds['speed']['effect']['model'])
    assert speed['roles'][0]['attachedTo'] == start['source']
    cast(record, 1, 'self', mobile)
    pulse = action('awaitEvent', 'legionPressHeal', 1)
    assert pulse['target'] == start['source'] and pulse['healed'] == 3000
    assert probe('state')['attackSpeedBonus'] == 6000
    overhead = measure(record, 'press', 1, press['effect']['model'])
    assert overhead['roles'][0]['attachedTo'] == start['source'] and overhead['roles'][0]['attachment'] == 'overhead'
    chest = measure(record, 'pulse', 1, press['pulse']['model'])
    assert chest['roles'][0]['attachedTo'] == start['source'] and chest['roles'][0]['attachment'] == 'chest'
    screenshot(record, 'press')
    restore(record, 1)
    state = record['spells'] = probe('state')
    assert start['targetHp'] - 4500 <= state['targetHp'] < start['targetHp']
    assert state['prepared'] > 0 and not state['audioErrors']
    for key in ['model:AIVS', 'model:AINF']:
        sound, = [event for event in state['sounds'] if event['key'] == key]
        assert sound['path'] == combat['sounds'][key][0] and sound['spatial'] and sound['accepted'], sound
    record['opponent'] = probe('attack')
    assert record['opponent']['bytes'] <= 20
    roll = action('awaitEvent', 'legionCourageRoll', 2)
    assert roll['success'] and roll['draw'] == roll['threshold'] - 1
    weapon = measure(record, 'courage', 2, courage['effect']['model'])
    assert weapon['roles'][0]['attachedTo'] == start['source'] and weapon['roles'][0]['attachment'] == 'weapon'
    assert probe('state')['attackSpeedBonus'] == 106000
    screenshot(record, 'courage')
    restore(record, 2)
    probe('pauseOpponent')
    cast(record, 3, 'unit', mobile)
    action('step', 2)
    state = record['duel'] = probe('state')
    assert all(state['silenced']) and all(state['noCollision']) and state['locked']
    both = measure(record, 'duel', 3, duel['effect']['model'])
    assert both['roots'] == 2 and all(role['attachment'] == 'overhead' for role in both['roles'])
    assert sorted(role['attachedTo'] for role in both['roles']) == sorted([start['source'], start['target']])
    screenshot(record, 'duel')
    restore(record, 3)
    probe('finishDuel')
    reward = action('awaitEvent', 'legionDuelReward', 3)
    assert reward['target'] == start['source'] and reward['amount'] == 10
    action('step', 1)
    state = record['victory'] = probe('state')
    assert not any(state['noCollision']) and not any(state['silenced'])
    assert state['bonusDamage'] == 1000 and state['targetHp'] == 0
    assert state['rewards'] == [{'text': hero['name'] + duel['winnerText'], 'color': 'rgb(255, 0, 0)', 'visible': True}], state
    screenshot(record, 'victory')
    trace = record['trace'] = action('trace')
    assert not trace['errors'] and trace['lateAssetRequests'] == 0, trace
    assert [op['type'] for op in trace['operations']] == ['pick', 'learn', 'learn', 'learn', 'learn', 'groundCast', 'cast', 'cast']
    assert all(0 < op['bytes'] <= 20 for op in trace['operations'])
    assert trace['pointers'] and all(p['trusted'] and p['kind'] == ('touch' if mobile else 'mouse') for p in trace['pointers'])
    if not mobile:
        assert {'w', 't', 'd'} <= {key['key'] for key in trace['keys'] if key['trusted']}
    record['passed'] = True


try:
    raw = (ASSETS / 'combat.json').read_bytes()
    combat = json.loads(raw)
    manifest_bytes = (ASSETS / 'manifest.json').read_bytes()
    manifest = json.loads(manifest_bytes)
    hero = combat['heroes']['legionCommander']
    skills = [combat['abilities'][ident] for ident in hero['abilities']]
    report.update({'combatSha256': digest(raw), 'manifestSha256': digest(manifest_bytes), 'heroCount': len(combat['heroes'])})
    result = json.loads((OUT.parent / 'match.json').read_bytes())
    assert result['passed'] and result['registered'] and not result['isolated'] and result['combatSha256'] == digest(raw)
    missing = set(combat['heroKits']['legionCommander']['resources']) - set(manifest['assets'])
    assert not missing, sorted(missing)
    session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'legion'], cwd=runtime, env=env, text=True).strip()
    with (OUT / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', str(Path(__file__).with_name('legion_commander_browser_host.mjs'))], cwd=runtime, env=env, text=True, stdout=subprocess.PIPE, stderr=log)
        origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:'), (OUT / 'host.log').read_text()
    browser('set', 'viewport', *DEVICES[args.devices[0]])
    opened = True
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 120000)
    assert not evaluate('document.querySelector("main").dataset.dotaError'), evaluate('document.querySelector(".dota-loading").textContent')
    endpoint = browser('get', 'cdp-url')
    for device in args.devices:
        case = {'device': device, 'viewport': DEVICES[device], 'gpu': {}, 'casts': [], 'screenshots': [], 'checkpoints': [], 'passed': False}
        report['devices'].append(case)
        try:
            run_case(case)
        except Exception:
            case['error'] = traceback.format_exc()
            case['diagnostics'] = action('trace')
            screenshot(case, 'diagnostics')
        (OUT / 'results.json').write_text(json.dumps(report, indent=2) + '\n')
        print(json.dumps({field: case.get(field) for field in ['device', 'passed', 'error']}), flush=True)
        if not case['passed']:
            break
    report['passed'] = len(report['devices']) == len(args.devices) and all(row['passed'] for row in report['devices'])
except Exception:
    report['error'] = traceback.format_exc()
finally:
    if opened:
        try:
            browser('close')
        except RuntimeError as error:
            report['closeError'] = str(error)
    if host:
        host.terminate()
        host.wait(timeout=15)
    shutil.rmtree(runtime)
    (OUT / 'results.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'error': report.get('error')}))
raise SystemExit(0 if report['passed'] else 1)
