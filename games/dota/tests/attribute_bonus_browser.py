import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/attribute-bonus/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-attribute-bonus'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def icon(selector, path):
    return ev('document.querySelector(' + json.dumps(selector + ' canvas') + ').toDataURL()===window.hudFixture.image(' + json.dumps(path) + ')')


report = {'passed': False, 'scope': 'Real HUD mouse and touch attribute learning, original normal/research pixels, hidden A0NR and no numeric overlay', 'cases': []}
host = subprocess.Popen(['node', 'games/dota/tests/hud_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('open', origin)
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed')
    for hero, width, height, touch in [('sven', 1280, 720, False), ('shadowFiend', 1280, 720, False), ('sven', 390, 844, True), ('shadowFiend', 1024, 768, True)]:
        browser('set', 'viewport', width, height)
        ev('window.hudFixture.attributeHero(' + json.dumps(hero) + ')')
        assert not ev('!!document.querySelector("[data-command=attribute-bonus]")')
        before = ev('window.hudFixture.attributeState()')
        browser('click', '[data-command="skills"]')
        assert icon('[data-command=learn-4]', r'replaceabletextures\commandbuttons\btnstatup.blp')
        assert ev('document.querySelector("[data-command=learn-4]").style.gridArea') == '2 / 1'
        assert ev('document.querySelectorAll("[data-command=learn-4] .dota-command-count").length') == 0
        if touch:
            point = ev('(()=>{const b=document.querySelector("[data-command=learn-4]").getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()')
            subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), browser('get', 'url'), str(round(point[0])), str(round(point[1]))], cwd=root, env=env, check=True, capture_output=True)
        else:
            browser('click', '[data-command="learn-4"]')
        state = ev('window.hudFixture.attributeState()')
        assert state['rank'] == 1 and state['points'] == 0 and state['skills'] == before['skills']
        assert all(state['stats'][key] == before['stats'][key] + 2 for key in ['STR', 'AGI', 'INT'])
        assert state['maxOperationBytes'] == 12
        visible = ev('!!document.querySelector("[data-command=attribute-bonus]")')
        assert visible == (hero == 'sven')
        if visible:
            assert icon('[data-command=attribute-bonus]', r'replaceabletextures\passivebuttons\pasbtnstatup.blp')
            assert ev('document.querySelector("[data-command=attribute-bonus]").disabled')
            assert ev('document.querySelector("[data-command=attribute-bonus]").style.gridArea') == '2 / 2'
            assert ev('getComputedStyle(document.querySelector("[data-command=attribute-bonus]")).filter') == 'none'
            assert ev('document.querySelectorAll("[data-command=attribute-bonus] .dota-command-count").length') == 0
        browser('screenshot', out / (hero + '-' + str(width) + '.png'))
        report['cases'].append({'hero': hero, 'viewport': [width, height], 'touch': touch, 'attributeVisible': visible, 'state': state})
    report['passed'] = True
finally:
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    if host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed']}))
