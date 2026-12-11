import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/unit-render/alpha'
for directory in [out, out / 'profile', out / 'tmp', out / 'config', out / 'sockets']:
    directory.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str((out / 'sockets').relative_to(root)), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'ualpha'], cwd=root, env=env, capture_output=True, text=True, check=True).stdout.strip()
log = (out / 'host.log').open('w')
host = subprocess.Popen(['node', 'games/dota/tests/unit_render_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
report = {'passed': False, 'scope': 'Original pure-PRE2 e003 keeps its particle output independent from geoset-only alpha field while the model instance retains150; original whole-skill native pixels remain unobserved', 'nativeRuntimeObserved': False, 'productionReady': False}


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
    browser('open', origin)
    browser('wait', '--fn', 'document.querySelector("main").dataset.unitRenderReady==="true"||document.querySelector("main").dataset.unitRenderError==="true"', '--timeout', 90000)
    assert not ev('document.querySelector("main").dataset.unitRenderError'), ev('document.querySelector(".dota-loading").textContent')
    ident = ev('window.unitRenderTest.spawnRikiCloud()')
    ev('window.unitRenderTest.step(20)')
    sampled = ev('window.unitRenderTest.cloudAlphaFrames(' + str(ident) + ')')
    report['sampled'] = sampled
    assert sampled['geosets'] == 0 and sampled['materials'] == 0 and sampled['sourcePre2'] > 0, sampled
    opaque, partial, zero = sampled['frames']
    assert all(frame['pixels'] > 20 for frame in sampled['frames']), sampled
    assert opaque['sha256'] == partial['sha256'] == zero['sha256'], sampled
    assert opaque['intensity'] == partial['intensity'] == zero['intensity'], sampled
    assert sampled['fieldProjection'] == 150, sampled
    browser('screenshot', out / 'original-pure-pre2-preview-alpha150.png')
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
print(json.dumps({'passed': report['passed']}))
