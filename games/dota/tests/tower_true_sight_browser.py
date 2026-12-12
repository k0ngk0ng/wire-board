import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/tower-true-sight/browser'
for directory in [out, out / 'profile', out / 'tmp', out / 'config', out / 'sockets']:
    directory.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str((out / 'sockets').relative_to(root)), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'tsight'], cwd=root, env=env, capture_output=True, text=True, check=True).stdout.strip()
log = (out / 'host.log').open('w')
host = subprocess.Popen(['node', 'games/dota/tests/tower_true_sight_browser_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
report = {'passed': False, 'scope': 'Actual original-map World/Battlefield/NativeModels/HUD with source tower Adts caster art and no mobile targets', 'nativeRuntimeObserved': False, 'cases': []}


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True, timeout=90)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def wait_marker(ident):
    browser('wait', '--fn', 'window.towerTrueSightTest.inspect().markers.some(item=>item.target===' + str(ident) + '&&item.painted)', '--timeout', 10000)


try:
    origin = host.stdout.readline().strip()
    browser('set', 'viewport', 1280, 960)
    browser('open', origin)
    browser('wait', '--fn', 'document.querySelector("main").dataset.towerReady==="true"||document.querySelector("main").dataset.towerError==="true"', '--timeout', 90000)
    assert not ev('document.querySelector("main").dataset.towerError'), ev('document.querySelector(".dota-loading").textContent')
    for team in [0, 1]:
        initial = ev('window.towerTrueSightTest.view(' + str(team) + ')')
        report['cases'].append({'team': team, 'initial': initial})
        ident = initial['tower']['id']
        report['cases'][-1]['initialProof'] = ev('window.towerTrueSightTest.proof(' + str(ident) + ')')
        assert initial['towerCount'] == 22 and initial['tower']['definition']['ability'] == 'Adts', initial
        wait_marker(ident)
        state = ev('window.towerTrueSightTest.inspect()')
        marker = next(item for item in state['markers'] if item['target'] == ident)
        assert marker['path'] == initial['tower']['definition']['model'] and 'overhead' in marker['attachment'].lower(), marker
        proof = ev('window.towerTrueSightTest.proof(' + str(ident) + ')')
        report['cases'][-1].update({'state': state, 'proof': proof})
        assert proof['pixels'] > 10 and proof['models'] == 1, proof
        assert state['tower']['nativeBuilding'] if team == 0 else state['tower']['sharedPose']
        browser('screenshot', out / ('team-' + str(team) + '-original-overhead-pc.png'))
        ev('window.towerTrueSightTest.checkpoint()')
        dead = ev('window.towerTrueSightTest.kill()')
        assert not any(item['target'] == ident for item in dead['markers']), dead
        ev('window.towerTrueSightTest.restore()')
        wait_marker(ident)
        restored = ev('window.towerTrueSightTest.rebuild()')
        wait_marker(ident)
        assert restored['animatedBuildings'] == initial['animatedBuildings'] and restored['sharedPoses'] == initial['sharedPoses'], restored
        assert ev('window.towerTrueSightTest.pure().before===window.towerTrueSightTest.pure().after')
        browser('set', 'viewport', 390, 844)
        ev('window.towerTrueSightTest.zoom(1500)')
        wait_marker(ident)
        browser('screenshot', out / ('team-' + str(team) + '-original-overhead-phone.png'))
        browser('set', 'viewport', 1280, 960)
        phases = []
        for phase in [0, 250, 500, 750, 999]:
            sampled = ev('window.towerTrueSightTest.sampleStand(' + str(phase) + ')')
            phases.append(sampled)
            assert sampled['sequence'] == 'Stand' and sampled['elapsedMs'] == phase and sampled['pixels']['pixels'] > 10, sampled
            browser('screenshot', out / ('team-' + str(team) + '-original-stand-' + str(phase) + 'ms.png'))
        report['cases'][-1]['standPhases'] = phases
        ev('window.towerTrueSightTest.resume()')
    hidden = ev('window.towerTrueSightTest.view(1,0)')
    assert not hidden['tower']['visible'] and not any(item['target'] == hidden['tower']['id'] for item in hidden['markers']), hidden
    assert not ev('window.towerTrueSightTest.inspect().errors')
    report['passed'] = True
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
print(json.dumps({'passed': report['passed'], 'teams': len(report['cases'])}))
