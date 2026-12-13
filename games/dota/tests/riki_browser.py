import sys
sys.dont_write_bytecode = True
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
OUT = ROOT / '.local/dota/validation/riki/browser'
SCENE = ROOT / 'games/dota/tests/riki_scene.mjs'
DEVICES = {'pc': (1280, 960), 'phone-landscape': (844, 390), 'phone-portrait': (390, 844), 'pad-landscape': (1024, 768), 'pad-portrait': (768, 1024)}
HOST = '''
import {readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {createRequire} from "node:module";
import path from "node:path";
const [root,entry]=process.argv.slice(1),base=path.join(root,".local/dota/assets"),require=createRequire(path.join(root,"web/package.json"));
const build=await require("esbuild").build({entryPoints:[entry],bundle:true,minify:true,write:false,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")]});
const manifest=JSON.parse(await readFile(path.join(base,"manifest.json"))),objects=new Set(Object.values(manifest.assets).map(item=>item.file));
const pages=new Map([["/client.js",[build.outputFiles[0].contents,"text/javascript"]]]);
for(const [url,file,type] of [["/",path.join(root,"games/dota/web/index.html"),"text/html"],["/style.css",path.join(root,"games/dota/web/style.css"),"text/css"],...["manifest.json","combat.json","scene.json","scene.w3x"].map(name=>["/"+name,path.join(base,name),name.endsWith(".json")?"application/json":"application/octet-stream"])])pages.set(url,[await readFile(file),type]);
const server=createServer(async(request,response)=>{try{const pathname=new URL(request.url,"http://localhost").pathname;let page=pages.get(pathname);if(!page&&pathname.startsWith("/objects/")&&objects.has(pathname.slice(9)))page=[await readFile(path.join(base,pathname.slice(9))),"application/octet-stream"];if(!page){response.writeHead(404);response.end();return;}response.writeHead(200,{"Content-Type":page[1],"Content-Length":page[0].length});response.end(page[0]);}catch(error){console.error(error);response.writeHead(500);response.end();}});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));console.log("http://127.0.0.1:"+server.address().port);
'''
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
parser.add_argument('--expected-combat-sha')
parser.add_argument('--preflight-only', action='store_true')
args = parser.parse_args()
for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
    (OUT / name).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(OUT / 'tmp'), XDG_CACHE_HOME=str(OUT / 'cache'), XDG_CONFIG_HOME=str(OUT / 'config'), AGENT_BROWSER_HOME=str(OUT / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(OUT))
session = ''
origin = ''
endpoint = ''


def browser(*parts):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(OUT / 'profile'), *map(str, parts)], cwd=OUT, env=env, capture_output=True, text=True, timeout=150)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', '-b', base64.b64encode(source.encode()).decode(), '--json'))['data']['result']


def action(name, *values):
    return ev('window.rikiBrowser.' + name + '(' + ','.join(map(json.dumps, values)) + ')')


