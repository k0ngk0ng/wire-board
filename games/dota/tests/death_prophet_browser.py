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
out = root / '.local/dota/validation/death-prophet/browser'
parser = argparse.ArgumentParser()
parser.add_argument('--candidate', default='.local/dota/assets/combat.json')
parser.add_argument('--expected-sha')
parser.add_argument('--cases', nargs='+', choices=['normal', 'return-death', 'recast'], default=['normal', 'return-death', 'recast'])
parser.add_argument('--devices', nargs='+', choices=['pc', 'phone-portrait', 'phone-landscape', 'pad-portrait', 'pad-landscape'], default=['pc', 'phone-portrait', 'phone-landscape', 'pad-portrait', 'pad-landscape'])
parser.add_argument('--run-name', default='current')
args = parser.parse_args()
assert re.fullmatch(r'[a-z0-9-]+', args.run_name)
for name in ['', 'profile', 'tmp', 'config', 'cache', 'home', 's']:
    (out / name).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SCREENSHOT_DIR=str(out))
devices = {'pc': (1280, 960), 'phone-portrait': (390, 844), 'phone-landscape': (844, 390), 'pad-portrait': (768, 1024), 'pad-landscape': (1024, 768)}
report = {'passed': False, 'scope': 'Real registered Death Prophet, production HUD/input/DotaMatch/Three.js in an isolated binary-operation loopback with declared 50ms fixture steps; trusted PC input and emulated trusted touch. Native Warcraft III, hardware touch and production network are not observed.', 'nativeRuntimeObserved': False, 'nativeScreenshotParityObserved': False, 'releaseReady': False, 'cases': [], 'stage': 'preflight'}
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
    return ev('window.dpEffects.' + name + '(' + ','.join(map(json.dumps, values)) + ')')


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


def prepare(device, full=True):
    mobile = device != 'pc'
    view = action('reset')
    point_click(view['tavern'], mobile)
    button('pick-deathProphet', mobile)
    state = action('arrange')
    assert state['hero']['key'] == 'deathProphet' and state['hero']['skills'] == [0, 0, 0, 0]
    skills = [4, 4, 4, 3] if full else [0, 0, 0, 1]
    button('skills', mobile)
    for slot, count in enumerate(skills):
        learn(slot, count, mobile)
    button('back', mobile)
    assert action('inspect')['hero']['skills'] == skills
    assert ev('(()=>{const button=document.querySelector("[data-command=cast-2]");return !button||button.disabled})()')
    return mobile


def cast(slot, mobile, mode='point'):
    before = action('inspect')['eventId']
    if mobile:
        button('cast-' + str(slot), True)
    else:
        browser('press', combat['abilities'][combat['heroes']['deathProphet']['abilities'][slot]]['hotkey'].lower())
    target = combat['abilities'][combat['heroes']['deathProphet']['abilities'][slot]]['target']
    if target != 'none':
        point_click(action('aim', 'unit' if target == 'unit-or-point' and mode == 'unit' else 'point'), mobile)
    return action('awaitEvent', 'cast', slot, before)


