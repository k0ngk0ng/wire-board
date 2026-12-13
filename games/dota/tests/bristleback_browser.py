import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import traceback

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/bristleback/browser'
DEVICES = {'pc': (1280, 960), 'phone-landscape': (844, 390), 'phone-portrait': (390, 844), 'pad-portrait': (768, 1024), 'pad-landscape': (1024, 768)}
parser = argparse.ArgumentParser()
parser.add_argument('--assets', type=Path, required=True)
parser.add_argument('--combat', type=Path, required=True)
parser.add_argument('--sha256', required=True)
parser.add_argument('--devices', choices=DEVICES, nargs='+', default=list(DEVICES))
args = parser.parse_args()
args.assets = args.assets.resolve()
args.combat = args.combat.resolve()
OUT.mkdir(parents=True, exist_ok=True)
runtime = OUT / 'runtime'
for name in ['profile', 'tmp', 'cache', 'config', 'home', 's']:
    (runtime / name).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(runtime / 'home'), TMPDIR=str(runtime / 'tmp'), XDG_CACHE_HOME=str(runtime / 'cache'), XDG_CONFIG_HOME=str(runtime / 'config'), AGENT_BROWSER_HOME=str(runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(OUT))
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'bristleback'], cwd=runtime, env=env, text=True, capture_output=True, check=True).stdout.strip()


def browser(*parts):
    command = ['agent-browser', '--session', session, '--profile', str(runtime / 'profile'), *map(str, parts)]
    run = subprocess.run(command, cwd=runtime, env=env, capture_output=True, text=True, timeout=180)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def evaluate(script):
    payload = base64.b64encode(script.encode()).decode()
    return json.loads(browser('eval', '-b', payload, '--json'))['data']['result']


def action(method, *values, api='registeredEffects'):
    return evaluate('window.' + api + '.' + method + '(' + ','.join(map(json.dumps, values)) + ')')


