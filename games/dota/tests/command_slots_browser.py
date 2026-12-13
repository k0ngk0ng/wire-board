import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/command-slots'
for folder in ['home', 's', 'tmp', 'config', 'cache', 'profile']:
    (out / folder).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(out / 'home'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), TMPDIR=str(out / 'tmp'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SCREENSHOT_DIR=str(out), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dslots'], env=env, cwd=out, text=True).strip()
combat = root / '.local/dota/assets/combat.json'
report = {'passed': False, 'scope': 'Browser keyboard and real HUD with controlled bindings and local binary operations', 'cases': [], 'combat': hashlib.sha256(combat.read_bytes()).hexdigest()}
host = None


def browser(*args):
    proc = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], env=env, cwd=out, text=True, capture_output=True, timeout=130)
    if proc.returncode:
        raise RuntimeError(proc.stderr or proc.stdout)
    return proc.stdout.strip()


def evaluate(source):
    return json.loads(browser('eval', '-b', base64.b64encode(source.encode()).decode(), '--json'))['data']['result']


def action(name, *args):
    return evaluate('window.registeredEffects.' + name + '(' + ','.join(map(json.dumps, args)) + ')')


def click(point):
    browser('mouse', 'move', *point)
    browser('mouse', 'down', 'left')
    browser('mouse', 'up', 'left')


def press(key):
    browser('press', key)


def tooltip(selector):
    browser('wait', selector, '--timeout', 2500)
    title, label, native = evaluate('(()=>{const button=document.querySelector(' + json.dumps(selector) + ');return [button.dataset.tooltipTitle,button.getAttribute("aria-label"),button.hasAttribute("title")]})()')
    assert not native and title and label and title.splitlines()[0] == label, (selector, title, label, native)
    return title


def button(command):
    return tooltip('[data-command="' + command + '"]').splitlines()[0]


def setup(hero, profile):
    click(action('reset', hero)['tavern'])
    browser('click', '[data-command="pick-' + hero + '"]')
    assert action('arrange')['hero'] == hero
    keys = {f'skill{i + 1}': 'Key' + k.upper() for i, k in enumerate(profile)}
    evaluate('window.dotaPlatform={bindings:{keyboard:' + json.dumps(keys) + '}};window.dispatchEvent(new Event("dota-bindings-change"))')
    press('F1')


def learn(slot, key, old=None):
    before = action('state', slot)['skills'][slot]
    press('o')
    label = button('learn-' + str(slot))
    case.setdefault('learn', []).append(label)
    assert '(' + key.upper() + ')' in label, label
    if case['hero'] != 'invoker':
        attributes = button('learn-4')
        assert ('(U)' in attributes) == (case['hero'] not in ['pudge', 'alchemist']), attributes
    if old:
        press(old)
        assert action('state', slot)['skills'][slot] == before
    press(key)
    assert action('state', slot)['skills'][slot] == before + 1
    press('Escape')


def inactive(keys):
    before = action('trace')['operations']
    for key in keys:
        press(key)
    trace = action('trace')
    assert before == trace['operations'] and trace['targeting']['intent'] is None, trace


def confirm_item_click():
    results = case['held'] = {}
    for change in ['replace', 'empty', 'confirm', 'adjacent']:
        point = evaluate('window.specialOrders.inventorySync("start")')
        before = action('trace')
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        observed = evaluate('window.specialOrders.inventorySync(' + json.dumps(change) + ')')
        browser('mouse', 'up', 'left')
        after = action('trace')
        results[change] = {**observed, 'intent': after['targeting']['intent'], 'operations': len(after['operations']) - len(before['operations'])}
        press('Escape')
    for change, row in results.items():
        assert row['operations'] == 0, results
        if change in ('confirm', 'adjacent'):
            assert row['retained'] and row['intent'] == 'item' and row['charges'] == 2 and row['first'] == 'I05G', results
        else:
            assert not row['retained'] and row['intent'] is None, results
    assert results['adjacent']['other'] == 'I05I'


