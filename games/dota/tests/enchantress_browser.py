import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/enchantress/browser'
for name in ['profile', 'cache', 'config', 'tmp', 's', 'home']:
    (out / name).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(out / 'home'), TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SCREENSHOT_DIR=str(out))
session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'emoo'], cwd=out, env=env, text=True).strip()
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
    tavern = probe('reset', 'enchantress')
    assert tavern['type'] == 'n008'
    click(tavern['tavern'], mobile)
    button('pick-enchantress', mobile)
    arranged = probe('arrange')
    assert arranged['hero'] == 'enchantress'
    button('skills', mobile)
    for slot in range(4):
        button('learn-' + str(slot), mobile)
    button('back', mobile)
    assert probe('state', 0)['skills'] == [1, 1, 1, 1]
    assert evaluate('window.dota.inspect().heroVisibleGeosets') > 0

    def cast(slot, point=None):
        if mobile:
            button('cast-' + str(slot), mobile)
        else:
            browser('press', abilities[hero['abilities'][slot]]['hotkey'].lower())
        if point:
            browser('wait', '--fn', 'window.dota.inspect().targeting.intent==="cast"', '--timeout', 2500)
            click(point, mobile)
        event = probe('awaitEvent', 'cast', slot)
        assert event['source'] == 1 and event['skill'] == slot, event
        record['casts'].append(event)

    def sample(path):
        stats = probe('measure', path)
        assert stats['pixels'] > 3 and stats['maximum'] > 12 and stats['roots'] >= 1, stats
        record['pixels'][path] = stats

    cast(1, probe('aim', 'unit'))
    sample(abilities['A0DX']['art']['model'])
    cast(2)
    probe('step', 12)
    wisps = evaluate('window.dota.inspect().visibleObjects.filter(row=>row.type==="u00I"&&row.hp>0)')
    assert len(wisps) == 3, wisps
    record['wisps'] = wisps
    browser('screenshot', out / (device + '-wisps.png'))
    cast(3, probe('aim', 'unit'))
    sample(abilities['A0DY']['projectile']['model'])
    browser('screenshot', out / (device + '-spear.png'))
    record['impactZoomSteps'] = 5
    for _ in range(record['impactZoomSteps']):
        button('zoom-in', mobile)
    impact_model = abilities['A0DY']['art']['model']
    sample_result = probe('sampleImpact', impact_model)
    strike = sample_result['strike']
    assert strike['amount'] == 3000 and strike['text'] == '+30', strike
    record['impetus'] = strike
    impact = sample_result['impact']
    record['pixels'][impact_model] = impact
    assert impact['roots'] >= 1 and any(role['attachedTo'] == 2 for role in impact['roles']), impact
    record['secondaryImpactMeasured'] = impact['pixels'] > 3 and impact['maximum'] > 12
    button('camera-reset', mobile)
    replay = probe('replay', 2)
    assert replay['before'] == replay['restored'] and replay['expected'] == replay['actual']
    record['replay'] = replay
    overlay = evaluate('window.dota.inspectCooldown("ability",2)')
    assert overlay['maskPixels'] > 0, overlay
    trace = probe('trace')
    assert [op['type'] for op in trace['operations']] == ['pick'] + ['learn'] * 4 + ['cast'] * 3, trace
    assert all(op['bytes'] <= 20 for op in trace['operations'])
    assert all(entry['trusted'] for entry in trace['pointers']) and any(entry['kind'] == ('touch' if mobile else 'mouse') for entry in trace['pointers'])
    assert not trace['errors'] and trace['lateAssetRequests'] == 0
    if not mobile:
        assert set('crt') <= {entry['key'] for entry in trace['keys'] if entry['trusted']}
    record.update(trace=trace, passed=True)


report = {'passed': False, 'scope': 'Production client and Three.js with discrete actual DotaMatch operation fixture. Trusted mouse and CDP emulated touch. No Warcraft runtime or hardware touch measured.', 'nativeRuntimeObserved': False, 'cases': []}
host = None
try:
    data = (root / '.local/dota/assets/combat.json').read_bytes()
    report['combatSha256'] = hashlib.sha256(data).hexdigest()
    combat = json.loads(data)
    hero = combat['heroes']['enchantress']
    abilities = combat['abilities']
    assert hero['id'] == 'Emoo'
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
    for device in args.devices:
        case = {'device': device, 'viewport': devices[device], 'passed': False, 'casts': [], 'pixels': {}}
        report['cases'].append(case)
        run_device(device, case)
    report['secondaryImpactMeasured'] = all(entry['secondaryImpactMeasured'] for entry in report['cases'])
    report['passed'] = True
finally:
    if host:
        try:
            browser('close')
        finally:
            host.terminate()
            host.wait(timeout=12)
    (out / 'result.json').write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'passed': report['passed'], 'devices': len(report['cases'])}))
