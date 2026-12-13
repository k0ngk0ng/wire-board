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
OUT = ROOT / '.local/dota/validation/native-bash-runtime/browser'
DEVICES = {'pc': [1280, 960], 'phone-landscape': [844, 390], 'phone-portrait': [390, 844], 'pad-landscape': [1024, 768], 'pad-portrait': [768, 1024]}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
parser.add_argument('--heroes', nargs='+', choices=['slardar', 'facelessVoid'], default=['slardar', 'facelessVoid'])
args = parser.parse_args()
OUT.mkdir(parents=True, exist_ok=True)
assets = ROOT / '.local/dota/assets'
combat_raw = (assets / 'combat.json').read_bytes()
manifest_raw = (assets / 'manifest.json').read_bytes()
manifest, combat = json.loads(manifest_raw), json.loads(combat_raw)
report = {'passed': False, 'scope': 'Production Three.js, HUD and operation encoding, trusted keyboard and emulated touch with a paused loopback scenario', 'combatSha256': hashlib.sha256(combat_raw).hexdigest(), 'manifestSha256': hashlib.sha256(manifest_raw).hexdigest(), 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'cases': []}


def browser(*parts):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(directory / 'profile'), *map(str, parts)], cwd=directory, env=env, capture_output=True, text=True, timeout=160)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def evaluate(source):
    return json.loads(browser('eval', '-b', base64.b64encode(source.encode()).decode(), '--json'))['data']['result']


def call(method, *values):
    owner = 'bashProbe' if method in ['inspectBash', 'inspectIcons', 'measureDynamic'] else 'registeredEffects'
    return evaluate('window.' + owner + '.' + method + '(' + ','.join(map(json.dumps, values)) + ')')