def click(point, mobile):
    if mobile:
        subprocess.run(['node', str(ROOT / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=runtime, env=env, check=True, timeout=25)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        browser('mouse', 'up', 'left')


def button(command, mobile):
    selector = '[data-command="' + command + '"]:not([disabled])'
    browser('wait', selector, '--timeout', 7000)
    point = evaluate('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
    click(point, mobile)


def snapshot(record, name):
    output = OUT / (record['device'] + '-' + name + '.png')
    browser('screenshot', output)
    record['screenshots'].append({'file': output.name, 'sha256': hashlib.sha256(output.read_bytes()).hexdigest()})


def painted(record, name, model):
    sample = action('measure', model)
    record['gpu'][name] = {'model': model, **sample}
    assert sample['pixels'] >= 4 and sample['maximum'] > 12 and sample['roots'] > 0, (name, sample)
    return sample


def real(value):
    return struct.unpack('<f', struct.pack('<f', value))[0]


def run_case(record):
    mobile = record['device'] != 'pc'
    browser('set', 'viewport', *DEVICES[record['device']])
    width, height = DEVICES[record['device']]
    browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 7000)
    tavern = action('reset', 'bristleback')
    assert tavern['type'] == 'n01P'
    click(tavern['tavern'], mobile)
    button('pick-bristleback', mobile)
    start = action('arrange')
    assert start['skills'] == [0, 0, 0, 0]
    button('skills', mobile)
    for slot in range(4):
        button('learn-' + str(slot), mobile)
    button('back', mobile)
    browser('wait', '[data-command="cast-0"]:not([disabled])', '--timeout', 7000)
    learned = action('inspect', api='bristlebackBrowser')
    assert learned['skills'] == [1, 1, 1, 1]
    modes = {row['key']: row['disabled'] for row in learned['buttons']}
    assert modes == {'cast-0': False, 'cast-1': False, 'cast-2': True, 'cast-3': True}, modes
    record['hud'] = learned['buttons']
    snapshot(record, 'learned')
    if mobile:
        button('cast-0', True)
    else:
        browser('press', 'g')
    click(action('aim', 'unit'), mobile)
    action('awaitEvent', 'cast', 0)
    goo = combat['abilities']['A0FW']['acid']
    painted(record, 'gooFlight', goo['projectile']['visual']['model'])
    record['gooMotion'] = action('motion', goo['projectile']['visual']['model'])
    assert record['gooMotion']['startFixed'] != record['gooMotion']['endFixed']
    snapshot(record, 'goo-flight')
    acid = painted(record, 'gooDebuff', goo['buff']['model'])
    assert any(role['attachment'] == 'chest' and role['attachedTo'] == learned['target'] for role in acid['roles'])
    aura = painted(record, 'warpath', combat['abilities']['A0FV']['aura']['buff']['model'])
    assert any(role['attachment'] == 'chest' and role['attachedTo'] == learned['source'] for role in aura['roles'])
    first = action('inspect', api='bristlebackBrowser')
    assert first['warCount'] == 1 and first['damageBonus'] == 2000 and first['goo']['rank'] == 1
    snapshot(record, 'goo-warpath')
    if mobile:
        button('cast-1', True)
    else:
        browser('press', 'r')
    action('awaitEvent', 'cast', 1)
    second = action('inspect', api='bristlebackBrowser')
    assert second['warCount'] == 2 and second['damageBonus'] == 4000
    assert second['cooldowns'][1] > second['frame']
    assert any(e['kind'] == 'bristlebackQuill' and e['owner'] == learned['source'] and e['source'] != learned['source'] and e['rawHundredths'] == 2000 for e in second['events'])
    spray = combat['abilities']['A0GP']
    painted(record, 'quillFlight', spray['missile']['model'])
    painted(record, 'quillCaster', spray['effect']['model'])
    snapshot(record, 'quill-spray')
    replay = action('replay', 1)
    assert replay['originalSha256'] == replay['restoredSha256'] and replay['expected'] == replay['actual']
    record['replaySha256'] = replay['restoredSha256']
    record['warpath'] = [{'count': row['warCount'], 'attackHundredths': row['damageBonus'], 'deadlines': row['warTimes']} for row in [first, second]]
    for direction, count, basis in [('front', 1, 0), ('side', 1, 800), ('rear', 6, 1600)]:
        attack = action('ordinary', direction, count, api='bristlebackBrowser')
        record['directions'][direction] = {key: attack[key] for key in ['impacts','auto','bytes']}
        for hit in attack['impacts']:
            gain = real(real(basis / 10000) * real(hit['amount'] / 100))
            expected = int(real(real(hit['hpBefore'] / 100) + gain) * 100 + 0.5) if basis else hit['hpBefore']
            assert hit['hpAfter'] == expected - hit['amount'], (direction, hit)
        assert attack['after']['warTimes'] == [at for at in attack['warTimes'] if at > attack['after']['frame']]
        assert attack['after']['cooldowns'][1] == attack['cooldown']
        assert bool(attack['auto']) == (direction == 'rear')
    remaining = max(action('inspect', api='bristlebackBrowser')['warTimes'] or [0])
    frame = action('state', 1)['frame']
    if remaining >= frame:
        action('step', remaining - frame + 1)
    end = action('inspect', api='bristlebackBrowser')
    assert end['warCount'] == 0 and end['damageBonus'] == 0
    trace = action('trace')
    assert not trace['errors'] and trace['lateAssetRequests'] == 0, trace
    assert [op['type'] for op in trace['operations']] == ['pick', 'learn', 'learn', 'learn', 'learn', 'cast', 'cast'], trace
    assert all(op['bytes'] <= 20 for op in trace['operations'])
    assert trace['pointers'] and all(p['trusted'] and p['kind'] == ('touch' if mobile else 'mouse') for p in trace['pointers']), trace
    if not mobile:
        assert {'r','g'} <= {k['key'] for k in trace['keys'] if k['trusted']}
    record['inputs'] = {key: trace[key] for key in ['operations', 'pointers', 'keys', 'lateAssetRequests', 'errors']}
    record['passed'] = True


host = None
opened = False
report = {'passed': False, 'nativeRuntimeObserved': False, 'scope': 'Registered candidate assets, production client/HUD and Three.js, original skill GPU differential, binary loopback and five Chromium pointer/touch viewports', 'cases': []}
try:
    combat_bytes = args.combat.read_bytes()
    combat = json.loads(combat_bytes)
    report['combatSha256'] = hashlib.sha256(combat_bytes).hexdigest()
    report['heroCount'] = len(combat['heroes'])
    assert report['combatSha256'] == args.sha256
    match = json.loads((OUT.parent / 'match.json').read_bytes())
    assert match['passed'] and match['inputs']['formal'] and match['inputs']['combatSha256'] == args.sha256
    manifest_bytes = (args.assets / 'manifest.json').read_bytes()
    manifest = json.loads(manifest_bytes)
    report['manifestSha256'] = hashlib.sha256(manifest_bytes).hexdigest()
    assert match['inputs']['manifestSha256'] == report['manifestSha256']
    assert not set(combat['heroKits']['bristleback']['resources']).difference(manifest['assets'])
    with (OUT / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', 'games/dota/tests/bristleback_browser_host.mjs', str(args.assets), str(args.combat)], cwd=ROOT, env=env, text=True, stdout=subprocess.PIPE, stderr=log)
        origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:'), (OUT / 'host.log').read_text()
    browser('set', 'viewport', *DEVICES[args.devices[0]])
    opened = True
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 120000)
    assert not evaluate('document.querySelector("main").dataset.dotaError'), evaluate('document.querySelector(".dota-loading").textContent')
    endpoint = browser('get', 'cdp-url')
    for device in args.devices:
        case = {'device': device, 'viewport': DEVICES[device], 'passed': False, 'gpu': {}, 'directions': {}, 'screenshots': []}
        report['cases'].append(case)
        try:
            run_case(case)
        except Exception:
            case['error'] = traceback.format_exc()
            case['diagnostics'] = action('trace')
            snapshot(case, 'diagnostics')
        (OUT / 'results.json').write_text(json.dumps(report, indent=2)+'\n')
        print(json.dumps({k:case.get(k) for k in ['device','passed','error']}),flush=True)
        if not case['passed']:
            break
    report['passed'] = len(report['cases']) == len(args.devices) and all(c['passed'] for c in report['cases'])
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
    (OUT / 'results.json').write_text(json.dumps(report, indent=2)+'\n')
print(json.dumps({'passed':report['passed'],'error':report.get('error')}))
raise SystemExit(0 if report['passed'] else 1)
