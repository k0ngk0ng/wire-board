import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
tag = os.environ.get('DOTA_ROOTED_TAG', 'browser')
if tag not in ['browser', 'initial-red', 'renderer-red']:
    raise ValueError('Unexpected rooted runtime artifact tag')
out = root / '.local/dota/validation/rooted-runtime' / tag
for directory in [out, out / 'profile', out / 'tmp', out / 'config', out / 'sockets']:
    directory.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str((out / 'sockets').relative_to(root)), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'rootedrt'], cwd=root, env=env, capture_output=True, text=True, check=True).stdout.strip()
log = (out / 'host.log').open('w')
host = subprocess.Popen(['node', 'games/dota/tests/rooted_runtime_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
report = {'passed': False, 'scope': 'Actual original-map World/Battlefield/NativeModels rooted pose, full original MDX A/B, and real tower attack/death/checkpoint', 'nativeRuntimeObserved': False, 'failures': []}


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True, timeout=90)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def check(condition, name, detail=None):
    if not condition:
        report['failures'].append({'case': name, 'detail': detail})


def rooted(state):
    return len(state['placements']) == 20 and all(item['native'] and item['alternate'] and 'alternate' in item['sequence'].lower() for item in state['placements'])


def ready():
    browser('wait', '--fn', 'document.querySelector("main").dataset.rootedRuntimeReady==="true"||document.querySelector("main").dataset.rootedRuntimeError==="true"', '--timeout', 90000)
    if ev('document.querySelector("main").dataset.rootedRuntimeError'):
        raise RuntimeError(ev('document.querySelector(".dota-loading").textContent'))


try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError('Rooted runtime host failed to start')
    browser('set', 'viewport', 1280, 960)
    browser('open', origin)
    ready()
    report['initial'] = ev('window.rootedRuntimeTest.inspect()')
    check(rooted(report['initial']), 'all20-original-rooted-startup', report['initial']['created'])
    check(len({item['uuid'] for item in report['initial']['placements']}) == 20, 'all20-independent-building-instances')
    check(report['initial']['splats'] is not None and report['initial']['splats']['buildings'] == 22, 'all22-original-building-splats-bound')
    report['splatPixels'] = ev('window.rootedRuntimeTest.splatPixels()')
    check(report['splatPixels']['pixels'] > 10, 'original-AncientUberSplat-actual-terrain-pixels', report['splatPixels'])
    browser('screenshot', out / 'actual-map-startup.png')
    report['comparisons'] = []
    for name in ['ancientprotector', 'ancientofwar', 'ancientoflore', 'ancientofwind', 'ancientofwonder']:
        entry = {'model': name, 'profiles': []}
        report['comparisons'].append(entry)
        for profile in ['normal', 'alternate']:
            state = ev('window.rootedRuntimeTest.view(' + json.dumps(name) + ',' + json.dumps(profile) + ',250)')
            proof = ev('window.rootedRuntimeTest.bodyPixels()')
            entry['profiles'].append({'profile': profile, 'state': state, 'pixels': proof})
            check(proof['pixels'] > 100, name + '-' + profile + '-actual-body-pixels', proof)
            browser('screenshot', out / (name + '-' + profile + '-same-camera-250.png'))
            isolated = ev('window.rootedRuntimeTest.isolated(' + json.dumps(name) + ',' + json.dumps(profile) + ')')
            entry['profiles'][-1]['isolated'] = isolated
            browser('screenshot', out / (name + '-' + profile + '-four-full-body-views.png'))
            ev('window.rootedRuntimeTest.exitIsolation()')
    state = ev('window.rootedRuntimeTest.resetProfiles()')
    report['selectors'] = ev('window.rootedRuntimeTest.selectors()')
    check(all(all(value['alternate'] and 'alternate' in value['sequence'].lower() for value in item['values']) for item in report['selectors']), 'stand-attack-death-stand-preserves-rooted-family', report['selectors'])
    report['cache'] = ev('window.rootedRuntimeTest.cache()')
    check(report['cache']['normal']['pose'] != report['cache']['alternate']['pose'], 'static-cache-separates-pose-families', report['cache'])
    report['prepared'] = ev('window.rootedRuntimeTest.prepare()')
    check(rooted(report['prepared']), 'prepare-preserves20-rooted-poses')
    check(all(not item.get('alternate') for item in state['negative'] + state['heroAlternate']), 'nonroot-buildings-and-heroes-stay-normal')
    check(all(item['positionMilli'][2] == item['groundMilli'] and item['scaleMilli'] == [1000, 1000, 1000] for item in state['placements']), 'original-ground-origin-and-scale')
    check(all(item['rotationMilliRadians'] == 4363 for item in state['placements']), 'native-Misc-RootAngle250-all20')
    report['round'] = ev('window.rootedRuntimeTest.round()')
    check(rooted(report['round']), 'round-preserves-rooted-family')
    report['observer'] = ev('window.rootedRuntimeTest.role(-1)')
    check(rooted(report['observer']) and all(item['rotationMilliRadians'] == 4363 for item in report['observer']['placements']), 'observer-keeps-rooted-pose-and-heading')
    report['playerReturn'] = ev('window.rootedRuntimeTest.role(0)')
    check(rooted(report['playerReturn']) and report['playerReturn']['checksum'] == report['observer']['checksum'], 'observer-return-keeps-pose-and-match-checksum')
    ev('window.rootedRuntimeTest.checkpoint()')
    report['attack'] = ev('window.rootedRuntimeTest.attack()')
    report['attackBeforeRollback'] = ev('window.rootedRuntimeTest.step(5)')
    report['warmRestoreDuringAttack'] = ev('window.rootedRuntimeTest.restore()')
    restored_tower = next(item for item in report['warmRestoreDuringAttack']['placements'] if item['id'] == 'I70')
    check('stand' in restored_tower['sequence'].lower() and 'attack' not in restored_tower['sequence'].lower(), 'same-round-rollback-clears-old-attack-clock', restored_tower)
    ev('window.rootedRuntimeTest.round()')
    report['attack'] = ev('window.rootedRuntimeTest.attack()')
    report['attackCheckpoint'] = ev('window.rootedRuntimeTest.step(5)')
    attack_checksum = ev('window.rootedRuntimeTest.saveFresh()')
    browser('reload')
    ready()
    report['freshAttackRestore'] = ev('window.rootedRuntimeTest.inspect()')
    fresh_tower = next(item for item in report['freshAttackRestore']['placements'] if item['id'] == 'I70')
    check(report['freshAttackRestore']['checksum'] == attack_checksum, 'fresh-attack-checkpoint-checksum')
    expected_age = (report['attackCheckpoint']['frame'] - report['attackCheckpoint']['tower']['ruleActionAt']) * 50
    check('attack' in fresh_tower['sequence'].lower() and fresh_tower['elapsedMs'] == expected_age, 'fresh-attack-restores-original-sequence-phase', {'expectedRuleAgeMs': expected_age, 'before': report['attackCheckpoint']['tower'], 'after': fresh_tower})
    ev('window.rootedRuntimeTest.trackTower()')
    frames = []
    for index in range(60):
        frame = ev('window.rootedRuntimeTest.step(1)')
        frames.append(frame)
        if frame['flights'] and 'projectilePixels' not in report:
            proof = ev('window.rootedRuntimeTest.projectilePixels()')
            if proof['pixels'] > 10:
                report['projectilePixels'] = proof
                browser('screenshot', out / 'rooted-original-attack-and-rock.png')
    report['attackFrames'] = frames
    check(any('attack' in item['tower']['sequence'].lower() and item['tower']['alternate'] and 'alternate' in item['tower']['sequence'].lower() for item in frames), 'real-rooted-original-attack')
    check(any(flight['path'] == report['attack']['projectile'] and flight['painted'] for frame in frames for flight in frame['flights']), 'original-rock-flight-painted')
    check(report.get('projectilePixels', {}).get('pixels', 0) > 10, 'original-rock-actual-gpu-pixels')
    check(any(event['kind'] == 'attackImpact' for frame in frames for event in frame['events']), 'real-original-rock-impact')
    report['idle'] = ev('window.rootedRuntimeTest.stopAttack()')
    check(report['idle']['tower']['alternate'] and 'stand' in report['idle']['tower']['sequence'].lower() and 'alternate' in report['idle']['tower']['sequence'].lower(), 'attack-completes-to-rooted-stand')
    check(report['idle']['tower']['rotationMilliRadians'] == 4363, 'nonturning-rooted-tower-facing-after-attack', report['idle']['tower']['rotationMilliRadians'])
    ev('window.rootedRuntimeTest.checkpoint()')
    report['warmRestore'] = ev('window.rootedRuntimeTest.restore()')
    check(rooted(report['warmRestore']), 'warm-restore-rooted-family')
    report['killed'] = ev('window.rootedRuntimeTest.kill()')
    check(bool(report['killed']['corpses']) and all('alternate' in item['sequence'].lower() for item in report['killed']['corpses']), 'rooted-death-descriptor', report['killed'])
    check(all(item['facingMilliRadians'] == 4363 for item in report['killed']['corpses']), 'rooted-death-keeps-native-root-facing', [item['facingMilliRadians'] for item in report['killed']['corpses']])
    check(bool(report['killed']['renderedCorpses']) and all('alternate' in item['sequence'].lower() for item in report['killed']['renderedCorpses']), 'rooted-death-rendered', report['killed'])
    report['corpsePixels'] = ev('window.rootedRuntimeTest.corpsePixels()')
    check(report['corpsePixels']['pixels'] > 10, 'rooted-death-actual-pixels', report['corpsePixels'])
    browser('screenshot', out / 'rooted-original-death.png')
    report['death500ms'] = ev('window.rootedRuntimeTest.step(10)')
    death_splat = report['death500ms']['splat']
    check(death_splat is not None and death_splat['phase'] == 'decay' and death_splat['alpha'] == 191, 'visible-building-death-native-two-second-splat-decay', death_splat)
    report['freshChecksum'] = ev('window.rootedRuntimeTest.saveFresh()')
    browser('reload')
    ready()
    report['freshRestore'] = ev('window.rootedRuntimeTest.inspect()')
    check(report['freshRestore']['checksum'] == report['freshChecksum'], 'fresh-checkpoint-checksum')
    check(rooted(report['freshRestore']), 'fresh-checkpoint-rooted-family')
    check(any('alternate' in item['sequence'].lower() for item in report['freshRestore']['effects']['attachments']), 'fresh-checkpoint-rooted-death')
    fresh_splat = next((item for item in (report['freshRestore']['splats'] or {}).get('records', []) if item['id'] == 'I70'), None)
    check(fresh_splat is not None and fresh_splat['phase'] == 'decay' and fresh_splat['alpha'] == 191, 'fresh-checkpoint-keeps-original-splat-decay', fresh_splat)
    report['pure'] = ev('window.rootedRuntimeTest.pure()')
    check(report['pure']['before'] == report['pure']['after'], 'renderer-checksum-purity')
    for label, width, height in [('phone', 390, 844), ('pad', 1024, 1366)]:
        browser('set', 'viewport', width, height)
        ev('window.rootedRuntimeTest.view("ancientoflore")')
        ev('window.rootedRuntimeTest.zoom(1500)')
        browser('screenshot', out / ('rooted-original-' + label + '.png'))
    final = ev('window.rootedRuntimeTest.inspect()')
    check(not final['errors'], 'no-runtime-or-resource-errors', final['errors'])
    report['passed'] = not report['failures']
except BaseException as error:
    report.update({'error': str(error), 'traceback': traceback.format_exc()})
    try:
        browser('screenshot', out / 'failure.png')
    except BaseException:
        pass
    raise
finally:
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    if host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    log.close()
    for name in ['profile', 'tmp', 'config', 'sockets']:
        shutil.rmtree(out / name, ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'failures': [entry['case'] for entry in report['failures']]}))
if not report['passed']:
    raise SystemExit(1)
