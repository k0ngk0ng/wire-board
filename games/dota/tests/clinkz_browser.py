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
OUT = ROOT / '.local/dota/validation/clinkz/browser'
DEVICES = {'pc': [1280, 960], 'phone-landscape': [844, 390], 'phone-portrait': [390, 844], 'pad-landscape': [1024, 768], 'pad-portrait': [768, 1024]}
parser = argparse.ArgumentParser()
parser.add_argument('--assets', type=Path, default=ROOT / '.local/dota/assets')
parser.add_argument('--expected-combat-sha')
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
args = parser.parse_args()
area = args.assets.resolve()
for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
    (OUT / name).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(OUT / 'home'), TMPDIR=str(OUT / 'tmp'), XDG_CACHE_HOME=str(OUT / 'cache'), XDG_CONFIG_HOME=str(OUT / 'config'), AGENT_BROWSER_HOME=str(OUT / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(OUT))
session = ''
endpoint = ''
origin = ''


def browser(*parts):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(OUT / 'profile'), *map(str, parts)], cwd=OUT, env=env, capture_output=True, text=True, timeout=150)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def evaluate(source):
    return json.loads(browser('eval', '-b', base64.b64encode(source.encode()).decode(), '--json'))['data']['result']


def probe(owner, function, *values):
    return evaluate('window.' + owner + '.' + function + '(' + ','.join(map(json.dumps, values)) + ')')


def point(command):
    selector = '[data-command="' + command + '"]:not([disabled])'
    browser('wait', selector, '--timeout', 6000)
    return evaluate('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')