def click(point, mobile):
    if mobile:
        subprocess.run(['node', str(ROOT / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=directory, env=env, check=True, timeout=30)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        browser('mouse', 'up', 'left')


def button(command, mobile):
    selector = '[data-command="' + command + '"]:not([disabled])'
    browser('wait', selector, '--timeout', 8000)
    point = evaluate('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
    click(point, mobile)


def run_case(value):
    key, mobile = value['hero'], value['device'] != 'pc'
    definition = combat['heroes'][key]
    spells = [combat['abilities'][ability] for ability in definition['abilities']]
    prefix = value['device'] + '-' + key
    chosen = call('reset', key)
    assert chosen['type'] == definition['tavern']
    click(chosen['tavern'], mobile)
    button('pick-' + key, mobile)
    selection = call('arrange')
    assert selection['hero'] == key and selection['skills'] == [0, 0, 0, 0]
    value['heroPixels'] = call('measureDynamic', selection['source'])
    assert value['heroPixels']['model'] == definition['model']
    button('skills', mobile)
    for slot in range(4):
        button('learn-' + str(slot), mobile)
    button('back', mobile)
    value['icons'] = call('inspectIcons')
    for icon in value['icons']:
        assert icon['channels'] == 0 and icon['pixels'] > 0 and icon['disabled'] == icon['passive'], icon
    assert len({icon['y'] for icon in value['icons']}) == 1
    assert all(value['icons'][i]['x'] < value['icons'][i + 1]['x'] for i in range(3))

    def cast(index, aim=None):
        if mobile:
            button('cast-' + str(index), True)
        else:
            browser('press', spells[index]['hotkey'].lower())
        if aim:
            click(call('aim', aim), mobile)
        event = call('awaitEvent', 'cast', index)
        assert event['skill'] == index and event['source'] == selection['source']
        value['casts'].append(event)

    def measure(effect):
        path = effect['model']
        sample = call('measure', path)
        assert sample['pixels'] >= 4 and sample['maximum'] > 12
        value['effects'].append(dict(**sample, model=path, sha256=manifest['assets'][path]['sha256']))

    def capture(label):
        path = OUT / (prefix + '-' + label + '.png')
        browser('screenshot', path)
        assert path.stat().st_size > 1000
        value['screenshots'].append(path.name)

    if key == 'slardar':
        cast(0)
        measure(spells[0]['buff'])
        cast(1)
        measure(spells[1]['stunBuff'])
        state = call('inspectBash')
        assert state['targetHp'] < selection['targetHp'] and state['stunUntil'] > state['frame']
        capture('crush')
        cast(3, 'unit')
        measure(spells[3]['buff'])
        state = call('inspectBash')
        assert any(entry['armorHundredths'] == -1000 for entry in state['armorMods'])
        expected = ['cast', 'cast', 'cast']
    else:
        cast(0, 'unit')
        measure(spells[0]['effect'])
        call('awaitEvent', 'facelessVoidWalkEnd', 0)
        state = call('inspectBash')
        assert state['x'] == -760 * 256 and state['slows'], state
        capture('walk')
        cast(3, 'ground')
        call('step', 2)
        state = call('inspectBash')
        assert state['paused'] and state['detected'] and state['sphere'] == spells[3]['proxy']['model'], state
        value['effects'].append(call('measureDynamic', state['proxy']))
        expected = ['cast', 'groundCast']
    capture('ultimate')
    value['state'] = state
    overlay = evaluate('window.dota.inspectCooldown("ability",3)')
    assert overlay['untilFrame'] == state['until'] and overlay['maskPixels'] > 0, overlay
    value['cooldown'] = {name: overlay.get(name) for name in ['maskPixels', 'untilFrame', 'remainingMs', 'sequence', 'model']}
    restored = call('replay', 3)
    assert restored['expected'] == restored['actual'] and restored['originalSha256'] == restored['restoredSha256']
    value['replayed'] = len(restored['actual'])
    if key == 'facelessVoid':
        call('step', 90)
        after = call('inspectBash')
        assert not after['paused'] and after['proxy'] is None
    trace = call('trace')
    value['trace'] = trace
    assert [op['type'] for op in trace['operations']] == ['pick'] + ['learn'] * 4 + expected, trace
    assert all(op['bytes'] <= 20 for op in trace['operations'])
    assert trace['pointers'] and all(event['trusted'] and event['kind'] == ('touch' if mobile else 'mouse') for event in trace['pointers'])
    if not mobile:
        assert all(event['trusted'] for event in trace['keys']) and len(trace['keys']) >= len(expected)
    assert not trace['errors'] and trace['lateAssetRequests'] == 0
    value['passed'] = True


with tempfile.TemporaryDirectory(dir=OUT, prefix='session-') as temporary:
    directory = Path(temporary)
    for name in ['profile', 'tmp', 'cache', 'config', 'home', 's']:
        (directory / name).mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, HOME=str(directory / 'home'), TMPDIR=str(directory / 'tmp'), AGENT_BROWSER_HOME=str(directory / 'home'), XDG_CACHE_HOME=str(directory / 'cache'), XDG_CONFIG_HOME=str(directory / 'config'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(OUT), AGENT_BROWSER_NO_VERSION_CHECK='1')
    session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'bash51'], cwd=directory, env=env, text=True).strip()
    host = None
    opened = False
    try:
        for hero in args.heroes:
            assert all(path in manifest['assets'] for path in combat['heroKits'][hero]['resources'])
        with (OUT / 'host.log').open('w') as log:
            host = subprocess.Popen(['node', str(ROOT / 'games/dota/tests/native_bash_browser_host.mjs')], cwd=directory, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
            origin = host.stdout.readline().strip()
        assert origin.startswith('http://127.0.0.1:')
        browser('set', 'viewport', *DEVICES[args.devices[0]])
        opened = True
        browser('open', origin)
        browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
        assert not evaluate('document.querySelector("main").dataset.dotaError')
        endpoint = browser('get', 'cdp-url')
        for device in args.devices:
            width, height = DEVICES[device]
            browser('set', 'viewport', width, height)
            browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 8000)
            for hero in args.heroes:
                record = {'passed': False, 'hero': hero, 'device': device, 'viewport': [width, height], 'effects': [], 'casts': [], 'screenshots': []}
                report['cases'].append(record)
                try:
                    run_case(record)
                except Exception:
                    record['error'] = traceback.format_exc()
                    record['diagnostics'] = call('trace')
                    browser('screenshot', OUT / (device + '-' + hero + '-failure.png'))
                    raise
                finally:
                    (OUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
                print(json.dumps({'device': device, 'hero': hero, 'passed': True}), flush=True)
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
