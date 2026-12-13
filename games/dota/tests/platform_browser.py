import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import time

from platform_overlays import verify_overlays

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/platform/browser'
cache = root / '.local/dota/cache'
for path in [out / 'acceptance-profile', out / 'tmp', out / 'config', cache / 'go-build', cache / 'go-mod', cache / 'go-path', cache / 'go-tmp', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1', GOTOOLCHAIN='local', GOCACHE=str(cache / 'go-build'), GOMODCACHE=str(cache / 'go-mod'), GOPATH=str(cache / 'go-path'), GOTMPDIR=str(cache / 'go-tmp'), GOTELEMETRY='off', DOTA_PLATFORM_BROWSER='1')
proxy = root / '.local/go-mod/cache/download'
if proxy.is_dir():
    env['GOPROXY'] = proxy.as_uri() + ',' + os.environ.get('GOPROXY', 'https://proxy.golang.org')
session = 'dota-platform-browser'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'acceptance-profile'), '--ignore-https-errors', *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def wait(source, timeout=30000):
    browser('wait', '--fn', source, '--timeout', timeout)


def api_wait(source, timeout=30000):
    deadline = time.monotonic() + timeout / 1000
    while time.monotonic() < deadline:
        if ev(source) is True:
            return
        time.sleep(0.05)
    raise TimeoutError('Platform API condition timed out: ' + source)


def frame_click(selector):
    query = json.dumps(selector)
    wait('(()=>{const d=document.querySelector(\'iframe[title="DotA 战场"]\')?.contentDocument;const b=d?.querySelector(' + query + ');return !!b&&!b.disabled})()')
    point = ev('(()=>{const f=document.querySelector(\'iframe[title="DotA 战场"]\');const a=f.getBoundingClientRect(),b=f.contentDocument.querySelector(' + query + ').getBoundingClientRect();return [a.x+b.x+b.width/2,a.y+b.y+b.height/2]})()')
    browser('mouse', 'move', *map(round, point))
    browser('mouse', 'down', 'left')
    browser('mouse', 'up', 'left')


def game(source):
    return ev('(()=>{const w=document.querySelector(\'iframe[title="DotA 战场"]\').contentWindow;return (' + source + ')})()')


def game_wait(source, timeout=30000):
    wait('(()=>{const w=document.querySelector(\'iframe[title="DotA 战场"]\')?.contentWindow;return !!w?.dota&&(' + source + ')})()', timeout)


def point_click(point, button='left'):
    target = json.dumps(point)
    wait('(()=>{const f=document.querySelector(\'iframe[title="DotA 战场"]\'),r=f?.getBoundingClientRect(),p=' + target + ';return !!r&&document.elementFromPoint(r.x+p[0],r.y+p[1])===f})()')
    box = ev('(()=>{const r=document.querySelector(\'iframe[title="DotA 战场"]\').getBoundingClientRect();return [r.x,r.y]})()')
    browser('mouse', 'move', round(box[0] + point[0]), round(box[1] + point[1]))
    browser('mouse', 'down', button)
    browser('mouse', 'up', button)


def exit_fullscreen():
    xy = ev('''(()=>{
      const button=document.querySelector("[data-room-fullscreen] [data-fullscreen-toggle]");
      const b=button.getBoundingClientRect(),x=Math.round(b.x+b.width/2),y=Math.round(b.y+b.height/2);
      if(!button.contains(document.elementFromPoint(x,y)))throw Error("Platform exit button covered");
      return [x,y];
    })()''')
    browser('mouse', 'move', *xy)
    browser('mouse', 'down', 'left')
    browser('mouse', 'up', 'left')
    wait('!document.querySelector("[data-room-fullscreen]")&&!document.fullscreenElement')


