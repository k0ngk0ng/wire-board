import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import traceback

ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/dota'
ASSETS = BASE / 'assets'
OUT = BASE / 'validation/rubick/browser'
DEVICES = {'pc': (1280, 960), 'phone-landscape': (844, 390), 'phone-portrait': (390, 844), 'pad-landscape': (1024, 768), 'pad-portrait': (768, 1024)}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', choices=DEVICES, nargs='+', default=list(DEVICES))
parser.add_argument('--heroes', choices=['rubick','techies'], nargs='+', default=['rubick','techies'])
args = parser.parse_args()
OUT.mkdir(parents=True, exist_ok=True)
runtime = Path(tempfile.mkdtemp(prefix='browser-', dir=OUT))
for folder in ('home', 'profile', 'cache', 'config', 'tmp', 's'):
    (runtime / folder).mkdir(exist_ok=True, parents=True)
env = dict(os.environ, HOME=str(runtime / 'home'), TMPDIR=str(runtime / 'tmp'), XDG_CACHE_HOME=str(runtime / 'cache'), XDG_CONFIG_HOME=str(runtime / 'config'), AGENT_BROWSER_HOME=str(runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(OUT))
session = ''
host = None
opened = False
reports = {}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def browser(*parts):
    process = subprocess.run(['agent-browser', '--session', session, '--profile', str(runtime / 'profile'), *map(str, parts)], cwd=runtime, env=env, capture_output=True, text=True, timeout=180)
    if process.returncode:
        raise RuntimeError(process.stderr or process.stdout)
    return process.stdout.strip()


def evaluate(script):
    return json.loads(browser('eval', '-b', base64.b64encode(script.encode()).decode(), '--json'))['data']['result']


def action(method, *values, api='registeredEffects'):
    return evaluate('window.' + api + '.' + method + '(' + ','.join(map(json.dumps, values)) + ')')


def probe(method, *values):
    if method in {'state', 'initial', 'icon', 'mineIcon'}:
        evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
    return action(method, *values, api='rubickBrowser')


def click(point, mobile):
    assert len(point) == 2 and min(point) >= 0
    if mobile:
        subprocess.run(['node', str(ROOT / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=runtime, env=env, check=True, timeout=30)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        browser('mouse', 'up', 'left')


def button(name, mobile):
    selector = '[data-command="' + name + '"]:not([disabled])'
    browser('wait', selector, '--timeout', 7000)
    point = evaluate('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
    click(point, mobile)


def screenshot(record, title):
    output = OUT / (record['device'] + '-' + title + '.png')
    browser('screenshot', output)
    record['screenshots'].append({'file': output.name, 'sha256': digest(output.read_bytes())})


def check_icon(icon, expected):
    assert icon and icon['id'] == expected and icon['painted'] and not icon['different'], icon


def measure(record, title, path, unit=None):
    sample = probe('unit', unit) if unit else action('measureCurrent', path)
    record['gpu'][title] = {**sample, 'model': path, 'sha256': manifest['assets'][path]['sha256']}
    assert sample.get('path', path) == path
    assert sample['pixels'] >= 4 and sample['maximum'] > 12 and sample['roots'] > 0, (title, sample)
    return sample


def command(record, slot, mode, aim, cooldown=True):
    mobile = record['device'] != 'pc'
    ability = skills[slot]
    previous = probe('state')['eventId']
    if mobile:
        button('cast-' + str(slot), True)
    else:
        browser('press', ability['hotkey'].lower())
    targeting = action('trace')['targeting']
    assert targeting['intent'] == mode, targeting
    click(probe('aim', aim), mobile)
    cast = probe('until', 'cast', previous)
    assert cast['source'] == record['initial']['source'] and cast['skill'] == slot, cast
    record['casts'].append({'event': cast, 'targeting': targeting})
    if cooldown:
        browser('wait', '--fn', 'window.dota.inspectCooldown("ability",' + str(slot) + ').maskPixels>0', '--timeout', 8000)
        mask = action('inspectCooldown', 'ability', slot, api='dota')
        assert mask['maskPixels'] and mask['untilFrame'] == cast['frame'] + ability['levels'][0]['cooldownMs'] // 50
        record['casts'][-1].update({'maskPixels': mask['maskPixels'], 'untilFrame': mask['untilFrame']})
    return cast


def restore(record, slot):
    replay = action('replay', slot)
    assert replay['before'] == replay['restored'] and replay['expected'] == replay['actual']
    assert replay['originalSha256'] == replay['restoredSha256'] and len(replay['actual']) == 5
    assert replay['visibleBefore'] == replay['visibleRestored']
    record['checkpoints'].append({'slot': slot, 'digest': replay['restoredSha256'], 'visible': replay['visibleRestored']})


def run_rubick(record):
    action('step', 7)
    assert not probe('icon', 6)
    command(record, 0, 'cast', 'unit', False)
    action('step', 5)
    raised = record['raised'] = probe('state')
    assert raised['fly'] > 0 and raised['renderFly'] > 0 and 'cast-0' not in raised['commands']
    check_icon(probe('icon', 5), 'A27X')
    measure(record, 'lift', skills[0]['effect']['model'])
    screenshot(record, 'lift')
    command(record, 5, 'groundCast', 'land', False)
    probe('until', 'rubickLand')
    landed = record['landed'] = probe('state')
    assert not landed['fly'] and landed['x'] > raised['x'] and 'cast-5' not in landed['commands']
    assert probe('icon', 0)['disabled']
    assert action('inspectCooldown', 'ability', 0, api='dota')['maskPixels'] > 0
    screenshot(record, 'landed')
    command(record, 1, 'cast', 'unit')
    damage = probe('until', 'rubickBoltDamage')
    assert damage['amount'] == 5250
    lightning = record['lightning'] = probe('lightning')
    assert lightning and lightning['texture'] == skills[1]['lightning']['texture'] and lightning['painted'] and lightning['finite']
    screenshot(record, 'bolt')
    donor = record['donor'] = probe('sven')
    assert donor['trace']['id'] == 'A190' and all(command['bytes'] <= 20 for command in donor['operations'])
    command(record, 3, 'cast', 'unit')
    action('step', 2)
    assert not probe('icon', 6)
    measure(record, 'return', combat['summonedUnits']['h0DB']['model'], 'h0DB')
    screenshot(record, 'return')
    assert probe('until', 'rubickSteal')['ability'] == 'A190'
    stolen = record['stolenIcon'] = probe('icon', 6)
    check_icon(stolen, 'A190')
    assert stolen['row'] == '2' and stolen['column'] == '2'
    assert probe('state')['mode'] == 'unit'
    restore(record, 6)
    screenshot(record, 'stolen')
    cast = command(record, 6, 'cast', 'unit')
    assert cast['ability'] == 'A190'
    action('step', 1)
    measure(record, 'stormBolt', skills[6]['projectile'])
    screenshot(record, 'hammer')
    probe('until', 'impact', cast['n'])
    end = record['end'] = probe('state')
    assert end['buff'] == 'BPSE' and end['targetStun'] > end['frame']
    assert end['cooldowns'][3] > end['frame'] and end['cooldowns'][6] > end['frame']
    assert not end['errors']
    screenshot(record, 'stunned')


def run_techies(record):
    mobile = record['device'] != 'pc'
    check_icon(probe('icon', 5), 'A1WF')
    command(record, 0, 'groundCast', 'ground')
    measure(record, 'mine', combat['summonedUnits']['n00O']['model'], 'n00O')
    screenshot(record, 'mine')
    event = probe('until', 'techiesLandBurst')
    assert any(hit['id'] == record['initial']['target'] and hit['amount'] > 0 for hit in event['hits'])
    screenshot(record, 'burst')
    command(record, 1, 'groundCast', 'ground')
    measure(record, 'trap', combat['summonedUnits']['otot']['model'], 'otot')
    assert record['initial']['target'] in probe('until', 'techiesStasis')['targets']
    stasis = record['stasis'] = probe('state')
    assert stasis['buff'] == 'Bsta' and stasis['targetStun'] > stasis['frame']
    screenshot(record, 'stasis')
    command(record, 3, 'groundCast', 'remote')
    mine = measure(record, 'remote', combat['summonedUnits']['o018']['model'], 'o018')
    restore(record, 3)
    click(probe('aim', 'mine'), mobile)
    check_icon(probe('mineIcon'), 'A0AM')
    screenshot(record, 'remote')
    if mobile:
        button('unit-cast-0', True)
    else:
        browser('press', 'd')
    event = probe('until', 'techiesRemoteBurst')
    assert event['manual'] and event['unit'] == mine['id'] and event['hits']
    packet = record['unitPacket'] = action('trace')['operations'][-1]
    assert packet['type'] == 'unitAbilityOrder' and packet['unit'] == mine['id'] and packet['bytes'] == 16
    screenshot(record, 'detonate')
    click(probe('aim', 'self'), mobile)
    action('step', 200)
    command(record, 3, 'groundCast', 'remote')
    cast = command(record, 5, 'groundCast', 'remote')
    second = probe('until', 'techiesRemoteBurst', cast['n'])
    assert second['manual'] and second['unit'] != mine['id'] and second['hits']
    screenshot(record, 'focused')
    command(record, 2, 'mixedCast', 'self', False)
    assert probe('until', 'techiesSquad')['hits']
    end = record['end'] = probe('state')
    assert not end['heroHp'] and not end['errors']
    screenshot(record, 'squad')


def run_case(name, record):
    mobile = record['device'] != 'pc'
    width, height = record['viewport']
    browser('set', 'viewport', width, height)
    browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 8000)
    tavern = action('reset', name)
    assert tavern['type'] == hero['tavern'] == 'n0GJ'
    click(tavern['tavern'], mobile)
    button('pick-' + name, mobile)
    assert action('arrange')['skills'] == [0, 0, 0, 0]
    probe('prepare')
    button('skills', mobile)
    for slot in range(4):
        button('learn-' + str(slot), mobile)
    button('back', mobile)
    initial = record['initial'] = probe('initial')
    assert initial['skills'] == [1, 1, 1, 1] and initial['body'] == hero['model'] and initial['portrait'] == hero['portrait']
    assert initial['bodyPixels']['pixels'] >= 4 and initial['bodyPixels']['maximum'] > 12
    for icon, expected in zip(initial['icons'], hero['abilities']):
        check_icon(icon, expected)
    screenshot(record, 'learned')
    if name == 'rubick':
        run_rubick(record)
    else:
        run_techies(record)
    trace = record['trace'] = action('trace')
    assert not trace['errors'] and trace['lateAssetRequests'] == 0
    assert all(op['bytes'] <= 20 for op in trace['operations'])
    assert trace['pointers'] and all(event['trusted'] and event['kind'] == ('touch' if mobile else 'mouse') for event in trace['pointers'])
    if not mobile:
        assert set('zxqt' if name == 'rubick' else 'etdrfc') <= {event['key'] for event in trace['keys'] if event['trusted']}
    record['passed'] = True


try:
    raw = (ASSETS / 'combat.json').read_bytes()
    combat = json.loads(raw)
    manifest_bytes = (ASSETS / 'manifest.json').read_bytes()
    manifest = json.loads(manifest_bytes)
    for name in args.heroes:
        report = reports[name] = {'passed': False, 'scope': 'Registered ' + name + ', loopback operation stream, manual stepping, production HUD, Three.js and audio bridge', 'devices': [], 'physicalDeviceObserved': False, 'nativeRuntimeObserved': False}
        report.update({'combatSha256': digest(raw), 'manifestSha256': digest(manifest_bytes), 'heroCount': len(combat['heroes'])})
        result = json.loads((BASE / 'validation' / name / 'match.json').read_bytes())
        assert result['passed'] and result['registered'] and not result['isolated'] and result['combatSha256'] == digest(raw)
        missing = set(combat['heroKits'][name]['resources']) - set(manifest['assets'])
        assert not missing, sorted(missing)
    session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'rubick'], cwd=runtime, env=env, text=True).strip()
    with (OUT / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', str(Path(__file__).with_name('rubick_browser_host.mjs'))], cwd=runtime, env=env, text=True, stdout=subprocess.PIPE, stderr=log)
        origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:'), (OUT / 'host.log').read_text()
    browser('set', 'viewport', *DEVICES[args.devices[0]])
    opened = True
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 165000)
    assert not evaluate('document.querySelector("main").dataset.dotaError'), evaluate('document.querySelector(".dota-loading").textContent')
    endpoint = browser('get', 'cdp-url')
    for name in args.heroes:
        OUT = BASE / 'validation' / name / 'browser'
        OUT.mkdir(parents=True, exist_ok=True)
        report = reports[name]
        hero = combat['heroes'][name]
        skills = {slot: combat['abilities'][ident] for slot, ident in enumerate(hero['abilities'])}
        skills[5] = combat['abilities'][hero['auxiliaryAbilities'][0]['abilityId']]
        skills[6] = combat['abilities']['A190']
        for device in args.devices:
            case = {'device': device, 'viewport': DEVICES[device], 'gpu': {}, 'casts': [], 'screenshots': [], 'checkpoints': [], 'passed': False}
            report['devices'].append(case)
            try:
                run_case(name, case)
            except Exception:
                case['error'] = traceback.format_exc()
                case['diagnostics'] = {'trace': action('trace'), 'state': probe('state')}
                screenshot(case, 'diagnostics')
            report['passed'] = len(report['devices']) == len(args.devices) and all(item['passed'] for item in report['devices'])
            (OUT / 'results.json').write_text(json.dumps(report, indent=2) + '\n')
            print(json.dumps({'hero': name, 'device': device, 'passed': case['passed'], 'error': case.get('error')}), flush=True)
            if not case['passed']:
                break
finally:
    if opened:
        try:
            browser('close')
        except RuntimeError:
            traceback.print_exc()
    if host:
        host.terminate()
        host.wait(timeout=15)
    shutil.rmtree(runtime)
raise SystemExit(0 if all(item['passed'] for item in reports.values()) else 1)
