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
OUT = ROOT / '.local/dota/validation/magnus/browser'
DEVICES = {'pc': [1280, 960], 'phone-landscape': [844, 390], 'phone-portrait': [390, 844], 'pad-landscape': [1024, 768], 'pad-portrait': [768, 1024]}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
args = parser.parse_args()
OUT.mkdir(parents=True, exist_ok=True)
assets = ROOT / '.local/dota/assets'
combat_raw = (assets / 'combat.json').read_bytes()
manifest_raw = (assets / 'manifest.json').read_bytes()
manifest, combat = json.loads(manifest_raw), json.loads(combat_raw)
report = {'passed': False, 'scope': 'Magnataur production scene with real HUD and compact operation loopback in a controlled DotaMatch', 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'combatSha256': hashlib.sha256(combat_raw).hexdigest(), 'manifestSha256': hashlib.sha256(manifest_raw).hexdigest(), 'cases': []}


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
        if slot == 1:
            click(evaluate('window.dota.inspect().visibleObjects.find(value=>value.kind==="hero"&&value.team===0).selectionScreen'))
        if slot in [0, 2]:
            click(call('aim', 'point'))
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

    chosen = call('reset', 'magnus')
    assert chosen['type'] == hero['tavern']
    click(chosen['tavern'])
    button('pick-magnus')
    selection = call('arrange')
    assert selection['hero'] == 'magnus'
    value['heroPixels'] = call('measureDynamic', selection['source'])
    assert value['heroPixels']['model'] == hero['model']
    button('skills')
    for slot in range(4):
        button('learn-' + str(slot))
    button('back')
    value['icons'] = call('inspectIcons')
    assert all(icon['pixels'] > 0 and icon['channels'] == 0 and icon['passive'] == icon['disabled'] for icon in value['icons'])
    cast(1)
    hands = sample(spells[1]['buff'])
    assert hands['roots'] == 2
    cast(0)
    sample(spells[0]['projectile'])
    capture('shockwave')
    value['waveHit'] = call('awaitEvent', 'magnusShockwaveHit', 0)
    assert value['waveHit']['amount'] == 5625
    cast(2)
    sample(spells[2]['tusk'])
    value['catch'] = call('awaitEvent', 'magnusSkewerCatch', 2)
    assert value['catch']['target'] == selection['target']
    sample(spells[2]['boulder'])
    capture('skewer')
    restored = call('replay', 2)
    assert restored['expected'] == restored['actual'] and restored['originalSha256'] == restored['restoredSha256']
    value['replayed'] = len(restored['actual'])
    value['delivery'] = call('awaitEvent', 'magnusSkewerHit', 2)
    assert value['delivery']['amount'] == 5250
    sample(spells[2]['blood'])
    cast(3)
    value['reverse'] = call('awaitEvent', 'magnusReversePolarity', 3)
    assert value['reverse']['pulled'] == [selection['target']]
    assert value['reverse']['hits'][0]['amount'] == 3750
    sample(spells[3]['effect'])
    sample(spells[3]['stomp']['buff'])
    value['state'] = call('inspectBash')
    assert value['state']['stunUntil'] > value['state']['frame']
    masks = evaluate('[0,1,2,3].map(slot=>window.dota.inspectCooldown("ability",slot))')
    assert all(mask['maskPixels'] > 0 for mask in masks)
    value['cooldowns'] = masks
    capture('reverse')
    trace = call('trace')
    value['trace'] = trace
    assert [op['type'] for op in trace['operations']] == ['pick'] + ['learn'] * 4 + ['cast', 'groundCast', 'groundCast', 'cast']
    assert all(op['bytes'] <= 20 for op in trace['operations'])
    assert trace['pointers'] and all(event['trusted'] and event['kind'] == ('touch' if mobile else 'mouse') for event in trace['pointers'])
    if not mobile:
        assert {'e', 'w', 'd', 'v'} <= {item['key'] for item in trace['keys'] if item['trusted']}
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
        hero = combat['heroes']['magnus']
        spells = [combat['abilities'][ability] for ability in hero['abilities']]
        assert all(path in manifest['assets'] for path in combat['heroKits']['magnus']['resources'])
        session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'magnus'], cwd=directory, env=env, text=True).strip()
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