def check_layout(fullscreen):
    game_wait('w.dota.inspectLayout().viewport.join(",")===[w.innerWidth,w.innerHeight].join(",")')
    game_wait('w.dota.inspectMinimap()?.viewport?.frame.join(",")===w.dota.inspectLayout().logical.join(",")')
    view = game('''(()=>{
      const d=w.document,layout=w.dota.inspectLayout(),surface=d.querySelector(".dota-world").getBoundingClientRect();
      const box=node=>{
        const r=d.querySelector(node).getBoundingClientRect();
        return [r.left-surface.left,r.top-surface.top,r.width,r.height].map(value=>Math.round(value*1200*64/surface.height));
      };
      const names=[".dota-world",".dota-unit-bars",".dota-minimap",".dota-portrait-focus",".dota-unit-details",".dota-commands",".dota-inventory"];
      const buttons=[".dota-portrait-focus",".dota-minimap",'[data-command="move"]','[data-command="skills"]','[data-item="0"]'];
      const hit=buttons.map(selector=>{const b=d.querySelector(selector),r=b.getBoundingClientRect();return b.contains(d.elementFromPoint(r.x+r.width/2,r.y+r.height/2))});
      const mini=w.dota.inspectMinimap(),xs=mini.viewport.screenFixed.map(p=>p[0]);
      return {layout,boxes:Object.fromEntries(names.map(n=>[n,box(n)])),hit,sequence:w.dota.inspect().input.sequence,
        minimap:{drawn:mini.viewportDrawn,reason:mini.viewport.reason,range:[Math.min(...xs),Math.max(...xs)]}};
    })()''')
    layout = view['layout']
    width, height = layout['viewport']
    wide = fullscreen and width * 3 > height * 4
    logical = 2 * ((600 * width + height - 1) // height) if wide else 1600
    assert layout['logical'] == [logical, 1200], view
    assert layout['cameraAspectMillionths'] == (logical * 1000000 + 600) // 1200, view
    assert layout['portraitAspectMillionths'] == 1051402, view
    x, y, w, h = [round(value * 256) for value in layout['display']]
    assert abs(2 * x + w - width * 256) <= 4 and abs(2 * y + h - height * 256) <= 4, view
    assert abs(w * 1200 - h * logical) <= 4 * logical, view
    if wide:
        assert -h <= x * 1200 <= 0 and x + w >= width * 256 - 1 and abs(h - height * 256) <= 2, view
    else:
        size = min(width * 256 // 4, height * 256 // 3)
        assert abs(w - 4 * size) <= 2 and abs(h - 3 * size) <= 2, view
    bw, bh = layout['backing']
    assert 0 < bw * bh <= 1920000 and abs(bw * 1200 - bh * logical) <= 1200 + logical, view
    assert view['minimap'] == {'drawn': True, 'reason': None, 'range': [0, logical * 256 - 1]}, view
    delta = logical - 1600
    anchors = {
        '.dota-world': [0, 0, logical, 1200],
        '.dota-unit-bars': [0, 0, logical, 1200],
        '.dota-minimap': [18, 914, 267, 267],
        '.dota-portrait-focus': [415, 967.55, 180, 171.2],
        '.dota-unit-details': [618.75 + delta // 2, 971.875, 376.25, 228.125],
        '.dota-commands': [1234 + delta, 933, 341, 254],
        '.dota-inventory': [1032.5 + delta, 976.25, 142.5, 215],
    }
    for key, expected in anchors.items():
        assert all(abs(a - round(b * 64)) <= 2 for a, b in zip(view['boxes'][key], expected)), (key, view)
    assert all(view['hit']), view
    return view


def side_points(layout):
    width, height = layout['viewport']
    margin = (width * 3 - height * 4) // 6
    assert margin > 0, layout
    results = []
    for x in [margin // 2, width - 1 - margin // 2]:
        point = game('''(()=>{
          const x=''' + str(x) + ''',canvas=w.document.querySelector(".dota-world");
          for(let i=6;i<=12;i++){
            const y=Math.round(w.innerHeight*i/20);
            if(w.document.elementFromPoint(x,y)!==canvas||w.dota.inspectPick(x,y))continue;
            w.addEventListener("pointerdown",e=>{w.dotaSidePress={trusted:e.isTrusted,client:[e.clientX,e.clientY],canvas:e.target===canvas}},{capture:true,once:true});
            return [x,y];
          }
          throw Error("No pickable ground in extended field");
        })()''')
        point_click(point)
        observed = game('''(()=>{
          const p=w.dota.inspect().input.pointer;
          return {...w.dotaSidePress,logical:[Math.round(p.x*256),Math.round(p.y*256)]};
        })()''')
        assert observed['trusted'] and observed['canvas'] and observed['client'] == point, observed
        left, top, w, h = layout['display']
        expected = [math.floor((x - left) * layout['logical'][0] * 256 / w + .5), math.floor((point[1] - top) * 1200 * 256 / h + .5)]
        assert observed['logical'] == expected, (observed, expected)
        results.append(observed)
    return results


def drag_chat(start, end):
    browser('mouse', 'move', *start)
    browser('mouse', 'down', 'left')
    browser('mouse', 'move', *end)
    browser('mouse', 'up', 'left')


def fullscreen_pan(force_page):
    surface = 'document.querySelector("[data-game-fullscreen-surface]")'
    if ev('!!document.querySelector("[data-room-fullscreen]")'):
        exit_fullscreen()
    ordinary = check_layout(False)
    if force_page:
        ev('(()=>{const s=' + surface + ';s.requestFullscreen=undefined;s.webkitRequestFullscreen=undefined;return true})()')
    ev(surface + '.querySelector("[data-fullscreen-board]").focus()||true')
    browser('press', 'F11')
    wait('!!document.querySelector("[data-room-fullscreen]")')
    wait('!!document.querySelector("[data-room-fullscreen] [data-fullscreen-toggle]:not([disabled])")')
    game_wait('w.innerWidth===innerWidth&&w.innerHeight===innerHeight&&w.dota.inspectLayout().viewport.join(",")===[innerWidth,innerHeight].join(",")', 5000)
    mode = ev(surface + '.dataset.roomFullscreen')
    assert mode == ('page' if force_page else 'native'), mode
    assert ev('document.fullscreenElement===' + surface) == (not force_page)
    width, height = ev('[innerWidth,innerHeight]')
    browser('mouse', 'move', width // 2, height // 2)
    expanded = check_layout(True)
    assert expanded['layout']['viewport'] == [width, height] and width * 3 > height * 4, expanded
    for key in ['bodyInstance', 'bodySkeleton', 'portraitInstance', 'portraitSkeleton']:
        assert ordinary['layout'][key] == expanded['layout'][key], (key, ordinary, expanded)
    overlays = verify_overlays(ev, wait, drag_chat, lambda selector: browser('click', '[data-room-fullscreen] ' + selector), frame_click)
    expanded['overlays'] = overlays
    points = side_points(expanded['layout'])
    browser('mouse', 'move', width // 2, height // 2)
    initial = game('w.dota.inspect()')
    assert initial['input']['sequence'] == ordinary['sequence']
    game('''(()=>{
      const samples=[],x=()=>Math.round(w.dota.inspectTerrain(-5500,-5500).screen[0]*256);
      const pan=w.dotaEdgeTest={samples,initial:x()};
      const sample=now=>{
        samples.push({elapsedUs:Math.round((w.performance.now()-pan.began)*1000),frameUs:Math.round(now*1000),x:x()});
        if(samples.length<18)w.requestAnimationFrame(sample);
      };
      w.addEventListener("pointermove",event=>{
        pan.began=w.performance.now();
        pan.trusted=event.isTrusted;
        pan.clientX=event.clientX;
        w.requestAnimationFrame(sample);
      },{once:true,capture:true});
      return true;
    })()''')
    browser('mouse', 'move', width - 1, height // 2)
    game_wait('w.dotaEdgeTest.samples.length===18', 5000)
    browser('mouse', 'move', width // 2, height // 2)
    row = game('w.dotaEdgeTest')
    row.update(mode=mode, forcedPage=force_page, layout=initial['layout'], ordinary=ordinary, expanded=expanded, sidePoints=points)
    assert row['trusted'] and row['clientX'] == width - 1, row
    xs = [sample['x'] for sample in row['samples']]
    assert all(a >= b for a, b in zip(xs, xs[1:])) and len(set(xs)) >= 16, row
    row['firstChangeUs'] = next(s['elapsedUs'] for s in row['samples'] if s['x'] < row['initial'])
    row['stop'] = game('w.dota.inspect().camera.target')
    stopped_frame = game('w.dota.inspect().frame')
    game_wait('w.dota.inspect().frame>=' + str(stopped_frame + 6))
    browser('screenshot', out / ('edge-page.png' if force_page else 'edge-fullscreen.png'))
    after = game('w.dota.inspect()')
    assert after['camera']['target'] == row['stop'] and after['input']['sequence'] == initial['input']['sequence'], row
    assert after['camera']['target'][0] > initial['camera']['target'][0], row
    tower = game('''(()=>{
      const o=w.dota.inspect().visibleObjects.find(item=>item.id==="I70"),r=w.document.querySelector(".dota-minimap").getBoundingClientRect();
      return [r.x+(o.x+8192)*r.width/16384,r.y+(8192-o.y)*r.height/16384];
    })()''')
    point_click(tower)
    target = game('w.dota.inspect().visibleObjects.find(o=>o.id==="I70").selectionScreen.map(Math.round)')
    row['tower'] = {'minimap': tower, 'screen': target, 'hit': game('w.dota.inspectPick(...' + json.dumps(target) + ')')}
    assert row['tower']['hit']['id'] == 'I70', row['tower']
    point_click(target)
    game_wait('w.dota.inspect().selection?.id==="I70"')
    frame_click('.dota-hero-icon')
    game_wait('w.dota.inspect().selection?.id==="sven"')
    active = check_layout(True)
    exit_fullscreen()
    if force_page:
        ev('(()=>{const s=' + surface + ';delete s.requestFullscreen;delete s.webkitRequestFullscreen;return true})()')
    game_wait('w.dota.inspectLayout().viewport.join(",")==="' + ','.join(map(str, ordinary['layout']['viewport'])) + '"')
    row['exit'] = check_layout(False)
    for key in ['bodyInstance', 'bodySkeleton', 'portraitInstance', 'portraitSkeleton']:
        assert active['layout'][key] == row['exit']['layout'][key], (key, active, row['exit'])
    assert active['sequence'] == row['exit']['sequence'] == ordinary['sequence'], row
    assert not game('w.dota.inspect().errors.length||w.dota.inspect().lateAssetRequests')
    browser('screenshot', out / ('exit-' + mode + '.png'))
    return row


report = {'passed': False, 'scope': 'Authenticated two-seat platform transport, tavern, audio, hero movement, targeting, purchases and summoned wards'}
server_file = out / 'server.json'
server_file.unlink(missing_ok=True)
log = (out / 'host.log').open('w')
host = subprocess.Popen(['go', 'test', './games/dota/tests', '-run', '^TestPlatformBrowserHost$', '-count=1', '-v'], cwd=root, env=env, stdout=log, stderr=subprocess.STDOUT)
try:
    deadline = time.monotonic() + 90
    while not server_file.exists():
        if host.poll() is not None or time.monotonic() >= deadline:
            raise RuntimeError('Platform preview build did not start the server. ' + (out / 'host.log').read_text())
        time.sleep(0.1)
    configuration = json.loads(server_file.read_text())
    report['configuration'] = configuration
    browser('set', 'viewport', 1440, 1000)
    browser('open', configuration['url'])
    browser('wait', 'input[name=name]')
    browser('fill', 'input[name=name]', 'DotA验收管理员')
    browser('fill', 'input[name=password]', 'dota-browser-test-password')
    browser('find', 'role', 'button', 'click', '--name', '进入游戏大厅')
    browser('wait', '.lobby')
    browser('find', 'role', 'button', 'click', '--name', '创建房间')
    browser('fill', '[aria-label="搜索可选游戏"]', 'DotA')
    browser('wait', '.choose-games button')
    wait('document.querySelector(".choose-games button img")?.naturalWidth===480')
    report['pickerCover'] = ev('document.querySelector(".choose-games button img").currentSrc')
    wait('!document.getAnimations().some(a=>a.effect?.target?.contains(document.querySelector(".choose-games button img"))&&a.playState==="running")')
    browser('screenshot', out / 'picker.png')
    browser('click', '.choose-games button')
    browser('wait', '.waiting-seats,[data-create-step=setup] input[name=name]')
    if ev('!!document.querySelector("[data-create-step=setup] input[name=name]")'):
        browser('fill', '[data-create-step=setup] input[name=name]', 'DotA 平台浏览器验收')
        browser('click', '[data-create-step=setup] button[type=submit]')
    browser('wait', '.waiting-seats')
    wait('document.querySelector(".waiting-cover img")?.naturalHeight===285')
    report['waitingCover'] = ev('document.querySelector(".waiting-cover img").currentSrc')
    assert report['waitingCover'] == report['pickerCover'] and '/bga/dota/' in report['waitingCover']
    assert ev('document.querySelectorAll("[data-dota-faction]").length') == 2
    browser('screenshot', out / 'waiting.png')
    browser('click', '[data-add-bot]')
    api_wait('fetch("/api/state").then(r=>r.json()).then(s=>s.room.seats.length===2)')
    wait('[...document.querySelectorAll(".waiting-actions button")].some(b=>b.textContent.includes("我准备好了")&&!b.disabled)')
    browser('find', 'role', 'button', 'click', '--name', '我准备好了')
    wait('[...document.querySelectorAll(".waiting-actions button")].some(b=>b.textContent.includes("开始游戏")&&!b.disabled)')
    browser('find', 'role', 'button', 'click', '--name', '开始游戏')
    wait('!!document.querySelector(\'iframe[title="DotA 战场"]\')')
    ev('''(()=>{window.dotaBrowserPolicy=[];const watch=d=>d.addEventListener("securitypolicyviolation",e=>window.dotaBrowserPolicy.push({document:e.documentURI,blocked:e.blockedURI,directive:e.effectiveDirective,policy:e.originalPolicy,source:e.sourceFile,line:e.lineNumber}));watch(document);const f=document.querySelector('iframe[title="DotA 战场"]');watch(f.contentDocument);f.addEventListener("load",()=>watch(f.contentDocument));return true})()''')
    game_wait('w.document.querySelector("main")?.dataset.dotaReady==="true"||w.document.querySelector("main")?.dataset.dotaError==="true"', 60000)
    assert not game('w.document.querySelector("main").dataset.dotaError'), game('w.document.querySelector(".dota-loading").textContent')
    report['preparedOriginalSounds'] = ev('Number(document.querySelector(\'iframe[title="DotA 战场"]\').dataset.dotaPreparedSounds)')
    sound_entries = game('Object.fromEntries(Object.entries(w.dotaPlatform.manifest.assets).filter(([k])=>k.endsWith(".wav")||k.endsWith(".mp3")).map(([k,v])=>[k,v.file]))')
    sound_paths = set(sound_entries)
    original_paths = set(json.loads((root / '.local/dota/assets/manifest.json').read_bytes())['groups']['audio'])
    assert sound_paths == original_paths
    report['originalSoundPaths'] = len(sound_paths)
    report['distinctOriginalSounds'] = len({name.split('.')[0] for name in sound_entries.values()})
    report['flacPaths'] = sum(name.endswith('.flac') for name in sound_entries.values())
    assert report['preparedOriginalSounds'] == report['distinctOriginalSounds'] > 32, report['preparedOriginalSounds']
    assert report['flacPaths'] > 0
    game('(()=>{w.dotaBrowserInputs=[];for(const type of ["pointerdown","pointerup","keydown"])w.addEventListener(type,e=>{w.dotaBrowserInputs.push({type,key:e.key,x:e.clientX,y:e.clientY,button:e.button,target:e.target.outerHTML.slice(0,400)});if(w.dotaBrowserInputs.length>40)w.dotaBrowserInputs.shift()},true);return true})()')
    api_wait('fetch("/api/state").then(r=>r.json()).then(s=>!s.room.loading)')
    wait('!document.querySelector(\'[data-game-loading="dota"]\')')
    browser('scrollintoview', 'iframe[title="DotA 战场"]')
    point_click(game('w.dota.inspect().taverns.find(t=>t.type==="n01B").screen'))
    game_wait('!!w.document.querySelector(\'[data-command="pick-sven"]\')')
    game_wait('w.dota.inspect().match.frame>15&&w.dota.inspectCooldown("stock",6)?.painted===true')
    report['stock'] = game('(()=>{const b=w.document.querySelector(\'[data-command="pick-sven"]\');return {disabled:b.disabled,frame:w.dota.inspect().match.frame,overlay:w.dota.inspectCooldown("stock",Number(b.dataset.cooldownSlot))}})()')
    assert report['stock']['disabled'] and report['stock']['frame'] < 300 and report['stock']['overlay']['pixels'] > 0, report['stock']
    browser('screenshot', out / 'tavern-stock.png')
    wait('(()=>{const w=document.querySelector(\'iframe[title="DotA 战场"]\').contentWindow;const b=w.document.querySelector(\'[data-command="pick-sven"]\');return b&&!b.disabled})()', 32000)
    report['unlock'] = game('w.dota.inspect().network')
    assert report['unlock']['confirmedFrame'] >= 300, report['unlock']
    frame_click('[data-command="pick-sven"]')
    game_wait('w.dota.inspect().match?.phase==="playing"', 15000)
    report['initial'] = game('w.dota.inspect()')
    assert report['initial']['match']['hero']['key'] == 'sven'
    assert report['initial']['match']['hero']['gold'] == 4125 and report['initial']['match']['wave'] == 0
    wait('(()=>{const a=document.querySelector("audio[data-platform-spatial]");return !!a&&a.dataset.spatialState==="playing"&&a.currentTime>0})()')
    report['audio'] = ev('(()=>{const a=document.querySelector("audio[data-platform-spatial]");return {state:a.dataset.spatialState,currentTime:a.currentTime,decodedBytes:Number(a.dataset.spatialDecodedBytes),buffers:Number(a.dataset.spatialBuffers),tracks:a.srcObject.getAudioTracks().map(t=>({kind:t.kind,state:t.readyState}))}})()')
    browser('press', 'o')
    frame_click('[data-command="learn-0"]')
    game_wait('w.dota.inspect().match.hero.skills[0]===1')
    frame_click('[data-command="cast-0"]')
    game_wait('w.dota.inspect().targeting.area&&w.dota.inspect().targeting.range')
    browser('press', 'Escape')
    before = game('w.dota.inspect().network.position')
    point_click(game('[w.innerWidth*.68,w.innerHeight*.34]'), 'right')
    game_wait('Math.hypot(w.dota.inspect().network.position[0]-(' + str(before[0]) + '),w.dota.inspect().network.position[1]-(' + str(before[1]) + '))>80')
    report['moveAuthority'] = game('w.dota.inspect().network')
    browser('press', 's')
    game_wait('w.dota.inspect().network.pending===0')
    report['moved'] = game('w.dota.inspect()')
    browser('screenshot', out / 'desktop-playing.png')
    browser('press', 'Home')
    point_click(game('(()=>{const o=w.dota.inspect().visibleObjects.find(o=>o.id==="II0"),r=w.document.querySelector(".dota-minimap").getBoundingClientRect();return [r.x+(o.x+8192)*r.width/16384,r.y+(8192-o.y)*r.height/16384]})()'))
    point_click(game('w.dota.inspect().visibleObjects.find(o=>o.id==="II0").screen'))
    frame_click('[data-command="buy-I05G"]')
    game_wait('w.dota.inspect().match.hero.inventory.some(e=>e?.id==="I05G")')
    frame_click('[data-command="buy-I05I"]')
    game_wait('w.dota.inspect().match.hero.inventory.some(e=>e?.id==="I05I")')
    browser('press', 'F1')
    game('''(()=>{
      let start;
      w.inventoryPress=[];
      for(const type of ["pointerdown","pointerup","click"])w.addEventListener(type,event=>{
        const item=event.target.closest?.("[data-item]");
        if(item?.dataset.item!=="0")return;
        if(type==="pointerdown")start=item;
        w.inventoryPress.push({type,same:start===item,trusted:event.isTrusted,slot:item.dataset.item,frame:w.dota.inspect().network.frame});
      },true);
      return true;
    })()''')
    frame_click('[data-item="0"]')
    report['inventoryPress'] = game('w.inventoryPress')
    assert [e['type'] for e in report['inventoryPress']] == ['pointerdown','pointerup','click']
    assert all(e['same'] and e['trusted'] and e['slot'] == '0' for e in report['inventoryPress'])
    game_wait('w.dota.inspect().targeting.intent==="item"')
    report['wardTarget'] = game('(()=>{const s=w.dota.inspect(),h=s.hero;for(const [dx,dy]of [[240,0],[0,240],[-240,0],[0,-240],[200,200],[200,-200],[-200,200],[-200,-200],[360,0],[0,360],[-360,0],[0,-360]]){const x=h.x+dx,y=h.y+dy,p=w.dota.inspectTerrain(x,y).screen;if(p[0]<20||p[0]>w.innerWidth-20||p[1]<20||p[1]>w.innerHeight*.7)continue;if(s.visibleObjects.some(o=>Math.hypot(o.screen[0]-p[0],o.screen[1]-p[1])<90))continue;return {x,y,screen:p}}throw Error("No clear ground near hero for Observer Ward")})()')
    point_click(report['wardTarget']['screen'])
    game_wait('w.dota.inspect().visibleObjects.some(o=>o.kind==="summoned")')
    game_wait('w.dota.inspect().network.pending===0')
    report['inventory'] = game('w.dota.inspect().match.hero.inventory')
    assert report['inventory'][0]['charges'] == 1
    report['shadows'] = game('w.dota.inspectShadows()')
    browser('screenshot', out / 'ward-placed.png')
    report['room'] = ev('fetch("/api/state").then(r=>r.json()).then(s=>({id:s.room.id,kind:s.room.kind,loading:s.room.loading,phase:s.room.game.data.phase,automated:s.room.seats.map(p=>Boolean(p.bot||p.autoPlay))}))')
    assert report['room']['kind'] == 'dota' and report['room']['automated'] == [False, True]
    assert not report['room'].get('loading')
    checkpoint_url = json.dumps('/api/rooms/' + report['room']['id'] + '/sync')
    api_wait('fetch(' + checkpoint_url + ').then(r=>r.json()).then(s=>s.data.state.units.some(u=>u.kind==="summoned"&&u.key==="o004"))')
    report['authority'] = ev('fetch(' + checkpoint_url + ').then(r=>r.json()).then(({data:d})=>{const h=d.state.units.find(u=>u.id===d.actor+1);return {frame:d.state.frame,phase:d.state.phase,hero:{key:h.key,x:h.x,y:h.y,skills:h.skills,inventory:h.inventory},summoned:d.state.units.filter(u=>u.kind==="summoned").map(u=>({id:u.id,key:u.key,x:u.x,y:u.y,team:u.team}))}})')
    assert report['authority']['hero']['skills'][0] == 1
    assert report['authority']['hero']['inventory'][0]['id'] == 'I05G'
    assert report['authority']['hero']['inventory'][0]['charges'] == 1
    assert report['authority']['hero']['inventory'][1]['id'] == 'I05I'
    assert any(u['key'] == 'o004' and u['team'] == 0 for u in report['authority']['summoned'])
    report['final'] = game('w.dota.inspect()')
    assert report['final']['network']['checkpoints'] <= 2
    assert report['final']['network']['maxPayloadBytes'] <= 20
    assert not report['final']['errors'], report['final']['errors']
    loop_key = sound_entries[r'abilities\spells\human\blizzard\blizzardloop1.wav'].split('.')[0]
    game('w.dotaPlatform.send("sound",{key:' + json.dumps(loop_key) + ',sequence:1000001,loop:true,token:"platform-loop-acceptance",volumeMilli:1000})')
    wait('(()=>{const a=document.querySelector(\'audio[data-platform-loop="dota-loop:platform-loop-acceptance"]\');return !!a&&a.loop&&!a.paused&&a.currentTime>=.25})()')
    report['nativeLoop'] = ev('(()=>{const a=document.querySelector(\'audio[data-platform-loop="dota-loop:platform-loop-acceptance"]\');window.dotaLoopProbe={element:a,time:Math.round(a.currentTime*1000)};return {loop:a.loop,paused:a.paused,timeMs:window.dotaLoopProbe.time,durationMs:Math.round(a.duration*1000),sourceScheme:a.src.split(":")[0]}})()')
    game('w.dotaPlatform.send("sound",{key:' + json.dumps(loop_key) + ',sequence:1000002,loop:true,token:"platform-loop-acceptance",volumeMilli:1000})')
    assert ev('(()=>{const a=document.querySelector(\'audio[data-platform-loop="dota-loop:platform-loop-acceptance"]\');return a===window.dotaLoopProbe.element&&Math.round(a.currentTime*1000)>=window.dotaLoopProbe.time})()')
    game('w.dotaPlatform.send("sound-stop",{token:"platform-loop-acceptance"})')
    wait('!document.querySelector(\'audio[data-platform-loop="dota-loop:platform-loop-acceptance"]\')')
    report['nativeLoopStopped'] = True
    report['edgePan'] = []
    for force in [False, True]:
        if force:
            browser('set', 'viewport', 1536, 864)
            browser('scrollintoview', 'iframe[title="DotA 战场"]')
            game_wait('w.innerHeight===648&&w.dota.inspectLayout().viewport[1]===648')
        report['edgePan'].append(fullscreen_pan(force))
    if os.environ.get('DOTA_FACTION_REWARDS') == '1':
        def wallets():
            return ev('fetch(' + checkpoint_url + ').then(r=>r.json()).then(({data:d})=>({frame:d.state.frame,army:d.state.factionGold,kills:d.state.factionKills,hero:d.state.units.find(u=>u.id===d.actor+1).gold,seed:d.state.bountyState,sequence:d.state.sequences[d.actor]}))')

        def tower_panel():
            return game('''(()=>{
              const s=w.dota.inspect(),n=s.network;
              return {army:Number(w.document.querySelector("[data-unit-field=faction-gold]")?.innerText),hero:Number(w.document.querySelector("[data-resource=gold]").innerText),
                id:s.selection?.id,seq:s.input.sequence,checkpoints:n.checkpoints,frame:n.frame,confirmed:n.confirmedFrame,recoveries:n.recoveries,max:n.maxPayloadBytes,errors:s.errors,late:s.lateAssetRequests};
            })()''')

        audit = report['faction'] = {'initial': wallets()}
        point_click(game('(()=>{const o=w.dota.inspect().visibleObjects.find(o=>o.id==="I70"),r=w.document.querySelector(".dota-minimap").getBoundingClientRect();return [r.x+(o.x+8192)*r.width/16384,r.y+(8192-o.y)*r.height/16384]})()'))
        point_click(game('w.dota.inspect().visibleObjects.find(o=>o.id==="I70").selectionScreen'))
        game_wait('w.dota.inspect().selection?.id==="I70"&&!!w.document.querySelector("[data-unit-field=faction-gold]")')
        audit['before'] = tower_panel()
        assert audit['before']['army'] == audit['initial']['army'][0] == 0
        deadline = time.monotonic() + 185
        previous = 0
        while True:
            if time.monotonic() > deadline:
                raise TimeoutError('No allied last hit in the actual platform lane')
            if not game('Number(w.document.querySelector("[data-unit-field=faction-gold]")?.innerText)>' + str(previous)):
                time.sleep(1)
                continue
            audit['lower'] = wallets()
            game_wait('w.dota.inspect().network.frame>=' + str(audit['lower']['frame']))
            audit['after'] = observed = tower_panel()
            browser('screenshot', out / ('army-gold.png' if not previous else 'army-rolled-gold.png'))
            api_wait('fetch(' + checkpoint_url + ').then(r=>r.json()).then(({data:d})=>d.state.frame>=' + str(observed['frame']) + ')')
            audit['upper'] = wallets()
            assert audit['lower']['frame'] <= observed['frame'] <= audit['upper']['frame']
            assert audit['lower']['army'][0] <= observed['army'] <= audit['upper']['army'][0]
            assert observed['id'] == 'I70' and previous < observed['army'] < observed['hero']
            assert observed['seq'] == audit['before']['seq'] and audit['initial']['sequence'] == audit['upper']['sequence']
            assert not observed['recoveries'] and not observed['errors'] and not observed['late'] and observed['max'] <= 20
            if audit['initial']['seed'] != audit['upper']['seed']:
                break
            assert audit['upper']['kills'][0] > audit['initial']['kills'][0] and observed['army'] >= 209
            audit.setdefault('fixed', []).append({key: audit[key] for key in ['lower', 'after', 'upper']})
            previous = observed['army']
        assert audit['initial']['seed'] != audit['upper']['seed']
    report['browserErrors'] = json.loads(browser('errors', '--json'))['data']['errors']
    assert not report['browserErrors'], report['browserErrors']
    report['policy'] = ev('window.dotaBrowserPolicy')
    assert not report['policy'], report['policy']
    report['passed'] = True
except BaseException as error:
    report['failure'] = str(error)
    raise
finally:
    if not report['passed']:
        try:
            report['last'] = ev('''(()=>{const f=document.querySelector('iframe[title="DotA 战场"]'),w=f?.contentWindow,d=f?.contentDocument;return {url:location.href,text:document.body.innerText,frame:d?.body?.innerText,srcdoc:f?.srcdoc,attributes:f?Object.fromEntries([...f.attributes].map(a=>[a.name,a.value])):null,frameURL:d?.URL,frameState:d?.readyState,frameBody:d?.body?.outerHTML,frameHead:d?.head?.outerHTML,platform:w?.dotaPlatform?{manifestURL:w.dotaPlatform.manifestURL,enabled:w.dotaPlatform.enabled,manifest:w.dotaPlatform.manifest}:null,resources:performance.getEntriesByType("resource").map(r=>({url:r.name,type:r.initiatorType,duration:r.duration,bytes:r.transferSize})),frameResources:w?.performance?.getEntriesByType("resource").map(r=>({url:r.name,type:r.initiatorType,duration:r.duration,bytes:r.transferSize})),policy:window.dotaBrowserPolicy,game:w?.dota?.inspect()}})()''')
            report['errors'] = browser('errors', '--json')
            report['console'] = browser('console')
            report['lastInputs'] = game('w.dotaBrowserInputs')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError):
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    (out / 'stop').touch()
    try:
        host.wait(timeout=10)
    except subprocess.TimeoutExpired:
        host.terminate()
        host.wait(timeout=10)
    log.close()
    shutil.rmtree(out / 'acceptance-profile', ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'scope': report['scope']}))
