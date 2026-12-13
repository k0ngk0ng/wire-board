import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/chen/browser'
for name in ['profile', 'cache', 'config', 'tmp', 's', 'home']:
    (out / name).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(out / 'home'), TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SCREENSHOT_DIR=str(out))
session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'chenbm'], cwd=out, env=env, text=True).strip()
devices = {'pc': [1280, 960], 'phone': [844, 390], 'phone-portrait': [390, 844], 'pad': [1024, 768], 'pad-portrait': [768, 1024]}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=devices, default=list(devices))
parser.add_argument('--heroes', nargs='+', choices=['chen', 'beastmaster'], default=['chen', 'beastmaster'])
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


def click(point, mobile):
    if mobile:
        subprocess.run(['node', str(root / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=out, env=env, check=True, timeout=20)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        browser('mouse', 'up', 'left')


def button(name, mobile):
    selector = '[data-command="' + name + '"]:not([disabled])'
    browser('wait', selector, '--timeout', 6500)
    point = evaluate('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
    click(point, mobile)


def run_device(device, record):
    width, height = devices[device]
    mobile = device != 'pc'
    browser('set', 'viewport', width, height)
    browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"')
    tavern = probe('reset', key)
    assert tavern['type'] == hero['tavern']
    click(tavern['tavern'], mobile)
    button('pick-' + key, mobile)
    arranged = probe('arrange')
    assert arranged['hero'] == key
    layout = probe('prepare')
    button('skills', mobile)
    for slot in range(4):
        button('learn-' + str(slot), mobile)
    button('back', mobile)
    assert probe('state', 0)['skills'] == [1, 1, 1, 1]
    assert evaluate('window.dota.inspect().heroVisibleGeosets') > 0

    def cast(slot, point=None):
        code = hero['abilities'][slot] if slot < 4 else hero['auxiliaryAbilities'][0]['abilityId']
        if mobile:
            button('cast-' + str(slot), mobile)
        else:
            browser('press', abilities[code]['hotkey'].lower())
        if point:
            browser('wait', '--fn', 'Boolean(window.dota.inspect().targeting.intent)', '--timeout', 2500)
            click(point, mobile)
        event = probe('awaitEvent', 'cast', slot)
        assert event['source'] == 1 and event['skill'] == slot, event
        record['casts'].append(event)

    def sample(path):
        stats = probe('measure', path)
        record['pixels'][path] = stats
        assert stats['pixels'] > 3 and stats['maximum'] > 12 and stats['roots'] >= 1, stats

    def unit(code, count=1):
        stats = probe('unitPixels', code)
        record['units'][code] = stats
        assert stats['pixels'] > 3 and stats['maximum'] > 12 and stats['roots'] == count, stats
        assert all(owner == 0 for owner in stats['owners']), stats

    if key == 'chen':
        cast(0, probe('aim', 'unit'))
        sample(abilities['A0KM']['art']['model'])
        cast(1, probe('aim', 'unit'))
        hit = probe('awaitEvent', 'chenFaithDamage', 1)
        assert 5000 <= hit['amount'] <= 10000
        cast(2, probe('creature', layout['neutral']))
        unit('ncen')
        sample(abilities['A28T']['art']['model'])
        browser('screenshot', output / (device + '-persuasion.png'))
        cast(3)
        sample(abilities['A0LT']['art']['model'])
        cast(5, probe('creature', 1))
        sample(abilities['A2MC']['art']['model'])
        browser('screenshot', output / (device + '-recall.png'))
        keys = 'etrdf'
        expected = ['cast'] * 5
    else:
        sample(abilities['A0BD']['casterArt']['model'])
        cast(0, probe('aim', 'point'))
        probe('step', 4)
        unit('e01T', 2)
        browser('screenshot', output / (device + '-axes.png'))
        cast(3, probe('aim', 'unit'))
        sample(abilities['A0O2']['casterArt']['model'])
        probe('awaitEvent', 'beastmasterRoarPrimary', 3)
        assert probe('state', 3)['stunBuff'] == 'BPSE'
        cast(2)
        unit('n01Q')
        cast(5)
        probe('step', 4)
        unit('n0NT')
        browser('screenshot', output / (device + '-beasts.png'))
        keys = 'wrde'
        expected = ['groundCast', 'cast', 'cast', 'cast']
    replay = probe('replay', 3)
    assert replay['before'] == replay['restored'] and replay['expected'] == replay['actual']
    assert replay['originalSha256'] == replay['restoredSha256']
    record['replay'] = replay
    overlay = evaluate('window.dota.inspectCooldown("ability",3)')
    assert overlay['maskPixels'] > 0, overlay
    trace = probe('trace')
    record['trace'] = trace
    assert [op['type'] for op in trace['operations']] == ['pick'] + ['learn'] * 4 + expected, trace
    assert all(op['bytes'] <= 20 for op in trace['operations'])
    assert all(entry['trusted'] for entry in trace['pointers']) and any(entry['kind'] == ('touch' if mobile else 'mouse') for entry in trace['pointers'])
    assert not trace['errors'] and trace['lateAssetRequests'] == 0
    if not mobile:
        assert set(keys) <= {entry['key'] for entry in trace['keys'] if entry['trusted']}
    record['passed'] = True


report = {'passed': False, 'scope': 'Production client and Three.js with discrete actual DotaMatch operation fixture. Trusted mouse and CDP emulated touch. No Warcraft runtime or hardware touch measured.', 'nativeRuntimeObserved': False, 'cases': []}
host = None
try:
    data = (root / '.local/dota/assets/combat.json').read_bytes()
    report['combatSha256'] = hashlib.sha256(data).hexdigest()
    combat = json.loads(data)
    abilities = combat['abilities']
    host = subprocess.Popen(['node', 'games/dota/tests/chen_beastmaster_browser_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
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
    for key in args.heroes:
        hero = combat['heroes'][key]
        output = root / '.local/dota/validation' / key / 'browser'
        output.mkdir(parents=True, exist_ok=True)
        report.update(passed=False, hero=key, cases=[])
        try:
            for device in args.devices:
                case = {'device': device, 'viewport': devices[device], 'passed': False, 'casts': [], 'pixels': {}, 'units': {}}
                report['cases'].append(case)
                run_device(device, case)
            report['passed'] = True
        finally:
            (output / 'result.json').write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
finally:
    if host:
        try:
            browser('close')
        finally:
            host.terminate()
            host.wait(timeout=12)
print(json.dumps({'passed': report['passed'], 'heroes': args.heroes, 'devices': len(report['cases'])}))
