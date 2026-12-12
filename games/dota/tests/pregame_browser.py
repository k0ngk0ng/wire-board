from pathlib import Path
import json
import os
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/pregame/browser'
for destination in [base / 'tmp', *(out / name for name in ['tmp', 'home', 'cache', 'profile', 'config'])]:
    destination.mkdir(exist_ok=True, parents=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), HOME=str(out / 'home'), AGENT_BROWSER_HOME=str(out / 'home'), XDG_CONFIG_HOME=str(out / 'config'), XDG_CACHE_HOME=str(out / 'cache'), AGENT_BROWSER_SOCKET_DIR=str(base / 'tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
cmd = ['agent-browser', '--session', 'dota-pregame', '--profile', str(out / 'profile')]


def browser(*args):
    return subprocess.check_output([*cmd, *map(str, args)], cwd=root, env=env, text=True, timeout=130).strip()


def evaluate(script):
    return json.loads(browser('eval', script, '--json'))['data']['result']


def wait_game():
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
    assert evaluate('!!window.dota'), evaluate('document.querySelector(".dota-loading").textContent')
    assert not evaluate('!!document.querySelector("[data-command=duel],.dota-pregame")')
    browser('wait', '--fn', '!!window.dota.inspect().match')
    return evaluate('window.dota.inspect().match')


def click(selector, touch=False):
    if not touch:
        browser('click', selector)
    else:
        point = evaluate('(()=>{const b=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(b.x+b.width/2),Math.round(b.y+b.height/2)]})()')
        subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), evaluate('location.href'), *map(str, point)], env=env, cwd=root, check=True)


def setup(name, width, height):
    browser('set', 'viewport', width, height)
    browser('open', origin)
    browser('wait', '.dota-pregame', '--timeout', 9000)
    assert not evaluate('!!window.dota||performance.getEntriesByType("resource").some(e=>e.name.includes("manifest.json")||e.name.includes(".pack.gz"))')
    assert evaluate('document.querySelectorAll(".dota-pregame option").length') == 4
    browser('wait', '--fn', 'document.querySelector(".dota-pregame img").naturalWidth===1024')
    assert evaluate('Array.from(document.querySelectorAll(".dota-pregame button,.dota-pregame select")).filter(b=>b.offsetWidth).every(e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1&&r.left>=0&&r.right<=innerWidth+1})')
    browser('screenshot', out / (name + '.png'))


host = None
report = {'passed': False}
try:
    if len(sys.argv) > 1:
        origin = sys.argv[1]
    else:
        host = subprocess.Popen(['node', 'games/dota/build/serve.mjs', '--port', '0'], cwd=root, env=env, stdout=subprocess.PIPE, text=True)
        origin = host.stdout.readline().strip()
    setup('desktop', 1280, 800)
    browser('select', 'select[name=selection]', 'sd')
    click('input[name=easy]')
    click('[data-start=solo]')
    click('[data-faction="1"]')
    state = wait_game()
    assert state['options'] == {'selection': 'sd', 'easy': True}
    assert state['team'] == 1
    choices = evaluate('[...document.querySelectorAll("[data-command^=pick-]")].map(e=>e.dataset.command)')
    assert len(set(choices)) == 3
    browser('screenshot', out / 'three.png')
    click('[data-command=' + choices[0] + ']')
    browser('wait', '--fn', 'window.dota.inspect().match.phase==="playing"')
    browser('reload')
    resumed = wait_game()
    assert resumed['options'] == state['options'] and resumed['hero']['key'] == choices[0][5:]
    report['solo'] = {'choices': choices, 'settings': resumed['options'], 'hero': resumed['hero']['key']}
    setup('phone', 390, 844)
    browser('select', 'select[name=selection]', 'ar')
    click('[data-start=duel]', True)
    invite = evaluate('document.querySelector(".dota-pregame input[readonly]").value')
    assert '?room=' in invite and not evaluate('!!window.dota')
    browser('screenshot', out / 'invite.png')
    browser('wait', '[data-faction="1"]:not([disabled])')
    click('[data-faction="1"]', True)
    started = wait_game()
    assert started['options'] == {'selection': 'ar', 'easy': False}
    assert not started.get('hero') and started['phase'] == 'picking' and started['team'] == 1
    assert started['actor'] == 1 and started['frame'] == 0
    assert evaluate('document.querySelector(".dota-feedback").textContent') == '等待对方进入战场'
    browser('reload')
    returned = wait_game()
    assert returned['actor'] == 1 and not returned.get('hero') and returned['frame'] == 0
    assert evaluate('document.querySelector(".dota-feedback").textContent') == '等待对方进入战场'
    browser('screenshot', out / 'waiting.png')
    evaluate('(()=>{const url=new URL("/play",location.href);url.protocol=location.protocol==="https:"?"wss:":"ws:";url.search=new URL(location.href).search;window.opponent=new WebSocket(url);return true})()')
    browser('wait', '--fn', 'window.dota.inspect().match.frame>3&&document.querySelector(".dota-feedback").textContent===""')
    browser('wait', '--fn', 'window.dota.inspect().match.phase==="playing"&&!!window.dota.inspect().match.hero', '--timeout', 15000)
    assigned = evaluate('window.dota.inspect().match')
    assert assigned['frame'] >= 60 and assigned['team'] == 1 and assigned['wave'] == 0
    browser('reload')
    recovered = wait_game()
    assert recovered['hero']['key'] == assigned['hero']['key'] and recovered['actor'] == 1
    report['duel'] = {'settings': started['options'], 'hero': assigned['hero']['key'], 'opponentJoined': True}
    setup('landscape', 844, 390)
    setup('tablet', 768, 1024)
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = evaluate('document.body.innerText.slice(-500)')
            browser('screenshot', out / 'failure.png')
        except Exception:
            pass
    subprocess.run([*cmd, 'close'], env=env, cwd=root, capture_output=True)
    if host:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
    (out / 'result.json').write_text(json.dumps(report, indent=2, ensure_ascii=False))
print(json.dumps(report))
