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
OUT = ROOT / '.local/dota/validation/spirit-breaker/browser'
DEVICES = {'pc': [1280, 960], 'phone-landscape': [844, 390], 'phone-portrait': [390, 844], 'pad-landscape': [1024, 768], 'pad-portrait': [768, 1024]}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
args = parser.parse_args()
OUT.mkdir(parents=True, exist_ok=True)
assets = ROOT / '.local/dota/assets'
combat_raw = (assets / 'combat.json').read_bytes()
manifest_raw = (assets / 'manifest.json').read_bytes()
manifest, combat = json.loads(manifest_raw), json.loads(combat_raw)
report = {'passed': False, 'scope': 'Spirit Breaker production scene with real HUD and compact operation loopback in a controlled DotaMatch', 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'combatSha256': hashlib.sha256(combat_raw).hexdigest(), 'manifestSha256': hashlib.sha256(manifest_raw).hexdigest(), 'cases': []}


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


def run_case(value):
    mobile = value['device'] != 'pc'
    prefix = value['device']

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
        if slot != 1:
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

    chosen = call('reset', 'spiritBreaker')
    assert chosen['type'] == hero['tavern']
    click(chosen['tavern'])
    button('pick-spiritBreaker')
    selection = call('arrange')
    assert selection['hero'] == 'spiritBreaker'
    value['heroPixels'] = call('measureDynamic', selection['source'])
    assert value['heroPixels']['model'] == hero['model']
    button('skills')
    for slot in range(4):
        button('learn-' + str(slot))
    button('back')
    value['icons'] = call('inspectIcons')
    assert all(icon['pixels'] > 0 and icon['channels'] == 0 and icon['passive'] == icon['disabled'] for icon in value['icons'])
    cast(1)
    sample(spells[1]['aura'])
    cast(0)
    sample(spells[0]['trail'])
    markers = sample(spells[0]['marker'])
    assert markers['roots'] == 2 and all(item['attachment'] == 'overhead' for item in markers['roles'])
    capture('charge')
    contact = call('awaitEvent', 'spiritBreakerBash', 2)
    assert contact['origin'] == 'charge' and contact['amount'] > 0
    value['chargeHit'] = contact
    sample(spells[2]['weapon'])
    sample(spells[2]['flak'])
    end = call('awaitEvent', 'spiritBreakerChargeEnd', 0)
    assert end['reason'] == 'impact'
    state = call('inspectBash')
    assert state['stunUntil'] > state['frame'] and state['targetHp'] < selection['targetHp']
    value['chargeCooldown'] = evaluate('window.dota.inspectCooldown("ability",0)')
    assert value['chargeCooldown']['untilFrame'] == end['frame'] + 240 and value['chargeCooldown']['maskPixels'] > 0
    capture('impact')
    cast(3)
    sample(spells[3]['effect'])
    value['netherStrike'] = call('awaitEvent', 'spiritBreakerNetherStrike', 3)
    assert value['netherStrike']['amount'] == 11250
    capture('strike')
    restored = call('replay', 3)
    assert restored['expected'] == restored['actual'] and restored['originalSha256'] == restored['restoredSha256']
    value['replayed'] = len(restored['actual'])
    trace = call('trace')
    value['trace'] = trace
    assert [op['type'] for op in trace['operations']] == ['pick'] + ['learn'] * 4 + ['cast'] * 3
    assert all(op['bytes'] <= 20 for op in trace['operations'])
    assert trace['pointers'] and all(event['trusted'] and event['kind'] == ('touch' if mobile else 'mouse') for event in trace['pointers'])
    if not mobile:
        assert {'r', 'c', 'e'} <= {item['key'] for item in trace['keys'] if item['trusted']}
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
        hero = combat['heroes']['spiritBreaker']
        spells = [combat['abilities'][ability] for ability in hero['abilities']]
        assert all(path in manifest['assets'] for path in combat['heroKits']['spiritBreaker']['resources'])
        session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'bara'], cwd=directory, env=env, text=True).strip()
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
