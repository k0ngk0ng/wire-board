import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import traceback

ROOT = Path(__file__).resolve().parents[3]
ASSETS = ROOT / '.local/dota/assets'
OUTPUT = ROOT / '.local/dota/validation/night-stalker/browser'
DEVICES = {'pc': (1280, 960), 'phone-portrait': (390, 844), 'phone-landscape': (844, 390), 'pad-portrait': (768, 1024), 'pad-landscape': (1024, 768)}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
parser.add_argument('--expected-combat-sha', required=True)
parser.add_argument('--run-name', default='acceptance')
args = parser.parse_args()
assert re.fullmatch('[a-z0-9-]+', args.run_name)
assert re.fullmatch('[a-f0-9]{64}', args.expected_combat_sha)
out = OUTPUT / (args.expected_combat_sha[:12] + '-' + args.run_name)
for name in ['', 'home', 'cache', 'config', 'profile', 'tmp', 's']:
    (out / name).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(out))
session = None
endpoint = None
origin = None


def browser(*parts):
    reply = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, parts)], cwd=out, env=env, capture_output=True, text=True, timeout=150)
    if reply.returncode:
        raise RuntimeError(reply.stderr or reply.stdout)
    return reply.stdout.strip()


def ev(source):
    return json.loads(browser('eval', '-b', base64.b64encode(source.encode()).decode(), '--json'))['data']['result']


def call(group, name, *values):
    return ev('window.' + group + '.' + name + '(' + ','.join(map(json.dumps, values)) + ')')


def game(name, *values):
    return call('nightStalkerBrowser', name, *values)


def shared(name, *values):
    return call('registeredEffects', name, *values)


