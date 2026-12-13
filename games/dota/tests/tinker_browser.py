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

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/tinker/browser'
parser = argparse.ArgumentParser()
parser.add_argument('--candidate', default='.local/dota/assets/combat.json')
parser.add_argument('--expected-sha')
parser.add_argument('--cases', nargs='+', choices=['skills-scepter', 'rearm'], default=['skills-scepter', 'rearm'])
parser.add_argument('--devices', nargs='+', choices=['pc', 'phone-portrait', 'phone-landscape', 'pad-portrait', 'pad-landscape'], default=['pc', 'phone-portrait', 'phone-landscape', 'pad-portrait', 'pad-landscape'])
parser.add_argument('--run-name', default='current')
args = parser.parse_args()
assert re.fullmatch(r'[a-z0-9-]+', args.run_name)
for name in ['', 'profile', 'tmp', 'config', 'cache', 'home', 's']:
    (out / name).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SCREENSHOT_DIR=str(out))
devices = {'pc': (1280, 960), 'phone-portrait': (390, 844), 'phone-landscape': (844, 390), 'pad-portrait': (768, 1024), 'pad-landscape': (1024, 768)}
report = {'passed': False, 'scope': 'Real registered Tinker, production HUD/input/DotaMatch/Three.js in an isolated binary-operation loopback with declared 50ms fixture steps; trusted PC input and emulated trusted touch. Native Warcraft III, hardware touch and production network are not observed.', 'nativeRuntimeObserved': False, 'nativeScreenshotParityObserved': False, 'releaseReady': False, 'cases': [], 'stage': 'preflight'}
session = None
host = None
opened = False
host_log = None


def browser(*parts):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, parts)], cwd=out, env=env, capture_output=True, text=True, timeout=150)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', '-b', base64.b64encode(source.encode()).decode(), '--json'))['data']['result']


def action(name, *values):
    return ev('window.tinkerEffects.' + name + '(' + ','.join(map(json.dumps, values)) + ')')


def public(name, *values):
    return ev('window.registeredEffects.' + name + '(' + ','.join(map(json.dumps, values)) + ')')


