import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import traceback

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/pit-lord/browser'
ASSETS = ROOT / '.local/dota/assets'
TESTS = ROOT / 'games/dota/tests'
DEVICES = {'pc': (1280, 960), 'phone-landscape': (844, 390), 'phone-portrait': (390, 844), 'pad-landscape': (1024, 768), 'pad-portrait': (768, 1024)}
FOLDERS = ['tmp', 'cache', 'config', 'profile', 'home', 's']
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
args = parser.parse_args()
for folder in FOLDERS:
    (OUT / folder).mkdir(exist_ok=True, parents=True)
env = dict(os.environ, TMPDIR=str(OUT / 'tmp'), XDG_CACHE_HOME=str(OUT / 'cache'), XDG_CONFIG_HOME=str(OUT / 'config'), AGENT_BROWSER_HOME=str(OUT / 'home'), AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(OUT))
report = {'passed': False, 'registration': 'repository', 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'scope': 'Registered Pit Lord on controlled DotaMatch clock with native HUD, platform audio bridge and WebGL differential captures', 'devices': []}
host = None
session = ''


def browser(*parts):
    entry = subprocess.run(['agent-browser', '--session', session, '--profile', str(OUT / 'profile'), *map(str, parts)], cwd=OUT, env=env, capture_output=True, text=True, timeout=150)
    if entry.returncode:
        raise RuntimeError(entry.stderr or entry.stdout)
    return entry.stdout.strip()


def evaluate(script):
    return json.loads(browser('eval', '-b', base64.b64encode(script.encode()).decode(), '--json'))['data']['result']


def action(name, *values):
    return evaluate('window.registeredEffects.' + name + '(' + ','.join(map(json.dumps, values)) + ')')


