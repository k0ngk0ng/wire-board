import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/toggle-presentation/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-toggle-ui'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


report = {'passed': False, 'scope': 'Synthetic pure toggle presentation query on actual original Sven command grid and BLP canvas, not native Witch Doctor acceptance', 'states': []}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=sven')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    for active in [False, True, False]:
        value = ev('window.heroEffectsTest.paintAbilityToggle(' + json.dumps(active) + ')')
        assert value['active'] == active and value['pressed'] == str(active).lower()
        assert value['originalPixelsMatch']
        assert value['beforeChecksum'] == value['afterChecksum']
        assert value['grid'] == value['originalGrid']
        assert not value['disabled'] and not value['count']
        assert value['name'].endswith('(' + value['originalHotkey'] + ')')
        report['states'].append(value)
        browser('click', '[data-command="cast-0"]')
    assert ev('window.heroEffectsTest.inspectToggleDispatches()') == [0, 0, 0]
    assert report['states'][0]['name'] == report['states'][2]['name'] and report['states'][0]['name'] != report['states'][1]['name']
    browser('screenshot', out / 'original-toggle-command-grid.png')
    assert not ev('window.heroEffectsTest.inspect().errors')
    report['passed'] = True
finally:
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    if host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed']}))
