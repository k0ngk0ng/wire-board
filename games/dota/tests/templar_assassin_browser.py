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
ASSETS = ROOT / '.local/dota/assets'
TARGET = ROOT / '.local/dota/validation/templar-assassin/browser'
DEVICES = {'pc': (1280, 960), 'phone-portrait': (390, 844), 'phone-landscape': (844, 390), 'pad-portrait': (768, 1024), 'pad-landscape': (1024, 768)}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
parser.add_argument('--run-name', default='acceptance')
args = parser.parse_args()
assert re.fullmatch('[a-z0-9-]+', args.run_name)
combat_body = (ASSETS / 'combat.json').read_bytes()
manifest_body = (ASSETS / 'manifest.json').read_bytes()
combat = json.loads(combat_body)
manifest = json.loads(manifest_body)
abilities = combat['abilities']


def sha(data):
    return hashlib.sha256(data).hexdigest()


out = TARGET / (sha(combat_body)[:12] + '-' + args.run_name)
for name in ('profile', 'home', 'cache', 'config', 'tmp', 's'):
    (out / name).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(out / 'home'), TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(out))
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
    return call('templarAssassinBrowser', name, *values)


def shared(name, *values):
    return call('registeredEffects', name, *values)


def click(point, mobile):
    assert len(point) == 2 and min(point) >= 0, point
    if mobile:
        subprocess.run(['node', str(ROOT / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=out, env=env, capture_output=True, check=True, timeout=30)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        browser('mouse', 'up', 'left')


def button(name, mobile):
    selector = '[data-command="' + name + '"]:not([disabled])'
    browser('wait', selector, '--timeout', 6000)
    point = ev('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
    click(point, mobile)


def command(name, key, mobile):
    if mobile:
        button(name, True)
    else:
        browser('press', key)


def screenshot(case, phase):
    path = out / (case['device'] + '-' + phase + '.png')
    browser('screenshot', path)
    case['screenshots'][path.name] = sha(path.read_bytes())


def sample(case, label, path, unit=None):
    image = game('unitPixels', unit) if unit else shared('measure', path)
    if unit:
        assert image['path'] == path, image
    image.update(path=path, sha256=manifest['assets'][path]['sha256'])
    case['gpu'][label] = image
    assert image['pixels'] >= 4 and image['maximum'] > 12, image
    return image


def cooldown(case, slot, until):
    mask = call('dota', 'inspectCooldown', 'ability', slot)
    case['cooldowns'][slot] = mask
    assert mask['untilFrame'] == until and mask['maskPixels'] > 0, mask


def cast(slot, hotkey, mobile):
    start = game('status')['eventId']
    command('cast-' + str(slot), hotkey, mobile)
    if slot == 3:
        click(game('ground'), mobile)
    event = game('waitEvent', 'cast', start)
    assert event['skill'] == slot, event
    return event


def run(case):
    device = case['device']
    mobile = device != 'pc'
    browser('set', 'viewport', *DEVICES[device])
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
    assert not ev('document.querySelector("main").dataset.dotaError'), ev('document.querySelector(".dota-loading").textContent')
    assert ev('window.dota.inspectLayout().viewport') == list(DEVICES[device])
    view = shared('reset', 'templarAssassin')
    assert view['type'] == 'n007', view
    click(view['tavern'], mobile)
    button('pick-templarAssassin', mobile)
    shared('arrange')
    game('placeVictim')
    button('skills', mobile)
    for slot in range(4):
        button('learn-' + str(slot), mobile)
    button('back', mobile)
    start = case['start'] = game('status')
    assert start['skills'] == [1, 1, 1, 1] and start['range'] == 200
    buttons = {name: disabled for name, disabled, _ in start['controls']}
    assert buttons['cast-2'] and not any(buttons['cast-' + str(slot)] for slot in (0, 1, 3, 5)), buttons
    sample(case, 'hero', hero['model'], start['source'])
    event = case['refraction'] = cast(0, 'r', mobile)
    cooldown(case, 0, event['frame'] + 340)
    game('skip', 16)
    sample(case, 'refraction', abilities['A1EA']['shieldBuff']['model'])
    screenshot(case, 'refraction')
    event = case['meld'] = cast(1, 'd', mobile)
    sample(case, 'meld', abilities['A0RV']['effect']['model'])
    cooldown(case, 1, event['frame'] + 140)
    assert game('status')['invisible']
    screenshot(case, 'meld')
    command('attack', 'a', mobile)
    click(game('attack'), mobile)
    sample(case, 'missile', hero['projectile'])
    motion = case['trajectory'] = shared('motion', hero['projectile'])
    assert motion['startFixed'] != motion['endFixed'], motion
    screenshot(case, 'attack')
    impact = sample(case, 'spill', abilities['A0RO']['impact']['model'])
    spill = case['spill'] = game('waitEvent', 'psiBlades', event['n'])
    strike = case['strike'] = game('waitEvent', 'meldStrike', event['n'])
    hit = case['afterAttack'] = game('status')
    assert spill['target'] == start['behind'] and spill['primary'] == strike['target'] == start['target']
    assert start['targetHp'] - hit['targetHp'] == spill['amount'] + strike['amount']
    assert start['behindHp'] - hit['behindHp'] == spill['amount']
    assert not hit['invisible'] and start['targetArmor'] - hit['targetArmor'] == 200
    assert hit['shield']['attacks'] == 2 and hit['shield']['prevention'] == 3, hit
    assert any(row['attachedTo'] == start['behind'] and row['attachment'] == 'chest' for row in impact['roles']), impact
    screenshot(case, 'spill')
    command('hold', 'h', mobile)
    event = case['trap'] = cast(3, 'c', mobile)
    cooldown(case, 3, event['frame'] + 220)
    game('skip', 81)
    trap, = game('status')['traps']
    assert trap['invisible'] and not trap['visibleToFoe'], trap
    sample(case, 'trap', combat['summonedUnits']['e020']['model'], trap['id'])
    screenshot(case, 'trap')
    command('cast-5', 't', mobile)
    boom = case['heroDetonation'] = game('waitEvent', 'psionicTrapDetonated', event['n'])
    assert boom['rank'] == 5 and boom['target'] == trap['id'] and start['target'] in boom['hit'], boom
    cooldown(case, 5, boom['frame'] + 10)
    game('skip', 3)
    sample(case, 'explosion', abilities['A0RP']['effect']['model'])
    slow = sample(case, 'slow', abilities['A0RP']['slow']['buff']['model'])
    assert any(row['attachedTo'] == start['target'] for row in slow['roles']), slow
    screenshot(case, 'detonation')
    restore = case['replay'] = shared('replay', 3)
    assert restore['visibleBefore'] == restore['visibleRestored']
    assert restore['before'] == restore['restored'] and restore['expected'] == restore['actual']
    assert restore['originalSha256'] == restore['restoredSha256'] and len(restore['originalSha256']) == 6
    sample(case, 'slowRestored', abilities['A0RP']['slow']['buff']['model'])
    state = game('status')
    game('skip', state['cooldowns'][3] - state['frame'])
    event = case['secondTrap'] = cast(3, 'c', mobile)
    game('skip', 41)
    trap, = game('status')['traps']
    assert trap['invisible'] and not trap['visibleToFoe']
    click(game('select', trap['id']), mobile)
    selected = case['selectedTrap'] = game('status')
    assert selected['selection']['battleId'] == trap['id'], selected
    direct, = [name for name, disabled, area in selected['controls'] if not disabled and area.startswith('3 / 1')]
    assert direct == 'unit-cast-0', selected
    screenshot(case, 'selected-trap')
    command(direct, 't', mobile)
    boom = case['unitDetonation'] = game('waitEvent', 'psionicTrapDetonated', event['n'])
    assert boom['rank'] == 3 and boom['target'] == trap['id'] and start['target'] in boom['hit'], boom
    after = case['afterTrigger'] = game('status')
    assert not after['traps'] and selected['cooldowns'][4] == after['cooldowns'][4]
    trace = case['input'] = game('trace')
    ops = trace['operations']
    assert [op['type'] for op in ops] == ['pick', 'learn', 'learn', 'learn', 'learn', 'cast', 'cast', 'attack', 'hold', 'groundCast', 'abilityOrder', 'groundCast', 'unitAbilityOrder'], ops
    assert ops[-1]['unit'] == trap['id'] and ops[-1]['bytes'] == 16 and ops[-3]['arg'] == 5
    assert all(0 < op['bytes'] <= 20 for op in ops)
    assert trace['pointers'] and all(pointer['trusted'] and pointer['kind'] == ('touch' if mobile else 'mouse') for pointer in trace['pointers']), trace
    assert not trace['errors'] and not trace['lateAssetRequests'] and not trace['activePointers'], trace
    if not mobile:
        assert {'r', 'd', 'a', 'c', 't', 'h'} <= {key['key'] for key in trace['keys'] if key['trusted']}, trace
    case['passed'] = True


report = {'passed': False, 'combatSha256': sha(combat_body), 'manifestSha256': sha(manifest_body), 'heroCount': len(combat['heroes']), 'cases': [], 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'scope': 'Production browser UI and renderer, encoded operation loopback, controlled levels and positions, discrete frames, Chromium touch emulation.'}
host = None
opened = False
try:
    hero = combat['heroes'].get('templarAssassin')
    assert hero and hero['id'] == 'E01Y', 'E01Y is missing from the combat archive'
    for path in combat['heroKits']['templarAssassin']['resources']:
        assert path in manifest['assets'], path
    with (out / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', 'games/dota/tests/templar_assassin_browser_host.mjs'], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
        started = json.loads(host.stdout.readline())
    assert started['combatSha256'] == report['combatSha256'] and started['manifestSha256'] == report['manifestSha256']
    report['host'] = started
    origin = started['origin']
    assert origin.startswith('http://127.0.0.1:')
    session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'ta-' + args.run_name], cwd=out, env=env, capture_output=True, text=True, check=True).stdout.strip()
    opened = True
    browser('open', origin)
    endpoint = browser('get', 'cdp-url')
    for device in args.devices:
        case = {'device': device, 'viewport': DEVICES[device], 'passed': False, 'screenshots': {}, 'gpu': {}, 'cooldowns': {}}
        report['cases'].append(case)
        try:
            run(case)
        except Exception:
            case['error'] = traceback.format_exc()
            try:
                case['diagnostics'] = game('status')
                case['input'] = game('trace')
                screenshot(case, 'failure')
            except Exception:
                case['diagnosticFailure'] = traceback.format_exc()
        print(json.dumps({key: case.get(key) for key in ('device', 'passed', 'error')}), flush=True)
        (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    report['passed'] = bool(report['cases']) and all(case['passed'] for case in report['cases'])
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
print(json.dumps({'out': str(out), 'passed': report['passed'], 'error': report.get('error')}))
raise SystemExit(0 if report['passed'] else 1)