def click(point, mobile):
    if mobile:
        subprocess.run(['node', str(ROOT / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=out, env=env, check=True, capture_output=True, timeout=30)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        browser('mouse', 'up', 'left')


def button(command, mobile):
    selector = '[data-command="' + command + '"]:not([disabled])'
    browser('wait', selector, '--timeout', 6000)
    point = ev('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
    click(point, mobile)


def order(slot, mobile):
    before = game('status')['eventId']
    if mobile:
        button('cast-' + str(slot), mobile)
    else:
        browser('press', ['v', 'f', 'g', 'r'][slot])
    if slot in [0, 1]:
        click(shared('aim', 'unit'), mobile)
    return before


def cast(slot, mobile):
    return game('awaitCast', slot, order(slot, mobile))


def screenshot(device, phase):
    name = device + '-' + phase + '.png'
    browser('screenshot', out / name)
    return name


def inspect(report, key):
    report[key] = game('displayedStatus')
    return report[key]


def sample(report, key, path):
    result = shared('measure', path)
    report[key] = dict(result, path=path, sha256=manifest['assets'][path]['sha256'])
    assert result['pixels'] >= 4 and result['maximum'] > 12, report[key]


def check_visibility(state, visible, sight):
    assert state['canSeeTarget'] == visible, state
    assert state['targetMeshVisible'] == visible, state
    assert (state['fogTextureByte'] == 255) == visible, state
    assert (state['miniFogAlpha'] == 0) == visible, state
    assert state['miniMarker'] == visible, state
    assert (state['cellState'] == 2) == visible and state['sight'] == sight, state


def run_device(report, device):
    mobile = device != 'pc'
    browser('set', 'viewport', *DEVICES[device])
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
    assert not ev('document.querySelector("main").dataset.dotaError'), ev('document.querySelector(".dota-loading").textContent')
    assert ev('window.dota.inspectLayout().viewport') == list(DEVICES[device])
    tavern = shared('reset', 'nightStalker')
    click(tavern['tavern'], mobile)
    button('pick-nightStalker', mobile)
    shared('arrange')
    button('skills', mobile)
    for slot in range(4):
        button('learn-' + str(slot), mobile)
    button('back', mobile)
    assert game('status')['skills'] == [1, 1, 1, 1]
    report['dayVoid'] = cast(0, mobile)
    assert report['dayVoid']['skill'] == 0
    sample(report, 'daySlowPixels', abilities['A02H']['slows']['day']['buff']['model'])
    sample(report, 'dayVoidPixels', abilities['A02H']['effect']['model'])
    report['dayFear'] = cast(1, mobile)
    assert report['dayFear']['nativeRank'] == 5 and report['dayFear']['ability'] == 'A08C'
    shared('step', 1)
    status = inspect(report, 'dayDebuff')
    assert status['targetSilenced'] and status['targetBlindBasisPoints'] == 1000
    sample(report, 'dayFearPixels', abilities['A08E']['variants'][0]['buff']['model'])
    report['daySpellsScreenshot'] = screenshot(device, 'day-void-fear')
    game('arrangeAt', 4784, True)
    game('advance', 8)
    day = inspect(report, 'beforeSunset')
    check_visibility(day, False, 1200)
    report['beforeSunsetScreenshot'] = screenshot(device, 'before-sunset')
    game('advance', 8)
    inspect(report, 'exactSunset')
    game('advance', 8)
    night = inspect(report, 'afterSunset')
    check_visibility(night, True, 1800)
    assert night['hunterLevel'] == 1 and night['solarTime'] > 7200
    report['farEnemyPixels'] = game('targetPixels')
    assert report['farEnemyPixels']['pixels'] >= 4, report['farEnemyPixels']
    report['afterSunsetScreenshot'] = screenshot(device, 'after-sunset')
    game('near')
    previous = order(1, mobile)
    report['castShadow'] = game('shadow')
    assert report['castShadow']['opacityByte'] == abilities['A08E']['castShadow']['opacityByte'] and report['castShadow']['tint'] == 0
    shadow_model = abilities['A08E']['castShadow']['model']
    report['castShadowPixels'] = shared('measureCurrent', shadow_model)
    assert report['castShadowPixels']['pixels'] >= 4, report['castShadowPixels']
    report['castShadowScreenshot'] = screenshot(device, 'night-fear-windup')
    report['nightFear'] = game('awaitCast', 1, previous)
    assert game('shadow') is None
    assert report['nightFear']['nativeRank'] == 1
    shared('step', 1)
    assert game('status')['targetBlindBasisPoints'] == 5000
    sample(report, 'nightHandMagicPixels', abilities['A086']['handEffects'][0]['effect']['model'])
    sample(report, 'nightHandPixels', abilities['A086']['handEffects'][1]['effect']['model'])
    report['nightSpellsScreenshot'] = screenshot(device, 'night-hunter-fear')
    game('arrangeAt', 14280, True)
    game('advance', 4)
    before = inspect(report, 'beforeDarkness')
    check_visibility(before, False, 1200)
    report['darknessCast'] = cast(3, mobile)
    inspect(report, 'exactDarkness')
    game('advance', 4)
    active = inspect(report, 'duringDarkness')
    check_visibility(active, True, 1800)
    assert active['solarTime'] == 0 and active['clock']['until'] - active['clock']['begin'] == 1000
    report['darknessScreenshot'] = screenshot(device, 'darkness')
    game('advance', active['clock']['until'] - active['frame'] - 1)
    final = inspect(report, 'lastDarknessFrame')
    assert final['solarTime'] == 0 and final['night']
    game('advance', 1)
    restored = inspect(report, 'exactRestore')
    assert restored['solarTime'] == active['clock']['baseTime'] and not restored['night']
    game('advance', 4)
    restored = inspect(report, 'afterRestore')
    check_visibility(restored, False, 1200)
    report['restoreScreenshot'] = screenshot(device, 'restored-day')
    game('advance', 7208 - restored['solarTime'])
    check_visibility(inspect(report, 'secondNaturalSunset'), True, 1800)
    drop = game('prepareScepter')
    report['scepterDrop'] = drop
    if mobile:
        click(drop['point'], True)
    else:
        browser('mouse', 'move', *drop['point'])
        browser('mouse', 'down', 'right')
        browser('mouse', 'up', 'right')
    sample_info = game('focusHighGround')
    report['scepterPickup'] = sample_info
    assert 'I0IL' in sample_info['inventory'] and sample_info['ability'] == 'A1B0', sample_info
    assert 1 <= sample_info['nextSample'] <= 10
    if sample_info['nextSample'] > 1:
        game('advance', sample_info['nextSample'] - 1)
    check_visibility(inspect(report, 'beforeScepterSample'), False, 1800)
    report['hiddenHighGroundScreenshot'] = screenshot(device, 'hidden-high-ground')
    game('advance', 1)
    sight = inspect(report, 'firstScepterSample')
    assert sight['proxy']['radius'] == 1800 and sight['proxy']['fly'] and sight['proxy']['from'] == sight['frame']
    report['scepterEnemyPixels'] = game('targetPixels')
    assert report['scepterEnemyPixels']['pixels'] >= 4
    report['scepterHighGroundScreenshot'] = screenshot(device, 'scepter-high-ground')
    report['input'] = game('input')
    trace = report['input']
    assert [value['type'] for value in trace['operations']] == ['pick', 'learn', 'learn', 'learn', 'learn', 'cast', 'cast', 'cast', 'cast', 'pickup']
    assert trace['operations'][-1]['target'] == drop['drop']
    assert all(0 < value['bytes'] <= 20 for value in trace['operations'])
    assert all(value['trusted'] and value['kind'] == ('touch' if mobile else 'mouse') for value in trace['pointers']), trace
    assert trace['pointers'] and trace['activePointers'] == 0 and not trace['errors'] and not trace['lateAssetRequests']
    if not mobile:
        assert {'v', 'f', 'r'} <= {item['key'] for item in trace['keys'] if item['trusted']}
    report['hudProbe'] = game('hudProbe')
    report['hudProbe']['staticHudChangedBetweenDayAndMidnight'] = before['topHudHash'] != active['topHudHash']
    report['hudProbe']['elapsedChangesDuringFrozenMidnight'] = active['displayTime'] != final['displayTime']
    report['screenshots'] = {path: sha((out / path).read_bytes()) for key, path in report.items() if key.endswith('Screenshot')}
    check_visibility(report['exactSunset'], True, 1800)
    check_visibility(report['exactDarkness'], True, 1800)
    check_visibility(report['exactRestore'], False, 1200)
    check_visibility(sight, True, 1800)
    assert report['hudProbe']['staticHudChangedBetweenDayAndMidnight'], report['hudProbe']
    assert report['hudProbe']['elapsedChangesDuringFrozenMidnight'], report['hudProbe']
    for frame in [day, night, before, active, final, restored]:
        indicator = frame['timeIndicator']
        assert indicator and indicator['path'] == report['hudProbe']['model'], frame
        forced = frame['clock'] and frame['clock']['until'] > frame['frame']
        assert indicator['sequence'] == ('Stand Alternate' if forced else 'Stand'), frame
        assert indicator['elapsedUs'] == frame['solarTime'] * 6250, frame
    assert active['timeIndicator'] == final['timeIndicator']
    assert before['timeIndicator'] != active['timeIndicator'] != restored['timeIndicator']
    assert day['timeIndicator'] != night['timeIndicator']
    report['gameplayPassed'] = True


def sha(body):
    return hashlib.sha256(body).hexdigest()


def clock_source():
    path = r'ui\console\nightelf\nightelfui-timeindicator.mdx'
    item = manifest['assets'][path]
    body = (ASSETS / item['file']).read_bytes()
    assert sha(body) == item['sha256']
    pos = 4
    sequences = []
    textures = []
    while pos < len(body):
        kind, size = struct.unpack_from('<4sI', body, pos)
        data = body[pos + 8:pos + 8 + size]
        if kind == b'SEQS':
            for offset in range(0, size, 132):
                sequences.append([data[offset:offset + 80].split(b'\0')[0].decode(), *struct.unpack_from('<II', data, offset + 80)])
        if kind == b'TEXS':
            textures = [value.split(b'\0')[0].decode().lower() for _, value, _ in struct.iter_unpack('<I260sI', data) if value.split(b'\0')[0]]
        pos += 8 + size
    assert all(entry in manifest['assets'] for entry in textures)
    return {'path': path, 'sha256': item['sha256'], 'sequences': sequences, 'textures': {entry: manifest['assets'][entry]['sha256'] for entry in textures}}


report = {'gameplayPassed': False, 'cases': [], 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'scope': 'Production Three.js HUD, battlefield, controls and Match with binary loopback, fixture placement, frozen render samples and accelerated 50ms simulation. The time-of-day display is audited separately.'}
host = None
opened = False
try:
    combat_body = (ASSETS / 'combat.json').read_bytes()
    manifest_body = (ASSETS / 'manifest.json').read_bytes()
    combat = json.loads(combat_body)
    manifest = json.loads(manifest_body)
    abilities = combat['abilities']
    report.update(combatSha256=sha(combat_body), manifestSha256=sha(manifest_body), rosterSize=len(combat['heroes']))
    assert report['combatSha256'] == args.expected_combat_sha
    report['clockSource'] = clock_source()
    for resource in combat['heroKits']['nightStalker']['resources']:
        assert resource in manifest['assets'], resource
    scene = ROOT / 'games/dota/tests/night_stalker_browser_scene.mjs'
    assert scene.is_file(), 'Night Stalker browser scene is required'
    with (out / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', 'games/dota/tests/night_stalker_browser_host.mjs'], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
        started = json.loads(host.stdout.readline())
    assert started['combatSha256'] == report['combatSha256'] and started['manifestSha256'] == report['manifestSha256']
    origin = started['origin']
    assert origin.startswith('http://127.0.0.1:') and not origin.endswith(':43989')
    report.update(host=started, sceneSha256=sha(scene.read_bytes()))
    session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'ns-' + args.run_name], cwd=out, env=env, capture_output=True, text=True, check=True).stdout.strip()
    opened = True
    browser('open', origin)
    endpoint = browser('get', 'cdp-url')
    for device in args.devices:
        case = {'device': device, 'viewport': DEVICES[device], 'gameplayPassed': False}
        report['cases'].append(case)
        try:
            run_device(case, device)
        except Exception:
            case['error'] = traceback.format_exc()
            try:
                case['failureState'] = game('status')
                case['input'] = game('input')
                case['failureScreenshot'] = screenshot(device, 'failure')
            except Exception:
                pass
        print(json.dumps({key: case.get(key) for key in ['device', 'gameplayPassed', 'error']}), flush=True)
        (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    report['gameplayPassed'] = bool(report['cases']) and all(case['gameplayPassed'] for case in report['cases'])
except Exception:
    report['error'] = traceback.format_exc()
finally:
    if opened:
        try:
            browser('close')
        except Exception:
            report['closeError'] = traceback.format_exc()
    if host and host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'out': str(out), 'gameplayPassed': report['gameplayPassed'], 'error': report.get('error')}))
raise SystemExit(0 if report['gameplayPassed'] else 1)
