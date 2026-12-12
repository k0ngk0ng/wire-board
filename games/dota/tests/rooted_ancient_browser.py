import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/rooted-runtime/legacy-browser'
for directory in [out, out / 'profile', out / 'tmp', out / 'config', out / 'sockets']:
    directory.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str((out / 'sockets').relative_to(root)), AGENT_BROWSER_NO_VERSION_CHECK='1', DOTA_DEATH_COMBAT=os.environ.get('DOTA_DEATH_COMBAT', str(root / '.local/dota/assets/combat.json')))
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'rooted'], cwd=root, env=env, capture_output=True, text=True, check=True).stdout.strip()
log = (out / 'host.log').open('w')
host = subprocess.Popen(['node', 'games/dota/tests/unit_death_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
report = {'passed': False, 'scope': 'Actual original-map World and Battlefield use the user-confirmed rooted alternate family; this browser fixture is separate from the recorded native screenshots', 'cases': [], 'nativeRuntimeObserved': False}


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True, timeout=90)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


try:
    origin = host.stdout.readline().strip()
    browser('set', 'viewport', 1280, 960)
    browser('open', origin + '/?rooted=1')
    browser('wait', '--fn', 'document.querySelector("main").dataset.unitRenderReady==="true"||document.querySelector("main").dataset.unitRenderError==="true"', '--timeout', 90000)
    assert not ev('document.querySelector("main").dataset.unitRenderError'), ev('document.querySelector(".dota-loading").textContent')
    for name in ['ancientprotector', 'ancientofwar', 'ancientoflore', 'ancientofwind', 'ancientofwonder']:
        state = ev('window.unitRenderTest.rootedView(' + json.dumps(name) + ')')
        report['cases'].append(state)
        assert state['native'] and state['alternate'] and state['properties'] == ['alternate'] and state['nativeRootAbility'] in ['Aro1', 'Aro2'], state
        assert state['sequence'].lower().startswith('stand') and 'alternate' in state['sequence'].lower(), state
        browser('screenshot', out / (name + '-original-rooted-stand-alternate.png'))
    tower = ev('window.unitRenderTest.towerAttack()')
    frames = []
    for index in range(60):
        ev('window.unitRenderTest.step(1)')
        state = ev('window.unitRenderTest.towerState()')
        if state['sequence'].lower().startswith('attack') or state['flights'] or state['bursts']:
            frames.append(state)
        if state['flights'] and 'towerPixels' not in report:
            proof = ev('window.unitRenderTest.towerPixels(' + str(tower['id']) + ')')
            if proof['pixels'] > 0:
                report['towerPixels'] = proof
                browser('screenshot', out / 'rooted-original-attack-and-rock-flight.png')
    report['tower'] = {'definition': tower, 'frames': frames}
    assert any(state['sequence'].lower().startswith('attack') and state['alternate'] and state['native'] for state in frames), frames
    assert any(flight['path'] == tower['projectile'] and flight['painted'] for state in frames for flight in state['flights']), frames
    assert report.get('towerPixels', {}).get('pixels', 0) > 0, report.get('towerPixels')
    assert any(event['kind'] == 'attackImpact' for state in frames for event in state['events']), frames
    assert not ev('window.unitRenderTest.inspect().errors')
    report['passed'] = True
except BaseException as error:
    report.update({'error': str(error), 'traceback': traceback.format_exc()})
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
print(json.dumps({'passed': report['passed'], 'models': len(report['cases'])}))
