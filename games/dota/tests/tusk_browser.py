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
OUT = BASE / 'validation/tusk/browser'
DEVICES = {'pc': (1280, 960)}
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
report = {'passed': False, 'scope': 'Registered Tuskarr, local operation loopback with manually stepped frames, production HUD, Three.js and platform audio bridge', 'devices': [], 'physicalDeviceObserved': False, 'nativeRuntimeObserved': False}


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
    if method == 'state':
        evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
    return action(method, *values, api='tuskBrowser')


def click(point, key='left'):
    assert len(point) == 2 and min(point) >= 0
    browser('mouse', 'move', *point)
    browser('mouse', 'down', key)
    browser('mouse', 'up', key)


def button(name):
    selector = '[data-command="' + name + '"]:not([disabled])'
    browser('wait', selector, '--timeout', 7000)
    browser('click', selector)


def screenshot(record, title):
    output = OUT / (record['device'] + '-' + title + '.png')
    browser('screenshot', output)
    record['screenshots'].append({'file': output.name, 'sha256': digest(output.read_bytes())})


def run_case(record):
    tavern = action('reset', 'tusk')
    assert tavern['type'] == hero['tavern'] == 'n01P'
    click(tavern['tavern'])
    button('pick-tusk')
    action('arrange')
    initial = record['initial'] = probe('arrange')
    button('skills')
    for slot in range(4):
        button('learn-' + str(slot))
    button('back')
    learned = record['learned'] = probe('state')
    assert learned['skills'] == [1,1,1,1] and learned['buttons'] == [True,False]
    assert learned['punchAudio'] and not learned['errors']
    screenshot(record, 'learned')
    browser('press', 'w')
    click(action('aim', 'unit'))
    cast = action('awaitEvent', 'cast', 1)
    assert cast['target'] == initial['target']
    before = record['before'] = probe('state')
    assert before['snow'] == 'loading' and before['buttons'] == [False,True] and not before['hidden']
    click(probe('ally'), 'right')
    action('awaitEvent', 'tuskSnowLoad', 1)
    loaded = record['loaded'] = probe('state')
    packet = record['packet'] = action('trace')['operations'][-1]
    assert (packet['type'],packet['arg'],packet['target'],packet['bytes']) == ('cast',5,initial['ally'],16)
    assert loaded['hidden'] and loaded['paused'] and not loaded['allyDrawn']
    ball = record['gpu']['snowball'] = probe('ball')
    assert ball['pixels'] >= 4 and ball['maximum'] > 12 and ball['timeScaleMilli'] == 2000
    assert ball['path'] == combat['summonedUnits']['h0C3']['model']
    screenshot(record, 'loaded')
    browser('press', 'w')
    release = action('awaitEvent', 'tuskSnowLaunch', 1)
    assert release['passengers'] == 1 and release['speedMilli'] == 557500
    action('step', 5)
    during = record['during'] = probe('state')
    assert during['snow'] == 'rolling' and during['x'] > before['x']
    screenshot(record, 'rolling')
    action('awaitEvent', 'tuskSnowEnd', 1)
    after = record['after'] = probe('state')
    assert after['enemyStun'] > after['frame'] and after['buttons'] == [True,False]
    assert not after['hidden'] and not after['paused'] and after['allyDrawn']
    screenshot(record, 'landed')
    browser('press', 'e')
    click(action('aim', 'ground'))
    action('awaitEvent', 'tuskIceWall', 0)
    wall = record['gpu']['wall'] = probe('crystals')
    assert wall['roots'] == 5 and wall['pixels'] >= 4 and wall['maximum'] > 12
    assert all(row['color'] == [150,150,255] and abs(row['scale'] - 0.6) < 1e-6 and row['path'] == skills[0]['wall']['model'] for row in wall['records'])
    screenshot(record, 'wall')
    replay = record['checkpoint'] = action('replay', 0)
    assert replay['expected'] == replay['actual'] and replay['originalSha256'] == replay['restoredSha256']
    assert replay['visibleBefore'] == replay['visibleRestored']
    trace = record['trace'] = action('trace')
    assert not trace['errors'] and trace['lateAssetRequests'] == 0
    assert all(op['bytes'] <= 20 for op in trace['operations'])
    assert all(pointer['trusted'] and pointer['kind'] == 'mouse' for pointer in trace['pointers'])
    assert {'w','e'} <= {key['key'] for key in trace['keys'] if key['trusted']}
    record['passed'] = True


try:
    raw = (ASSETS / 'combat.json').read_bytes()
    combat = json.loads(raw)
    manifest_bytes = (ASSETS / 'manifest.json').read_bytes()
    manifest = json.loads(manifest_bytes)
    hero = combat['heroes']['tusk']
    skills = [combat['abilities'][ident] for ident in hero['abilities']]
    report.update({'combatSha256': digest(raw), 'manifestSha256': digest(manifest_bytes), 'heroCount': len(combat['heroes'])})
    result = json.loads((OUT.parent / 'match.json').read_bytes())
    assert result['passed'] and result['registered'] and not result['isolated'] and result['combatSha256'] == digest(raw)
    missing = set(combat['heroKits']['tusk']['resources']) - set(manifest['assets'])
    assert not missing, sorted(missing)
    session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'tusk'], cwd=runtime, env=env, text=True).strip()
    with (OUT / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', str(Path(__file__).with_name('tusk_browser_host.mjs'))], cwd=runtime, env=env, text=True, stdout=subprocess.PIPE, stderr=log)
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
