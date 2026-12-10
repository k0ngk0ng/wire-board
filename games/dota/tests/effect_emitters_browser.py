import base64
import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/effect-emitters'
OUT.mkdir(parents=True, exist_ok=True)
for name in ['tmp', 'profile', 'config', 'frames']:
    (OUT / name).mkdir(parents=True, exist_ok=True)
sockets = ROOT / '.local/dota/tmp'
sockets.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(OUT / 'tmp'), XDG_CONFIG_HOME=str(OUT / 'config'), AGENT_BROWSER_SOCKET_DIR=str(sockets), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dota-fx'], cwd=ROOT, env=env, text=True).strip()


def browser(*args, source=None):
    r = subprocess.run(['agent-browser', '--session', session, '--profile', str(OUT / 'profile'), *args], input=source, cwd=ROOT, env=env, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr or r.stdout)
    return r.stdout


def evaluate(source):
    r = json.loads(browser('eval', '--stdin', '--json', source=source))
    if not r.get('success', True):
        raise RuntimeError(r)
    data = r.get('data', r)
    return data.get('result', data)


host = None
report = {'passed': False}
try:
    host = subprocess.Popen(['node', 'games/dota/tests/effect_emitters_host.mjs'], cwd=ROOT, env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    url = host.stdout.readline().strip()
    if not url:
        raise RuntimeError(host.stderr.read())
    browser('open', url)
    browser('wait', '[data-ready="true"]', '--timeout', '60000')
    results = {}
    report['results'] = results
    for name in ['rifle', 'flying', 'bolt', 'cannon', 'glaive', 'atlas', 'local', 'tracks', 'batch']:
        result = evaluate('window.effectTests.run(' + json.dumps(name) + ')')
        assert not result['unresolved'], (name, result['unresolved'])
        assert max(frame['pixels'] for frame in result['frames']) > 10, name
        assert result['frames'][-1]['state']['particles'] == 0
        assert result['frames'][-1]['state']['ribbonSegments'] == 0
        assert result['frames'][-1]['calls'] == 0
        assert all(not frame['state']['errors'] for frame in result['frames'])
        for frame in result['frames']:
            image = frame.pop('png')
            file = OUT / 'frames' / (name + '-' + str(frame['atMs']) + '.png')
            file.write_bytes(base64.b64decode(image.split(',', 1)[1]))
            frame['image'] = str(file.relative_to(ROOT))
        results[name] = result
    assert results['rifle']['frames'][1]['state']['particles'] > 0
    assert results['rifle']['frames'][2]['state']['particles'] > 0
    assert results['flying']['frames'][1]['state']['emitted'] == results['flying']['frames'][2]['state']['emitted']
    assert results['flying']['frames'][3]['state']['emitted'] > results['flying']['frames'][2]['state']['emitted']
    assert results['glaive']['frames'][2]['state']['ribbonSegments'] > 0
    assert results['glaive']['frames'][3]['pixels'] > 10
    assert results['local']['frames'][3]['pixels'] > 10
    assert max(frame['state']['uvCells'][-1] if frame['state']['uvCells'] else 0 for frame in results['atlas']['frames']) > 0
    assert results['batch']['frames'][1]['calls'] == 1
    assert results['batch']['frames'][1]['state']['particles'] >= 300
    assert {'KP2S', 'KP2N', 'KP2W'} <= set(results['tracks']['frames'][2]['state']['sampledTracks'])
    repeat = evaluate('window.effectTests.run("rifle")')
    assert [frame['sha256'] for frame in repeat['frames']] == [frame['sha256'] for frame in results['rifle']['frames']]
    report.update(passed=True, results=results, repeatedPixels=True)
except Exception as error:
    report.update(error=str(error), traceback=traceback.format_exc())
finally:
    (OUT / 'result.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=ROOT, env=env, capture_output=True)
    shutil.rmtree(OUT / 'profile', ignore_errors=True)
    if host:
        host.terminate()
        host.wait(timeout=10)
print(json.dumps({'passed': report['passed'], 'error': report.get('error'), 'result': str(OUT / 'result.json')}))
raise SystemExit(0 if report['passed'] else 1)
