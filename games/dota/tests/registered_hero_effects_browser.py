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
OUT = ROOT / '.local/dota/validation/roster-thirty-seven/browser-effects'
CASES = {
    'queenOfPain': ('D', 0, 'cast', 'queenShadowImpact', 'slow', ['projectile.model', 'buff.model']),
    'sandKing': ('E', 0, 'groundCast', 'sandKingBurrowLand', 'stun', ['trailEffect.model']),
    'tidehunter': ('G', 0, 'cast', 'tidehunterGushDebuff', 'slow', ['projectile.model', 'buff.model']),
    'venomancer': ('E', 0, 'groundCast', 'venomousGaleHit', 'slow', ['proxy.model', 'slow.buff.model']),
    'silencer': ('E', 3, 'cast', 'silencerGlobalSilence', 'silence', ['nativeSilence.buff.effect.model']),
    'earthshaker': ('F', 0, 'groundCast', 'fissureHit', 'stun', ['wall.model']),
}
DEVICES = {'pc': (1280, 960), 'phone': (844, 390), 'pad': (768, 1024)}
parser = argparse.ArgumentParser()
parser.add_argument('--heroes', nargs='+', choices=CASES, default=list(CASES))
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
parser.add_argument('--powerup-only', action='store_true')
args = parser.parse_args()
for name in ('profile', 'tmp', 'config', 'cache', 'home', 's'):
    (OUT / name).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(OUT / 'tmp'), XDG_CACHE_HOME=str(OUT / 'cache'), XDG_CONFIG_HOME=str(OUT / 'config'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_HOME=str(OUT / 'home'), AGENT_BROWSER_SCREENSHOT_DIR=str(OUT))
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'fx37'], cwd=OUT, env=env, capture_output=True, text=True, check=True).stdout.strip()


def browser(*parts):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(OUT / 'profile'), *map(str, parts)], cwd=OUT, env=env, capture_output=True, text=True, timeout=150)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', '-b', base64.b64encode(source.encode()).decode(), '--json'))['data']['result']


def action(name, *values):
    return ev('window.registeredEffects.' + name + '(' + ','.join(map(json.dumps, values)) + ')')