def click(point, mobile):
    if mobile:
        subprocess.run(['node', str(TESTS / 'touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=OUT, env=env, check=True, timeout=25)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        browser('mouse', 'up', 'left')


def command(name, mobile):
    selector = '[data-command="' + name + '"]:not([disabled])'
    browser('wait', selector, '--timeout', 7000)
    click(evaluate('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()'), mobile)


def measure(path):
    sample = action('measure', path)
    assert sample['pixels'] >= 4 and sample['roots'] >= 1 and sample['maximum'] > 12, (path, sample)
    return {**sample, 'path': path, 'sha256': manifest['assets'][path]['sha256']}


def prepare_host():
    original = (TESTS / 'registered_hero_effects_scene.mjs').read_text()
    assert original.count('function pixels(rows){') == original.count('if(diff>8)') == 1
    original = original.replace('function pixels(rows){', 'function pixels(rows,minimum=8){').replace('if(diff>8)', 'if(diff>minimum)')
    marker = 'await import("../web/client.mjs");'
    assert original.count(marker) == 1
    extension = (TESTS / 'pit_lord_browser_scene.mjs').read_text()
    scene = original.replace(marker, extension + '\n' + marker)
    scene = re.sub(r'((?:from\s+|import\()")([.]{1,2}/[^"]+)(")', lambda match: match[1] + str((TESTS / match[2]).resolve()) + match[3], scene)
    (OUT / 'scene.mjs').write_text(scene)
    launcher = (TESTS / 'hero_effects_host.mjs').read_text().replace('fileURLToPath(new URL("../../../",import.meta.url))', json.dumps(str(ROOT)))
    launcher = launcher.replace('games/dota/tests/hero_effects_scene.mjs', str((OUT / 'scene.mjs').relative_to(ROOT)))
    (OUT / 'host.mjs').write_text(launcher)
    with (OUT / 'host.log').open('w') as log:
        return subprocess.Popen(['node', str(OUT / 'host.mjs')], cwd=OUT, env=env, stdout=subprocess.PIPE, stderr=log, text=True)


def check_device(device, record):
    mobile = device != 'pc'
    width, height = DEVICES[device]
    point_rift = height > width
    browser('set', 'viewport', width, height)
    browser('wait', '--fn', f'window.dota.inspectLayout().viewport.join(",")==="{width},{height}"', '--timeout', 7000)
    select = action('reset', 'pitLord')
    assert select['type'] == 'n0GK'
    click(select['tavern'], mobile)
    command('pick-pitLord', mobile)
    action('arrange')
    command('skills', mobile)
    for slot in range(4):
        command('learn-' + str(slot), mobile)
    command('back', mobile)
    initial = action('pitLordInitial')
    assert initial['model'] == hero['model'] and initial['portrait'] == hero['portrait']
    assert initial['bodyPixels'] >= 4 and initial['skills'] == [1, 1, 1, 1] and initial['iconDifferences'] == [0, 0, 0, 0]
    record.update({'initial': initial, 'skills': []})
    for slot in range(4):
        ability = combat['abilities'][hero['abilities'][slot]]
        entry = {'slot': slot, 'name': ability['name']}
        record['skills'].append(entry)
        if slot == 2:
            assert action('pitLordState')['aura']
            entry['caster'] = action('pitLordCaster', ability['caster']['model'])
            assert entry['caster']['roots'] == 1 and entry['caster']['maxima'] == [74, 112, 0, 255]
            assert any(sample['visible'] and sample['opacity'] > 0 and sample['pixels'] > 0 and sample['maximum'] > 0 for sample in entry['caster']['samples'])
            entry['buff'] = measure(ability['buff']['model'])
            browser('screenshot', OUT / f'{device}-skill-{slot}.png')
            continue
        if slot == 3:
            destination = action('pitLordDestination', point_rift)
        if mobile:
            command('cast-' + str(slot), True)
        else:
            browser('press', ability['hotkey'].lower())
        click(destination['point'] if slot == 3 else action('aim', 'ground'), mobile)
        event = action('awaitEvent', 'cast', slot)
        entry['cast'] = event
        assert event['skill'] == slot
        if slot == 0:
            action('step', 20)
            entry['wave'] = measure(ability['effect']['model'])
            entry['burn'] = measure(ability['burn']['model'])
            observed = action('pitLordState')
            assert 'pitLordLoop' in observed['loops'] and observed['enemyHp'] < initial['enemyHp']
        if slot == 1:
            action('step', 2)
            entry['markers'] = measure(ability['effect']['model'])
            entry['root'] = measure(ability['roots'][0]['model'])
            observed = action('pitLordState')
            assert entry['markers']['roots'] == 16 and observed['rooted']
        if slot == 3:
            assert event['target'] == (0 if point_rift else destination['unit'])
            action('step', 20)
            entry['hands'] = measure(ability['effect']['model'])
            entry['follow'] = measure(combat['summonedUnits'][ability['followUnit']]['model'])
            observed = action('pitLordState')
            assert observed['rift'] == destination['unit'] and observed['cancel']
            entry['cancelIcon'] = action('pitLordIcon', 5, combat['abilities']['A2MB']['icon'])
            assert entry['cancelIcon'] == 0
        if slot in [0, 1]:
            assert any(sound['key'] == ability['soundKey'] and not sound['global'] for sound in observed['sounds'])
        entry['state'] = observed
        browser('screenshot', OUT / f'{device}-skill-{slot}.png')
        if slot == 3:
            command('cast-5', mobile)
            assert not action('pitLordState')['rift']
        mask = evaluate('window.dota.inspectCooldown("ability",' + str(slot) + ')')
        assert mask['maskPixels'] > 0 and mask['untilFrame'] == event['frame'] + ability['levels'][0]['cooldownMs'] // 50
        entry['cooldown'] = {key: mask[key] for key in ['maskPixels', 'untilFrame', 'remainingFrames']}
        restore = action('replay', slot)
        assert restore['before'] == restore['restored'] and restore['expected'] == restore['actual']
        assert restore['originalSha256'] == restore['restoredSha256'] and len(restore['originalSha256']) == 6
        assert restore['visibleBefore'] == restore['visibleRestored']
        entry['replay'] = restore
    after = action('pitLordState')
    trace = action('trace')
    assert [op['type'] for op in trace['operations']] == ['pick'] + ['learn'] * 4 + ['groundCast', 'groundCast', 'groundCast' if point_rift else 'cast', 'abilityOrder'], trace
    assert all(0 < op['bytes'] <= 20 for op in trace['operations'])
    assert all(p['trusted'] for p in trace['pointers']) and any(p['kind'] == ('touch' if mobile else 'mouse') for p in trace['pointers'])
    if not mobile:
        assert {'f', 't', 'd'} <= {k['key'] for k in trace['keys'] if k['trusted']}
    assert not trace['errors'] and not trace['lateAssetRequests'] and not after['errors']
    record.update({'trace': trace, 'state': after, 'passed': True})


try:
    combat_bytes = (ASSETS / 'combat.json').read_bytes()
    manifest_bytes = (ASSETS / 'manifest.json').read_bytes()
    combat = json.loads(combat_bytes)
    manifest = json.loads(manifest_bytes)
    report.update({'heroCount': len(combat['heroes']), 'combatSha256': hashlib.sha256(combat_bytes).hexdigest(), 'manifestSha256': hashlib.sha256(manifest_bytes).hexdigest()})
    hero = combat['heroes']['pitLord']
    assert hero['id'] == 'N00R' and all(name in manifest['assets'] for name in combat['heroKits']['pitLord']['resources'])
    host = prepare_host()
    origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:'), 'Pit Lord browser host did not start'
    session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'pitld'], cwd=OUT, env=env, text=True).strip()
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
            check_device(device, case)
        except Exception:
            case['error'] = traceback.format_exc()
            case['diagnostics'] = action('trace')
            browser('screenshot', OUT / (device + '-failure.png'))
            raise
        finally:
            (OUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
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
    (OUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    for folder in FOLDERS:
        shutil.rmtree(OUT / folder, ignore_errors=True)
    for name in ['scene.mjs', 'host.mjs']:
        (OUT / name).unlink(missing_ok=True)
print(json.dumps({key: report.get(key) for key in ['passed', 'heroCount', 'error']}))
raise SystemExit(0 if report['passed'] else 1)
