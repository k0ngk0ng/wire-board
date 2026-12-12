import argparse
import base64
import hashlib
from http.cookiejar import CookieJar
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import traceback
from urllib.error import HTTPError
from urllib.parse import urlparse
from urllib.request import HTTPCookieProcessor, Request, build_opener
from uuid import uuid4

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/platform-options/browser'
out.mkdir(exist_ok=True, parents=True)
parser = argparse.ArgumentParser()
parser.add_argument('--url', required=True)
args = parser.parse_args()
parsed = urlparse(args.url)
assert parsed.scheme in ('http', 'https') and parsed.hostname in ('127.0.0.1', 'localhost', '::1')
runtime = Path(tempfile.mkdtemp(dir=out, prefix='session-'))
for key in ['tmp', 'cache', 'config', 'home', 'profile', 's']:
    (runtime / key).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(runtime / 'home'), XDG_CONFIG_HOME=str(runtime / 'config'), XDG_CACHE_HOME=str(runtime / 'cache'), TMPDIR=str(runtime / 'tmp'), AGENT_BROWSER_HOME=str(runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1')
report = {'passed': False, 'physicalTouchObserved': False, 'scope': 'Authenticated options, emulated touch, four selection modes, AR reload and locked gameplay', 'screens': [], 'devices': []}
session = ''
opened = False
select = '.room-settings select[aria-label="选人模式"]'
checkbox = '.room-settings input[type="checkbox"]'
frame = 'iframe[title="DotA 战场"]'


def browser(*parts):
    command = ['agent-browser', '--session', session, '--profile', str(runtime / 'profile'), '--ignore-https-errors', *map(str, parts)]
    result = subprocess.run(command, env=env, cwd=runtime, capture_output=True, text=True, timeout=180)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def evaluate(source):
    encoded = base64.b64encode(source.encode()).decode()
    return json.loads(browser('eval', '-b', encoded, '--json'))['data']['result']


def wait(source, timeout=12000):
    browser('wait', '--fn', source, '--timeout', timeout)


def room(condition):
    end = time.monotonic() + 30
    while time.monotonic() < end:
        if evaluate('fetch("/api/state").then(r=>r.json()).then(({room})=>Boolean(room&&(' + condition + ')))'):
            return
        time.sleep(0.1)
    raise TimeoutError(condition)


def snap(name):
    dest = out / (name + '.png')
    browser('screenshot', dest)
    report['screens'].append({'name': name, 'sha256': hashlib.sha256(dest.read_bytes()).hexdigest()})


def visible():
    wait('document.querySelector(' + json.dumps(select) + ')?.disabled===false&&document.querySelector(' + json.dumps(checkbox) + ')?.disabled===false')


def seat_layout():
    layout = evaluate('''(async()=>{
      await document.fonts.ready;
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const box=rect=>[rect.left,rect.top,rect.right,rect.bottom].map(value=>Math.round(value*64));
      const bounds=node=>box(node.getBoundingClientRect());
      return Array.from(document.querySelectorAll(".game-dota .waiting-seat"),seat=>{
        const heading=seat.querySelector("h3"),status=seat.querySelector(".waiting-seat-status");
        const name=heading.querySelector(".player-name"),range=document.createRange();
        range.selectNodeContents(heading);
        const title=name?Array.from(heading.children,bounds):Array.from(range.getClientRects(),box);
        const icons=Array.from(seat.querySelectorAll(".avatar,.bot-remove"),bounds).filter(([x,y,r,b])=>r>x&&b>y);
        return {filled:Boolean(name),card:bounds(seat),heading:bounds(heading),title,status:bounds(status),icons};
      });
    })()''')
    roster = evaluate('''(()=>{
      const bounds=node=>{const r=node.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom].map(v=>Math.round(v*64))};
      return {
        standard:document.querySelectorAll(".game-dota .seats-grid").length,
        groups:Array.from(document.querySelectorAll("[data-dota-faction]"),group=>({
          members:group.querySelectorAll(".waiting-seat").length,
          box:bounds(group),
          occupied:Array.from(group.querySelectorAll(".waiting-seat"),bounds),
          vacant:Array.from(group.querySelectorAll("[data-dota-vacancy]"),bounds),
        })),
        missing:document.querySelector(".waiting-seats [role=status]")?.textContent,
        locked:document.querySelector(".waiting-actions .gold")?.disabled
      };
    })()''')
    assert roster['standard'] == 0 and len(roster['groups']) == 2, roster
    if len(layout) == 1:
        assert roster['locked'] and roster['missing'], roster
    assert sum(group['members'] + len(group['vacant']) for group in roster['groups']) == 10
    assert all(group['members'] + len(group['vacant']) == 5 for group in roster['groups'])
    for group in roster['groups']:
        left, top, right, bottom = group['box']
        parts = group['occupied'] + group['vacant']
        for index, (x, y, end, base) in enumerate(parts):
            assert left <= x < end <= right and top <= y < base <= bottom, group
            assert end - x >= 44 * 64 and base - y >= 44 * 64, group
            for other in parts[:index]:
                assert x >= other[2] or y >= other[3] or end <= other[0] or base <= other[1], group
    assert len(layout) == sum(group['members'] for group in roster['groups'])
    for index, seat in enumerate(layout):
        left, top, right, bottom = seat['card']
        assert seat['title'], seat
        if not seat['filled']:
            assert len(seat['title']) == 1, seat
        for x, y, end, base in seat['title']:
            assert seat['heading'][1] <= y < base <= seat['heading'][3], seat
        parts = [*seat['title'], seat['status'], *seat['icons']]
        for offset, (x, y, end, base) in enumerate(parts):
            assert left <= x < end <= right and top <= y < base <= bottom, seat
            for other in parts[:offset]:
                assert x >= other[2] or y >= other[3] or end <= other[0] or base <= other[1], seat
        for prior in layout[:index]:
            x, y, end, base = prior['card']
            assert left >= end or top >= base or right <= x or bottom <= y, seat
    return {'cards': layout, 'roster': roster}


def switch_faction(team, mobile=False):
    selector = '[data-join-faction="' + str(team) + '"]:not([disabled])'
    wait('!!document.querySelector(' + json.dumps(selector) + ')')
    browser('scrollintoview', selector + ':first-of-type')
    point = evaluate('(()=>{const b=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(b.x+b.width/2),Math.round(b.y+b.height/2)]})()')
    if mobile:
        subprocess.run(['node', str(root / 'games/dota/tests/touch_input.mjs'), endpoint, evaluate('location.href'), *map(str, point)], env=env, cwd=runtime, check=True, timeout=20)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'left')
        browser('mouse', 'up', 'left')
    room('room.options.factions?.[room.you]===' + str(team))
    visible()
    wait('!!document.querySelector(\'[data-dota-faction="' + str(team) + '"] [aria-current="true"]\')')
    report.setdefault('switches', []).append({'team': team, 'touch': mobile, 'layout': seat_layout()})


