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
OUT = ROOT / '.local/dota/validation/shadow-demon/browser'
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
report = {'passed': False, 'registration': 'repository', 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'scope': 'Registered Shadow Demon on controlled DotaMatch clock with native HUD, platform audio bridge and WebGL differential captures', 'devices': []}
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
    marker = 'await import("../web/client.mjs");'
    assert original.count(marker) == 1
    extension = (TESTS / 'shadow_demon_browser_scene.mjs').read_text()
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
    browser('set', 'viewport', width, height)
    browser('wait', '--fn', f'window.dota.inspectLayout().viewport.join(",")==="{width},{height}"', '--timeout', 7000)
    select = action('reset', 'shadowDemon')
    assert select['type'] == 'n01D'
    click(select['tavern'], mobile)
    command('pick-shadowDemon', mobile)
    action('arrange')
    command('skills', mobile)
    for slot in range(4):
        command('learn-' + str(slot), mobile)
    command('back', mobile)
    initial = action('shadowDemonInitial')
    assert initial['model'] == hero['model'] and initial['portrait'] == hero['portrait']
    assert initial['bodyPixels'] >= 4 and initial['skills'] == [1, 1, 1, 1] and initial['iconDifferences'] == [0, 0, 0, 0]
    assert not action('shadowDemonState')['release']
    record.update({'initial': initial, 'skills': []})
    for slot in [2, 1, 3, 0, 5]:
        ability = combat['abilities'][hero['abilities'][slot] if slot < 4 else 'A1S9']
        entry = {'slot': slot, 'name': ability['name']}
        record['skills'].append(entry)
        if mobile:
            command('cast-' + str(slot), True)
        else:
            browser('press', ability['hotkey'].lower())
        if slot != 5:
            click(action('aim', 'ground' if slot in [1, 2] else 'unit'), mobile)
        event = action('awaitEvent', 'cast', slot)
        entry['cast'] = event
        assert event['skill'] == slot
        if slot == 2:
            action('step', 2)
            entry['missile'] = measure(combat['summonedUnits'][ability['missile']]['model'])
            observed = action('shadowDemonState')
            assert observed['stacks'] == 1 and observed['release'] and '+1' in observed['text']
            assert action('shadowDemonIcon', 5, combat['abilities']['A1S9']['icon']) == 0
        if slot == 1:
            entry['curse'] = measure(ability['curse']['model'])
            entry['area'] = measure(ability['effect']['model'])
            assert action('shadowDemonState')['curse'] == 1
        if slot == 3:
            entry['purge'] = measure(ability['buff']['model'])
            assert action('shadowDemonState')['purges'] == 1
        if slot == 0:
            entry['void'] = measure(ability['effect']['model'])
            assert action('shadowDemonState')['hidden']
        if slot == 5:
            assert not action('shadowDemonState')['stacks']
            assert '20!' in action('shadowDemonState')['text']
        browser('screenshot', OUT / f'{device}-skill-{slot}.png')
        mask = evaluate('window.dota.inspectCooldown("ability",' + str(slot) + ')')
        if slot == 3:
            ability = combat['abilities']['A1SA']
        assert mask['maskPixels'] > 0 and mask['untilFrame'] == event['frame'] + ability['levels'][0]['cooldownMs'] // 50
        entry['cooldown'] = {key: mask[key] for key in ['maskPixels', 'untilFrame', 'remainingFrames']}
        restore = action('replay', slot)
        assert restore['before'] == restore['restored'] and restore['expected'] == restore['actual']
        assert restore['originalSha256'] == restore['restoredSha256'] and len(restore['originalSha256']) == 6
        assert restore['visibleBefore'] == restore['visibleRestored']
        entry['replay'] = restore
    record['images'] = action('shadowDemonImages')
    assert len(record['images']) == 2 and all(image['pixels'] >= 4 and image['owner'] == 0 and image['model'] == combat['heroes']['sniper']['model'] for image in record['images'])
    browser('screenshot', OUT / f'{device}-images.png')
    after = action('shadowDemonState')
    assert not after['hidden'] and 'shadowDemonImages' in after['sounds']
    trace = action('trace')
    assert [op['type'] for op in trace['operations']] == ['pick'] + ['learn'] * 4 + ['groundCast', 'groundCast', 'cast', 'cast', 'cast'], trace
    assert all(0 < op['bytes'] <= 20 for op in trace['operations'])
    assert all(p['trusted'] for p in trace['pointers']) and any(p['kind'] == ('touch' if mobile else 'mouse') for p in trace['pointers'])
    if not mobile:
        assert {'c', 'd', 'e', 'g', 'w'} <= {k['key'] for k in trace['keys'] if k['trusted']}
    assert not trace['errors'] and not trace['lateAssetRequests'] and not after['errors']
    record.update({'trace': trace, 'state': after, 'passed': True})


try:
    combat_bytes = (ASSETS / 'combat.json').read_bytes()
    manifest_bytes = (ASSETS / 'manifest.json').read_bytes()
    combat = json.loads(combat_bytes)
    manifest = json.loads(manifest_bytes)
    report.update({'heroCount': len(combat['heroes']), 'combatSha256': hashlib.sha256(combat_bytes).hexdigest(), 'manifestSha256': hashlib.sha256(manifest_bytes).hexdigest()})
    hero = combat['heroes']['shadowDemon']
    assert hero['id'] == 'E02H' and all(name in manifest['assets'] for name in combat['heroKits']['shadowDemon']['resources'])
    host = prepare_host()
    origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:'), 'Shadow Demon browser host did not start'
    session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'sdem'], cwd=OUT, env=env, text=True).strip()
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
