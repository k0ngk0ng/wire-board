from pathlib import Path
import hashlib
import json
import os
import shutil
import subprocess
import sys
from urllib.parse import parse_qs, urlsplit

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/pregame/browser'
for destination in (out / name for name in ['tmp', 'home', 'cache', 'profile', 'config', 's']):
    destination.mkdir(exist_ok=True, parents=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), HOME=str(out / 'home'), AGENT_BROWSER_HOME=str(out / 'home'), XDG_CONFIG_HOME=str(out / 'config'), XDG_CACHE_HOME=str(out / 'cache'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(out), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dotapregame'], cwd=out, env=env, text=True).strip()
cmd = ['agent-browser', '--session', session, '--profile', str(out / 'profile')]
durations = {30: '30 秒', 60: '1 分钟', 90: '1 分 30 秒', 120: '2 分钟', 180: '3 分钟', 0: '原版'}
time_select = 'select[name=preparationSeconds]'


def browser(*args):
    return subprocess.check_output([*cmd, *map(str, args)], cwd=out, env=env, text=True, timeout=130).strip()


def evaluate(script):
    return json.loads(browser('eval', script, '--json'))['data']['result']


def wait_game():
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
    assert evaluate('!!window.dota'), evaluate('document.querySelector(".dota-loading").textContent')
    assert not evaluate('!!document.querySelector("[data-command=duel],.dota-pregame,[name=preparationSeconds]")')
    browser('wait', '--fn', '!!window.dota.inspect().match')
    return evaluate('window.dota.inspect().match')


def click(selector, touch=False):
    if not touch:
        browser('click', selector)
    else:
        point = evaluate('(()=>{const b=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(b.x+b.width/2),Math.round(b.y+b.height/2)]})()')
        subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), evaluate('location.href'), *map(str, point)], env=env, cwd=root, check=True)


def capture(name):
    image = out / (name + '.png')
    browser('screenshot', image)
    report['screenshots'][image.name] = hashlib.sha256(image.read_bytes()).hexdigest()


def layout(name):
    assert not evaluate('!!window.dota||performance.getEntriesByType("resource").some(e=>e.name.includes("manifest.json")||e.name.includes(".pack.gz"))')
    boxes = evaluate('''Array.from(document.querySelectorAll(".dota-pregame button,.dota-pregame select,.dota-pregame input,.dota-pregame [role=status]")).filter(e=>e.offsetWidth).map(e=>{
        const r=e.getBoundingClientRect(),target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
        return {control:e.name||e.getAttribute("aria-label")||e.innerText,rect:[r.x,r.y,r.right,r.bottom],inside:r.top>=-1&&r.bottom<=innerHeight+1&&r.left>=-1&&r.right<=innerWidth+1,reached:target===e||e.contains(target)};
    })''')
    report['layouts'][name] = boxes
    assert boxes and all(entry['inside'] and entry['reached'] for entry in boxes), boxes
    for index, entry in enumerate(boxes):
        x, y, right, bottom = entry['rect']
        for other in boxes[index + 1:]:
            a, b, c, d = other['rect']
            assert min(right, c) <= max(x, a) + 1 or min(bottom, d) <= max(y, b) + 1, (entry, other)
    assert evaluate('getComputedStyle(document.querySelector(".dota-pregame img")).objectFit==="contain"')
    capture(name)


def setup(name, width, height):
    browser('set', 'viewport', width, height)
    browser('open', origin)
    browser('wait', '.dota-pregame', '--timeout', 9000)
    assert evaluate('document.querySelectorAll("select[name=selection] option").length') == 4
    assert evaluate('document.querySelectorAll("select[name=preparationSeconds][aria-label=准备时间][title=准备时间]").length') == 1
    assert evaluate('Array.from(document.querySelector("select[name=preparationSeconds]").options,o=>[+o.value,o.text])') == [list(pair) for pair in durations.items()]
    assert evaluate('document.querySelector("select[name=preparationSeconds]").value') == '60'
    assert '准备时间' in evaluate('document.querySelector(".dota-setup-options").innerText')
    browser('wait', '--fn', 'document.querySelector(".dota-pregame img").naturalWidth===1024')
    layout(name)


