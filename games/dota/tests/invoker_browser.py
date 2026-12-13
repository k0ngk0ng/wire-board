import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

ROOT = Path(__file__).resolve().parents[3]
ASSETS = ROOT / '.local/dota/assets'
DEVICES = {'pc': (1280, 960), 'phone-landscape': (844, 390), 'phone-portrait': (390, 844), 'pad-landscape': (1024, 768), 'pad-portrait': (768, 1024)}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
args = parser.parse_args()
raw = (ASSETS / 'combat.json').read_bytes()
combat = json.loads(raw)
digest = hashlib.sha256(raw).hexdigest()
manifest = json.loads((ASSETS / 'manifest.json').read_bytes())
out = ROOT / '.local/dota/validation/invoker/browser' / (digest[:12] + '-' + ('all' if len(args.devices) == len(DEVICES) else '-'.join(args.devices)))
for folder in ['home', 's', 'profile', 'tmp', 'config', 'cache']:
    (out / folder).mkdir(exist_ok=True, parents=True)
env = dict(os.environ, HOME=str(out / 'home'), TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(out), AGENT_BROWSER_NO_VERSION_CHECK='1')
report = {'passed': False, 'scope': 'Production HUD, registered hero and original WebGL models, real input with a controlled Match clock and binary loopback', 'heroCount': len(combat['heroes']), 'combatSha256': digest, 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'devices': []}
session = None
host = None


def browser(*parts):
    task = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, parts)], env=env, cwd=out, capture_output=True, text=True, timeout=150)
    if task.returncode:
        raise RuntimeError(task.stderr or task.stdout)
    return task.stdout.strip()


def evaluate(source):
    return json.loads(browser('eval', '-b', base64.b64encode(source.encode()).decode(), '--json'))['data']['result']


def action(method, *values):
    return evaluate('window.registeredEffects.' + method + '(' + ','.join(map(json.dumps, values)) + ')')