def normal_case(device, record):
    mobile = prepare(device)
    abilities = combat['abilities']
    assert action('inspect')['stats']['speed'] == 336
    action('enemy', 400)
    start = action('inspect')
    event = cast(0, mobile, 'unit')
    assert event['ability'] == 'A078'
    record['unitWave'] = {'cast':event,'pixels':measure(abilities['A02M']['projectile']['visual']['model'],device+'-wave-unit')}
    hit = action('awaitEvent','deathProphetWaveHit',0,start['eventId'])
    assert hit['amount'] == 22500
    action('ready',0)
    before = action('inspect')['eventId']
    cast(0,mobile,'point')
    record['pointWave'] = {'hit':action('awaitEvent','deathProphetWaveHit',0,before)}
    event = cast(1,mobile)
    assert event['ability'] == 'A07M' and action('inspect')['silenced']
    record['silence'] = {'cast':event,'areaPixels':measure(abilities['A0P6']['effect']['model'],device+'-silence-area'),'buffPixels':measure(abilities['A0P6']['buff']['effect']['model'],device+'-silence-buff')}
    initial_hp = action('lowOwner')
    event = cast(3,mobile)
    assert event['ability'] == 'A04N'
    active = action('waitCount',27)
    assert len(active['ghosts']) == 27 and active['hero']['skillState']['deathProphet']['alternate']
    assert all(row['ownerActor']==0 and row['ownerHeroId']==active['hero']['id'] and not row.get('hidden') and not row.get('controllable') for row in active['ghosts'])
    action('focusGhost')
    record['ghosts'] = {'cast':event,'pixels':measure(abilities['A073']['spirit']['model'],device+'-27-original-ghosts')}
    action('focusHero')
    action('waitFlight')
    record['ghostWeapon'] = measure(abilities['A073']['spirit']['projectile'],device+'-ghost-original-weapon')
    reserve = action('waitReserve')
    assert any(row['spirit']['healingNumerator']>0 for row in reserve['ghosts'])
    record['restore'] = public('replay',3)
    assert record['restore']['originalSha256']==record['restore']['restoredSha256']
    active = action('inspect')
    assert len(active['desiredLoops']) == 1
    record['loopActive'] = active['audioLoops']
    action('hideEnemy')
    returning = action('waitReturning')
    assert any(row['spirit']['stage']=='return' for row in returning['ghosts'])
    browser('screenshot',out/(device+'-ghosts-returning.png'))
    final = action('waitGone')
    assert final['hero']['hp']>initial_hp and not final['hero']['skillState']['deathProphet']['alternate']
    assert not final['desiredLoops'] and not any(row['key']=='deathProphetExorcism' for row in final['audioLoops'])
    assert any(event['kind']=='deathProphetSpiritHeal' and event['delivered']>0 for event in final['events'])
    record['return'] = {'frame':final['frame'],'heals':[event for event in final['events'] if event['kind']=='deathProphetSpiritHeal'],'audio':final['audio']}
    record['trace'] = check_trace(mobile)
    record['passed'] = True
    browser('screenshot',out/(device+'-return-complete.png'))


def pressure_case(device, mode, record):
    mobile = prepare(device,False)
    cast(3,mobile)
    action('waitCount',4)
    returning = action('waitReturning')
    assert returning['ghosts']
    if mode == 'return-death':
        dead = action('killOwner')
        assert dead['hero']['hp']==0 and not any(row['hp']>0 and not row['spirit']['complete'] for row in dead['ghosts'])
        assert not dead['desiredLoops'] and not any(row['key']=='deathProphetExorcism' for row in dead['audioLoops'])
        record['death'] = {'frame':dead['frame'],'events':dead['events'][-14:]}
    else:
        record['fixture'] = action('fixtureRecast')
        old_serial = record['fixture']['oldContexts'][0]['serial']
        cast(3,mobile)
        active = action('inspect')
        old = next(entry for entry in active['hero']['skillState']['deathProphet']['swarms'] if entry['serial']==old_serial)
        assert old['returning'] and not old['ownsEffects']
        assert len(active['desiredLoops'])==1
        assert len([row for row in active['audioLoops'] if row['key']=='deathProphetExorcism'])<=1
        record['contexts'] = active['hero']['skillState']['deathProphet']['swarms']
        record['restore'] = public('replay',3)
        assert record['restore']['originalSha256']==record['restore']['restoredSha256']
    record['trace'] = check_trace(mobile)
    record['passed'] = True
    browser('screenshot',out/(device+'-'+mode+'.png'))