def teams(name, seconds, invite=False):
    browser('wait', '[data-faction="1"]:not([disabled])', '--timeout', 4800)
    summary = evaluate('document.querySelector(".dota-setup-teams").innerText')
    assert '准备时间' in summary and durations[seconds] in summary, summary
    assert evaluate('document.querySelector(".dota-setup-options").hidden && document.querySelector(".dota-setup-actions").hidden')
    assert evaluate('!document.querySelector(".dota-setup-link").hidden') == invite
    report['summaries'][name] = summary
    layout(name)
    if invite:
        href = evaluate('document.querySelector(".dota-pregame input[readonly]").value')
        query = parse_qs(urlsplit(href).query)
        assert list(query) == ['room']
        room = query['room'][0]
        assert len(room) == (30 if seconds == 60 else 32) and room[5:room.index('_')] == ('' if seconds == 60 else 't' + str(seconds // 30))
        return href


host = None
report = {'passed': False, 'layouts': {}, 'summaries': {}, 'screenshots': {}, 'touchEmulated': True}
try:
    if len(sys.argv) > 1:
        origin = sys.argv[1]
    else:
        host = subprocess.Popen(['node', 'games/dota/build/serve.mjs', '--port', '0'], cwd=root, env=env, stdout=subprocess.PIPE, text=True)
        origin = host.stdout.readline().strip()
    setup('desktop', 1280, 800)
    report['snapshot'] = browser('snapshot', '-i')
    for seconds in durations:
        browser('select', time_select, str(seconds))
        click('[data-start=solo]')
        teams('solo-' + str(seconds), seconds)
        click('[data-start=back]')
        assert evaluate('document.querySelector("select[name=preparationSeconds]").value') == str(seconds)
    browser('select', 'select[name=selection]', 'sd')
    click('input[name=easy]')
    browser('select', time_select, '90')
    browser('focus', '[data-start=solo]')
    browser('press', 'Enter')
    teams('solo-sd', 90)
    click('[data-faction="1"]')
    state = wait_game()
    assert state['options'] == {'selection': 'sd', 'easy': True, 'preparationSeconds': 90}
    assert state['team'] == 1
    choices = evaluate('[...document.querySelectorAll("[data-command^=pick-]")].map(e=>e.dataset.command)')
    assert len(set(choices)) == 3
    capture('three')
    click('[data-command=' + choices[0] + ']')
    browser('wait', '--fn', 'window.dota.inspect().match.phase==="playing"')
    browser('reload')
    resumed = wait_game()
    assert resumed['options'] == state['options'] and resumed['hero']['key'] == choices[0][5:]
    report['solo'] = {'choices': choices, 'settings': resumed['options'], 'hero': resumed['hero']['key']}
    setup('phone', 390, 844)
    browser('select', 'select[name=selection]', 'ar')
    browser('select', time_select, '0')
    click('[data-start=duel]', True)
    invite = teams('invite', 0, True)
    browser('open', invite + '&preparationSeconds=30')
    teams('invited', 0)
    click('[data-faction="1"]', True)
    started = wait_game()
    assert started['options'] == {'selection': 'ar', 'easy': False, 'preparationSeconds': 0}
    assert not started.get('hero') and started['phase'] == 'picking' and started['team'] == 1
    assert started['actor'] == 1 and started['frame'] == 0
    assert evaluate('document.querySelector(".dota-feedback").textContent') == '等待对方进入战场'
    browser('reload')
    returned = wait_game()
    assert returned['actor'] == 1 and not returned.get('hero') and returned['frame'] == 0
    assert evaluate('document.querySelector(".dota-feedback").textContent') == '等待对方进入战场'
    assert returned['options'] == started['options']
    capture('waiting')
    evaluate('(()=>{const url=new URL("/play",location.href);url.protocol=location.protocol==="https:"?"wss:":"ws:";url.search=new URL(location.href).search;window.opponent=new WebSocket(url);return true})()')
    browser('wait', '--fn', 'window.dota.inspect().match.frame>3&&document.querySelector(".dota-feedback").textContent===""')
    browser('wait', '--fn', 'window.dota.inspect().match.phase==="playing"&&!!window.dota.inspect().match.hero', '--timeout', 15000)
    assigned = evaluate('window.dota.inspect().match')
    assert assigned['frame'] >= 60 and assigned['team'] == 1 and assigned['wave'] == 0
    browser('reload')
    recovered = wait_game()
    assert recovered['hero']['key'] == assigned['hero']['key'] and recovered['actor'] == 1 and recovered['options'] == started['options']
    report['duel'] = {'settings': started['options'], 'hero': assigned['hero']['key'], 'opponentJoined': True}
    for name, width, height, seconds in [('landscape', 844, 390, 30), ('tablet', 768, 1024, 120), ('tablet-landscape', 1024, 768, 180), ('compact', 320, 568, 90), ('compact-landscape', 568, 320, 60)]:
        setup(name, width, height)
        browser('select', time_select, str(seconds))
        click('[data-start=duel]', True)
        link = teams(name + '-invite', seconds, True)
        browser('open', link)
        teams(name + '-guest', seconds)
    click('[data-faction="0"]', True)
    original = wait_game()
    assert original['options'] == {'selection': 'ap', 'easy': False} and original['team'] == 0 and original['frame'] == 0
    report['default'] = original['options']
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = evaluate('document.body.innerText.slice(-500)')
            browser('screenshot', out / 'failure.png')
        except Exception:
            pass
    subprocess.run([*cmd, 'close'], env=env, cwd=out, capture_output=True)
    if host:
        host.terminate()
        host.wait(timeout=10)
    profile = out / 'profile'
    if profile.is_dir() and not profile.is_symlink() and not (profile / 'SingletonLock').is_symlink() and profile.resolve().is_relative_to(root):
        shutil.rmtree(profile)
    (out / 'result.json').write_text(json.dumps(report, indent=2, ensure_ascii=False))
print(json.dumps({'passed': report['passed'], 'summaries': len(report['summaries']), 'screenshots': len(report['screenshots'])}))
