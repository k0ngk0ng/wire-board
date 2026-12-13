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
OUT = BASE / 'validation/spectre/browser'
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
report = {'passed': False, 'scope': 'Registered Spectre, local operation loopback with manually stepped frames, production HUD, Three.js and platform audio bridge', 'devices': [], 'physicalDeviceObserved': False, 'nativeRuntimeObserved': False}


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
    return action(method, *values, api='spectreBrowser')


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


def command(record, slot, mode, mobile):
    ability = skills[slot]
    if mobile:
        button('cast-' + str(slot), True)
    else:
        browser('press', ability['hotkey'].lower())
    if mode != 'none':
        trace = action('trace')
        assert trace['targeting']['intent'] == mode, trace
        click(action('aim', 'ground'), mobile)
    event = action('awaitEvent', 'cast', slot)
    assert event['source'] == record['initial']['source']
    if slot != 5:
        mask = action('inspectCooldown', 'ability', slot, api='dota')
        assert mask['maskPixels'] > 0 and mask['untilFrame'] == event['frame'] + ability['levels'][0]['cooldownMs'] // 50
        record['casts'].append({'event': event, 'maskPixels': mask['maskPixels'], 'untilFrame': mask['untilFrame']})
    else:
        record['casts'].append({'event': event})
    return event


def restore(record, slot):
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
    tavern = action('reset', 'spectre')
    assert tavern['type'] == hero['tavern'] == 'n005'
    click(tavern['tavern'], mobile)
    button('pick-spectre', mobile)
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
    assert [icon['disabled'] for icon in initial['icons']] == [False, True, True, False, False]
    screenshot(record, 'learned')

    assert initial['icons'][-1]['row'] == '2' and initial['icons'][-1]['column'] == '3'
    dagger, desolate, dispersion, haunt = [skills[i] for i in range(4)]
    launch = command(record, 0, 'mixedCast', mobile)
    action('step', 3)
    missile = record['gpu']['missile'] = probe('unit', 'h003')
    assert missile['speed'] == 857 and missile['path'] == combat['summonedUnits']['h003']['model']
    assert missile['height'] == 65 and missile['pixels'] >= 4 and missile['maximum'] > 12
    action('step', 3)
    moved = record['gpu']['moved'] = probe('unit', 'h003')
    assert moved['x'] > missile['x'] and moved['pixels'] >= 4
    shadow = record['gpu']['paths'] = probe('shadows')
    assert shadow['pixels'] >= 4 and shadow['maximum'] > 12
    assert len(shadow['records']) >= 3 and all(entry['width'] == entry['height'] == 300 and entry['texture'].endswith('shadowflyer.blp') for entry in shadow['records'])
    hit = action('awaitEvent', 'spectreDaggerHit', 0)
    assert hit['target'] == start['target'] and hit['amount'] == 3750
    assert hit['frame'] - launch['frame'] <= 6
    assert probe('state')['hero']['phased']
    screenshot(record, 'dagger')
    restore(record, 0)
    probe('ready')
    if mobile:
        button('attack', True)
    else:
        browser('press', 'a')
    click(action('aim', 'unit'), mobile)
    strike = action('awaitEvent', 'spectreDesolate', 1)
    assert strike['amount'] == 2000 and strike['target'] == start['target']
    overhead = measure(record, 'desolate', 1, desolate['effect']['model'])
    assert overhead['roles'][0]['attachment'] == 'overhead' and overhead['roles'][0]['attachedTo'] == start['target']
    screenshot(record, 'desolate')
    restore(record, 1)
    record['enemy'] = probe('reply')
    assert record['enemy']['bytes'] <= 20
    reflected = action('awaitEvent', 'spectreDispersion', 2)
    assert reflected['amount'] > 0 and reflected['target'] == start['target']
    chest = measure(record, 'dispersion', 2, dispersion['effect']['model'])
    assert chest['roles'][0]['attachment'] == 'chest' and chest['roles'][0]['attachedTo'] == start['target']
    screenshot(record, 'dispersion')
    restore(record, 2)
    cast = command(record, 3, 'none', mobile)
    created = action('awaitEvent', 'spectreImage', 3)
    assert created['target'] == start['target']
    image = probe('state')['image']
    assert image['opacity'] == 50 and image['id'] == created['id']
    restore(record, 3)
    state = probe('state')
    action('step', cast['frame'] + 20 - state['frame'])
    state = record['haunt'] = probe('state')
    assert state['image']['opacity'] == 255 and state['image']['target'] == start['target']
    shade = record['gpu']['image'] = probe('unit', 'E01B')
    assert shade['path'] == hero['model'] and shade['pixels'] >= 4 and shade['maximum'] > 12
    assert state['prepared'] > 0 and state['daggerAudio'] and not state['audioErrors']
    sound = next(event for event in state['sounds'] if event['key'] == haunt['soundKey'])
    assert sound['accepted'] and not sound['spatial']
    screenshot(record, 'haunt')
    event = command(record, 5, 'groundCast', mobile)
    state = record['reality'] = probe('state')
    assert not state['image'] and state['reality']['image'] == image['id']
    assert state['hero']['target'] == start['target'] and state['reality']['frame'] == event['frame']
    screenshot(record, 'reality')
    trace = record['trace'] = action('trace')
    assert not trace['errors'] and trace['lateAssetRequests'] == 0, trace
    assert [op['type'] for op in trace['operations']] == ['pick', 'learn', 'learn', 'learn', 'learn', 'groundCast', 'attack', 'cast', 'groundCast']
    assert all(0 < op['bytes'] <= 20 for op in trace['operations'])
    assert trace['pointers'] and all(p['trusted'] and p['kind'] == ('touch' if mobile else 'mouse') for p in trace['pointers'])
    if not mobile:
        assert {'d', 'a', 't', 'r'} <= {key['key'] for key in trace['keys'] if key['trusted']}
    record['passed'] = True


try:
    raw = (ASSETS / 'combat.json').read_bytes()
    combat = json.loads(raw)
    manifest_bytes = (ASSETS / 'manifest.json').read_bytes()
    manifest = json.loads(manifest_bytes)
    hero = combat['heroes']['spectre']
    skills = {slot: combat['abilities'][ident] for slot, ident in enumerate(hero['abilities'])}
    skills[5] = combat['abilities']['A0HA']
    report.update({'combatSha256': digest(raw), 'manifestSha256': digest(manifest_bytes), 'heroCount': len(combat['heroes'])})
    result = json.loads((OUT.parent / 'match.json').read_bytes())
    assert result['passed'] and result['registered'] and not result['isolated'] and result['combatSha256'] == digest(raw)
    missing = set(combat['heroKits']['spectre']['resources']) - set(manifest['assets'])
    assert not missing, sorted(missing)
    session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'spectre'], cwd=runtime, env=env, text=True).strip()
    with (OUT / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', str(Path(__file__).with_name('spectre_browser_host.mjs'))], cwd=runtime, env=env, text=True, stdout=subprocess.PIPE, stderr=log)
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
