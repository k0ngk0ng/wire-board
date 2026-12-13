import json
import os
from pathlib import Path
import shutil
import subprocess
import time

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/platform/touch'
host_out = root / '.local/dota/validation/platform/browser'
cache = root / '.local/dota/cache'
for path in [out / 'profile', out / 'tmp', out / 'config', host_out, root / '.local/dota/tmp', *[cache / name for name in ['go-build', 'go-mod', 'go-path', 'go-tmp']]]:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1', GOTOOLCHAIN='local', GOCACHE=str(cache / 'go-build'), GOMODCACHE=str(cache / 'go-mod'), GOPATH=str(cache / 'go-path'), GOTMPDIR=str(cache / 'go-tmp'), GOTELEMETRY='off', DOTA_PLATFORM_BROWSER='1')
proxy = root / '.local/go-mod/cache/download'
if proxy.is_dir():
    env['GOPROXY'] = proxy.as_uri() + ',' + os.environ.get('GOPROXY', 'https://proxy.golang.org')
session = 'dota-platform-touch'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), '--ignore-https-errors', *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def wait(source, timeout=30000):
    browser('wait', '--fn', source, '--timeout', timeout)


def api_wait(source):
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if ev(source) is True:
            return
        time.sleep(0.05)
    raise TimeoutError(source)


def game(source):
    return ev('(()=>{const w=document.querySelector(\'iframe[title="DotA 战场"]\').contentWindow;return (' + source + ')})()')


def game_wait(source, timeout=30000):
    wait('(()=>{const w=document.querySelector(\'iframe[title="DotA 战场"]\')?.contentWindow;return !!w?.dota&&(' + source + ')})()', timeout)


def touch(events):
    offset = ev('(()=>{const r=document.querySelector(\'iframe[title="DotA 战场"]\').getBoundingClientRect();return [r.x,r.y]})()')
    translated = [{'type': event['type'], 'points': [dict(point, x=round(point['x'] + offset[0]), y=round(point['y'] + offset[1])) for point in event['points']]} for event in events]
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), ev('location.href'), 'gesture', json.dumps(translated)], cwd=root, env=env, check=True)


def tap(point):
    touch([{'type': 'touchStart', 'points': [{'x': point[0], 'y': point[1], 'id': 1}]}, {'type': 'touchEnd', 'points': []}])


def ui(selector):
    query = json.dumps(selector)
    game_wait('!!w.document.querySelector(' + query + ')&&!w.document.querySelector(' + query + ').disabled')
    tap(game('(()=>{const r=w.document.querySelector(' + query + ').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()'))


def room_tap(selector):
    query = json.dumps(selector)
    browser('scrollintoview', selector)
    wait('(()=>{const b=document.querySelector(' + query + '),r=b.getBoundingClientRect();return !b.disabled&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()')
    point = ev('(()=>{const r=document.querySelector(' + query + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), ev('location.href'), *map(str, point)], cwd=root, env=env, check=True)


def ready():
    game_wait('w.document.querySelector("main").dataset.dotaReady==="true"', 60000)
    api_wait('fetch("/api/state").then(r=>r.json()).then(s=>!s.room.loading)')
    wait('!document.querySelector(\'[data-game-loading="dota"]\')')
    browser('scrollintoview', 'iframe[title="DotA 战场"]')


