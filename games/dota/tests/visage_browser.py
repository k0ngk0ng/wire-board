import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/visage/browser'
assets = root / '.local/dota/assets'
devices = {'pc': (1280, 960), 'phone-landscape': (844, 390), 'phone-portrait': (390, 844), 'pad-landscape': (1024, 768), 'pad-portrait': (768, 1024)}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=devices, default=list(devices))
args = parser.parse_args()
folders = ['s', 'profile', 'tmp', 'config', 'cache', 'home']
for folder in folders:
    (out / folder).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(out / 'home'), TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(out), AGENT_BROWSER_NO_VERSION_CHECK='1')
report = {'passed': False, 'scope': 'Registered 6.83d Visage on DotaMatch controlled clock, real Three.js and emulated touch', 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'cases': []}
host = None


def browser(*parts):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, parts)], cwd=out, env=env, capture_output=True, text=True, timeout=160)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def evaluate(script):
    return json.loads(browser('eval', '-b', base64.b64encode(script.encode()).decode(), '--json'))['data']['result']


def action(name, *args):
    return evaluate('window.registeredEffects.' + name + '(' + ','.join(map(json.dumps, args)) + ')')


def click(point, touch):
    if touch:
        subprocess.run(['node', str(root / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=out, env=env, check=True, timeout=25)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        browser('mouse', 'up', 'left')


def button(name, touch):
    selector = '[data-command="' + name + '"]:not([disabled])'
    browser('wait', selector, '--timeout', 8000)
    click(evaluate('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()'), touch)


def sample(path):
    result = action('measure', path)
    assert result['pixels'] >= 4 and result['maximum'] > 12 and result['roots'] > 0, (path, result)
    return {**result, 'path': path, 'sha256': manifest['assets'][path]['sha256']}


def select_hero(key, touch):
    view = action('reset', key)
    assert view['type'] == data['heroes'][key]['tavern']
    click(view['tavern'], touch)
    button('pick-' + key, touch)
    setup = action('arrange')
    assert setup['hero'] == key
    return setup


def selection():
    return evaluate('window.dota.inspect().selection')


def cooldown(kind, slot):
    value = evaluate('window.dota.inspectCooldown(' + json.dumps(kind) + ',' + str(slot) + ')')
    assert value and value['maskPixels'] > 0 and value['known'], value
    return {key:value[key] for key in ['kind','slot','beginFrame','untilFrame','remainingFrames','maskPixels','sequence']}


def inspect_operations(touch):
    trace = action('trace')
    assert not trace['errors'] and not trace['lateAssetRequests'], trace
    assert all(row['trusted'] for row in trace['pointers']) and any(row['kind'] == ('touch' if touch else 'mouse') for row in trace['pointers'])
    assert all(0 < row['bytes'] <= 20 for row in trace['operations'])
    return trace


def cast(key, slot, touch):
    skill = data['abilities'][data['heroes'][key]['abilities'][slot]]
    if touch:
        button('cast-' + str(slot), touch)
    else:
        browser('press', skill['hotkey'].lower())
    if skill['target'] == 'unit':
        click(action('aim', 'unit'), touch)
    return action('awaitEvent', 'cast', slot)


def observe(case):
    device = case['device']
    touch = device != 'pc'
    setup = select_hero('visage', touch)
    button('skills', touch)
    for slot in range(4):
        button('learn-' + str(slot), touch)
    button('back', touch)
    assert action('state', 0)['skills'] == [1,1,1,1]
    case['chill'] = cast('visage', 0, touch)
    case['chillMask'] = cooldown('ability', 0)
    case['manaFlare'] = sample(data['abilities']['A08X']['boonArt']['model'])
    assert {row['attachedTo'] for row in case['manaFlare']['roles']} == {setup['source'],setup['target']}
    if touch:
        button('attack', True)
    else:
        browser('press', 'a')
    click(action('aim', 'unit'), touch)
    action('awaitEvent', 'strike', 0)
    action('step', 60)
    browser('wait', '--fn', 'window.dota.inspectVisageTags()?.charges>0', '--timeout', 6000)
    case['tag'] = evaluate('window.dota.inspectVisageTags()')
    assert case['tag']['actor'] == 0 and case['tag']['cap'] == 3
    case['tagPixels'] = evaluate('(()=>{const e=document.querySelector(".dota-visage-tags"),r=e.getBoundingClientRect();return {text:e.textContent,color:getComputedStyle(e.firstElementChild).color,width:Math.round(r.width),height:Math.round(r.height),inside:r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.bottom<=innerHeight};})()')
    assert case['tagPixels']['text'] == '| | |' and case['tagPixels']['color'] == 'rgb(0, 204, 0)'
    assert case['tagPixels']['inside'] and case['tagPixels']['height'] > 0 and case['tagPixels']['width'] > 0
    case['orb'] = sample(data['abilities']['A1NA']['orbs'][0]['art'][0]['model'])
    browser('screenshot', out / (device + '-charges.png'))
    case['cast'] = cast('visage', 1, touch)
    case['assumption'] = action('awaitEvent', 'visageAssumption', 1)
    assert case['assumption']['charges'] == case['tag']['charges']
    case['missile'] = evaluate('window.dota.inspect().visibleObjects.find(o=>o.type==="h0BE")')
    assert case['missile']['battleId'] == case['assumption']['unit']
    case['soulMask'] = cooldown('ability', 1)
    case['hit'] = action('awaitEvent', 'visageSoulArrival', 1)
    assert case['hit']['amount'] > 0
    cast('visage', 3, touch)
    case['summon'] = action('awaitEvent', 'visageSummon', 3)
    case['selected'] = selection()
    ids = case['summon']['units']
    assert len(ids) == 2 and case['selected']['units'] == sorted([setup['source'], *ids]), case
    case['summonMask'] = cooldown('ability', 3)
    case['summonArt'] = sample(data['abilities']['A1NE']['effect']['model'])
    browser('screenshot', out / (device + '-summon.png'))
    point = evaluate('(()=>{const id='+str(ids[0])+',o=window.dota.inspect().visibleObjects.find(item=>item.battleId===id);for(const anchor of [o.selectionScreen,o.screen])for(let dy=-16;dy<=16;dy+=2)for(let dx=-16;dx<=16;dx+=2){const x=Math.round(anchor[0]+dx),y=Math.round(anchor[1]+dy);if(window.dota.inspectPick(x,y)?.battleId===id)return [x,y]}throw Error("Familiar cannot be selected");})()')
    click(point, touch)
    assert selection()['units'] == [ids[0]]
    if touch:
        button('unit-cast-0', touch)
    else:
        browser('press', 'f')
    case['form'] = action('awaitEvent', 'visageStoneStart', 3)
    action('step', 14)
    case['stoneMask'] = cooldown('owned', 0)
    assert case['stoneMask']['untilFrame'] == case['form']['frame'] + 520
    case['stomp'] = action('awaitEvent', 'visageStomp', 3)
    case['stompArt'] = sample(data['abilities']['A1NE']['stompArt']['model'])
    browser('screenshot', out / (device + '-stone.png'))
    replay = action('replay', 3)
    assert replay['before'] == replay['restored'] and replay['expected'] == replay['actual']
    assert replay['originalSha256'] == replay['restoredSha256'] and replay['visibleBefore'] == replay['visibleRestored']
    case['replay'] = replay['originalSha256']
    assert selection()['units'] == [ids[0]]
    case['trace'] = inspect_operations(touch)
    assert [op['type'] for op in case['trace']['operations']] == ['pick'] + ['learn']*4 + ['cast','attack','cast','cast','unitAbilityOrder']
    setup = select_hero('phoenix', touch)
    button('skills', touch)
    button('learn-3', touch)
    button('back', touch)
    cast('phoenix', 3, touch)
    case['egg'] = action('awaitEvent', 'supernovaStart', 3)
    assert selection()['battleId'] == case['egg']['target'] and not selection()['units']
    browser('screenshot', out / (device + '-egg.png'))
    action('step', 120)
    assert selection()['units'] == [setup['source']]
    assert not evaluate('window.dota.inspectVisageTags()')
    case['phoenixTrace'] = inspect_operations(touch)
    case['passed'] = True


try:
    body = (assets / 'combat.json').read_bytes()
    data = json.loads(body)
    manifest = json.loads((assets / 'manifest.json').read_bytes())
    report.update(combatSha256=hashlib.sha256(body).hexdigest(), heroes=len(data['heroes']))
    hero = data['heroes']['visage']
    assert hero['id'] == 'UC60' and all(path in manifest['assets'] for path in data['heroKits']['visage']['resources'])
    session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'visage'], cwd=out, env=env, check=True, capture_output=True, text=True).stdout.strip()
    with (out / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', str(root / 'games/dota/tests/registered_hero_effects_host.mjs')], cwd=out, env=env, text=True, stdout=subprocess.PIPE, stderr=log)
        origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:')
    browser('set', 'viewport', *devices[args.devices[0]])
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 120000)
    assert not evaluate('document.querySelector("main").dataset.dotaError')
    browser('snapshot', '-i')
    endpoint = browser('get', 'cdp-url')
    for device in args.devices:
        width, height = devices[device]
        browser('set', 'viewport', width, height)
        browser('wait', '--fn', f'window.dota.inspectLayout().viewport.join(",")==="{width},{height}"', '--timeout', 8000)
        case = {'device': device, 'passed': False}
        report['cases'].append(case)
        try:
            observe(case)
        except Exception:
            case['error'] = traceback.format_exc()
            case['trace'] = action('trace')
            browser('screenshot', out / (device + '-failure.png'))
        print(json.dumps({key: case.get(key) for key in ['device', 'passed', 'error']}), flush=True)
        (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    report['passed'] = all(case['passed'] for case in report['cases'])
except Exception:
    report['error'] = traceback.format_exc()
finally:
    if host:
        try:
            browser('close')
        except RuntimeError as error:
            report['closeError'] = str(error)
        host.terminate()
        host.wait(timeout=10)
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    for folder in folders:
        shutil.rmtree(out / folder, ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'error': report.get('error')}))
raise SystemExit(0 if report['passed'] else 1)
