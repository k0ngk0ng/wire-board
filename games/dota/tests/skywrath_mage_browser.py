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
out = ROOT / '.local/dota/validation/skywrath-mage/browser' / (digest[:12] + '-' + ('all' if len(args.devices) == len(DEVICES) else '-'.join(args.devices)))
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


def run_device(device, record):
    mobile = device != 'pc'
    width, height = DEVICES[device]
    browser('set', 'viewport', width, height)
    browser('wait', '--fn', f'window.dota.inspectLayout().viewport.join(",")==="{width},{height}"', '--timeout', 7000)
    view = action('reset', 'skywrathMage')
    assert view['type'] == 'n0GJ'
    click(view['tavern'], mobile)
    command('pick-skywrathMage', mobile)
    initial = action('arrange')
    assert initial['hero'] == 'skywrathMage'
    command('skills', mobile)
    for slot in range(4):
        command('learn-' + str(slot), mobile)
    command('back', mobile)
    assert action('state', 0)['skills'] == [1, 1, 1, 1]
    record['spells'] = []
    for slot, ident in enumerate(hero['abilities']):
        definition = combat['abilities'][ident]
        entry = {'id': ident}
        record['spells'].append(entry)
        if mobile:
            command('cast-' + str(slot), True)
        else:
            browser('press', definition['hotkey'].lower())
        if definition['target'] != 'none':
            click(action('aim', 'ground' if slot == 3 else 'unit'), mobile)
        event = action('awaitEvent', 'cast', slot)
        entry['cast'] = event
        assert event['source'] == initial['source'] and event['skill'] == slot
        if slot < 2:
            path = definition['projectile']['model']
            entry['flight'] = pixels(path)
            entry['motion'] = action('motion', path)
            assert entry['motion']['startFixed'] != entry['motion']['endFixed']
        if slot == 3:
            entry['flare'] = pixels(definition['effect']['model'])
        if slot != 2:
            entry['hit'] = action('awaitEvent', ['skywrathBoltHit', 'skywrathClapHit', '', 'skywrathFlarePulse'][slot], slot)
            if slot == 3:
                assert initial['target'] in entry['hit']['targets']
            else:
                assert entry['hit']['target'] == initial['target'] and entry['hit']['amount'] > 0
        if slot in [1, 2]:
            entry['buff'] = pixels(definition['buff']['model'])
            assert any(row['attachment'] == 'overhead' and row['attachedTo'] == initial['target'] for row in entry['buff']['roles'])
        entry['state'] = action('state', slot)
        if slot == 1:
            assert any(item['buff'] == 'B0FY' for item in entry['state']['slows'])
        if slot == 2:
            assert entry['state']['silenced']
        overlay = evaluate('window.dota.inspectCooldown("ability",' + str(slot) + ')')
        assert overlay['untilFrame'] == event['frame'] + definition['levels'][0]['cooldownMs'] // 50 and overlay['maskPixels'] > 0, overlay
        entry['maskPixels'] = overlay['maskPixels']
        browser('screenshot', out / (device + '-' + ident + '.png'))
        comparison = action('replay', slot)
        assert comparison['visibleBefore'] == comparison['visibleRestored']
        assert comparison['originalSha256'] == comparison['restoredSha256'] and len(comparison['originalSha256']) == 6
        assert comparison['before'] == comparison['restored'] and comparison['expected'] == comparison['actual']
        entry['replay'] = comparison
    trace = action('trace')
    record['trace'] = trace
    assert [item['type'] for item in trace['operations']] == ['pick', 'learn', 'learn', 'learn', 'learn', 'cast', 'cast', 'cast', 'groundCast']
    assert all(0 < item['bytes'] <= 20 for item in trace['operations'])
    assert trace['pointers'] and all(item['trusted'] and item['kind'] == ('touch' if mobile else 'mouse') for item in trace['pointers'])
    if not mobile:
        assert {'c', 't', 'r', 'e'} <= {entry['key'] for entry in trace['keys'] if entry['trusted']}
    assert not trace['errors'] and not trace['lateAssetRequests'], trace
    record['passed'] = True


try:
    hero = combat['heroes']['skywrathMage']
    assert hero['id'] == 'H0DO'
    assert all(resource in manifest['assets'] for resource in combat['heroKits']['skywrathMage']['resources'])
    with (out / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', 'games/dota/tests/registered_hero_effects_host.mjs'], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
        origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:')
    session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'skywrath'], cwd=out, env=env, check=True, capture_output=True, text=True).stdout.strip()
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
