import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/layout/hold'
for path in [out, out / 'profile', out / 'tmp', out / 'config', out / 'sockets']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str((out / 'sockets').relative_to(root)), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'lhold'], cwd=root, env=env, capture_output=True, text=True, check=True).stdout.strip()
log = (out / 'host.log').open('w')
host = subprocess.Popen(['node', 'games/dota/tests/layout_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
report = {'passed': False, 'scope': 'Trusted production Ogre native-autocast touchStart then viewport or embedding-container resize/move/end cancels hold and pointer state without game or avatar reset', 'cases': [], 'nativeRuntimeObserved': False, 'releaseReady': False}


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True, timeout=75)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def wait(source):
    browser('wait', '--fn', source, '--timeout', 60000)


def point(selector):
    return ev('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()')


def click(position):
    browser('mouse', 'move', *map(round, position))
    browser('mouse', 'down', 'left')
    browser('mouse', 'up', 'left')


def resize_during_hold(mode, position):
    run = subprocess.run(['node', 'games/dota/tests/layout_hold_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), mode, json.dumps(position)], cwd=root, env=env, capture_output=True, text=True, timeout=30)
    assert run.returncode == 0, run.stderr or run.stdout
    return json.loads(run.stdout)


try:
    origin = host.stdout.readline().strip()
    configuration = json.loads(host.stdout.readline())
    data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '/?practice=layout-hold')
    wait('document.querySelector("main").dataset.dotaReady==="true"||document.querySelector("main").dataset.dotaError==="true"')
    assert not ev('document.querySelector("main").dataset.dotaError')
    click(ev('window.dota.inspect().taverns.find(value=>value.type===' + json.dumps(data['heroes']['ogreMagi']['tavern']) + ').screen'))
    wait('!!document.querySelector("[data-command=pick-ogreMagi]:enabled")')
    click(point('[data-command=pick-ogreMagi]'))
    wait('window.dota.inspect().match.hero?.key==="ogreMagi"')
    browser('press', 'o')
    wait('!!document.querySelector("[data-command=learn-2]")')
    click(point('[data-command=learn-2]'))
    wait('!!document.querySelector("[data-command=cast-2]")')
    for mode in ['viewport', 'container']:
        browser('set', 'viewport', 1280, 720)
        ev('Object.assign(document.querySelector(".dota-viewport").style,{width:"",height:""});true')
        wait('window.dota.inspectLayout().viewport[0]===1280')
        before = ev('({state:window.dota.inspect(),layout:window.dota.inspectLayout(),autocast:window.dota.inspectAutocast(2)})')
        gesture = resize_during_hold(mode, point('[data-command=cast-2]'))
        after = ev('({state:window.dota.inspect(),layout:window.dota.inspectLayout(),autocast:window.dota.inspectAutocast(2)})')
        report['cases'].append({'mode': mode, 'gesture': gesture, 'before': before, 'after': after})
        assert gesture['resizedUs'] < 500000, gesture
        assert gesture['elapsedUs'] >= 800000, gesture
        assert any(event['type'] == 'pointerdown' and event['pointerType'] == 'touch' and event['trusted'] for event in gesture['trace']), gesture
        assert after['state']['input']['sequence'] == before['state']['input']['sequence']
        assert after['autocast']['enabled'] == before['autocast']['enabled']
        assert after['state']['targeting']['intent'] is None
        assert after['state']['camera']['target'] == before['state']['camera']['target']
        assert after['state']['input']['pointers'] == 0
        for key in ['bodyInstance', 'bodySkeleton', 'portraitInstance', 'portraitSkeleton']:
            assert after['layout'][key] == before['layout'][key], key
        assert after['state']['match']['hero']['skills'] == before['state']['match']['hero']['skills']
        assert not after['state']['errors'], after['state']['errors']
        browser('screenshot', out / (mode + '-cancels-native-autocast-hold.png'))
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
