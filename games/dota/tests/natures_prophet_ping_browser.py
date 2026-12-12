import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/natures-prophet/ui'
for key in ['tmp', 'cache', 'config', 'profile', 'home', 's']:
    (out / key).mkdir(exist_ok=True, parents=True)
env = dict(os.environ, HOME=str(out / 'home'), TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SCREENSHOT_DIR=str(out))
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'prophet'], cwd=out, env=env, text=True, capture_output=True, check=True).stdout.strip()
report = {'passed': False, 'nativeRuntimeObserved': False, 'scope': 'Production 10-seat Match, HUD and Three.js minimap with real operation bytes on a controlled frame clock. Desktop browser and narrow viewport, no native Warcraft runtime or hardware touch.', 'views': {}}


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=out, env=env, capture_output=True, text=True, timeout=120)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def action(expr):
    script = 'window.prophetPing.' + expr
    return json.loads(browser('eval', '-b', base64.b64encode(script.encode()).decode(), '--json'))['data']['result']


def view(expr, count):
    result = action(expr)
    report['views'][expr] = result
    assert result['observer']['pixels'] == result['enemy']['pixels'] == 0, result
    assert len(result['ally']['pings']) == count, result
    if count:
        assert result['ally']['pixels'] > 8, result
    else:
        assert result['ally']['pixels'] == 0, result
    return result['ally']['pings']


host = subprocess.Popen(['node', 'games/dota/tests/natures_prophet_ping_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    report['combatSha256'] = hashlib.sha256((root / '.local/dota/assets/combat.json').read_bytes()).hexdigest()
    browser('set', 'viewport', 1280, 960)
    browser('open', origin)
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    report['snapshot'] = browser('snapshot', '-i')
    failure = json.loads(browser('eval', 'document.body.dataset.failed || ""', '--json'))['data']['result']
    assert not failure, failure
    report['source'] = action('source')
    assert report['source']['originalBytes'] == 6732
    ping = view('sample(0)', 1)[0]
    assert ping['point'] == [192, 144] and ping['sequence'] == 'Stand', ping
    view('sample(8)', 1)
    (out / 'stand.png').write_bytes(base64.b64decode(action('image()').split(',')[1]))
    browser('screenshot', out / 'pc.png')
    view('cancel()', 1)
    view('repeat()', 2)
    report['recovery'] = action('recover()')
    assert report['recovery']['equal'] and report['recovery']['before'] == report['recovery']['after']
    browser('set', 'viewport', 390, 844)
    assert view('sample(59)', 2)[0]['sequence'] == 'Stand'
    browser('screenshot', out / 'portrait.png')
    assert view('sample(60)', 2)[0]['sequence'] == 'Death'
    assert view('sample(66)', 2)[0]['sequence'] == 'Death'
    assert view('sample(67)', 1)[0]['point'] == [80, 64]
    view('sample(77)', 0)
    report['passed'] = True
finally:
    try:
        browser('close')
    finally:
        host.terminate()
        host.wait(timeout=10)
        (out / 'ping.json').write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'passed': report['passed'], 'views': len(report['views'])}))
