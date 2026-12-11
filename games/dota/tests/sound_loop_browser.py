import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/sound-loop'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-sound-loop'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


report = {'passed': False, 'scope': 'Real original prepared WAV loop in the running browser audio context, repeat identity, independent stop and mute', 'nativeRuntimeObserved': False, 'platformNativeOutputObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('open', origin + '?hero=ursa')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('snapshot', '-i')
    browser('click', 'main canvas')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().audioState==="running"')
    ev('window.heroEffectsTest.loopSound("bountyHunterWindWalk","loop:one")')
    report['started'] = ev('window.heroEffectsTest.inspectLoops()')
    assert len(report['started']['loops']) == 1 and report['started']['loops'][0]['nativeLoop']
    duration = report['started']['loops'][0]['durationMs']
    assert 0 < duration <= 5000
    browser('wait', '--fn', 'window.heroEffectsTest.inspectLoops().audioMs>=' + str(report['started']['audioMs'] + duration * 2 + 100), '--timeout', 15000)
    report['continuous'] = ev('window.heroEffectsTest.inspectLoops()')
    assert len(report['continuous']['loops']) == 1
    assert report['continuous']['played'] == report['started']['played']
    ev('window.heroEffectsTest.loopSound("bountyHunterWindWalk","loop:one")')
    assert ev('window.heroEffectsTest.inspectLoops().played') == report['started']['played']
    ev('window.heroEffectsTest.loopSound("bountyHunterWindWalk","loop:two")')
    assert ev('window.heroEffectsTest.inspectLoops().loops.length') == 2
    ev('window.heroEffectsTest.stopSound("loop:one")')
    report['stopped'] = ev('window.heroEffectsTest.inspectLoops()')
    assert [value['token'] for value in report['stopped']['loops']] == ['loop:two']
    ev('window.heroEffectsTest.stopSound("loop:two")')
    ev('window.heroEffectsTest.loopSound("crystalMaidenField","loop:camera",{global:false,atCamera:true})')
    report['volume'] = ev('window.heroEffectsTest.inspectLoops()')
    assert report['volume']['loops'][0]['gainMilli'] == 1000
    browser('click', '[data-command="sound"]')
    assert not ev('window.heroEffectsTest.inspectLoops().loops')
    browser('click', '[data-command="sound"]')
    assert not ev('window.heroEffectsTest.inspectLoops().loops')
    report['final'] = ev('window.heroEffectsTest.inspectLoops()')
    assert not report['final']['errors']
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.heroEffectsTest?.inspectLoops?.()')
            report['console'] = browser('console')
        except (RuntimeError, ValueError, KeyError):
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    if host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed']}))
