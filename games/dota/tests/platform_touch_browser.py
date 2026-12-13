import json
import os
from pathlib import Path
import shutil
import subprocess
import time

from platform_overlays import overlay_sample, verify_overlays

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


def drag_chat(start, end):
    touch([{'type': 'touchStart', 'points': [{'x': start[0], 'y': start[1], 'id': 1}]},
           {'type': 'touchMove', 'points': [{'x': end[0], 'y': end[1], 'id': 1}]},
           {'type': 'touchEnd', 'points': []}])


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


def layout(fullscreen):
    game_wait('w.dota.inspectLayout().viewport.join(",")===[w.innerWidth,w.innerHeight].join(",")')
    value = game('''(()=>{
      const info=w.dota.inspect(),d=w.document,r=d.querySelector(".dota-world").getBoundingClientRect();
      const rect=selector=>{
        const node=d.querySelector(selector),p=node.getBoundingClientRect();
        return [p.left-r.left,p.top-r.top,p.width,p.height].map(v=>Math.round(v*1200*64/r.height));
      };
      return {layout:info.layout,sequence:info.input.sequence,hero:info.match.hero.key,skills:info.match.hero.skills,
        mini:rect(".dota-minimap"),commands:rect(".dota-commands"),portrait:rect(".dota-portrait-focus"),
        inventory:rect(".dota-inventory"),details:rect(".dota-unit-details")};
    })()''')
    view = value['layout']
    width, height = view['viewport']
    wide = fullscreen and width * 3 > height * 4
    logical = 2 * ((600 * width + height - 1) // height) if wide else 1600
    assert view['logical'] == [logical, 1200] and view['cameraAspectMillionths'] == (logical * 1000000 + 600) // 1200, value
    assert view['portraitAspectMillionths'] == 1051402, value
    x, y, w, h = [round(v * 256) for v in view['display']]
    assert abs(w * 1200 - h * logical) <= 4 * logical, value
    assert abs(2 * x + w - width * 256) <= 4 and abs(2 * y + h - height * 256) <= 4, value
    if wide:
        assert -h <= x * 1200 <= 0 and x + w >= width * 256 - 1 and abs(h - height * 256) <= 2, value
    else:
        size = min(width * 256 // 4, height * 256 // 3)
        assert abs(w - 4 * size) <= 2 and abs(h - 3 * size) <= 2, value
    bw, bh = view['backing']
    assert 0 < bw * bh <= 1920000 and abs(bw * 1200 - bh * logical) <= 1200 + logical, value
    for name, expected in [('mini', [18, 914, 267, 267]), ('portrait', [415, 967.55, 180, 171.2]),
                           ('commands', [logical - 366, 933, 341, 254]), ('inventory', [logical - 567.5, 976.25, 142.5, 215]),
                           ('details', [618.75 + (logical - 1600) // 2, 971.875, 376.25, 228.125])]:
        assert all(abs(actual - round(want * 64)) <= 2 for actual, want in zip(value[name], expected)), (name, value)
    return value


def same_hero(a, b):
    assert a['hero'] == b['hero'] == 'sniper' and a['skills'] == b['skills'], (a, b)
    for key in ['bodyInstance', 'bodySkeleton', 'portraitInstance', 'portraitSkeleton']:
        assert a['layout'][key] and a['layout'][key] == b['layout'][key], (key, a, b)


def charge_schedule(state, end, release=None):
    count, due = state['charges'], state['chargeAt']
    learned = state['learnedAt']
    assert 0 < learned <= state['frame'] and (due == 0 or (due - learned) % 20 == 0)
    assert 0 <= count <= 3 and (count == 3 and due == 0 or count < 3 and due > state['frame']), state
    assert end >= state['frame']
    if release is not None:
        assert state['frame'] < release <= end, (state, release, end)
    restored = []
    for at in ([release, end] if release is not None else [end]):
        while due and due <= at:
            restored.append(due)
            count += 1
            due = due + 800 if count < 3 else 0
        if release is not None:
            assert count > 0
            count -= 1
            due = due or learned + ((release - learned) // 20 + 40) * 20
            release = None
    return {'charges': count, 'chargeAt': due, 'remainingFrames': due - end if due else 0, 'restoredAt': restored}


def confirm_shrapnel(wallet, prior):
    api_wait(wallet + '.then(h=>h.sequence===' + str(prior['sequence'] + 1) + '&&h.cooldown>' + str(prior['frame']) +
             '&&h.zones.includes(h.cooldown+16)&&!!(window.dotaConfirmedCast=h))')
    confirmed = ev('window.dotaConfirmedCast')
    release = confirmed['cooldown']
    assert confirmed['actor'] == prior['actor'] and confirmed['id'] == prior['id'] and confirmed['hero'] == 'sniper'
    assert release > prior['cooldown'] and confirmed['sequence'] == prior['sequence'] + 1, confirmed
    expected = charge_schedule(prior, confirmed['frame'], release)
    assert confirmed['charges'] == expected['charges'] and confirmed['chargeAt'] == expected['chargeAt'], (prior, confirmed, expected)
    areas = [row for row in confirmed['areas'] if row['first'] == release + 16]
    assert len(areas) == 1, confirmed
    game_wait('!!w.dotaTouchCasts[' + str(release) + ']')
    cast = game('(()=>{w.cancelAnimationFrame(w.dotaCastObserver);return w.dotaTouchCasts[' + str(release) + ']})()')
    assert cast['x'] * 256 == areas[0]['x'] and cast['y'] * 256 == areas[0]['y'], (cast, areas)
    return cast, confirmed, expected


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
    game('''(()=>{
      w.dotaLearnPackets=[];
      w.addEventListener("message",event=>{
        const op=event.data?.value?.operations;
        if(event.source===window&&event.data?.type==="view"&&op)w.dotaLearnPackets.push(op);
      });
      return true;
    })()''')
    ui('[data-command="learn-0"]')
    game_wait('w.dota.inspect().match.hero.skills[0]===1&&w.dota.inspect().network.pending===0&&w.dotaLearnPackets.length>0')
    encoded = game('w.dotaLearnPackets')
    decoder = '''import {decodeOperations} from "./games/dota/shared/movement.mjs";
const batches=JSON.parse(process.argv[1]);
const rows=batches.flatMap(s=>decodeOperations(Buffer.from(s,"base64"))).filter(op=>op.actor===0&&op.type==="learn"&&op.arg===0);
console.log(JSON.stringify(rows));'''
    entries = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', decoder, json.dumps(encoded)], cwd=root, env=env))
    assert len(entries) == 1, entries
    learned_at = entries[0]['frame']
    report['learned'] = entries[0]
    room = ev('fetch("/api/state").then(r=>r.json()).then(s=>s.room.id)')
    wallet = 'fetch(' + json.dumps('/api/rooms/' + room + '/sync') + ').then(r=>r.json()).then(({data:d})=>{const h=d.state.units.find(u=>u.id===d.actor+1),areas=d.state.zones.filter(z=>z.source===h.id).map(({x,y,first})=>({x,y,first}));return {epoch:d.epoch,frame:d.state.frame,actor:d.actor,id:h.id,hero:h.key,learnedAt:h.skillState.shrapnelLearnedAt,charges:h.charges,chargeAt:h.chargeAt??0,sequence:d.state.sequences[d.actor],cooldown:h.cooldowns[0],zones:areas.map(z=>z.first),areas}})'
    last_cast = None
    for name, width, height in [('tablet', 1024, 768), ('phone-landscape', 844, 390), ('phone-portrait', 390, 844)]:
        browser('set', 'viewport', width, height)
        if name != 'tablet':
            browser('reload')
            ready()
        ui('.dota-hero-icon')
        ordinary = layout(False)
        browser('screenshot', out / (name + '-window.png'))
        room_tap('[data-fullscreen-enter]')
        wait('!!document.querySelector("[data-room-fullscreen] [data-fullscreen-toggle]:not([disabled])")')
        game_wait('w.innerWidth===innerWidth&&w.innerHeight===innerHeight&&w.dota.inspectLayout().viewport.join(",")===[innerWidth,innerHeight].join(",")')
        mode = ev('document.querySelector("[data-room-fullscreen]").dataset.roomFullscreen')
        assert mode in ['native', 'page']
        expanded = layout(True)
        same_hero(ordinary, expanded)
        expanded['overlays'] = verify_overlays(ev, wait, drag_chat, lambda selector: room_tap('[data-room-fullscreen] ' + selector), ui)
        if name == 'phone-portrait':
            browser('set', 'viewport', 320, 568)
            game_wait('w.dota.inspectLayout().viewport.join(",")==="320,568"')
            expanded['narrow'] = overlay_sample(ev)
            browser('screenshot', out / 'phone-narrow.png')
            browser('set', 'viewport', width, height)
            game_wait('w.dota.inspectLayout().viewport.join(",")==="390,844"')
            expanded['rotated'] = overlay_sample(ev)
        assert ordinary['sequence'] == expanded['sequence']
        game('''(()=>{
          w.dotaTouchLog=[];
          for(const type of ["pointerdown","pointerup","pointercancel"])w.addEventListener(type,e=>{
            w.dotaTouchLog.push({type,id:e.pointerId,trusted:e.isTrusted,device:e.pointerType,
              point:[Math.round(e.clientX),Math.round(e.clientY)],battlefield:e.target===w.document.querySelector(".dota-world")});
          },true);
          return true;
        })()''')
        ui('.dota-hero-icon')
        bounds = ev('(()=>{const f=document.querySelector(\'iframe[title="DotA 战场"]\'),r=f.getBoundingClientRect(),b=f.contentDocument.querySelector(".dota-commands").getBoundingClientRect();return {frame:[r.x,r.y,r.width,r.height],commands:[r.x+b.x,r.y+b.y,b.width,b.height],viewport:[innerWidth,innerHeight]}})()')
        report['currentDevice'] = {'device': name, 'bounds': bounds, 'ordinary': ordinary, 'expanded': expanded, 'mode': mode}
        assert [round(n) for n in bounds['frame']] == [0, 0, width, height], bounds
        assert round(bounds['commands'][1]) >= 0 and round(bounds['commands'][1] + bounds['commands'][3]) <= height, bounds
        before = game('w.dota.inspect().network.position')
        destination = game('(()=>{const h=w.dota.inspect().hero;return w.dota.inspectTerrain(h.x+160,h.y+120).screen})()')
        ui('[data-command="move"]')
        tap(destination)
        game_wait('Math.round(Math.hypot(w.dota.inspect().network.position[0]-(' + str(before[0]) + '),w.dota.inspect().network.position[1]-(' + str(before[1]) + ')))>30')
        ui('[data-command="stop"]')
        game_wait('w.dota.inspect().network.pending===0')
        frame = game('w.dota.inspect().match.frame')
        prior = ev(wallet)
        assert prior['charges'] > 0 and prior['hero'] == 'sniper' and prior['learnedAt'] == learned_at, prior
        if last_cast:
            assert prior['epoch'] == last_cast['epoch'] and prior['cooldown'] == last_cast['cooldown']
            balance = charge_schedule(last_cast, prior['frame'])
            assert prior['charges'] == balance['charges'] and prior['chargeAt'] == balance['chargeAt'], (prior, balance)
        else:
            assert prior['charges'] == 3 and prior['chargeAt'] == 0
        game('''(()=>{
          const hero=''' + str(prior['id']) + ''',start=''' + str(prior['frame']) + ''';
          w.dotaTouchCasts={};
          const observe=()=>{
            for(const e of w.dota.inspect().match.events){
              if(e.kind==="cast"&&e.source===hero&&e.skill===0&&e.frame>start)w.dotaTouchCasts[e.frame]=e;
            }
            w.dotaCastObserver=w.requestAnimationFrame(observe);
          };
          observe();
          return true;
        })()''')
        ui('[data-command="cast-0"]')
        game_wait('w.dota.inspect().targeting.intent==="groundCast"')
        left, top, area_width, area_height = expanded['layout']['display']
        target = [round(left + area_width * 63 / 100), round(top + area_height * 35 / 100)]
        tap(target)
        game_wait('w.dota.inspect().network.pending===0')
        cast, confirmed, schedule = confirm_shrapnel(wallet, prior)
        assert cast['source'] == prior['id'] and cast['skill'] == 0 and cast['frame'] > frame
        assert confirmed['epoch'] == prior['epoch']
        last_cast = confirmed
        camera = game('w.dota.inspect().camera')
        x, y = round(left + area_width * 44 / 100), round(top + area_height * 32 / 100)
        drag_x = (width * 3 - height * 4) // 12 if width * 3 > height * 4 else x
        touch([{'type': 'touchStart', 'points': [{'x': drag_x, 'y': y, 'id': 1}]}, {'type': 'touchMove', 'points': [{'x': drag_x - 45, 'y': y + 25, 'id': 1}]}, {'type': 'touchEnd', 'points': []}])
        dragged = game('w.dota.inspect().camera')
        assert dragged['target'] != camera['target']
        touch([{'type': 'touchStart', 'points': [{'x': x - 40, 'y': y, 'id': 1}, {'x': x + 40, 'y': y, 'id': 2}]}, {'type': 'touchMove', 'points': [{'x': x - 70, 'y': y, 'id': 1}, {'x': x + 70, 'y': y, 'id': 2}]}, {'type': 'touchEnd', 'points': []}])
        zoomed = game('w.dota.inspect().camera')
        assert round(zoomed['distance']) != round(dragged['distance'])
        touch([{'type': 'touchStart', 'points': [{'x': x, 'y': y, 'id': 1}]}, {'type': 'touchMove', 'points': [{'x': x + 20, 'y': y + 10, 'id': 1}]}, {'type': 'touchCancel', 'points': []}])
        canceled = game('w.dota.inspect().camera')
        cancel_frame = game('w.dota.inspect().match.frame')
        game_wait('w.dota.inspect().match.frame>' + str(cancel_frame + 5) + '&&w.dota.inspect().input.pointers===0')
        assert game('w.dota.inspect().camera')['target'] == canceled['target']
        snapshot = game('w.dota.inspect()')
        assert snapshot['match']['hero']['skills'][0] == 1
        assert not snapshot['errors'], snapshot['errors']
        assert snapshot['network']['maxPayloadBytes'] <= 20 and snapshot['lateAssetRequests'] == 0
        assert ev(wallet)['sequence'] == confirmed['sequence']
        pointers = game('w.dotaTouchLog')
        assert pointers and all(p['trusted'] and p['device'] == 'touch' for p in pointers)
        assert any(p['battlefield'] and p['type'] == 'pointerdown' and p['point'] == [drag_x, y] for p in pointers), pointers
        assert any(p['battlefield'] and p['type'] == 'pointercancel' for p in pointers), pointers
        browser('screenshot', out / (name + '.png'))
        room_tap('[data-room-fullscreen] [data-fullscreen-toggle]')
        wait('!document.querySelector("[data-room-fullscreen]")&&!document.fullscreenElement')
        game_wait('w.dota.inspectLayout().viewport.join(",")==="' + ','.join(map(str, ordinary['layout']['viewport'])) + '"')
        restored = layout(False)
        same_hero(expanded, restored)
        assert restored['sequence'] == confirmed['sequence']
        browser('screenshot', out / (name + '-exit.png'))
        report['devices'].append({**report['currentDevice'], 'exit': restored, 'viewport': [width, height],
                                  'pointers': pointers, 'target': target, 'frame': snapshot['match']['frame'],
                                  'position': snapshot['network']['position'], 'cast': cast, 'chargeSchedule': schedule,
                                  'beforeCast': prior, 'afterCast': confirmed, 'network': snapshot['network'],
                                  'camera': {'dragged': dragged, 'zoomed': zoomed, 'canceled': canceled}})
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
