import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/roster-browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-roster-browser'
origin = sys.argv[1].rstrip('/')
data = json.loads((root / sys.argv[2]).read_bytes())
picked = sys.argv[3] if len(sys.argv) > 3 else 'phantomAssassin'
report = {'passed': False, 'url': origin, 'scope': 'Original tavern roster and positions, real keyboard/mouse and CDP touch movement, packed warm reload', 'heroes': list(data['heroes']), 'picked': picked}


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def click(point):
    browser('mouse', 'move', *map(round, point))
    browser('mouse', 'down', 'left')
    browser('mouse', 'up', 'left')


def ready():
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 60000)
    assert not ev('document.querySelector("main").dataset.dotaError'), ev('document.querySelector(".dota-loading").textContent')
    return ev('window.dota.inspect()')


try:
    url = origin + '/?practice=roster-' + secrets.token_hex(8)
    browser('set', 'viewport', 1280, 720)
    browser('open', url)
    report['initial'] = ready()
    browser('snapshot', '-i')
    available = {}
    for tavern in report['initial']['taverns']:
        click(tavern['screen'])
        entries = ev('Array.from(document.querySelectorAll("[data-command^=pick-]")).map(button=>({key:button.dataset.command.slice(5),position:button.style.gridArea,name:button.getAttribute("aria-label")||button.title}))')
        for entry in entries:
            definition = data['heroes'][entry['key']]
            assert definition['tavern'] == tavern['type']
            assert entry['position'] == str(definition['button'][1] + 1) + ' / ' + str(definition['button'][0] + 1)
            available[entry['key']] = entry
    assert set(available) == set(data['heroes']), available
    report['available'] = available
    tavern = next(value for value in report['initial']['taverns'] if value['type'] == data['heroes'][picked]['tavern'])
    click(tavern['screen'])
    browser('click', '[data-command="pick-' + picked + '"]')
    browser('wait', '[data-selected="' + picked + '"]')
    report['selected'] = ev('window.dota.inspect()')
    before = report['selected']['hero']
    browser('mouse', 'move', 900, 250)
    browser('mouse', 'down', 'right')
    browser('mouse', 'up', 'right')
    browser('wait', '--fn', 'Math.round(Math.hypot(window.dota.inspect().hero.x-(' + str(before['x']) + '),window.dota.inspect().hero.y-(' + str(before['y']) + ')))>100')
    browser('press', 's')
    browser('wait', '--fn', 'window.dota.inspect().network.pending===0')
    report['walking'] = ev('window.dota.inspect()')
    browser('screenshot', out / 'desktop.png')
    before = report['walking']['hero']
    events = [{'type': 'touchStart', 'points': [{'x': 900, 'y': 250, 'id': 1}]}, {'type': 'touchEnd', 'points': []}]
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), url, 'gesture', json.dumps(events)], cwd=root, env=env, check=True)
    browser('wait', '--fn', 'Math.round(Math.hypot(window.dota.inspect().hero.x-(' + str(before['x']) + '),window.dota.inspect().hero.y-(' + str(before['y']) + ')))>60')
    browser('press', 's')
    browser('wait', '--fn', 'window.dota.inspect().network.pending===0')
    report['touch'] = ev('window.dota.inspect()')
    browser('screenshot', out / 'touch.png')
    for value in [report['walking'], report['touch']]:
        assert not value['errors'] and not value['unresolved']
        assert value['lateAssetRequests'] == 0
        assert value['packRequests'] == report['initial']['packRequests']
        assert value['network']['checkpoints'] == 1 and value['network']['maxPayloadBytes'] <= 20
    browser('open', url)
    report['warm'] = ready()
    assert report['warm']['packRequests'] == 0 and report['warm']['wireBytes'] == 0
    assert report['warm']['match']['hero']['key'] == picked
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.dota?.inspect()')
            report['console'] = browser('console')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError):
            pass
    (out / 'result.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'heroes': len(report['heroes'])}))
