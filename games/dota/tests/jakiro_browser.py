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
LOCAL = ROOT / '.local/dota'
AREA = LOCAL / 'validation/jakiro'
DEVICES = {'pc': (1280, 960), 'phone-landscape': (844, 390), 'phone-portrait': (390, 844), 'pad-landscape': (1024, 768), 'pad-portrait': (768, 1024)}
parser = argparse.ArgumentParser()
parser.add_argument('--isolated', action='store_true')
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
parser.add_argument('--verify-ipth', action='store_true')
args = parser.parse_args()
out = AREA / ('isolated/browser' if args.isolated else 'browser')
assets = AREA / 'isolated' if args.isolated else LOCAL / 'assets'
for folder in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
    (out / folder).mkdir(exist_ok=True, parents=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(out))
session = ''
host = None
report = {'passed': False, 'registration': 'isolated' if args.isolated else 'repository', 'scope': 'Original assets, production HUD, platform audio bridge and DotaMatch commands in a browser fixture with manual ticks', 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'verifyIpTH': args.verify_ipth, 'devices': []}


def browser(*parts):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, parts)], cwd=out, env=env, capture_output=True, text=True, timeout=150)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def evaluate(script):
    return json.loads(browser('eval', '-b', base64.b64encode(script.encode()).decode(), '--json'))['data']['result']


def probe(name, *values):
    return evaluate('window.' + name + '(' + ','.join(map(json.dumps, values)) + ')')


def action(name, *values):
    return probe('registeredEffects.' + name, *values)


