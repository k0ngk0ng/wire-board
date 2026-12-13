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
ASSETS = ROOT / '.local/dota/assets'
OUT = ROOT / '.local/dota/validation/weaver/browser'
DEVICES = {'pc': [1280, 960], 'phone-landscape': [844, 390], 'phone-portrait': [390, 844], 'pad-landscape': [1024, 768], 'pad-portrait': [768, 1024]}
parser = argparse.ArgumentParser()
parser.add_argument('--sha256', required=True)
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
args = parser.parse_args()
runtime = OUT / 'runtime'
for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
    (runtime / name).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(runtime / 'home'), TMPDIR=str(runtime / 'tmp'), XDG_CACHE_HOME=str(runtime / 'cache'), XDG_CONFIG_HOME=str(runtime / 'config'), AGENT_BROWSER_HOME=str(runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(OUT))
session = ''
host = None
report = {'passed': False, 'scope': 'Registered Ubal, local production HUD and Three.js with a discrete Match clock and binary loopback', 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'cases': []}


def browser(*parts):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(runtime / 'profile'), *map(str, parts)], cwd=runtime, env=env, capture_output=True, text=True, timeout=150)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def evaluate(source):
    payload = base64.b64encode(source.encode()).decode()
    return json.loads(browser('eval', '-b', payload, '--json'))['data']['result']


def probe(name, *values):
    return evaluate('window.registeredEffects.' + name + '(' + ','.join(map(json.dumps, values)) + ')')