def inventory():
    setup('sven', '')
    confirm_item_click()
    codes = 'jklbnv'
    case['items'] = []
    for custom in (False, True):
        keys = {f'item{i + 1}': 'Key' + k.upper() for i, k in enumerate(codes)}
        bindings = json.dumps({'keyboard': keys}) if custom else 'undefined'
        evaluate('window.dotaPlatform.bindings=' + bindings + ';window.dispatchEvent(new Event("dota-bindings-change"))')
        for slot, digit in enumerate('784512'):
            count = evaluate(f'window.specialOrders.stockDust({slot})')
            default = 'Numpad' + digit
            key = codes[slot] if custom else default
            title = tooltip(f'[data-item="{slot}"]')
            assert '(' + (key.upper() if custom else key) + ')' in title, title
            if custom:
                inactive([default])
            before = len(action('trace')['operations'])
            press(key)
            after = action('trace')['operations'][before:]
            assert len(after) == 1 and after[0]['type'] == 'use' and after[0]['arg'] == slot, after
            assert evaluate(f'window.dota.inspect().match.hero.inventory[{slot}]?.charges??0') == count - 1
            inactive([key])
            case['items'].append({'slot': slot, 'key': key, 'title': title, 'consumed': 1})


def verify(hero):
    if hero == 'inventory':
        inventory()
        return
    if hero in ['sniper', 'earthshaker', 'bountyHunter']:
        slot, key, old = {'sniper': (1, 'o', None), 'earthshaker': (2, 'a', None), 'bountyHunter': (1, 'j', 'd')}[hero]
        setup(hero, '')
        learn(slot, key, old)
        press('a')
        assert action('trace')['targeting']['intent'] == 'attack'
        press('Escape')
        return
    setup(hero, 'uijklb')
    if hero in ['pudge', 'alchemist']:
        old = 'r' if hero == 'pudge' else 'e'
        inactive(['i', 'l', 'b'])
        learn(1, 'i', old)
        first = 5 if hero == 'pudge' else 1
        label = button('cast-' + str(first))
        assert '(I)' in label, label
        inactive([old, 'l', 'b'])
        press('i')
        if hero == 'alchemist':
            action('awaitEvent', 'cast', first)
        second = 6 if hero == 'pudge' else 5
        label = button('cast-' + str(second))
        assert '(I)' in label, label
        inactive([old, 'l', 'b'])
        press('i')
        if hero == 'alchemist':
            click(action('aim', 'unit'))
        assert [op['arg'] for op in action('trace')['operations'][-2:]] == [first, second]
        return
    assert hero == 'invoker'
    for index in [0, 1, 2, 3, 3, 3, 3]:
        learn(index, 'uijk'[index])
    inactive(['q', 'w', 'e', 'r', 'l', 'b'])
    for sequence in ['iiik', 'uuuk']:
        clock = action('state', 3)
        action('step', max(0, clock['until'] - clock['frame']))
        for key in sequence:
            press(key)
            action('step', 2)
            assert action('trace')['operations'][-1]['arg'] == 'uijk'.index(key)
    titles = [button('cast-14'), button('cast-5')]
    case['titles'] = titles
    assert '(L)' in titles[0] and '(B)' in titles[1], titles
    inactive(['y', 'c'])
    for key, slot, aim in [('l', 14, 'unit'), ('b', 5, 'ground')]:
        press(key)
        click(action('aim', aim))
        assert action('awaitEvent', 'cast', slot)['skill'] == slot
        assert action('state', slot)['until'] > action('state', slot)['frame']
        inactive([key])
    assert [op['arg'] for op in action('trace')['operations'][-2:]] == [14, 5]


try:
    with (out / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', 'games/dota/tests/registered_hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
        origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:')
    browser('set', 'viewport', 1280, 960)
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"]', '--timeout', 90000)
    for hero in ['sniper', 'earthshaker', 'bountyHunter', 'pudge', 'alchemist', 'invoker', 'inventory']:
        case = {'hero': hero, 'passed': False}
        report['cases'].append(case)
        try:
            verify(hero)
            trace = action('trace')
            assert trace['keys'] and all(event['trusted'] for event in trace['keys'])
            assert trace['pointers'] and all(event['trusted'] for event in trace['pointers'])
            assert not trace['errors'] and not trace['lateAssetRequests']
            assert all(0 < op['bytes'] <= 20 for op in trace['operations'])
            case['passed'] = True
        except Exception:
            case['error'] = traceback.format_exc()
        case['trace'] = action('trace')
        browser('screenshot', out / (hero + '.png'))
        print(hero, case['passed'], case.get('error', '')[-230:], flush=True)
    assert report['combat'] == hashlib.sha256(combat.read_bytes()).hexdigest()
    report['passed'] = all(row['passed'] for row in report['cases'])
finally:
    try:
        browser('close')
    finally:
        if host:
            host.terminate()
            host.wait(timeout=10)
        shutil.rmtree(out / 'profile', ignore_errors=True)
        (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
assert report['passed']