def point_click(point, mobile):
    assert len(point) == 2 and min(point) >= 0, point
    if mobile:
        subprocess.run(['node', str(ROOT / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=OUT, env=env, check=True, timeout=25)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        browser('mouse', 'up', 'left')


def button(name, mobile):
    browser('wait', '[data-command="' + name + '"]:not([disabled])', '--timeout', 6000)
    point = ev('(()=>{const b=document.querySelector(' + json.dumps('[data-command="' + name + '"]') + ');if(!b||b.disabled)throw Error("Unavailable command " + ' + json.dumps(name) + ');const r=b.getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
    point_click(point, mobile)


def path_at(value, dotted):
    for key in dotted.split('.'):
        value = value[key]
    return value


def run_case(hero, device, record):
    hotkey, slot, op, hit, status, paths = CASES[hero]
    mobile = device != 'pc'
    a = combat['abilities'][combat['heroes'][hero]['abilities'][slot]]
    record['spell'] = a['name']
    view = action('reset', hero)
    point_click(view['tavern'], mobile)
    button('pick-' + hero, mobile)
    setup = action('arrange')
    assert setup['hero'] == hero and setup['skills'][slot] == 0, setup
    button('skills', mobile)
    button('learn-' + str(slot), mobile)
    button('back', mobile)
    record['learn'] = action('state', slot)
    assert record['learn']['skills'][slot] == 1
    if mobile:
        button('cast-' + str(slot), True)
    else:
        browser('press', hotkey.lower())
    if a['target'] != 'none':
        point_click(action('aim', 'unit' if op == 'cast' else 'ground'), mobile)
    cast = action('awaitEvent', 'cast', slot)
    record['cast'] = cast
    assert cast['source'] == setup['source'] and cast['skill'] == slot, cast
    record['paths'] = []
    for dotted in paths:
        path = path_at(a, dotted)
        assert path in manifest['assets'], path
        sample = action('measure', path)
        record['paths'].append(dict(sample, model=path, sha256=manifest['assets'][path]['sha256']))
        if dotted in ('projectile.model', 'proxy.model'):
            motion = action('motion', path)
            record['paths'][-1]['motion'] = motion
            assert motion['startFixed'] != motion['endFixed'], motion
        if dotted in ('buff.model', 'slow.buff.model', 'nativeSilence.buff.effect.model'):
            assert any(row['attachedTo'] == setup['target'] and row['attachment'] for row in sample['roles']), sample
        assert sample['pixels'] >= 4 and sample['maximum'] > 12 and sample['roots'] >= 1, sample
        browser('screenshot', OUT / (device + '-' + hero + '-' + dotted.replace('.', '-') + '.png'))
    record['hit'] = action('awaitEvent', hit, slot)
    state = action('state', slot)
    record['state'] = state
    if status == 'stun':
        duration = a['levels'][0]['stunMs'] if hero == 'earthshaker' else a['stun']['durationMs']
        assert state['stunUntil'] == record['hit']['frame'] + (duration + 49) // 50, state
        stun_art = a['stunAbility']['buff'] if hero == 'earthshaker' else combat['statuses'][a['stun']['buff']['id']]
        assert state['stunBuff'] == (a['stunAbility']['buff']['id'] if hero == 'earthshaker' else a['stun']['buff']['id'])
        stun_pixels = action('measureCurrent', stun_art['model'])
        record['stunPixels'] = stun_pixels
        assert any(row['attachedTo'] == setup['target'] and row['attachment'] == stun_art['attachment'] for row in stun_pixels['roles']), stun_pixels
        assert stun_pixels['pixels'] >= 4, stun_pixels
    if status == 'slow':
        assert len(state['slows']) > 0, state
    if status == 'silence':
        assert state['silenced'], state
    if hero != 'silencer':
        assert state['targetHp'] < setup['targetHp'], state
    if hero == 'earthshaker':
        assert len(state['wallIds']) == 24 and state['visibleWallIds'] == state['renderedWallIds'], state
    if hero == 'tidehunter':
        assert state['armorMods'], state
    assert state['until'] == cast['frame'] + (a['levels'][0]['cooldownMs'] + 49) // 50, state
    overlay = ev('window.dota.inspectCooldown("ability",' + str(slot) + ')')
    assert overlay['untilFrame'] == state['until'] and overlay['maskPixels'] > 0, overlay
    record['cooldown'] = {key: overlay.get(key) for key in ('untilFrame', 'remainingFrames', 'maskPixels', 'model', 'sequence')}
    record['restore'] = action('replay', slot)
    assert record['restore']['visibleBefore'] == record['restore']['visibleRestored']
    assert record['restore']['originalSha256'] == record['restore']['restoredSha256'] and len(record['restore']['originalSha256']) == 6
    if hero != 'sandKing':
        restored_pixels = action('measure', path_at(a, paths[-1]))
        assert restored_pixels['pixels'] >= 4, restored_pixels
        record['restoredPixels'] = restored_pixels
    assert record['restore']['before'] == record['restore']['restored'] and record['restore']['expected'] == record['restore']['actual']
    if mobile:
        button('attack', True)
    else:
        browser('press', 'a')
    point_click(action('aim', 'unit'), mobile)
    trace = action('trace')
    record['operations'] = trace['operations']
    assert [item['type'] for item in trace['operations']] == ['pick', 'learn', op, 'attack'], trace
    assert trace['operations'][2]['arg'] == slot and all(0 < item['bytes'] <= 20 for item in trace['operations']), trace
    assert all(item['trusted'] for item in trace['pointers']) and any(item['kind'] == ('touch' if mobile else 'mouse') for item in trace['pointers']), trace
    assert not trace['errors'], trace['errors']
    record['pointers'] = trace['pointers']
    record['keys'] = trace['keys']
    record['lateAssetRequests'] = trace['lateAssetRequests']
    assert trace['lateAssetRequests'] == 0, trace
    if not mobile:
        assert {hotkey.lower(), 'a'} <= {key['key'] for key in trace['keys'] if key['trusted']}, trace
    record['passed'] = True


def check_powerup(device):
    mobile = device != 'pc'
    view = action('reset', 'earthshaker')
    point_click(view['tavern'], mobile)
    button('pick-earthshaker', mobile)
    actor = action('arrange')['source']
    button('skills', mobile)
    button('learn-1', mobile)
    button('back', mobile)
    button('cast-1', mobile)
    action('awaitEvent', 'cast', 1)
    art = combat['powerups']['abilities']
    weapon = action('measure', art['A0DL']['buff']['effect']['model'])
    assert any(row['attachment'] == 'weapon' and row['attachedTo'] == actor for row in weapon['roles']), weapon
    assert action('roar') == 'Broa'
    drop = action('fixtureDrop')
    point_click(drop['screen'], False)
    card = ev('({selection:window.dota.inspect().selection?.id,name:document.querySelector(".dota-unit-name").textContent.trim(),description:document.querySelector(".dota-unit-details").textContent.trim(),errors:window.dota.inspect().errors})')
    definition = combat['powerups']['items']['I00K']
    assert card['selection'] == 'item-' + str(drop['id']) and card['name'] == definition['name'].strip(), card
    assert card['description'] == definition['description'].replace('|n', '\n').strip() and not card['errors'], card
    browser('screenshot', OUT / (device + '-earthshaker-ground-powerup-card.png'))
    quick_hero = ev('(()=>{const r=document.querySelector(".dota-hero-icon").getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
    point_click(quick_hero, mobile)
    browser('wait', '--fn', 'window.dota.inspect().selection.battleId===' + str(actor), '--timeout', 5000)
    drop['screen'] = action('dropPoint', drop['id'])
    if mobile:
        point_click(drop['screen'], True)
    else:
        browser('mouse', 'move', *drop['screen'])
        browser('mouse', 'down', 'right')
        browser('mouse', 'up', 'right')
    pickup = action('awaitEvent', 'pickup', 1)
    repair = action('awaitEvent', 'earthshakerRuneRoarIntent', 1)
    assert repair['executed'] and repair['frame'] > pickup['frame'] and repair['dropId'] == drop['id'], repair
    death_ms = max(art[name]['buff']['effect']['nativeSequences']['death']['durationMs'] for name in ('AIrr', 'A0DL'))
    action('step', (death_ms + 49) // 50 + 1)
    overhead = action('measure', art['AIrr']['buff']['effect']['model'])
    assert any(row['attachment'] == 'overhead' and row['attachedTo'] == actor for row in overhead['roles']), overhead
    assert action('roar') == 'B01P'
    assert action('measureCurrent', art['A0DL']['buff']['effect']['model'])['roots'] == 0
    ops = action('trace')['operations']
    assert [item['type'] for item in ops] == ['pick','learn','cast','pickup'] and ops[-1]['target'] == drop['id'], ops
    browser('screenshot', OUT / (device + '-earthshaker-double-damage.png'))
    return {'drop': drop, 'card': card, 'cardInput': 'trusted left-mouse inspection, followed by device-specific hero selection and pickup', 'weapon': weapon, 'overhead': overhead, 'pickup': pickup, 'repair': repair, 'operations': ops, 'source': 'A visible I00K placed by the fixture. The disabled rune producer is never enabled.'}


report = {'passed': False, 'cases': [], 'powerups': [], 'scope': 'Production Warcraft III-style HUD, DotaInput, DotaMatch and Three.js with a local binary operation loopback, discrete 50 ms rules and emulated touch. Native Warcraft III and production network are outside this fixture.'}
host = None
opened = False
try:
    combat_body = (ROOT / '.local/dota/assets/combat.json').read_bytes()
    report['combatSha256'] = hashlib.sha256(combat_body).hexdigest()
    combat = json.loads(combat_body)
    manifest_body = (ROOT / '.local/dota/assets/manifest.json').read_bytes()
    manifest = json.loads(manifest_body)
    report['manifestSha256'] = hashlib.sha256(manifest_body).hexdigest()
    report['heroCount'] = len(combat['heroes'])
    report['combatResources'] = len(combat['resources'])
    report['manifestAssets'] = len(manifest['assets'])
    with (OUT / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', 'games/dota/tests/registered_hero_effects_host.mjs'], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
        origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:'), 'Fixture unavailable; see host.log'
    browser('set', 'viewport', *DEVICES[args.devices[0]])
    opened = True
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
    assert not ev('document.querySelector("main").dataset.dotaError'), ev('document.querySelector(".dota-loading").textContent')
    endpoint = browser('get', 'cdp-url')
    for device in args.devices:
        browser('set', 'viewport', *DEVICES[device])
        for hero in ([] if args.powerup_only else args.heroes):
            case = {'hero': hero, 'device': device, 'viewport': DEVICES[device], 'passed': False}
            report['cases'].append(case)
            try:
                run_case(hero, device, case)
            except Exception:
                case['error'] = traceback.format_exc()
                case['diagnostics'] = action('trace')
            print(json.dumps({k: case.get(k) for k in ('hero', 'device', 'passed', 'error')}), flush=True)
            (OUT / 'results.json').write_text(json.dumps(report, indent=2) + '\n')
        if args.powerup_only or 'earthshaker' in args.heroes:
            extra = {'device': device, 'viewport': DEVICES[device], 'passed': False}
            report['powerups'].append(extra)
            try:
                extra.update(check_powerup(device))
                extra['passed'] = True
            except Exception:
                extra['error'] = traceback.format_exc()
                extra['diagnostics'] = action('trace')
            print(json.dumps({'powerup': device, 'passed': extra['passed'], 'error': extra.get('error')}), flush=True)
    report['passed'] = all(case['passed'] for case in report['cases'] + report['powerups'])
except Exception:
    report['error'] = traceback.format_exc()
finally:
    if opened:
        try:
            browser('close')
        except RuntimeError as error:
            report['closeError'] = str(error)
    if host:
        host.terminate()
        host.wait(timeout=10)
    for name in ('profile', 'tmp', 'config', 'cache', 'home', 's'):
        shutil.rmtree(OUT / name, ignore_errors=True)
    (OUT / 'results.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases']), 'error': report.get('error')}))
raise SystemExit(0 if report['passed'] else 1)