extension = Path(__file__).with_name('death_prophet_browser_scene.mjs').read_text()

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
    assert combat['heroes']['deathProphet']['id'] == 'UC76' and combat['heroes']['deathProphet']['abilities'] == ['A02M', 'A0P6', 'A02C', 'A073']
    report.update(candidate=args.candidate, candidateSha256=actual_sha, mainAssetsSha256=hashlib.sha256(main_body).hexdigest(), semanticSha256=hashlib.sha256(json.dumps(combat,sort_keys=True,separators=(',',':')).encode()).hexdigest(), manifestSha256=hashlib.sha256(manifest_body).hexdigest(), heroCount=len(combat['heroes']), manifestAssets=len(manifest['assets']))
    source_paths = ['games/dota/shared/hero-kits/death-prophet.mjs', 'games/dota/shared/match.mjs', 'games/dota/shared/hero-kits/registry.mjs', 'games/dota/shared/silence.mjs', 'games/dota/web/battlefield.mjs', 'games/dota/web/world.mjs', 'games/dota/web/model.mjs', 'games/dota/web/battle-effects.mjs', 'games/dota/web/sound.mjs', 'games/dota/web/client.mjs', 'games/dota/web/synchronization.mjs', 'games/dota/web/board.tsx', 'web/src/audio.ts', 'games/dota/tests/hero_effects_audio.mjs']
    report['sourceSnapshot'] = {name: hashlib.sha256((root / name).read_bytes()).hexdigest() for name in source_paths}
    scene_path = root / 'games/dota/tests/registered_hero_effects_scene.mjs'
    host_path = root / 'games/dota/tests/hero_effects_host.mjs'
    scene_source = scene_path.read_text()
    marker = 'await import("../web/client.mjs");'
    assert scene_source.count(marker) == 1
    scene_source = scene_source.replace(marker, extension + '\n' + marker)
    scene_source = re.sub(r'((?:from\s+|import\()")([.]{1,2}/[^"]+)(")', lambda match: match[1] + str((scene_path.parent / match[2]).resolve()) + match[3], scene_source)
    (out / 'scene.mjs').write_text(scene_source)
    host_source = host_path.read_text()
    host_source = host_source.replace('fileURLToPath(new URL("../../../",import.meta.url))', json.dumps(str(root)))
    host_source = host_source.replace('games/dota/tests/hero_effects_scene.mjs', str((out / 'scene.mjs').relative_to(root)))
    host_source = host_source.replace('import {readFile}from "node:fs/promises";', 'import {readFile,writeFile}from "node:fs/promises";')
    host_source = host_source.replace('const pages=new Map();', 'await writeFile(' + json.dumps(str(out / 'client.js')) + ',build.outputFiles[0].contents);\nconst pages=new Map();')
    (out / 'host.mjs').write_text(host_source)
    report['fixtureSources'] = {str(path.relative_to(root)): hashlib.sha256(path.read_bytes()).hexdigest() for path in [scene_path, host_path, out / 'scene.mjs', out / 'host.mjs', Path(__file__), Path(__file__).with_name('death_prophet_browser_scene.mjs')]}
    session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dp41'], cwd=out, env=env, capture_output=True, text=True, check=True).stdout.strip()
    host_log = (out / ('host-' + args.run_name + '.log')).open('w')
    host = subprocess.Popen(['node', str(out / 'host.mjs')], cwd=root, env=env, stdout=subprocess.PIPE, stderr=host_log, text=True)
    origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:'), 'Death Prophet private fixture host unavailable'
    report['compiledClientSha256'] = hashlib.sha256((out / 'client.js').read_bytes()).hexdigest()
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
        ev('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
        for kind, rank, mode in [('normal', 3, 'all'), ('return-death', 1, 'return-death'), ('recast', 1, 'recast')]:
            if kind not in args.cases:
                continue
            record = {'device': device, 'viewport': devices[device], 'kind': kind, 'rank': rank, 'mode': mode, 'passed': False}
            report['cases'].append(record)
            report['stage'] = device + '-' + kind + '-' + str(rank) + '-' + mode
            try:
                normal_case(device, record) if kind == 'normal' else pressure_case(device, mode, record)
            except Exception:
                record['error'] = traceback.format_exc()
                record['trace'] = public('trace')
                try:
                    record['last'] = action('inspect')
                except RuntimeError as error:
                    record['inspectError'] = str(error)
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