def faction_lifecycle():
    peer = build_opener(HTTPCookieProcessor(CookieJar()))
    def request(path, fields=None):
        raw = json.dumps(fields).encode() if fields is not None else None
        req = Request(args.url.rstrip('/') + '/api/' + path, data=raw, headers={'Content-Type': 'application/json'})
        with peer.open(req, timeout=15) as response:
            return json.load(response)
    def command(kind, version=None, **extra):
        if version is None:
            version = request('state')['room']['version']
        return request('rooms/' + room_id, {'type': kind, 'nonce': uuid4().hex, 'version': version, **extra})
    browser('set', 'viewport', 1440, 960)
    host_room = evaluate('fetch("/api/state").then(r=>r.json()).then(s=>({id:s.room.id,version:s.room.version}))')
    room_id = host_room['id']
    request('register', {'name': '选边玩家' + uuid4().hex[:5], 'password': uuid4().hex, 'invite': 'dota-platform-acceptance'})
    command('join', host_room['version'])
    command('ready')
    room('room.seats.length===2&&room.seats[1].ready')
    wait('document.querySelectorAll("[data-waiting-seat]").length===2')
    browser('find', 'role', 'button', 'click', '--name', '我准备好了')
    room('room.seats.every(seat=>seat.ready)')
    stale = request('state')['room']['version']
    switch_faction(1)
    room('room.options.factions.join()==="1,1"&&room.seats.every(seat=>seat.ready)')
    wait('document.querySelector(".waiting-actions .gold").disabled&&!!document.querySelector(".waiting-seats [role=status]")')
    snap('blocked-same-faction')
    try:
        command('prepare', stale, action={'type': 'faction', 'team': 0})
        raise AssertionError('Accepted stale preparation')
    except HTTPError as error:
        assert error.code == 409
        report['staleStatus'] = error.code
    command('prepare', action={'type': 'faction', 'team': 0})
    room('room.options.factions.join()==="1,0"&&room.seats.every(seat=>seat.ready)')
    wait('document.querySelector(".waiting-actions .gold").disabled===false')
    browser('reload')
    browser('wait', '.waiting-seats')
    visible()
    room('room.options.factions.join()==="1,0"&&room.seats.every(seat=>seat.ready)')
    snap('waiting-reconnected')
    command('leave')
    room('room.seats.length===1&&room.options.factions[0]===1')
    browser('click', '[data-add-bot]')
    room('room.seats.length===2&&room.seats[1].bot&&room.options.factions.join()==="1,0"')
    wait('!!document.querySelector("[data-dota-faction=\\"0\\"] .bot-remove")')
    switch_faction(0)
    room('room.seats.every(seat=>seat.ready)&&room.options.factions.join()==="0,1"&&room.options.selection==="ar"&&room.options.easy')
    wait('!!document.querySelector("[data-dota-faction=\\"1\\"] .bot-remove")')
    snap('bot-switched')
    report['readyPreserved'] = True