def click(position, mobile, toggle=False):
    if mobile:
        x, y = position
        inputs = [{'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y, 'id': 1, 'radiusX': 6, 'radiusY': 6}]}}, {'method': 'Input.dispatchTouchEvent', 'params': {'type': 'touchEnd', 'touchPoints': []}, 'delayMs': 750 if toggle else 0}]
        subprocess.run(['node', str(ROOT / 'games/dota/tests/autocast_input.mjs'), endpoint, origin + '/', json.dumps(inputs)], cwd=OUT, env=env, check=True, timeout=20)
    else:
        browser('mouse', 'move', *position)
        browser('mouse', 'down', 'right' if toggle else 'left')
        browser('mouse', 'up', 'right' if toggle else 'left')


def run_device(device, record):
    mobile = device != 'pc'
    width, height = DEVICES[device]
    browser('set', 'viewport', width, height)
    browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 7000)
    tavern = probe('registeredEffects', 'reset', 'clinkz')
    click(tavern['tavern'], mobile)
    click(point('pick-clinkz'), mobile)
    base = probe('clinkzBrowser', 'arrange')
    assert base['key'] == 'clinkz' and base['model'] == hero['model'] and base['visible'], base
    click(point('skills'), mobile)
    for slot in range(4):
        click(point('learn-' + str(slot)), mobile)
    click(point('back'), mobile)
    ids = hero['abilities']
    icons = [abilities[ids[0]]['icon'], abilities[ids[1]]['autocast']['activateIcon'], abilities[ids[2]]['icon'], abilities[ids[3]]['icon']]
    record['icons'] = [probe('clinkzBrowser', 'icon', slot, icon) for slot, icon in enumerate(icons)]
    assert all(item['differingChannels'] == 0 and item['paintedPixels'] > 0 for item in record['icons'])
    click(point('cast-1'), mobile, True)
    record['autoIcon'] = probe('clinkzBrowser', 'icon', 1, abilities[ids[1]]['autocast']['deactivateIcon'])
    assert record['autoIcon']['differingChannels'] == 0
    click(point('cast-1'), mobile, True)

    def cast(slot, aim=None):
        if mobile:
            click(point('cast-' + str(slot)), True)
        else:
            browser('press', abilities[ids[slot]]['hotkey'].lower())
        if aim is not None:
            click(aim, mobile)
        return probe('registeredEffects', 'awaitEvent', 'cast', slot)

    cast(0)
    record['strafe'] = probe('registeredEffects', 'measure', abilities[ids[0]]['buff']['model'])
    assert record['strafe']['pixels'] >= 4 and any(row['attachment'] == 'weapon' for row in record['strafe']['roles'])
    browser('screenshot', OUT / (device + '-strafe.png'))
    event = cast(1, probe('registeredEffects', 'aim', 'unit'))
    assert event['ability'] == 'AHfa' and event['attackAbility'] is True
    record['arrow'] = probe('registeredEffects', 'measure', abilities[ids[1]]['variants'][0]['projectile']['model'])
    assert record['arrow']['pixels'] >= 4
    cast(2)
    probe('registeredEffects', 'step', 12)
    record['wind'] = probe('clinkzBrowser', 'state')
    assert record['wind']['invisible'] and not record['wind']['enemyVisible'] and record['wind']['phasing'], record['wind']
    cast(3, probe('clinkzBrowser', 'targetCreep'))
    record['pact'] = probe('registeredEffects', 'measure', abilities[ids[3]]['casterEffect']['model'])
    assert record['pact']['pixels'] >= 4
    final = probe('clinkzBrowser', 'state')
    assert final['creepHp'] == 0 and final['pactLife'] > 0 and not final['invisible'], final
    browser('screenshot', OUT / (device + '-death-pact.png'))
    trace = probe('registeredEffects', 'trace')
    expected = ['pick'] + ['learn'] * 4 + ['autocastOn', 'autocastOff'] + ['cast'] * 4
    assert [op['type'] for op in trace['operations']] == expected, trace
    assert all(0 < op['bytes'] <= 20 for op in trace['operations'])
    assert all(p['trusted'] for p in trace['pointers']) and any(p['kind'] == ('touch' if mobile else 'mouse') for p in trace['pointers'])
    if not mobile:
        assert {'t', 'r', 'w', 'e'} <= {key['key'] for key in trace['keys'] if key['trusted']}
    assert not trace['errors'] and trace['lateAssetRequests'] == 0, trace
    record.update({'initial': base, 'final': final, 'trace': trace, 'passed': True})


report = {'passed': False, 'scope': 'Production scene, original assets, HUD and binary operations with a discrete DotaMatch fixture clock', 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'cases': []}
host = None
try:
    combat_bytes = (area / 'combat.json').read_bytes()
    combat = json.loads(combat_bytes)
    manifest_bytes = (area / 'manifest.json').read_bytes()
    manifest = json.loads(manifest_bytes)
    report.update({'combatSha256': hashlib.sha256(combat_bytes).hexdigest(), 'manifestSha256': hashlib.sha256(manifest_bytes).hexdigest(), 'heroCount': len(combat['heroes'])})
    if args.expected_combat_sha:
        assert args.expected_combat_sha == report['combatSha256']
    hero = combat['heroes']['clinkz']
    abilities = combat['abilities']
    assert hero['id'] == 'E004' and all(p in manifest['assets'] for p in combat['heroKits']['clinkz']['resources'])
    match = json.loads((OUT.parent / 'match.json').read_bytes())
    assert match['passed'] and match['formal'] and match['combatSha256'] == report['combatSha256']
    assert match['manifestSha256'] == report['manifestSha256']
    session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'clinkz'], cwd=OUT, env=env, text=True).strip()
    with (OUT / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', str(ROOT / 'games/dota/tests/clinkz_browser_host.mjs'), area], cwd=OUT, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
        origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:'), 'Clinkz scene host did not start'
    browser('set', 'viewport', *DEVICES[args.devices[0]])
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
    assert not evaluate('document.querySelector("main").dataset.dotaError')
    endpoint = browser('get', 'cdp-url')
    for device in args.devices:
        case = {'device': device, 'viewport': DEVICES[device], 'passed': False}
        report['cases'].append(case)
        try:
            run_device(device, case)
        except Exception:
            case['error'] = traceback.format_exc()
            case['diagnostics'] = probe('registeredEffects', 'trace')
            browser('screenshot', OUT / (device + '-failure.png'))
            raise
        finally:
            (OUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
        print(json.dumps({'device': device, 'passed': case['passed']}), flush=True)
    report['passed'] = True
except Exception:
    report['error'] = traceback.format_exc()
finally:
    if session:
        try:
            browser('close')
        except Exception:
            report['closeError'] = traceback.format_exc()
    if host:
        host.terminate()
        host.wait(timeout=15)
    for folder in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
        shutil.rmtree(OUT / folder, ignore_errors=True)
    (OUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({k: report.get(k) for k in ['passed', 'heroCount', 'combatSha256', 'error']}))
raise SystemExit(0 if report['passed'] else 1)
