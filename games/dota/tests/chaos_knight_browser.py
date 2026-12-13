import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/chaos-knight/browser'
assets = root / '.local/dota/assets'
devices = {'pc': (1280, 960), 'phone-landscape': (844, 390), 'phone-portrait': (390, 844), 'pad-landscape': (1024, 768), 'pad-portrait': (768, 1024)}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=devices, default=list(devices))
args = parser.parse_args()
folders = ['s', 'profile', 'tmp', 'config', 'cache', 'home']
for folder in folders:
    (out / folder).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(out / 'home'), TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(out), AGENT_BROWSER_NO_VERSION_CHECK='1')
report = {'passed': False, 'scope': 'Registered 6.83d Chaos Knight on DotaMatch controlled clock, real Three.js and emulated touch', 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'cases': []}
host = None


def browser(*parts):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, parts)], cwd=out, env=env, capture_output=True, text=True, timeout=160)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def evaluate(script):
    return json.loads(browser('eval', '-b', base64.b64encode(script.encode()).decode(), '--json'))['data']['result']


def action(name, *args):
    return evaluate('window.registeredEffects.' + name + '(' + ','.join(map(json.dumps, args)) + ')')


def click(point, touch):
    if touch:
        subprocess.run(['node', str(root / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=out, env=env, check=True, timeout=25)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        browser('mouse', 'up', 'left')


def button(name, touch):
    selector = '[data-command="' + name + '"]:not([disabled])'
    browser('wait', selector, '--timeout', 8000)
    click(evaluate('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()'), touch)


def sample(path):
    result = action('measure', path)
    assert result['pixels'] >= 4 and result['maximum'] > 12 and result['roots'] > 0, (path, result)
    return {**result, 'path': path, 'sha256': manifest['assets'][path]['sha256']}


def observe(case):
    device = case['device']
    touch = device != 'pc'
    view = action('reset', 'chaosKnight')
    assert view['type'] == 'n0GK'
    click(view['tavern'], touch)
    button('pick-chaosKnight', touch)
    before = action('arrange')
    assert before['hero'] == 'chaosKnight'
    button('skills', touch)
    for slot in range(4):
        button('learn-' + str(slot), touch)
    button('back', touch)
    assert action('state', 0)['skills'] == [1, 1, 1, 1]
    case['weapon'] = sample(data['abilities']['A03N']['weapon']['model'])
    assert any(row['attachedTo'] == before['source'] and row['attachment'] == 'weapon' for row in case['weapon']['roles'])
    for slot in [0, 1, 3]:
        ability = data['abilities'][hero['abilities'][slot]]
        entry = case[str(slot)] = {'ability': ability['id']}
        if touch:
            button('cast-' + str(slot), touch)
        else:
            browser('press', ability['hotkey'].lower())
        if slot != 3:
            click(action('aim', 'unit'), touch)
        cast = action('awaitEvent', 'cast', slot)
        entry['cast'] = cast
        assert cast['skill'] == slot
        if slot == 0:
            model = ability['projectile']['model']
            entry['shot'] = sample(model)
            motion = action('motion', model)
            assert motion['startFixed'] != motion['endFixed']
            entry['motion'] = motion
            browser('screenshot', out / (device + '-bolt.png'))
            hit = action('awaitEvent', 'chaosBoltImpact', 0)
            entry['hit'] = hit
            state = action('state', 0)
            assert state['stunUntil'] == hit['frame'] + hit['stunSeconds'] * 20 and before['targetHp'] - state['targetHp'] == hit['amount']
            entry['stun'] = sample(data['statuses'][ability['buffId']]['model'])
            entry['text'] = evaluate('window.dota.inspectMisses()')
            assert [row['text'] for row in entry['text'] if not row['hidden']] == [str(hit['stunSeconds']), '+' + str(hit['raw'] // 100)]
        if slot == 1:
            assert action('awaitEvent', 'chaosRift', 1)['moved']
            entry['rift'] = sample(data['summonedUnits'][ability['effectUnit']]['model'])
            entry['cue'] = action('awaitEvent', 'skillSound', 1)
            assert entry['cue']['pitchMilli'] == 1600 and entry['cue']['key'] == ability['soundKey']
        if slot == 3:
            assert evaluate('window.specialOrders.views().hidden')
            entry['split'] = sample(ability['caster']['model'])
            browser('screenshot', out / (device + '-split.png'))
            image = action('awaitEvent', 'chaosImage', 3)
            entry['image'] = image
            assert image['frame'] == cast['frame'] + 10 and not evaluate('window.specialOrders.views().hidden')
            entry['imageWeapon'] = sample(data['abilities']['A03N']['weapon']['model'])
            assert any(row['attachedTo'] == image['target'] for row in entry['imageWeapon']['roles'])
            visible = evaluate('window.dota.inspect().visibleObjects.filter(item=>item.kind==="summoned"&&item.type==="U00A")')
            assert any(item['battleId'] == image['target'] and item['hp'] > 0 for item in visible), visible
            entry['visibleCopies'] = visible
        browser('screenshot', out / (device + '-skill-' + str(slot) + '.png'))
        mask = evaluate('window.dota.inspectCooldown("ability",' + str(slot) + ')')
        assert mask['untilFrame'] == cast['frame'] + ability['levels'][0]['cooldownMs'] // 50 and mask['maskPixels'] > 0, mask
        entry['mask'] = {key: mask[key] for key in ['untilFrame', 'remainingFrames', 'maskPixels']}
        replay = action('replay', slot)
        assert replay['before'] == replay['restored'] and replay['expected'] == replay['actual']
        assert replay['visibleBefore'] == replay['visibleRestored']
        assert replay['originalSha256'] == replay['restoredSha256'] and len(replay['originalSha256']) == 6
        entry['replay'] = replay['originalSha256']
    trace = action('trace')
    assert [op['type'] for op in trace['operations']] == ['pick'] + ['learn'] * 4 + ['cast'] * 3, trace
    assert all(0 < op['bytes'] <= 20 for op in trace['operations'])
    assert all(pointer['trusted'] for pointer in trace['pointers'])
    assert any(pointer['kind'] == ('touch' if touch else 'mouse') for pointer in trace['pointers'])
    if not touch:
        assert {'c', 'e', 't'} <= {key['key'] for key in trace['keys'] if key['trusted']}
    assert not trace['errors'] and not trace['lateAssetRequests']
    case.update(trace=trace, passed=True)


try:
    body = (assets / 'combat.json').read_bytes()
    data = json.loads(body)
    manifest = json.loads((assets / 'manifest.json').read_bytes())
    report.update(combatSha256=hashlib.sha256(body).hexdigest(), heroes=len(data['heroes']))
    hero = data['heroes']['chaosKnight']
    assert hero['id'] == 'U00A' and all(path in manifest['assets'] for path in data['heroKits']['chaosKnight']['resources'])
    session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'chaosknight'], cwd=out, env=env, check=True, capture_output=True, text=True).stdout.strip()
    with (out / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', str(root / 'games/dota/tests/registered_hero_effects_host.mjs')], cwd=out, env=env, text=True, stdout=subprocess.PIPE, stderr=log)
        origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:')
    browser('set', 'viewport', *devices[args.devices[0]])
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 120000)
    assert not evaluate('document.querySelector("main").dataset.dotaError')
    browser('snapshot', '-i')
    endpoint = browser('get', 'cdp-url')
    for device in args.devices:
        width, height = devices[device]
        browser('set', 'viewport', width, height)
        browser('wait', '--fn', f'window.dota.inspectLayout().viewport.join(",")==="{width},{height}"', '--timeout', 8000)
        case = {'device': device, 'passed': False}
        report['cases'].append(case)
        try:
            observe(case)
        except Exception:
            case['error'] = traceback.format_exc()
            case['trace'] = action('trace')
            browser('screenshot', out / (device + '-failure.png'))
        print(json.dumps({key: case.get(key) for key in ['device', 'passed', 'error']}), flush=True)
        (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    report['passed'] = all(case['passed'] for case in report['cases'])
except Exception:
    report['error'] = traceback.format_exc()
finally:
    if host:
        try:
            browser('close')
        except RuntimeError as error:
            report['closeError'] = str(error)
        host.terminate()
        host.wait(timeout=10)
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    for folder in folders:
        shutil.rmtree(out / folder, ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'error': report.get('error')}))
raise SystemExit(0 if report['passed'] else 1)
