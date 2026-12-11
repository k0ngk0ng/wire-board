import json
import os
from pathlib import Path
import shutil
import subprocess
import time
from urllib.request import urlopen

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/ability-commands/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-extra-commands'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def wait(source):
    browser('wait', '--fn', source, '--timeout', 20000)


def fixture():
    with urlopen(origin + '/fixture') as response:
        return json.load(response)


def cast(command, previous):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        state = fixture()
        entries = [value for value in state['operations'] if value['type'] == 'cast' and value['arg'] == command and value['sequence'] > previous]
        hero = next(value for value in state['state']['units'] if value['id'] == 1)
        cooldown = 6 if command == 5 else 5
        if entries and hero['cooldowns'][cooldown] > state['state']['frame']:
            return entries[-1]
        time.sleep(0.05)
    raise TimeoutError('Missing ordinary auxiliary cast ' + str(command))


report = {'passed': False, 'scope': 'Real PC and touch client auxiliary mapping, native grid/hotkey/cooldown and hidden-button behavior in explicit synthetic Sven fixture; not Shadow Fiend readiness', 'cases': []}
host = subprocess.Popen(['node', 'games/dota/tests/ability_commands_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 60000)
    assert not ev('document.querySelector("main").dataset.dotaError')
    browser('press', 'F1')
    wait('!!document.querySelector("[data-command=cast-5]")&&!!document.querySelector("[data-command=cast-6]")')
    assert ev('document.querySelector("[data-command=cast-5]").style.gridArea') == '3 / 2'
    assert ev('document.querySelector("[data-command=cast-6]").style.gridArea') == '3 / 3'
    assert not ev('!!document.querySelector("[data-command=cast-7]")')
    assert ev('document.querySelector("[data-command=cast-5] canvas").toDataURL()===document.querySelector("[data-command=cast-0] canvas").toDataURL()')
    previous = fixture()['state']['sequences'][0]
    browser('press', 'x')
    report['cases'].append(cast(5, previous))
    wait('!!document.querySelector("[data-command=cast-5]")?.disabled&&!document.querySelector("[data-command=cast-6]")?.disabled')
    previous = fixture()['state']['sequences'][0]
    browser('press', 'c')
    report['cases'].append(cast(6, previous))
    browser('press', 'o')
    wait('!!document.querySelector("[data-command=learn-4]")')
    assert ev('document.querySelectorAll("[data-command^=learn-]").length') == 5
    assert not ev('!!document.querySelector("[data-command=learn-5]")')
    browser('press', 'Escape')
    browser('set', 'viewport', 844, 390)
    wait('!document.querySelector("[data-command=cast-5]").disabled')
    previous = fixture()['state']['sequences'][0]
    point = ev('(()=>{const b=document.querySelector("[data-command=cast-5]").getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()')
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), str(round(point[0])), str(round(point[1]))], cwd=root, env=env, check=True, capture_output=True)
    report['cases'].append(cast(5, previous))
    assert all(value['actor'] == 0 and value['bytes'] == 16 for value in report['cases'])
    assert not ev('window.dota.inspect().errors'), ev('window.dota.inspect().errors')
    assert ev('window.dota.inspect().lateAssetRequests') == 0
    browser('screenshot', out / 'original-grid-touch-auxiliary-commands.png')
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.dota?.inspect()')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError):
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    if host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed']}))