def shared(name, *values):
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
    selector = '[data-command="' + name + '"]:not([disabled])'
    browser('wait', selector, '--timeout', 6000)
    point = ev('(()=>{const b=document.querySelector(' + json.dumps(selector) + ');if(!b)throw Error("Unavailable command");const r=b.getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
    point_click(point, mobile)


def pick(slots, mobile, layout):
    view = shared('reset', 'riki')
    point_click(view['tavern'], mobile)
    button('pick-riki', mobile)
    state = action('arrange', layout)
    assert state['hero']['key'] == 'riki' and state['hero']['skills'] == [0, 0, 0, 0], state
    button('skills', mobile)
    for slot in slots:
        button('learn-' + str(slot), mobile)
    button('back', mobile)
    state = action('state')
    assert state['hero']['skills'] == [int(slot in slots) for slot in range(4)], state
    return state


def command(slot, mobile):
    if mobile:
        button('cast-' + str(slot), True)
    else:
        browser('press', combat['abilities'][combat['heroes']['riki']['abilities'][slot]]['hotkey'].lower())


def check_trace(mobile, expected):
    trace = action('trace')
    assert [value['type'] for value in trace['operations']] == expected, trace
    assert all(value['trusted'] for value in trace['pointers']), trace
    assert any(value['kind'] == ('touch' if mobile else 'mouse') for value in trace['pointers']), trace
    assert all(0 < value['bytes'] <= 20 for value in trace['operations']), trace
    assert trace['inputPointers'] == 0 and not trace['errors'] and trace['lateAssetRequests'] == 0, trace
    return trace


def check_icon(command_name, path):
    assert path in manifest['assets'], path
    result = action('icon', command_name, path)
    assert result['mismatchedChannels'] == 0 and result['paintedPixels'] > 0, result
    return dict(result, sourceSha256=manifest['assets'][path]['sha256'])


def run_device(device, record):
    mobile = device != 'pc'
    before = pick([0, 1, 2, 3], mobile, 'smoke')
    hud = action('hud')
    assert [row['slot'] for row in hud] == [0, 1, 2, 3], hud
    for row in hud:
        assert row['cell'] == [3, row['slot'] + 1] and row['insideViewport'] and row['square'], row
        assert row['passive'] == (row['slot'] in [1, 2]) and row['disabled'] == (row['slot'] in [1, 2]), row
    passive = combat['abilities']['A00J']['helperAbilities']['A0MB']
    record['hud'] = hud
    record['icons'] = [check_icon('cast-0', combat['abilities']['A0RG']['icon']), check_icon('cast-1', passive['icon']), check_icon('cast-2', combat['abilities']['A0DZ']['icon']), check_icon('cast-3', combat['abilities']['A2YX']['icon'])]
    assert passive['descriptions'][0].replace('|n', '\n') in hud[1]['title'], hud[1]
    assert 'Current Charges: 4' in hud[3]['title'] and not hud[3]['countLabels'], hud[3]
    browser('screenshot', OUT / (device + '-learned-hud.png'))
    command(0, mobile)
    if mobile:
        button('cancel', True)
    else:
        browser('press', 'Escape')
    assert action('trace')['targeting']['intent'] is None
    assert not any(value['type'] == 'groundCast' for value in action('trace')['operations'])
    command(0, mobile)
    point_click(shared('aim', 'ground'), mobile)
    cast = action('awaitSince', 'cast', before['eventId'], 0)
    smoke = action('state')
    assert len(smoke['clouds']) == 1, smoke
    cloud = smoke['clouds'][0]
    assert cloud['ownerActor'] == 0 and cloud['nativeOpacityByte'] == 150 and cloud['renderOpacityByte'] == 150, cloud
    assert cloud['scaleBasisPoints'] == 10000 and cloud['sight'] == {'day': 0, 'night': 0}, cloud
    assert cloud['model'] == combat['summonedUnits']['e003']['model'] and cloud['geosets'] == 0, cloud
    shared('step', 1)
    affected = action('state')
    assert affected['target']['silenced'] and affected['target']['blindBasisPoints'] == 4000 and affected['target']['slows'], affected
    assert not affected['hero']['silenced'], affected
    record['smokeBirthPixels'] = action('cloudPixels')
    assert record['smokeBirthPixels']['pixels'] >= 4 and record['smokeBirthPixels']['maximum'] > 12, record['smokeBirthPixels']
    shared('step', 7)
    record['smokeStandPixels'] = action('cloudPixels')
    assert record['smokeStandPixels']['pixels'] >= 4, record['smokeStandPixels']
    browser('screenshot', OUT / (device + '-smoke-screen.png'))
    overlay = ev('window.dota.inspectCooldown("ability",0)')
    assert overlay['untilFrame'] == cast['frame'] + 220 and overlay['maskPixels'] > 0, overlay
    record['smokeCooldown'] = overlay
    cloud_before = action('state')['clouds']
    record['smokeReplay'] = action('replay', 0)
    assert record['smokeReplay']['before'] == record['smokeReplay']['restored']
    assert record['smokeReplay']['expected'] == record['smokeReplay']['actual']
    assert record['smokeReplay']['originalSha256'] == record['smokeReplay']['restoredSha256']
    restored = action('state')['clouds']
    assert [{key: row[key] for key in ['id', 'model', 'nativeOpacityByte', 'renderOpacityByte', 'scaleBasisPoints']} for row in cloud_before] == [{key: row[key] for key in ['id', 'model', 'nativeOpacityByte', 'renderOpacityByte', 'scaleBasisPoints']} for row in restored]
    record['smokeRestoredPixels'] = action('cloudPixels')
    assert record['smokeRestoredPixels']['pixels'] >= 4, record['smokeRestoredPixels']
    record['savedSmoke'] = action('persistForRefresh')
    state = action('state')
    shared('step', cloud['until'] - state['frame'] - 1)
    assert len(action('state')['clouds']) == 1
    shared('step', 1)
    expired = action('state')
    assert not expired['clouds'] and not expired['target']['silenced'] and expired['target']['blindBasisPoints'] == 0, expired
    fade = expired['hero']['invisibility']['fadeAt']
    if expired['frame'] < fade:
        shared('step', fade - expired['frame'] - 1)
        assert not action('state')['hero']['invisible']
        shared('step', 1)
    record['permanentState'] = action('state')['hero']
    assert record['permanentState']['invisible'] and 'Binv' in record['permanentState']['buffs']
    record['smokeTrace'] = check_trace(mobile, ['pick', 'learn', 'learn', 'learn', 'learn', 'groundCast'])
    if not mobile:
        assert 'c' in {row['key'] for row in record['smokeTrace']['keys'] if row['trusted']}
    before = pick([2], mobile, 'backstab')
    if mobile:
        button('attack', True)
    else:
        browser('press', 'a')
    point_click(shared('aim', 'unit'), mobile)
    backstab = action('awaitSince', 'rikiBackstab', before['eventId'], 2)
    struck = action('state')
    assert backstab['amount'] == before['target']['hp'] - struck['target']['hp'] and backstab['facingDifferenceMilliDegrees'] == 0, backstab
    assert not any(value['kind'] == 'strike' and value['source'] == before['hero']['id'] and value['n'] > before['eventId'] for value in struck['events'])
    model = combat['abilities']['A0DZ']['effect']['model']
    record['backstabPixels'] = shared('measure', model)
    assert record['backstabPixels']['pixels'] >= 4 and any(row['attachedTo'] == before['target']['id'] and row['attachment'] == 'chest' for row in record['backstabPixels']['roles']), record['backstabPixels']
    browser('screenshot', OUT / (device + '-backstab.png'))
    if mobile:
        button('stop', True)
    else:
        browser('press', 's')
    shared('step', 10)
    assert action('state')['target']['hp'] == struck['target']['hp']
    record['backstab'] = backstab
    record['backstabTrace'] = check_trace(mobile, ['pick', 'learn', 'attack', 'stop'])
    before = pick([3], mobile, 'blink')
    command(3, mobile)
    point_click(shared('aim', 'unit'), mobile)
    blink = action('awaitSince', 'rikiBlinkStrike', before['eventId'], 3)
    warped = action('state')
    assert warped['hero']['mana'] == before['hero']['mana'] - 4000 and warped['hero']['charges'] == 3, warped
    assert warped['hero']['x'] == warped['target']['x'] - 75 * 256 and warped['hero']['y'] == warped['target']['y'], warped
    assert warped['hero']['disjointGeneration'] == before['hero']['disjointGeneration'] == 0 and warped['hero']['order']['type'] == 'attack', warped
    assert before['target']['hp'] - warped['target']['hp'] == 3000, warped
    record['blinkPixels'] = shared('measure', combat['abilities']['A0K9']['castEffect']['model'])
    assert record['blinkPixels']['pixels'] >= 4 and record['blinkPixels']['roots'] == 2, record['blinkPixels']
    assert len({tuple(row['positionFixed']) for row in warped['blinkModels']}) == 2, warped
    record['blinkIcon'] = check_icon('cast-3', combat['abilities']['A2YY']['icon'])
    assert 'Current Charges: 3' in action('hud')[0]['title']
    browser('screenshot', OUT / (device + '-blink-strike.png'))
    for count in range(3, 0, -1):
        if mobile:
            button('stop', True)
        else:
            browser('press', 's')
        state = action('state')
        command(3, mobile)
        point_click(shared('aim', 'unit'), mobile)
        action('awaitSince', 'rikiBlinkStrike', state['eventId'], 3)
        assert action('state')['hero']['charges'] == count - 1
    if mobile:
        button('stop', True)
    else:
        browser('press', 's')
    empty = action('state')
    assert empty['hero']['nativeAbility'] == 'A2YZ' and empty['hero']['nativeMana'] == 0
    record['zeroChargeIcon'] = check_icon('cast-3', combat['abilities']['A2YZ']['icon'])
    assert not action('hud')[0]['disabled'] and 'Current Charges: 0' in action('hud')[0]['title']
    control = action('saveNoCastControl')
    command(3, mobile)
    point_click(shared('aim', 'unit'), mobile)
    no_charges = action('awaitSince', 'rikiNoCharges', empty['eventId'], 3)
    no_warp = action('state')
    assert no_charges['text'] == combat['abilities']['A0K9']['noChargesText']
    record['noChargesVisibleText'] = ev('[...document.querySelectorAll(".dota-feedback")].filter(element=>element.textContent.trim()==="No more charges").map(element=>({text:element.textContent,color:getComputedStyle(element).color,opacity:Math.round(Number(getComputedStyle(element).opacity)*1000),rect:{width:Math.round(element.getBoundingClientRect().width),height:Math.round(element.getBoundingClientRect().height)}}))')
    assert any(value['color'] == 'rgb(255, 204, 0)' and value['opacity'] > 0 and value['rect']['width'] > 0 and value['rect']['height'] > 0 for value in record['noChargesVisibleText']), record['noChargesVisibleText']
    assert [no_warp['hero']['x'], no_warp['hero']['y']] == [empty['hero']['x'], empty['hero']['y']] and no_warp['hero']['charges'] == 0
    assert no_warp['hero']['mana'] == action('noCastMana', control, no_warp['frame'] - empty['frame'])
    record['blink'] = blink
    record['noCharges'] = no_charges
    record['blinkTrace'] = check_trace(mobile, ['pick', 'learn', 'cast', 'stop', 'cast', 'stop', 'cast', 'stop', 'cast', 'stop', 'cast'])
    if not mobile:
        assert {'b', 's'} <= {row['key'] for row in record['blinkTrace']['keys'] if row['trusted']}
    browser('screenshot', OUT / (device + '-zero-charges.png'))
    tower_before = pick([1], mobile, 'tower')
    shared('step', tower_before['hero']['invisibility']['fadeAt'] - tower_before['frame'])
    record['towerDetection'] = action('towerView')
    assert record['towerDetection']['trueSightRadius'] == 900 and 'Adts' in record['towerDetection']['nativeAbilityIds']
    assert record['towerDetection']['invisible'] and record['towerDetection']['detected'] and record['towerDetection']['visible'] and record['towerDetection']['renderedRiki'], record['towerDetection']
    record['towerDetectedHeroPixels'] = action('heroPixels')
    assert record['towerDetectedHeroPixels']['pixels'] >= 4, record['towerDetectedHeroPixels']
    record['towerTrace'] = check_trace(mobile, ['pick', 'learn'])
    browser('screenshot', OUT / (device + '-tower-detects-invisible-riki.png'))
    record['renderer'] = action('renderer')
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
    assert not ev('document.querySelector("main").dataset.dotaError')
    record['coldWorldRestore'] = action('restoreColdCheckpoint')
    assert record['coldWorldRestore']['checkpointSha256'] == record['savedSmoke']['checkpointSha256']
    assert record['coldWorldRestore']['sceneUuid'] != record['savedSmoke']['sceneUuid']
    assert record['coldWorldRestore']['frame'] == record['savedSmoke']['frame']
    record['coldWorldPixels'] = action('cloudPixels')
    assert record['coldWorldPixels']['pixels'] >= 4, record['coldWorldPixels']
    browser('screenshot', OUT / (device + '-cold-world-smoke.png'))
    record['passed'] = True


report = {'passed': False, 'cases': [], 'scope': 'Production Riki tavern/HUD/control/binary loopback and original-resource WebGL pixels; five emulated desktop/mobile viewports with a discrete50ms fixture clock. Warcraft III original-client pixels, native callbacks and production network are outside this scope.', 'physicalTouchObserved': False, 'nativeRuntimeObserved': False, 'nativeOwnInvisibleOpacityAccepted': False, 'selectableReady': False}
host = None
opened = False
try:
    combat_body = (ROOT / '.local/dota/assets/combat.json').read_bytes()
    manifest_body = (ROOT / '.local/dota/assets/manifest.json').read_bytes()
    combat = json.loads(combat_body)
    manifest = json.loads(manifest_body)
    report.update({'combatSha256': hashlib.sha256(combat_body).hexdigest(), 'manifestSha256': hashlib.sha256(manifest_body).hexdigest(), 'heroCount': len(combat['heroes'])})
    if args.expected_combat_sha:
        assert report['combatSha256'] == args.expected_combat_sha
    assert 'riki' in combat['heroes'] and len(combat['heroes']) >= 39, 'Root must release a standard complete registered Riki candidate first'
    assert SCENE.is_file(), 'Riki wrapper scene must exist after the test-first red'
    assert all(path in manifest['assets'] for path in combat['heroKits']['riki']['resources'])
    report['sceneSha256'] = hashlib.sha256(SCENE.read_bytes()).hexdigest()
    if args.preflight_only:
        report.update({'passed': True, 'preflightOnly': True, 'browserExecuted': False})
    else:
        session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'riki'], cwd=OUT, env=env, capture_output=True, text=True, check=True).stdout.strip()
        with (OUT / 'host.log').open('w') as log:
            host = subprocess.Popen(['node', '--input-type=module', '-e', HOST, str(ROOT), str(SCENE)], cwd=OUT, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
            origin = host.stdout.readline().strip()
        assert origin.startswith('http://127.0.0.1:'), 'Fixture unavailable; inspect host.log'
        browser('set', 'viewport', *DEVICES[args.devices[0]])
        opened = True
        browser('open', origin)
        browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
        assert not ev('document.querySelector("main").dataset.dotaError'), ev('document.querySelector(".dota-loading").textContent')
        endpoint = browser('get', 'cdp-url')
        for index, device in enumerate(args.devices):
            if index:
                browser('set', 'viewport', *DEVICES[device])
                browser('open', origin)
                browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
                assert not ev('document.querySelector("main").dataset.dotaError')
            width, height = DEVICES[device]
            browser('wait', '--fn', 'window.dota&&window.dota.inspectLayout().viewport[0]===' + str(width) + '&&window.dota.inspectLayout().viewport[1]===' + str(height), '--timeout', 6000)
            case = {'device': device, 'viewport': DEVICES[device], 'layout': ev('window.dota.inspectLayout()'), 'passed': False}
            report['cases'].append(case)
            try:
                run_device(device, case)
            except Exception:
                case['error'] = traceback.format_exc()
                case['diagnostics'] = action('trace')
                browser('screenshot', OUT / (device + '-failure.png'))
            print(json.dumps({key: case.get(key) for key in ['device', 'passed', 'error']}), flush=True)
        report['passed'] = all(value['passed'] for value in report['cases']) and len(report['cases']) == len(args.devices)
        report['browserExecuted'] = True
except Exception:
    report['error'] = traceback.format_exc()
finally:
    if opened:
        try:
            report['console'] = browser('console')
            browser('close')
        except Exception:
            report['closeError'] = traceback.format_exc()
    if host and host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(OUT / 'profile', ignore_errors=True)
    (OUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({key: report.get(key) for key in ['passed', 'browserExecuted', 'preflightOnly', 'error', 'combatSha256', 'manifestSha256', 'nativeRuntimeObserved']}))
raise SystemExit(0 if report['passed'] else 1)