report = {'passed': False, 'scope': 'Real CDP touch through authenticated platform; current Sniper gameplay; no complete-112 release claim', 'devices': []}
server_file = host_out / 'server.json'
server_file.unlink(missing_ok=True)
log = (out / 'host.log').open('w')
host = subprocess.Popen(['go', 'test', './games/dota/tests', '-run', '^TestPlatformBrowserHost$', '-count=1', '-v'], cwd=root, env=env, stdout=log, stderr=subprocess.STDOUT)
try:
    deadline = time.monotonic() + 40
    while not server_file.exists():
        if host.poll() is not None or time.monotonic() > deadline:
            raise RuntimeError((out / 'host.log').read_text())
        time.sleep(0.1)
    configuration = json.loads(server_file.read_text())
    browser('set', 'viewport', 1024, 768)
    browser('open', configuration['url'])
    browser('wait', 'input[name=name]')
    browser('fill', 'input[name=name]', 'DotA验收管理员')
    browser('fill', 'input[name=password]', 'dota-browser-test-password')
    browser('find', 'role', 'button', 'click', '--name', '进入游戏大厅')
    browser('wait', '.lobby')
    browser('find', 'role', 'button', 'click', '--name', '创建房间')
    browser('fill', '[aria-label="搜索可选游戏"]', 'DotA')
    browser('wait', '.choose-games button')
    browser('click', '.choose-games button')
    browser('wait', '.waiting-seats,[data-create-step=setup] input[name=name]')
    if ev('!!document.querySelector("[data-create-step=setup] input[name=name]")'):
        browser('fill', '[data-create-step=setup] input[name=name]', 'DotA 触屏验收')
        browser('click', '[data-create-step=setup] button[type=submit]')
    browser('wait', '.waiting-seats')
    wait('document.querySelector(".waiting-cover img")?.naturalWidth===480')
    report['waitingCover'] = ev('document.querySelector(".waiting-cover img").currentSrc')
    before = ev('Math.round(scrollY)')
    gesture = [{'type': 'touchStart', 'points': [{'x': 180, 'y': 600, 'id': 1}]}]
    gesture.extend({'type': 'touchMove', 'points': [{'x': 180, 'y': y, 'id': 1}]} for y in [550, 500, 450, 400, 350, 300])
    gesture.append({'type': 'touchEnd', 'points': []})
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), ev('location.href'), 'gesture', json.dumps(gesture)], cwd=root, env=env, check=True)
    wait('Math.round(scrollY)>' + str(before) + '&&Math.round(document.querySelector("[data-add-bot]").getBoundingClientRect().bottom)<=innerHeight')
    report['waitingScroll'] = ev('Math.round(scrollY)') - before
    browser('screenshot', out / 'tablet-waiting.png')
    room_tap('[data-add-bot]')
    api_wait('fetch("/api/state").then(r=>r.json()).then(s=>s.room.seats.length===2)')
    wait('[...document.querySelectorAll(".waiting-actions button")].some(b=>b.textContent.includes("我准备好了")&&!b.disabled)')
    room_tap('.waiting-actions button.primary:not(.gold)')
    wait('[...document.querySelectorAll(".waiting-actions button")].some(b=>b.textContent.includes("开始游戏")&&!b.disabled)')
    room_tap('.waiting-actions button.gold')
    ready()
    tap(game('w.dota.inspect().taverns.find(t=>t.type==="n01N").screen'))
    ui('[data-command="pick-sniper"]')
    game_wait('w.dota.inspect().match.phase==="playing"')
    ui('[data-command="skills"]')
    ui('[data-command="learn-0"]')
    game_wait('w.dota.inspect().match.hero.skills[0]===1')
    room = ev('fetch("/api/state").then(r=>r.json()).then(s=>s.room.id)')
    wallet = 'fetch(' + json.dumps('/api/rooms/' + room + '/sync') + ').then(r=>r.json()).then(({data:d})=>{const h=d.state.units.find(u=>u.id===d.actor+1);return {frame:d.state.frame,actor:d.actor,id:h.id,hero:h.key,charges:h.charges,sequence:d.state.sequences[d.actor],cooldown:h.cooldowns[0],zones:d.state.zones.filter(z=>z.source===h.id).map(z=>z.first)}})'
    for name, width, height in [('tablet', 1024, 768), ('phone-landscape', 844, 390), ('phone-portrait', 390, 844)]:
        browser('set', 'viewport', width, height)
        if name != 'tablet':
            browser('reload')
            ready()
        ui('.dota-hero-icon')
        bounds = ev('(()=>{const f=document.querySelector(\'iframe[title="DotA 战场"]\'),r=f.getBoundingClientRect(),b=f.contentDocument.querySelector(".dota-commands").getBoundingClientRect();return {frame:[r.x,r.y,r.width,r.height],commands:[r.x+b.x,r.y+b.y,b.width,b.height],viewport:[innerWidth,innerHeight]}})()')
        report['currentDevice'] = {'device': name, 'bounds': bounds}
        assert round(bounds['frame'][1]) >= 0 and round(bounds['frame'][1] + bounds['frame'][3]) <= height, bounds
        assert bounds['commands'][1] >= 0 and round(bounds['commands'][1] + bounds['commands'][3]) <= height, bounds
        before = game('w.dota.inspect().network.position')
        destination = game('(()=>{const h=w.dota.inspect().hero;return w.dota.inspectTerrain(h.x+160,h.y+120).screen})()')
        ui('[data-command="move"]')
        tap(destination)
        game_wait('Math.round(Math.hypot(w.dota.inspect().network.position[0]-(' + str(before[0]) + '),w.dota.inspect().network.position[1]-(' + str(before[1]) + ')))>30')
        ui('[data-command="stop"]')
        game_wait('w.dota.inspect().network.pending===0')
        frame = game('w.dota.inspect().match.frame')
        prior = ev(wallet)
        assert prior['charges'] > 0 and prior['hero'] == 'sniper'
        game('w.dotaTouchCast=null')
        ui('[data-command="cast-0"]')
        game_wait('w.dota.inspect().targeting.intent==="groundCast"')
        tap(game('[w.innerWidth*.63,w.innerHeight*.35]'))
        game_wait('!!(w.dotaTouchCast=w.dota.inspect().match.events.find(e=>e.kind==="cast"&&e.skill===0&&e.frame>' + str(frame) + '))')
        cast = game('w.dotaTouchCast')
        assert cast['source'] == prior['id'] and cast['skill'] == 0 and cast['frame'] > frame
        game_wait('w.dota.inspect().network.pending===0')
        api_wait(wallet + '.then(h=>h.sequence===' + str(prior['sequence'] + 1) + '&&h.charges===' + str(prior['charges'] - 1) + '&&h.zones.some(z=>z>' + str(prior['frame']) + '))')
        confirmed = ev(wallet)
        assert confirmed['actor'] == prior['actor'] and confirmed['cooldown'] > prior['cooldown']
        camera = game('w.dota.inspect().camera')
        x, y = game('[Math.round(w.innerWidth*.44),Math.round(w.innerHeight*.32)]')
        touch([{'type': 'touchStart', 'points': [{'x': x, 'y': y, 'id': 1}]}, {'type': 'touchMove', 'points': [{'x': x + 45, 'y': y + 25, 'id': 1}]}, {'type': 'touchEnd', 'points': []}])
        dragged = game('w.dota.inspect().camera')
        assert dragged['target'] != camera['target']
        touch([{'type': 'touchStart', 'points': [{'x': x - 40, 'y': y, 'id': 1}, {'x': x + 40, 'y': y, 'id': 2}]}, {'type': 'touchMove', 'points': [{'x': x - 70, 'y': y, 'id': 1}, {'x': x + 70, 'y': y, 'id': 2}]}, {'type': 'touchEnd', 'points': []}])
        zoomed = game('w.dota.inspect().camera')
        assert round(zoomed['distance']) != round(dragged['distance'])
        touch([{'type': 'touchStart', 'points': [{'x': x, 'y': y, 'id': 1}]}, {'type': 'touchMove', 'points': [{'x': x + 20, 'y': y + 10, 'id': 1}]}, {'type': 'touchCancel', 'points': []}])
        canceled = game('w.dota.inspect().camera')
        game_wait('w.dota.inspect().match.frame>' + str(frame + 5))
        assert game('w.dota.inspect().camera')['target'] == canceled['target']
        snapshot = game('w.dota.inspect()')
        assert snapshot['match']['hero']['skills'][0] == 1
        assert not snapshot['errors'], snapshot['errors']
        assert snapshot['network']['maxPayloadBytes'] <= 20 and snapshot['lateAssetRequests'] == 0
        assert ev(wallet)['sequence'] == confirmed['sequence']
        report['devices'].append({'device': name, 'viewport': [width, height], 'bounds': bounds, 'frame': snapshot['match']['frame'], 'position': snapshot['network']['position'], 'cast': cast, 'beforeCast': prior, 'afterCast': confirmed, 'network': snapshot['network'], 'camera': {'dragged': dragged, 'zoomed': zoomed, 'canceled': canceled}})
        browser('screenshot', out / (name + '.png'))
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = game('w.dota.inspect()')
            report['console'] = browser('console')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError):
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    (host_out / 'stop').touch()
    try:
        host.wait(timeout=10)
    except subprocess.TimeoutExpired:
        host.terminate()
        host.wait(timeout=10)
    log.close()
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'devices': [device['device'] for device in report['devices']]}))
