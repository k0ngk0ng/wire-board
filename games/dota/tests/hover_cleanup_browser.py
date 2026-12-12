import argparse
import base64
import hashlib
import json
import os
import shutil
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/hover-cleanup'
for name in ['profile', 'cache', 'config', 'tmp', 's', 'home']:
    (out / name).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(out / 'home'), TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SCREENSHOT_DIR=str(out))
session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'hvclean'], cwd=out, env=env, text=True).strip()
devices = {'pc': [1280, 960], 'phone': [844, 390], 'phone-portrait': [390, 844], 'pad': [1024, 768], 'pad-portrait': [768, 1024]}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=devices, default=list(devices))
args = parser.parse_args()


def browser(*parts):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, parts)], cwd=out, env=env, capture_output=True, text=True, timeout=150)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def evaluate(script):
    return json.loads(browser('eval', '-b', base64.b64encode(script.encode()).decode(), '--json'))['data']['result']


def probe(name, *values):
    return evaluate('window.registeredEffects.' + name + '(' + ','.join(map(json.dumps, values)) + ')')


def click(point, mobile, right=False):
    if mobile:
        subprocess.run(['node', str(root / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=out, env=env, check=True, timeout=20)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'right' if right else 'left')
        browser('mouse', 'up', 'right' if right else 'left')


def run_device(device, record):
    width, height = devices[device]
    mobile = device != 'pc'
    browser('set', 'viewport', width, height)
    browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"')

    def check(condition, message):
        record['checks'].append({'name': message, 'passed': bool(condition)})
        if not condition:
            record['failures'].append(message)

    def state(name, sample=None):
        if sample is None:
            sample = probe('hoverState')
        record['states'][name] = sample
        return sample

    def screenshot(name):
        image = out / (device + '-' + name + '.png')
        browser('screenshot', image)
        record['screenshots'][image.name] = hashlib.sha256(image.read_bytes()).hexdigest()

    def tap(selector):
        browser('wait', selector, '--timeout', 5200)
        point = evaluate('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
        click(point, mobile)

    def point_at(target, key):
        point = target['point']
        browser('mouse', 'move', point[0] - 5, point[1] + 3)
        browser('mouse', 'move', *point)
        sample = state(key + '-before')
        check(sample['visible'] and sample['expected'] == sample['text'] == target['name'], key + '-visible')
        return sample

    def stationary(before, after, key):
        check(before['moves'] == after['moves'] and before['pointer'] == after['pointer'] and before['revision'] == after['revision'], key + '-stationary-mouse-and-camera')
        check(after['text'] == after['expected'] and after['visible'] == bool(after['expected']), key + '-current-hit-only')
        check(after['text'] != before['text'], key + '-previous-label-removed')

    def pickup(target, name):
        if mobile:
            click(target['point'], True)
        else:
            before = point_at(target, name)
            browser('mouse', 'down', 'right')
            browser('mouse', 'up', 'right')
        probe('step', 1)
        after = state(name + '-after')
        if not mobile:
            stationary(before, after, name)
        else:
            check(not after['visible'], name + '-touch-no-tooltip')
        check(target['name'] not in after['ground'], name + '-ground-instance-removed')
        return after

    probe('startHover')
    tavern = probe('reset', 'sven')
    click(tavern['tavern'], mobile)
    selected = state('tavern')
    check(selected['visible'] and selected['text'] == selected['expected'], 'tavern-tip-after-selection')
    screenshot('tavern')
    tap('[data-command="pick-sven"]')
    assert probe('arrange')['hero'] == 'sven'
    after_pick = state('after-pick', probe('hoverMap'))
    check(after_pick['text'] != selected['text'], 'tavern-tip-removed-after-picking')
    chest = probe('hoverDrops', ['I045', 'I05F'])
    picked = pickup(chest['first'], 'pickup-stacked')
    check(picked['inventory'][0] == 'I045', 'first-item-in-inventory')
    second = probe('hoverPoint', chest['ids'][1])
    if not mobile:
        check(picked['text'] == second['name'], 'stationary-cursor-shows-next-chest')
    picked = pickup(second, 'pickup-final')
    check(picked['inventory'][1] == 'I05F', 'second-item-in-inventory')
    check(not picked['visible'], 'no-tip-after-last-chest')
    screenshot('pickup')
    shop = probe('hoverShop')
    click(shop['point'], mobile)
    stocked = state('shop')
    check(any(name == '出售 ' + chest['first']['name'] for name in stocked['buttons']), 'shop-shows-sale-title')
    if mobile:
        tap('[data-item="0"]')
    else:
        point = evaluate('''(()=>{const b=document.querySelector('[data-item="0"]').getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2].map(Math.round)})()''')
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        income = probe('shopIncome')
        browser('mouse', 'up', 'left')
        record['shopIncome'] = income
        check(income['before'] + 1 == income['after'] and income['item'] and income['command'], 'shop-income-retains-pressed-item-and-offer')
    sold = state('sold')
    check(not sold['inventory'][0] and all(chest['first']['name'] not in name for name in sold['buttons']), 'sale-clears-sold-title-and-slot')
    check(not sold['visible'], 'sale-no-old-map-tip')
    screenshot('sold')
    tap('.dota-hero-icon')
    probe('hoverMap')
    if not mobile:
        before = point_at(probe('hoverPoint', 'enemy'), 'idle')
        idle = state('idle', probe('hoverIdle'))
        check(idle['picks'] == before['picks'] and idle['text'] == before['text'], 'static-cursor-no-repeat-picks')
        browser('press', 'Escape')
        cancelled = state('cancelled')
        check(not cancelled['visible'], 'escape-clears-tip')
        drop = probe('hoverDrops', ['I08A'])['first']
        before = point_at(drop, 'drop-fog')
        hidden = state('drop-fog-after', probe('hoverEvent', 'fog'))
        stationary(before, hidden, 'drop-fog')
        check(drop['name'] not in hidden['ground'], 'fog-removes-ground-object')
        for event in ['away', 'fog', 'hide']:
            probe('hoverMap')
            before = point_at(probe('hoverPoint', 'enemy'), event)
            if event == 'hide':
                browser('press', 'a')
                aimed = state('aim-visible-enemy')
                check(aimed['pointer'] == before['pointer'] and aimed['hit'] == before['hit'] and probe('trace')['targeting']['mode'] == 'enemy', 'aim-visible-enemy')
            after = state(event + '-after', probe('hoverEvent', event))
            stationary(before, after, event)
            check(after['enemyAlive'] and (after['enemyRendered'] if event == 'away' else not after['enemyRendered']), event + '-model-presence')
            if event == 'hide':
                check(probe('trace')['targeting']['mode'] == 'target', 'aim-no-hidden-target')
                shown = state('revealed', probe('hoverEvent', 'show'))
                stationary(after, shown, 'revealed')
                check(before['text'] == shown['text'] and probe('trace')['targeting']['mode'] == 'enemy', 'aim-reacquire-enemy')
                screenshot('revealed')
                browser('press', 'Escape')
            screenshot(event)
        probe('hoverMap')
        probe('hoverEvent', 'equip')
        tap('[data-item="0"]')
        probe('hoverEvent', 'separate')
        animal = probe('hoverPoint', 'courier')
        click(animal['point'], False)
        before = point_at(animal, 'courier-change')
        browser('press', 'g')
        probe('step', 4)
        changed = state('courier-change-after')
        check(changed['courier'] != animal['name'], 'real-same-handle-change')
        stationary(before, changed, 'courier-change')
        before = point_at(probe('hoverPoint', 'courier'), 'courier-death')
        after = state('courier-death-after', probe('hoverEvent', 'courierDeath'))
        stationary(before, after, 'courier-death')
        check(after['courier'] is None, 'courier-removed-from-world')
        tap('.dota-hero-icon')
        probe('hoverMap')
        for event, role in [('enemyDeath', 'enemy'), ('ownerDeath', 'owner')]:
            before = point_at(probe('hoverPoint', role), event)
            screenshot(event + '-before')
            after = state(event + '-after', probe('hoverEvent', event))
            stationary(before, after, event)
            check(not after[role + 'Alive'], event + '-killed')
            screenshot(event + '-after')
        check(not after['ownerVisible'], 'local-hero-hidden-after-death')
    trace = probe('trace')
    record['trace'] = trace
    expected = ['pick', 'pickup', 'pickup', 'sell'] + ([] if mobile else ['use', 'unitAbilityOrder'])
    check([op['type'] for op in trace['operations']] == expected, 'only-expected-operations')
    check(all(op['bytes'] <= 20 for op in trace['operations']), 'compact-operations')
    check(all(entry['trusted'] and entry['kind'] == ('touch' if mobile else 'mouse') for entry in trace['pointers']), 'trusted-pointer-source')
    check(trace['pointers'] and not trace['errors'] and trace['lateAssetRequests'] == 0, 'no-late-assets-or-render-errors')
    record['passed'] = not record['failures']


report = {'passed': False, 'scope': 'Production DotA client with real Match, controlled clock, damage, positions and visibility. Browser mouse, keyboard and emulated touch, no native Warcraft runtime or physical touch device.', 'cases': []}
host = None
try:
    data = (root / '.local/dota/assets/combat.json').read_bytes()
    report['combatSha256'] = hashlib.sha256(data).hexdigest()
    host = subprocess.Popen(['node', 'games/dota/tests/hover_cleanup_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', *devices[args.devices[0]])
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
    report['loadError'] = evaluate('document.querySelector("main").dataset.dotaError ? document.querySelector(".dota-loading").textContent : ""')
    assert not report['loadError'], report['loadError']
    report['snapshot'] = browser('snapshot', '-i')
    endpoint = browser('get', 'cdp-url')
    for device in args.devices:
        case = {'device': device, 'viewport': devices[device], 'passed': False, 'states': {}, 'checks': [], 'failures': [], 'screenshots': {}}
        report['cases'].append(case)
        run_device(device, case)
        (out / 'result.json').write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
    assert all(row['passed'] for row in report['cases']), {row['device']: row['failures'] for row in report['cases']}
    report['passed'] = True
finally:
    if host and report['cases'] and not report['passed']:
        try:
            report['lastState'] = probe('hoverState')
            report['lastTrace'] = probe('trace')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError):
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
    if host:
        try:
            browser('close')
            profile = out / 'profile'
            if profile.is_dir() and not profile.is_symlink() and not (profile / 'SingletonLock').is_symlink() and profile.resolve().is_relative_to(root):
                shutil.rmtree(profile)
        finally:
            host.terminate()
            host.wait(timeout=12)
print(json.dumps({'passed': report['passed'], 'devices': len(report['cases']), 'checks': sum(len(row['checks']) for row in report['cases'])}))