def click(point, mobile):
    if mobile:
        subprocess.run(['node', str(ROOT / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], env=env, cwd=out, check=True, capture_output=True, timeout=30)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        browser('mouse', 'up', 'left')


def command(name, mobile):
    selector = '[data-command="' + name + '"]:not([disabled])'
    browser('wait', selector, '--timeout', 6000)
    click(evaluate('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()'), mobile)


def pixels(path):
    result = action('measure', path)
    assert result['roots'] >= 1 and result['pixels'] >= 4 and result['maximum'] > 12, (path, result)
    return {**result, 'model': path, 'sha256': manifest['assets'][path]['sha256']}


def buttons():
    return evaluate("""Array.from(document.querySelectorAll('button[data-command^="cast-"]'),button=>{
      const rect=button.getBoundingClientRect(),x=Math.round(rect.x+rect.width/2),y=Math.round(rect.y+rect.height/2);
      return {slot:Number(button.dataset.command.slice(5)),label:button.getAttribute('aria-label'),center:[x,y],grid:button.style.gridArea,disabled:button.disabled,hit:document.elementFromPoint(x,y)?.closest('[data-command]')?.dataset.command};
    })""")


def run_device(device, record):
    mobile = device != 'pc'
    width, height = DEVICES[device]
    browser('set', 'viewport', width, height)
    browser('wait', '--fn', f'window.dota.inspectLayout().viewport.join(",")==="{width},{height}"', '--timeout', 7000)
    view = action('reset', 'invoker')
    assert view['type'] == 'n0LH'
    click(view['tavern'], mobile)
    command('pick-invoker', mobile)
    initial = action('arrange')
    assert initial['hero'] == 'invoker'
    command('skills', mobile)
    for slot in [0, 1, 2, 3, 3, 3, 3]:
        assert not evaluate("""Boolean(document.querySelector('[data-command="learn-4"]'))""")
        command('learn-' + str(slot), mobile)
    command('back', mobile)
    assert action('state', 0)['skills'] == [1, 1, 1, 4]

    def press(letter):
        slot = 'QWER'.index(letter)
        if mobile:
            command('cast-' + str(slot), True)
        else:
            browser('press', letter.lower())
        action('step', 2)
        op = action('trace')['operations'][-1]
        assert op['type'] == 'cast' and op['arg'] == slot, op

    for key in 'EQQQR':
        press(key)
    record['quas'] = pixels(combat['abilities']['A21Y']['orbVisuals']['A0I1']['model'])
    assert len([row for row in buttons() if row['slot'] >= 5]) == 1
    clock = action('state', 3)
    action('step', max(0, clock['until'] - clock['frame']))
    for key in 'WWWR':
        press(key)
    record['wex'] = pixels(combat['abilities']['A21Y']['orbVisuals']['A0DN']['model'])
    invoked = sorted((row for row in buttons() if row['slot'] >= 5), key=lambda row: row['center'][0])
    record['twoSlots'] = invoked
    assert [row['slot'] for row in invoked] == [5, 14], invoked
    assert invoked[0]['center'][0] < invoked[1]['center'][0]
    assert all(row['hit'] == 'cast-' + str(row['slot']) and not row['disabled'] for row in invoked)
    browser('screenshot', out / (device + '-two-slots.png'))
    click(invoked[1]['center'], mobile)
    click(action('aim', 'unit'), mobile)
    event = action('awaitEvent', 'cast', 14)
    record['second'] = event
    assert event['source'] == initial['source'] and event['target'] == initial['target']
    record['snap'] = pixels(combat['abilities']['A0VZ']['effect']['model'])
    overlay = evaluate('window.dota.inspectCooldown("ability",14)')
    assert overlay['untilFrame'] == event['frame'] + 400 and overlay['maskPixels'] > 0, overlay
    assert action('state', 5)['until'] == 0
    browser('screenshot', out / (device + '-snap.png'))
    command('cast-5', mobile)
    click(action('aim', 'ground'), mobile)
    event = action('awaitEvent', 'cast', 5)
    record['first'] = event
    assert event['source'] == initial['source'] and event['skill'] == 5
    action('step', 20)
    browser('screenshot', out / (device + '-emp.png'))
    record['emp'] = action('awaitEvent', 'invokerEmpHit', 5)
    assert record['emp']['target'] == initial['target'] and record['emp']['mana'] > 0
    for slot in [5, 14]:
        overlay = evaluate('window.dota.inspectCooldown("ability",' + str(slot) + ')')
        assert overlay['untilFrame'] == action('state', slot)['until'] and overlay['maskPixels'] > 0, overlay
    trace = action('trace')
    record['trace'] = trace
    assert [op['arg'] for op in trace['operations'][-2:]] == [14, 5]
    assert all(0 < op['bytes'] <= 20 for op in trace['operations'])
    assert trace['pointers'] and all(item['trusted'] and item['kind'] == ('touch' if mobile else 'mouse') for item in trace['pointers'])
    if not mobile:
        assert {'q', 'w', 'e', 'r'} <= {entry['key'] for entry in trace['keys'] if entry['trusted']}
    assert not trace['errors'] and not trace['lateAssetRequests'], trace
    record['passed'] = True


try:
    hero = combat['heroes']['invoker']
    assert hero['id'] == 'H00U'
    assert all(resource in manifest['assets'] for resource in combat['heroKits']['invoker']['resources'])
    with (out / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', 'games/dota/tests/registered_hero_effects_host.mjs'], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
        origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:')
    session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'invoker'], cwd=out, env=env, check=True, capture_output=True, text=True).stdout.strip()
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
    assert not evaluate('document.querySelector("main").dataset.dotaError')
    endpoint = browser('get', 'cdp-url')
    for device in args.devices:
        case = {'device': device, 'viewport': DEVICES[device], 'passed': False}
        report['devices'].append(case)
        try:
            run_device(device, case)
        except Exception:
            case['error'] = traceback.format_exc()
            case['trace'] = action('trace')
            browser('screenshot', out / (device + '-failed.png'))
        print(json.dumps({key: case.get(key) for key in ['device', 'passed', 'error']}), flush=True)
        (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    assert hashlib.sha256((ASSETS / 'combat.json').read_bytes()).hexdigest() == digest
    report['passed'] = all(record['passed'] for record in report['devices'])
except Exception:
    report['error'] = traceback.format_exc()
finally:
    if session:
        try:
            browser('close')
        except RuntimeError as error:
            report['closeError'] = str(error)
    if host:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'output': str(out), 'passed': report['passed'], 'error': report.get('error')}))
raise SystemExit(0 if report['passed'] else 1)
