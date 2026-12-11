import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/cooldown/tracks'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'cdtracks'], cwd=root, env=env, check=True, capture_output=True, text=True).stdout.strip()


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


report = {'passed': False, 'scope': 'Original cooldown MDX at native63ms, actual NativeModels UV matrix, native quaternion interpolation and GPU alpha pixels'}
host = subprocess.Popen(['node', 'games/dota/tests/cooldown_tracks_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('open', origin)
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 30000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    report['sample'] = ev('window.cooldownTracks')
    browser('screenshot', out / 'native63ms.png')
    assert report['sample']['painted'] and report['sample']['pixels'] > 0
    assert not report['sample']['unresolved']
    assert report['sample']['actualMillionths'] == report['sample']['expectedMillionths'], report['sample']
    report['passed'] = True
finally:
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    if host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed']}))
