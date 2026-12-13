import json
import os
import shutil
from pathlib import Path
import subprocess
import sys
import time
import traceback

root = Path(__file__).resolve().parents[3]
announcer = '--announcer' in sys.argv
out = root / '.local/dota/validation' / ('tp-62/announcer/browser' if announcer else 'silencer-audio/browser')
for directory in [out, out / 'profile', out / 'config', root / '.local/dota/tmp']:
    directory.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(root / '.local/dota/tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = None
host = None
report = {'passed': False, 'scope': 'Real GameAudio native media/PCM through production DotA sound bridge, original MDX+WAV and actual Three camera; browser engine only, no physical speaker or native Warcraft observation', 'cases': [], 'nativeRuntimeObserved': False, 'physicalDeviceObserved': False}


if announcer:
    report['scope'] = 'Original kill MP3 files and actual match events through the platform browser audio bridge with per-clip PCM and playback time'


def browser(*args, input_text=None):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], input=input_text, cwd=root, env=env, text=True, capture_output=True, timeout=45)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def evaluate(source):
    return json.loads(browser('eval', '--stdin', '--json', input_text=source))['data']['result']


try:
    host_file = out / 'host.json'
    host_file.unlink(missing_ok=True)
    with (out / 'host.log').open('w') as log:
        host = subprocess.Popen(['node', 'games/dota/tests/silencer_audio_host.mjs', *(['--announcer'] if announcer else [])], cwd=root, env=env, stdout=log, stderr=subprocess.STDOUT)
    deadline = time.monotonic() + 25
    while not host_file.exists() and host.poll() is None and time.monotonic() < deadline:
        time.sleep(0.05)
    assert host_file.exists(), (out / 'host.log').read_text()
    info = json.loads(host_file.read_text())
    report['sources'] = info
    session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dota-native-audio'], cwd=root, env=env, check=True, text=True, capture_output=True).stdout.strip()
    camera_only = '--camera-only' in sys.argv
    report['cameraOnly'] = camera_only
    browser('open', info['origin'] + ('/?camera-only' if camera_only else '/'))
    browser('wait', '--fn', 'window.nativeAudioProbe?.ready === true', '--timeout', 20000)
    report['snapshot'] = browser('snapshot', '-i')
    browser('find', 'role', 'button', 'click', '--name', '播放原版战斗音效')
    browser('wait', '--fn', 'window.nativeAudioProbe?.done === true', '--timeout', 25000)
    state = evaluate('(()=>{const p=window.nativeAudioProbe;return {passed:p.passed,capabilities:p.capabilities,cases:p.cases,rms:p.rms,errors:p.errors,summary:p.summary}})()')
    report['browser'] = state
    report['announcer'] = announcer
    report['cases'] = state['cases']
    browser('screenshot', str(out / 'browser.png'))
    assert state['passed'], state
    report['passed'] = True
except Exception:
    report['error'] = traceback.format_exc()
finally:
    if session:
        try:
            browser('close')
        except Exception as error:
            report['cleanupError'] = str(error)
    if host and host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
    if announcer and report['passed']:
        (out / 'scene.mjs').unlink(missing_ok=True)
        (out / 'host.log').unlink(missing_ok=True)
    (out / ('camera.json' if '--camera-only' in sys.argv else 'result.json')).write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(report, ensure_ascii=False))
raise SystemExit(0 if report['passed'] else 1)