def point_click(point, mobile):
    assert len(point) == 2 and all(isinstance(value, int) and value >= 0 for value in point), point
    if mobile:
        subprocess.run(['node', str(root / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=out, env=env, check=True, timeout=30, capture_output=True, text=True)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        browser('mouse', 'up', 'left')


def button(name, mobile):
    selector = '[data-command="' + name + '"]'
    browser('wait', selector + ':not([disabled])', '--timeout', 10000)
    point = ev('(()=>{const b=document.querySelector(' + json.dumps(selector) + ');if(!b||b.disabled)throw Error("Unavailable original command");const r=b.getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
    point_click(point, mobile)


def learn(slot, ranks, mobile):
    for _ in range(ranks):
        button('learn-' + str(slot), mobile)


def prepare(device, rearm_rank=1, six=True):
    mobile = device != 'pc'
    value = action('reset', six)
    point_click(value['tavern'], mobile)
    button('pick-tinker', mobile)
    state = action('arrange')
    assert state['hero']['key'] == 'tinker' and state['hero']['skills'] == [0, 0, 0, 0], state
    button('skills', mobile)
    for slot, ranks in [(0, 1), (1, 1), (2, 1), (3, rearm_rank)]:
        learn(slot, ranks, mobile)
    button('back', mobile)
    assert action('inspect')['hero']['skills'] == [1, 1, 1, rearm_rank]
    return mobile


def cast(slot, mobile):
    before = action('inspect')['eventId']
    if mobile:
        button('cast-' + str(slot), True)
    else:
        browser('press', combat['abilities'][combat['heroes']['tinker']['abilities'][slot]]['hotkey'].lower())
    target = combat['abilities'][combat['heroes']['tinker']['abilities'][slot]]['target']
    if target != 'none':
        point_click(action('aim', target), mobile)
    return action('awaitEvent', 'cast', slot, before)


def measure(path, label):
    assert path in manifest['assets'], path
    value = action('measure', path)
    assert value['pixels'] >= 4 and value['maximum'] > 12 and value['roots'] > 0, value
    value.update(model=path, sha256=manifest['assets'][path]['sha256'])
    browser('screenshot', out / (label + '.png'))
    return value


def cooldown(slot):
    return ev('window.dota.inspectCooldown("ability",' + str(slot) + ')')


def check_trace(mobile):
    value = public('trace')
    assert value['operations'] and max(op['bytes'] for op in value['operations']) <= 20
    assert any(item['trusted'] and item['kind'] == ('touch' if mobile else 'mouse') for item in value['pointers']), value
    assert not value['errors'] and not value['lateAssetRequests'], value
    return value


def basic(device, record):
    mobile = prepare(device)
    a = combat['abilities']
    baseline = action('inspect')
    laser = cast(0, mobile)
    hit = action('inspect')
    assert baseline['target']['hp'] - hit['target']['hp'] == 8000
    assert hit['hero']['mana'] == baseline['hero']['mana'] - 9500
    assert hit['hero']['cooldowns'][0] == laser['frame'] + 280
    record['laser'] = {'cast': laser, 'laserPixels': measure(a['A049']['projectile']['model'], device + '-laser'), 'blindPixels': measure(a['A049']['buff']['model'], device + '-blind')}
    hp = action('inspect')['hero']['hp']
    action('enemyAttack')
    public('step', 30)
    blinded = action('inspect')
    assert blinded['hero']['hp'] == hp
    assert any(event['kind'] == 'miss' and event['source'] == blinded['target']['id'] for event in blinded['events'])
    record['blindAttack'] = {'heroHp': hp, 'events': blinded['events'][-12:]}
    action('enemyLine', 600)
    missile = cast(1, mobile)
    launched = action('inspect')
    assert len(launched['hero']['skillState']['tinker']['missiles']) == 2
    record['missiles'] = {'cast': missile, 'pixels': measure(a['A05E']['proxy']['model'], device + '-missiles'), 'motion': action('motion', a['A05E']['proxy']['model'])}
    assert record['missiles']['motion']['startFixed'] != record['missiles']['motion']['endFixed']
    action('enemyLine', 4000)
    march = cast(2, mobile)
    action('focusRobots')
    record['march'] = {'cast': march, 'pixels': measure(a['A0BQ']['robot']['model'], device + '-march-robots')}
    action('focusHero')
    rearm = cast(3, mobile)
    channel = action('inspect')['hero']['skillState']['channel']
    restored = public('replay', 0)
    assert restored['originalSha256'] == restored['restoredSha256']
    current = action('inspect')
    public('step', channel['until'] - current['frame'] - 1)
    assert action('inspect')['hero']['skillState'].get('channel')
    before_mask = cooldown(0)
    assert before_mask['maskPixels'] > 0
    browser('screenshot', out / (device + '-rearm-last-active-frame.png'))
    public('step', 1)
    completed = action('inspect')
    assert not completed['hero']['skillState'].get('channel')
    assert completed['hero']['cooldowns'][:3] == [0, 0, 0]
    assert cooldown(0)['maskPixels'] == 0
    record['rearm'] = {'cast': rearm, 'endFrame': channel['until'], 'beforeMask': before_mask, 'afterMask': cooldown(0), 'restore': restored}
    browser('screenshot', out / (device + '-rearm-complete.png'))
    inventory = action('buyScepter')
    assert inventory['item'] == 'I0AY' and len(inventory['components']) == 4
    assert action('inspect')['hero']['skills'] == [1, 1, 1, 1]
    assert action('inspect')['ranks'][0]['castRange'] == 1100
    action('enemyLine', 400 if mobile else 800)
    at = action('inspect')['hero']['x']
    cast(0, mobile)
    assert action('inspect')['hero']['x'] == at
    action('enemyLine', 600)
    cast(1, mobile)
    upgraded = action('inspect')
    assert len(upgraded['hero']['skillState']['tinker']['missiles']) == 4
    record['scepter'] = {'inventory': inventory, 'range': upgraded['ranks'][0]['castRange'], 'missiles': len(upgraded['hero']['skillState']['tinker']['missiles']), 'pixels': measure(a['A05E']['proxy']['model'], device + '-scepter-four-missiles')}
    record['trace'] = check_trace(mobile)
    record['passed'] = True


def rearm_case(device, rank, mode, record):
    mobile = prepare(device, rank, False)
    cast(0, mobile)
    cast(1, mobile)
    before = action('inspect')
    event = cast(3, mobile)
    channel = action('inspect')['hero']['skillState']['channel']
    assert channel['until'] == event['frame'] + [60, 40, 20][rank - 1]
    current = action('inspect')
    public('step', channel['until'] - current['frame'] - 2)
    if mode == 'finish':
        public('step', 1)
        assert action('inspect')['hero']['skillState'].get('channel')
        public('step', 1)
        after = action('inspect')
        assert not after['hero']['skillState'].get('channel') and after['hero']['cooldowns'][:2] == [0, 0]
        assert sum(event['kind'] == 'tinkerRearm' for event in after['events']) == 1
    else:
        if mode == 'stop':
            button('stop', mobile) if mobile else browser('press', 's')
        else:
            button('move', mobile) if mobile else browser('press', 'm')
            point_click(action('moveAim'), mobile)
        after = action('inspect')
        assert after['frame'] == channel['until'] - 1 and not after['hero']['skillState'].get('channel'), after
        assert after['hero']['cooldowns'][:2] == before['hero']['cooldowns'][:2]
        public('step', 3)
        assert not any(event['kind'] == 'tinkerRearm' for event in action('inspect')['events'])
    record.update(cast=event, endFrame=channel['until'], state=after, trace=check_trace(mobile), passed=True)
    browser('screenshot', out / (device + '-rearm-' + str(rank) + '-' + mode + '.png'))


extension = r'''
function tinkerInspect(){const match=stream.state,hero=match.hero(0),enemy=match.hero(1),copy=unit=>unit?structuredClone(unit):null;return {frame:match.frame,eventId:match.eventId,hero:copy(hero),target:copy(enemy),ranks:hero.skills.map((_,slot)=>match.rank(hero,slot)),events:structuredClone(match.events),proxyIds:[...match.units.values()].filter(unit=>unit.key==="h0ET").map(unit=>unit.id)};}
function tinkerReset(six){const match=new DotaMatch(stream.grid,stream.data,"duel",{playerTeams:six?[0,1,1,1,1,1]:[0,1]});match.round=++round;key="tinker";const picks=six?["sniper","axe","lina","lion","lich"]:["sniper"];for(const [index,hero]of picks.entries()){const actor=index+1,op=decodeOperation(encodeOperation({actor,type:"pick",arg:heroes.indexOf(hero),sequence:1,frame:match.frame+1}));if(!match.apply(op))throw Error("Actual opponent pick rejected");match.advance();}install(match.checkpoint());operations.length=0;pointers.length=0;keys.length=0;sync();const tavern=world.taverns.find(item=>item.type===match.data.heroes.tinker.tavern);center(tavern.x,tavern.y);return {tavern:clickable(tavern),opponentFixturePicks:picks};}
function tinkerArrange(){arrange();const match=stream.state,hero=match.hero(0);for(let actor=1;actor<match.players.length;actor++){const unit=match.hero(actor);Object.assign(unit,{x:hero.x+actor*100*fixed,y:hero.y,level:25,points:25,idleAggro:false,order:{type:"hold"}});match.updateVitals(unit);unit.hp=unit.maxHp=2000000;unit.mana=unit.maxMana=1000000;}match.unitBodies.invalidate();match.vision.update(match,true);center(hero.x/fixed+115,hero.y/fixed);return tinkerInspect();}
function tinkerEnemyLine(distance){if(!Number.isSafeInteger(distance))throw Error("Integer fixture distance required");const match=stream.state,hero=match.hero(0);for(let actor=1;actor<match.players.length;actor++){const unit=match.hero(actor);unit.x=hero.x+(distance+(actor-1)*100)*fixed;unit.y=hero.y;}match.unitBodies.invalidate();match.vision.update(match,true);center(hero.x/fixed+Math.min(distance,800)/2,hero.y/fixed);sync();return tinkerInspect();}
function tinkerEncoded(actor,type,fields={}){if(actor===stream.actor){if(!stream.send(type,fields))throw Error("Actual local fixture operation rejected");operations.at(-1).fixture=true;return;}const match=stream.state,bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields}),op=decodeOperation(bytes);if(!match.apply(op))throw Error("Actual fixture encoded operation rejected");operations.push({...op,bytes:bytes.byteLength,fixture:true});advance();}
function tinkerBuyScepter(){const match=stream.state,hero=match.hero(0),item=Object.values(match.data.itemCatalog).find(value=>value.name==="Aghanim's Scepter (Basic)"),recipe=match.data.recipes.find(value=>value.result===item?.id);if(!item||!recipe)throw Error("Original Scepter recipe missing");const saved={x:hero.x,y:hero.y},skills=[...hero.skills];hero.gold=100000;for(const id of recipe.effectiveComponents){const shop=match.shops.find(value=>value.stock.includes(id));if(!shop)throw Error("Original component shop missing");hero.x=shop.x;hero.y=shop.y;tinkerEncoded(0,"buy",{arg:match.itemIds.indexOf(id),target:shop.orderId});}if(!hero.inventory.some(value=>value?.id===item.id)||hero.skills.some((value,index)=>value!==skills[index]))throw Error("Ordinary Scepter craft or native skill slots changed");Object.assign(hero,saved);match.clearOrder(hero);hero.idleAggro=false;hero.order={type:"hold"};hero.mana=hero.maxMana=1000000;match.unitBodies.invalidate();match.vision.update(match,true);center(hero.x/fixed+115,hero.y/fixed);sync();return {item:item.id,components:recipe.effectiveComponents,inventory:structuredClone(hero.inventory),setup:"fixture-funded ordinary encoded buys and original recipe; no inventory injection"};}
function tinkerAwait(kind,slot,after){const match=stream.state,source=match.hero(0).id;for(let n=0;n<=100;n++){const event=match.events.find(value=>value.n>after&&value.kind===kind&&value.source===source&&(kind!=="cast"||value.skill===slot));if(event)return event;if(n<100)advance();}throw Error("Tinker event missing: "+kind+"/"+slot);}
function tinkerModels(path){const rows=models(path);for(const item of field.dynamic.values()){const mesh=item.instance;if(mesh?.source.path===path&&mesh.visible)rows.push({kind:"native-unit",mesh,attachedTo:item.id,attachment:null});}return rows;}
async function tinkerMeasure(path){let last;for(let n=0;n<=45;n++){await new Promise(resolve=>requestAnimationFrame(resolve));const rows=tinkerModels(path);if(rows.length){for(let sample=0;sample<9;sample++){await new Promise(resolve=>requestAnimationFrame(resolve));last=pixels(rows);if(last.pixels>=4&&last.maximum>12)return {...last,frame:stream.state.frame};}}if(n<45)advance();}if(last)return last;throw Error("No original Tinker GPU model "+path);}
async function tinkerMotion(path){const first=tinkerModels(path)[0];if(!first)throw Error("Native Tinker model missing before motion");const startFixed=first.mesh.position.toArray().map(value=>Math.round(value*fixed)),startFrame=stream.state.frame;advance();for(let n=0;n<8;n++)await new Promise(resolve=>requestAnimationFrame(resolve));const second=tinkerModels(path)[0];if(!second)throw Error("Native Tinker model removed before second sample");const object=[...field.dynamic.values()].find(value=>value.instance===second.mesh);return {startFixed,endFixed:second.mesh.position.toArray().map(value=>Math.round(value*fixed)),startFrame,endFrame:stream.state.frame,nativeUnit:object?.unit?{id:object.unit.id,x:object.unit.x,y:object.unit.y,renderX:Math.round(object.x*fixed),renderY:Math.round(object.y*fixed),motionSpeed:object.motionSpeed}:null};}
window.tinkerEffects={reset:tinkerReset,arrange:tinkerArrange,inspect:tinkerInspect,enemyLine:tinkerEnemyLine,buyScepter:tinkerBuyScepter,awaitEvent:tinkerAwait,measure:tinkerMeasure,motion:tinkerMotion,aim:type=>type==="unit"?clickable(field.dynamic.get(stream.state.hero(1).id)):clientPoint(stream.state.hero(0).x/fixed+200,stream.state.hero(0).y/fixed),enemyAttack:()=>tinkerEncoded(1,"attack",{target:stream.state.hero(0).id}),moveAim:()=>clientPoint(stream.state.hero(0).x/fixed+64,stream.state.hero(0).y/fixed),focusHero:()=>{const hero=stream.state.hero(0);center(hero.x/fixed+115,hero.y/fixed);return true;},focusRobots:()=>{const robot=stream.state.hero(0).skillState.tinker.robots.find(value=>!value.complete);if(!robot)throw Error("Original March robot absent");center(robot.x/fixed,robot.y/fixed);return true;}};
'''

try:
    candidate = root / args.candidate
    candidate_body = candidate.read_bytes()
    main_body = (root / '.local/dota/assets/combat.json').read_bytes()
    actual_sha = hashlib.sha256(candidate_body).hexdigest()
    if args.expected_sha:
        assert actual_sha == args.expected_sha
    assert json.loads(main_body) == json.loads(candidate_body), 'Root main assets must match the complete candidate rules'
    combat = json.loads(candidate_body)
    manifest_body = (root / '.local/dota/assets/manifest.json').read_bytes()
    manifest = json.loads(manifest_body)
    assert combat['heroes']['tinker']['id'] == 'Ntin' and combat['heroes']['tinker']['abilities'] == ['A049', 'A05E', 'A0BQ', 'A065']
    report.update(candidate=args.candidate, candidateSha256=actual_sha, mainAssetsSha256=hashlib.sha256(main_body).hexdigest(), semanticSha256=hashlib.sha256(json.dumps(combat,sort_keys=True,separators=(',',':')).encode()).hexdigest(), manifestSha256=hashlib.sha256(manifest_body).hexdigest(), heroCount=len(combat['heroes']), manifestAssets=len(manifest['assets']))
    scene_path = root / 'games/dota/tests/registered_hero_effects_scene.mjs'
    host_path = root / 'games/dota/tests/registered_hero_effects_host.mjs'
    scene_source = scene_path.read_text()
    marker = 'await import("../web/client.mjs");'
    assert scene_source.count(marker) == 1
    scene_source = scene_source.replace(marker, extension + '\n' + marker)
    scene_source = re.sub(r'((?:from\s+|import\()")([.][.]/[^"]+)(")', lambda match: match[1] + str((scene_path.parent / match[2]).resolve()) + match[3], scene_source)
    (out / 'scene.mjs').write_text(scene_source)
    host_source = host_path.read_text()
    host_source = host_source.replace('const root=fileURLToPath(new URL("../../../",import.meta.url));', 'const root=' + json.dumps(str(root)) + ';')
    host_source = host_source.replace('games/dota/tests/registered_hero_effects_scene.mjs', str((out / 'scene.mjs').relative_to(root)))
    (out / 'host.mjs').write_text(host_source)
    report['fixtureSources'] = {str(path.relative_to(root)): hashlib.sha256(path.read_bytes()).hexdigest() for path in [scene_path, host_path, out / 'scene.mjs', out / 'host.mjs', Path(__file__)]}
    session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'tk39'], cwd=out, env=env, capture_output=True, text=True, check=True).stdout.strip()
    host_log = (out / ('host-' + args.run_name + '.log')).open('w')
    host = subprocess.Popen(['node', str(out / 'host.mjs')], cwd=root, env=env, stdout=subprocess.PIPE, stderr=host_log, text=True)
    origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:'), 'Tinker private fixture host unavailable'
    report.update(origin=origin, session=session, stage='loading')
    browser('set', 'viewport', *devices[args.devices[0]])
    browser('open', origin)
    opened = True
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
    assert not ev('document.querySelector("main").dataset.dotaError')
    endpoint = browser('get', 'cdp-url')
    browser('snapshot', '-i')
    for device in args.devices:
        browser('set', 'viewport', *devices[device])
        for kind, rank, mode in [('skills-scepter', 1, 'all'), *[('rearm', rank, mode) for rank in range(1, 4) for mode in ['finish', 'stop', 'move']]]:
            if kind not in args.cases:
                continue
            record = {'device': device, 'viewport': devices[device], 'kind': kind, 'rank': rank, 'mode': mode, 'passed': False}
            report['cases'].append(record)
            report['stage'] = device + '-' + kind + '-' + str(rank) + '-' + mode
            try:
                basic(device, record) if kind == 'skills-scepter' else rearm_case(device, rank, mode, record)
            except Exception:
                record['error'] = traceback.format_exc()
                record['trace'] = public('trace')
                record['last'] = action('inspect')
                browser('screenshot', out / (report['stage'] + '-failure.png'))
            print(json.dumps({key: record.get(key) for key in ['device', 'kind', 'rank', 'mode', 'passed', 'error']}), flush=True)
            (out / ('result-' + args.run_name + '.json')).write_text(json.dumps(report, indent=2) + '\n')
    report['passed'] = all(record['passed'] for record in report['cases'])
    report['stage'] = 'complete'
except Exception:
    report['error'] = traceback.format_exc()
finally:
    if opened:
        try:
            if not report['passed']:
                report['console'] = browser('console')
            browser('close')
        except RuntimeError as error:
            report['closeError'] = str(error)
    if host is not None and host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    if host_log is not None:
        host_log.close()
    for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
        shutil.rmtree(out / name, ignore_errors=True)
    (out / ('result-' + args.run_name + '.json')).write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases']), 'error': report.get('error')}))
raise SystemExit(0 if report['passed'] else 1)
