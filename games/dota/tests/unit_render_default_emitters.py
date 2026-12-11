import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/unit-render/default255'
for directory in [out, out / 'profile', out / 'tmp', out / 'config', out / 'sockets']:
    directory.mkdir(parents=True, exist_ok=True)
legacy_path = root / '.local/dota/validation/effect-emitters/result.json'
legacy_body = legacy_path.read_bytes()
legacy = json.loads(legacy_body)
(out / 'legacy-reference.json').write_bytes(legacy_body)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str((out / 'sockets').relative_to(root)), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'udefault'], cwd=root, env=env, capture_output=True, text=True, check=True).stdout.strip()
log = (out / 'host.log').open('w')
host = subprocess.Popen(['node', 'games/dota/tests/effect_emitters_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
report = {'passed': False, 'scope': 'Exact legacy default255 particle/ribbon WebGL frame hashes across nine source classes; no main artifact overwritten', 'nativeRuntimeObserved': False, 'legacySha256': hashlib.sha256(legacy_body).hexdigest(), 'results': {}}


def browser(*args, source=None):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, input=source, capture_output=True, text=True, timeout=90)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


try:
    origin = host.stdout.readline().strip()
    browser('open', origin)
    browser('wait', '[data-ready="true"]', '--timeout', 60000)
    for name in ['rifle', 'flying', 'bolt', 'cannon', 'glaive', 'atlas', 'local', 'tracks', 'batch']:
        result = json.loads(browser('eval', '--stdin', '--json', source='window.effectTests.run(' + json.dumps(name) + ')'))['data']['result']
        for frame in result['frames']:
            frame.pop('png', None)
        report['results'][name] = result
        assert [frame['sha256'] for frame in result['frames']] == [frame['sha256'] for frame in legacy['results'][name]['frames']], name
        assert not result['unresolved'] and all(not frame['state']['errors'] for frame in result['frames']), name
    report['frameCount'] = sum(len(result['frames']) for result in report['results'].values())
    assert len(report['results']) == 9 and report['frameCount'] == 46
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
print(json.dumps({'passed': report['passed'], 'classes': len(report['results']), 'frames': report['frameCount']}))