def run_case(row):
    device = row['device']
    mobile = device != 'pc'
    width, height = row['viewport']
    browser('set', 'viewport', width, height)
    browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 7000)

    def tap(point):
        if mobile:
            subprocess.run(['node', str(ROOT / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=runtime, env=env, check=True, timeout=25)
        else:
            browser('mouse', 'move', *point)
            browser('mouse', 'down', 'left')
            browser('mouse', 'up', 'left')

    def button(command):
        query = '[data-command="' + command + '"]:not([disabled])'
        browser('wait', query, '--timeout', 7000)
        tap(evaluate('(()=>{const r=document.querySelector(' + json.dumps(query) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()'))

    def command(key, hotkey):
        if mobile:
            button(key)
        else:
            browser('press', hotkey.lower())

    def painted(name, model):
        sample = probe('measure', model)
        row['pixels'][name] = dict(sample, model=model, sha256=manifest['assets'][model]['sha256'])
        assert sample['pixels'] >= 4 and sample['maximum'] > 12 and sample['roots'] > 0, (name, sample)
        filename = OUT / (device + '-' + name + '.png')
        browser('screenshot', filename)
        row['screenshots'][name] = {'file': filename.name, 'sha256': hashlib.sha256(filename.read_bytes()).hexdigest()}
        return sample

    tavern = probe('reset', 'weaver')
    assert tavern['type'] == 'n005'
    tap(tavern['tavern'])
    button('pick-weaver')
    start = probe('arrange')
    assert start['hero'] == 'weaver' and start['skills'] == [0, 0, 0, 0]
    button('skills')
    for slot in range(4):
        button('learn-' + str(slot))
    button('back')
    browser('wait', '[data-command="cast-3"]:not([disabled])', '--timeout', 7000)
    assert probe('state', 0)['skills'] == [1, 1, 1, 1]
    assert evaluate('document.querySelector(\'[data-command="cast-2"]\').disabled')
    command('attack', 'a')
    tap(probe('aim', 'unit'))
    row['geminate'] = probe('awaitEvent', 'weaverGeminate', 2)
    assert row['geminate']['rank'] == 1 and row['geminate']['target'] == start['target']
    painted('geminate', abilities['A0CG']['variants'][0]['projectile']['model'])
    command('cast-0', 'r')
    tap(probe('aim', 'ground'))
    probe('awaitEvent', 'cast', 0)
    row['swarm'] = probe('awaitEvent', 'weaverLatch', 0)
    assert row['swarm']['target'] == start['target']
    swarm = evaluate('window.dota.inspect().visibleObjects.filter(u=>u.type==="u01K"&&u.kind==="summoned")')
    assert len(swarm) == 12, len(swarm)
    row['swarmCount'] = len(swarm)
    strike = painted('swarm', abilities['A1QW']['strike']['model'])
    assert any(v['attachedTo'] == start['target'] and v['attachment'] == 'chest' for v in strike['roles'])
    assert any(entry['ability'] == 'A1QZ' and entry['armorHundredths'] < 0 for entry in probe('state', 0)['armorMods'])
    command('cast-1', 'c')
    row['wind'] = probe('awaitEvent', 'cast', 1)
    command('move', 'm')
    tap(probe('aim', 'ground'))
    painted('shukuchi', abilities['A0CA']['projectile']['model'])
    replay = probe('replay', 1)
    assert replay['originalSha256'] == replay['restoredSha256'] and replay['expected'] == replay['actual']
    row['replay'] = replay['originalSha256']
    probe('step', 100)
    command('cast-3', 't')
    row['lapse'] = probe('awaitEvent', 'weaverTimeLapse', 3)
    painted('time-lapse', abilities['A0CT']['effect']['model'])
    trace = probe('trace')
    assert [value['type'] for value in trace['operations']] == ['pick'] + ['learn'] * 4 + ['attack', 'groundCast', 'cast', 'move', 'cast'], trace
    assert all(value['bytes'] <= 20 for value in trace['operations'])
    assert not trace['errors'] and not trace['lateAssetRequests'], trace
    assert trace['pointers'] and all(value['trusted'] and value['kind'] == ('touch' if mobile else 'mouse') for value in trace['pointers'])
    if not mobile:
        assert {'a', 'r', 'c', 'm', 't'} <= {value['key'] for value in trace['keys'] if value['trusted']}
    row.update({'trace': trace, 'passed': True})


try:
    raw = (ASSETS / 'combat.json').read_bytes()
    report['combatSha256'] = hashlib.sha256(raw).hexdigest()
    assert report['combatSha256'] == args.sha256
    combat = json.loads(raw)
    report['heroCount'] = len(combat['heroes'])
    assert combat['heroes']['weaver']['id'] == 'Ubal'
    match = json.loads((OUT.parent / 'match.json').read_bytes())
    assert match['passed'] and not match['isolatedRegistration'] and match['combatSha256'] == args.sha256
    manifest_body = (ASSETS / 'manifest.json').read_bytes()
    report['manifestSha256'] = hashlib.sha256(manifest_body).hexdigest()
    manifest = json.loads(manifest_body)
    abilities = combat['abilities']
    session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'weaver'], cwd=runtime, env=env, text=True).strip()
    with (OUT / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', str(ROOT / 'games/dota/tests/registered_hero_effects_host.mjs')], cwd=runtime, env=env, text=True, stdout=subprocess.PIPE, stderr=log)
        origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:')
    browser('set', 'viewport', *DEVICES[args.devices[0]])
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
    assert not evaluate('document.querySelector("main").dataset.dotaError')
    endpoint = browser('get', 'cdp-url')
    for device in args.devices:
        row = {'device': device, 'passed': False, 'viewport': DEVICES[device], 'screenshots': {}, 'pixels': {}}
        report['cases'].append(row)
        try:
            run_case(row)
        except Exception:
            row['error'] = traceback.format_exc()
            row['trace'] = probe('trace')
            browser('screenshot', OUT / (device + '-failure.png'))
            raise
        finally:
            (OUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
        print(json.dumps({'device': device, 'passed': row['passed']}), flush=True)
    report['passed'] = True
except Exception:
    report['error'] = traceback.format_exc()
finally:
    if session:
        try:
            browser('close')
        except RuntimeError as error:
            report['closeError'] = str(error)
    if host:
        host.terminate()
        host.wait(timeout=15)
    shutil.rmtree(runtime)
    (OUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({k: report.get(k) for k in ['passed', 'heroCount', 'error']}))
raise SystemExit(0 if report['passed'] else 1)