def configure(name, width, height, mode, easy):
    browser('set', 'viewport', width, height)
    visible()
    browser('select', select, mode)
    room('room.options.selection===' + json.dumps(mode))
    visible()
    browser('scrollintoview', checkbox)
    pose = evaluate('(()=>{const select=document.querySelector(' + json.dumps(select) + '),checkbox=document.querySelector(' + json.dumps(checkbox) + '),label=checkbox.closest("label");const rect=element=>{const frame=element.getBoundingClientRect();return [frame.x,frame.y,frame.width,frame.height].map(Math.round)};return {width:innerWidth,height:innerHeight,scroll:document.documentElement.scrollWidth,choices:Array.from(select.options,row=>[row.value,row.textContent]),selected:select.value,label:label.textContent.trim(),select:rect(select),checkbox:rect(label),checked:checkbox.checked}})()')
    assert pose['width'] == width and pose['height'] == height and pose['scroll'] <= width, pose
    assert pose['selected'] == mode and pose['checked'] != easy
    assert pose['choices'] == [['ap', '全阵营选择'], ['ar', '全随机'], ['normal', '阵营选择'], ['sd', '三选一']]
    assert '简单模式' in pose['label'] and 'EM' in pose['label']
    for key in ('select', 'checkbox'):
        x, y, w, h = pose[key]
        assert x >= 0 and x + w <= width + 1 and h >= 44, pose
    x, y, w, h = pose['checkbox']
    if name == 'pc' or name.startswith('rematch-'):
        browser('click', checkbox)
    else:
        subprocess.run(['node', str(root / 'games/dota/tests/touch_input.mjs'), endpoint, evaluate('location.href'), str(x + w // 2), str(y + h // 2)], env=env, cwd=runtime, check=True, timeout=15)
    room('room.options.selection===' + json.dumps(mode) + '&&room.options.easy===' + json.dumps(easy))
    visible()
    assert evaluate('document.querySelector(' + json.dumps(checkbox) + ').checked') == easy
    report['devices'].append({'device': name, 'before': pose, 'selection': mode, 'easy': easy, 'seatsFixed64': seat_layout()})
    snap('waiting-' + name)


def game(expression):
    return evaluate('(()=>{const f=document.querySelector(' + json.dumps(frame) + '),w=f.contentWindow;return (' + expression + ')})()')


def click_game(point):
    coord = game('(()=>{const b=f.getBoundingClientRect();return [Math.round(b.x+' + str(point[0]) + '),Math.round(b.y+' + str(point[1]) + ')]})()')
    browser('mouse', 'move', *coord)
    browser('mouse', 'down', 'left')
    browser('mouse', 'up', 'left')


def ready():
    wait('!!document.querySelector(' + json.dumps(frame) + ')', 30000)
    wait('(()=>{const w=document.querySelector(' + json.dumps(frame) + ')?.contentWindow;return !!w?.dota?.inspect()?.match&&w.document.querySelector("main")?.dataset.dotaReady==="true"})()', 120000)
    room('room.status==="playing"&&!room.loading')
    wait('!document.querySelector(\'[data-game-loading="dota"]\')')
    browser('scrollintoview', frame)


def play_state(mode, easy, pick=False):
    ready()
    expected = {'selection': mode, 'easy': easy}
    current = game('w.dota.inspect().match')
    assert current['options'] == expected
    assert not evaluate('!!document.querySelector(".room-settings")')
    assert not game('!!w.document.querySelector(\'.dota-pregame,[data-command="duel"],[aria-label="选人模式"],[name="selection"],[name="easy"]\')')
    offered = []
    if pick and mode != 'ar':
        assert current['phase'] == 'picking'
        if mode != 'sd':
            click_game(game('w.dota.inspect().taverns.find(t=>t.type==="n01B").screen'))
        wait('!!document.querySelector(' + json.dumps(frame) + ').contentDocument.querySelector(\'[data-command^="pick-"]:not([disabled])\')', 26000)
        offered = game('Array.from(w.document.querySelectorAll(\'[data-command^="pick-"]:not([disabled])\'),e=>e.dataset.command)')
        if mode == 'sd':
            assert len(offered) == 3
        chosen = offered[0] if mode == 'sd' else 'pick-sven'
        assert chosen in offered
        snap('choose-' + mode)
        selector = '[data-command="' + chosen + '"]'
        click_game(game('(()=>{const b=w.document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(b.x+b.width/2),Math.round(b.y+b.height/2)]})()'))
    wait('document.querySelector(' + json.dumps(frame) + ').contentWindow.dota.inspect().match.phase==="playing"', 30000)
    room('room.game?.data?.phase==="playing"')
    data = evaluate('(async()=>{const {room}=await (await fetch("/api/state")).json(),response=await (await fetch("/api/rooms/"+room.id+"/sync")).json(),state=response.data.state;return {options:state.options,phase:state.phase,teams:state.playerTeams,heroes:state.units.filter(u=>u.kind==="hero").map(u=>u.key),frame:state.frame,epoch:response.data.epoch}})()')
    assert data['options'] == expected and data['teams'] == [0, 1]
    assert data['phase'] == 'playing' and len(set(data['heroes'])) == 2, data
    assert not evaluate('!!document.querySelector("[data-join-faction]")')
    assert evaluate('Array.from(document.querySelectorAll("[data-player-group]"),group=>Array.from(group.querySelectorAll("[data-player-seat]"),row=>Number(row.dataset.playerSeat)))') == [[0], [1]]
    assert game('w.dota.inspect().match.options') == expected
    assert not game('w.dota.inspect().errors')
    data['offered'] = offered
    data['client'] = game('w.dota.inspect().match.hero.key')
    assert data['client'] in data['heroes']
    if offered:
        assert 'pick-' + data['client'] == chosen
    return data


def begin(mode, easy):
    browser('set', 'viewport', 1440, 960)
    if evaluate('!!document.querySelector("[data-add-bot]")') and evaluate('fetch("/api/state").then(r=>r.json()).then(s=>s.room.seats.length===1)'):
        browser('click', '[data-add-bot]')
    room('room.seats.length===2')
    if mode == 'ar':
        for width, height in [(320, 690), (420, 740), (421, 740), (701, 390), (768, 1024), (844, 390), (1024, 768), (1440, 960)]:
            browser('set', 'viewport', width, height)
            wait('innerWidth===' + str(width) + '&&innerHeight===' + str(height))
            browser('scrollintoview', '.waiting-seat .bot-remove')
            seats = seat_layout()
            assert sum(row['filled'] for row in seats['cards']) == 2
            report.setdefault('botLayouts', []).append({'width': width, 'height': height, 'seatsFixed64': seats})
            if width in (320, 844):
                snap('seats-with-bot-' + str(width))
    if evaluate('fetch("/api/state").then(r=>r.json()).then(s=>!s.room.seats[0].ready)'):
        wait('[...document.querySelectorAll(".waiting-actions button")].some(b=>b.textContent.includes("我准备好了")&&!b.disabled)')
        browser('find', 'role', 'button', 'click', '--name', '我准备好了')
    wait('[...document.querySelectorAll(".waiting-actions button")].some(b=>b.textContent.includes("开始游戏")&&!b.disabled)')
    browser('find', 'role', 'button', 'click', '--name', '开始游戏')
    receipt = play_state(mode, easy, True)
    report.setdefault('matches', {})[mode] = receipt
    snap('playing-' + mode)
    print(json.dumps({'selection': mode, 'easy': easy, 'hero': receipt['client']}), flush=True)


def back_to_room():
    browser('find', 'role', 'button', 'click', '--name', '结束牌桌')
    browser('find', 'role', 'button', 'click', '--name', '确认结束')
    browser('wait', '.closed-panel')
    browser('find', 'role', 'button', 'click', '--name', '返回房间')
    browser('wait', '.waiting-seats')
    visible()


def full_room():
    back_to_room()
    for count in range(3, 11):
        wait('document.querySelector("[data-add-bot]")?.disabled===false')
        browser('click', '[data-add-bot]')
        room('room.seats.length===' + str(count))
    wait('document.querySelectorAll("[data-waiting-seat]").length===10')
    assert evaluate('document.querySelector("[data-add-bot]").disabled')
    switch_faction(1)
    room('room.options.factions[0]===1&&room.options.factions.filter(value=>value===0).length===5')
    assert not evaluate('!!document.querySelector("[data-dota-vacancy]")')
    snap('full-room')
    browser('set', 'viewport', 320, 690)
    switch_faction(0, True)
    room('room.options.factions[0]===0&&room.options.factions.filter(value=>value===1).length===5')
    report['fullRoom'] = seat_layout()
    snap('full-room-phone')


try:
    session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dotaoptions'], env=env, cwd=runtime, text=True).strip()
    browser('set', 'viewport', 1440, 960)
    opened = True
    browser('open', args.url)
    endpoint = browser('get', 'cdp-url')
    browser('wait', 'input[name=name]')
    browser('fill', 'input[name=name]', os.environ.get('DOTA_TEST_ADMIN', 'DotA验收管理员'))
    browser('fill', 'input[name=password]', os.environ.get('DOTA_TEST_PASSWORD', 'dota-browser-test-password'))
    browser('find', 'role', 'button', 'click', '--name', '进入游戏大厅')
    browser('wait', '.lobby')
    browser('find', 'role', 'button', 'click', '--name', '创建房间')
    browser('fill', '[aria-label="搜索可选游戏"]', 'DotA')
    browser('wait', '.choose-games button')
    browser('click', '.choose-games button')
    browser('wait', '.waiting-seats')
    visible()
    room('room.options.selection==="ap"&&room.options.easy===false')
    configure('pc', 1440, 960, 'normal', True)
    switch_faction(1)
    switch_faction(0)
    configure('phone-landscape', 844, 390, 'sd', False)
    configure('phone-portrait', 320, 690, 'ap', True)
    switch_faction(1, True)
    snap('phone-switched')
    switch_faction(0, True)
    configure('pad-landscape', 1024, 768, 'ar', False)
    configure('pad-portrait', 768, 1024, 'ar', True)
    faction_lifecycle()
    begin('ar', True)
    browser('reload')
    restored = report['restored'] = play_state('ar', True)
    assert restored['epoch'] == report['matches']['ar']['epoch']
    assert restored['heroes'] == report['matches']['ar']['heroes']
    snap('reconnected-ar-em')
    for mode, easy in [('normal', False), ('sd', True), ('ap', False)]:
        back_to_room()
        configure('rematch-' + mode, 1440, 960, mode, easy)
        begin(mode, easy)
    full_room()
    report['passed'] = True
except Exception:
    report['error'] = traceback.format_exc()
    if opened:
        snap('failure')
finally:
    try:
        if opened:
            browser('close')
    finally:
        shutil.rmtree(runtime)
        (out / 'results.json').write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
print(json.dumps({'passed': report['passed'], 'error': report.get('error'), 'devices': len(report['devices'])}))
raise SystemExit(0 if report['passed'] else 1)