def click(point, mobile):
    if mobile:
        subprocess.run(['node', str(ROOT / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=out, env=env, timeout=20, check=True)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        browser('mouse', 'up', 'left')


def command(name, mobile):
    selector = '[data-command="' + name + '"]:not([disabled])'
    browser('wait', selector, '--timeout', 6000)
    point = evaluate('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
    click(point, mobile)


def measure(path):
    mark = action('measure', path)
    assert mark['roots'] > 0 and mark['pixels'] >= 4 and mark['maximum'] > 12, (path, mark)
    return {**mark, 'path': path, 'sha256': manifest['assets'][path]['sha256']}


def run_device(device, record):
    mobile = device != 'pc'
    width, height = DEVICES[device]
    browser('set', 'viewport', width, height)
    browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 8000)
    tavern = action('reset', 'jakiro')
    assert tavern['type'] == hero['tavern']
    click(tavern['tavern'], mobile)
    command('pick-jakiro', mobile)
    action('arrange')
    command('skills', mobile)
    for slot in range(4):
        command('learn-' + str(slot), mobile)
    command('back', mobile)
    initial = probe('jakiroBrowser.initial')
    record['initial'] = initial
    assert initial['body'] == hero['model'] and initial['portrait'] == hero['portrait'] and initial['bodyPixels']['pixels'] >= 4, initial
    assert initial['flyHeightFixed'] == hero['defaultFlyHeightFixed'] and initial['skills'] == [1, 1, 1, 1], initial
    assert all(icon['paintedPixels'] > 0 and icon['differingChannels'] == 0 for icon in initial['icons'])
    browser('screenshot', out / (device + '-hero.png'))
    dual, ice, liquid, macro = [combat['abilities'][ability] for ability in hero['abilities']]
    record['skills'] = []
    for slot, ability in enumerate([dual, ice, liquid, macro]):
        entry = {'slot': slot, 'name': ability['name'], 'models': []}
        record['skills'].append(entry)
        if mobile:
            command('cast-' + str(slot), True)
        else:
            browser('press', ability['hotkey'].lower())
        click(action('aim', 'unit' if slot == 2 else 'ground'), mobile)
        event = action('awaitEvent', 'cast', slot)
        entry['cast'] = event
        assert event['skill'] == slot
        if slot == 0:
            for wave in ['frost', 'fire']:
                path = dual[wave]['model']
                entry['models'].append(measure(path))
                motion = action('motion', path)
                assert motion['startFixed'] != motion['endFixed'], motion
                entry[wave] = motion
            hit = action('awaitEvent', 'jakiroBreathBurn', slot)
            assert hit['frame'] - event['frame'] >= 6
            entry['hit'] = hit
        elif slot == 1:
            entry['hit'] = action('awaitEvent', 'jakiroIcePathHit', slot)
            assert entry['hit']['frame'] == event['frame'] + 10
            entry['models'].append(measure(ice['effect']['model']))
            entry['path'] = probe('jakiroBrowser.state')
            assert len(entry['path']['sourceIpTH']) == 10
            if args.verify_ipth:
                assert len(entry['path']['renderedIpTH']) == 10
        elif slot == 2:
            assert event['attackAbility'] and event['ability'] == 'A2UM' and event['nativeRank'] == 1
            entry['models'].append(measure(liquid['projectile']['model']))
            entry['impact'] = action('awaitEvent', 'jakiroLiquidApply', slot)
            assert entry['impact']['frame'] > event['frame'] and entry['impact']['target'] == event['target']
            entry['models'].append(measure(liquid['effect']['model']))
            assert any(role['attachment'] == 'chest' for role in entry['models'][-1]['roles'])
            entry['hit'] = action('awaitEvent', 'jakiroLiquidTick', slot)
            entry['liquid'] = probe('jakiroBrowser.state')
            assert entry['liquid']['liquidTicks'] == 1 and not entry['liquid']['postDamage']
        else:
            action('step', 12)
            entry['models'].append(measure(macro['flame']['effect']['model']))
            entry['models'].append(measure(macro['flame']['embers']['model']))
            entry['hit'] = action('awaitEvent', 'jakiroMacropyreTick', slot)
            entry['models'].append(measure(macro['flame']['buff']['model']))
            entry['audio'] = probe('jakiroBrowser.state')
            assert entry['audio']['flames'] == 6 and len(entry['audio']['loopTokens']) == 6, entry['audio']
        browser('screenshot', out / (device + '-skill-' + str(slot) + '.png'))
        mask = probe('dota.inspectCooldown', 'ability', slot)
        assert mask['maskPixels'] > 0 and mask['untilFrame'] == event['frame'] + ability['levels'][0]['cooldownMs'] // 50
        entry['cooldown'] = {key: mask[key] for key in ['maskPixels', 'untilFrame', 'remainingFrames']}
        replay = action('replay', slot)
        assert replay['before'] == replay['restored'] and replay['expected'] == replay['actual']
        assert replay['originalSha256'] == replay['restoredSha256'] and len(replay['originalSha256']) == 6
        assert replay['visibleBefore'] == replay['visibleRestored']
        entry['replay'] = replay
        if slot == 1:
            current = probe('jakiroBrowser.state')
            assert current['sourceIpTH'] == entry['path']['sourceIpTH']
            if args.verify_ipth:
                assert current['renderedIpTH'] == entry['path']['renderedIpTH']
        if slot == 3:
            restored = probe('jakiroBrowser.state')
            assert restored['loopTokens'] == entry['audio']['loopTokens']
    action('step', 160)
    final = probe('jakiroBrowser.state')
    record['final'] = final
    assert not final['sourceIpTH'] and not final['renderedIpTH'] and not final['loopTokens'] and not final['audioErrors']
    assert not final['postDamage'] and final['liquidTicks'] == 10
    trace = action('trace')
    record['trace'] = trace
    expected = ['pick'] + ['learn'] * 4 + ['groundCast', 'groundCast', 'cast', 'groundCast']
    assert [op['type'] for op in trace['operations']] == expected, trace
    assert all(0 < op['bytes'] <= 20 for op in trace['operations'])
    assert any(p['kind'] == ('touch' if mobile else 'mouse') for p in trace['pointers'])
    assert all(p['trusted'] for p in trace['pointers']) and not trace['errors'] and not trace['lateAssetRequests']
    if not mobile:
        assert {'d', 't', 'q', 'r'} <= {k['key'] for k in trace['keys'] if k['trusted']}
    record['passed'] = True


try:
    data_bytes = (assets / 'combat.json').read_bytes()
    manifest_bytes = (assets / 'manifest.json').read_bytes()
    combat = json.loads(data_bytes)
    manifest = json.loads(manifest_bytes)
    hero = combat['heroes']['jakiro']
    report.update({'heroCount': len(combat['heroes']), 'combatSha256': hashlib.sha256(data_bytes).hexdigest(), 'manifestSha256': hashlib.sha256(manifest_bytes).hexdigest()})
    assert all(name in manifest['assets'] for name in combat['heroKits']['jakiro']['resources'])
    session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'jakiro'], cwd=out, env=env, text=True).strip()
    with (out / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', str(Path(__file__).with_name('jakiro_browser_host.mjs')), report['registration']], cwd=out, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
        origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:'), 'Jakiro browser host did not start'
    browser('set', 'viewport', *DEVICES[args.devices[0]])
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
    if evaluate('document.querySelector("main").dataset.dotaError'):
        raise RuntimeError(evaluate('document.querySelector(".dota-loading").textContent'))
    endpoint = browser('get', 'cdp-url')
    for device in args.devices:
        case = {'device': device, 'viewport': DEVICES[device], 'passed': False}
        report['devices'].append(case)
        try:
            run_device(device, case)
        except Exception:
            case['error'] = traceback.format_exc()
            case['diagnostics'] = action('trace')
            browser('screenshot', out / (device + '-failure.png'))
            raise
        finally:
            (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
        print(device, case['passed'], flush=True)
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
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    for folder in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
        shutil.rmtree(out / folder, ignore_errors=True)
print(json.dumps({key: report.get(key) for key in ['passed', 'registration', 'heroCount', 'error']}))
raise SystemExit(0 if report['passed'] else 1)
