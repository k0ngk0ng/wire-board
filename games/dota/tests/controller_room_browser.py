from hosted_room import replay
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
from urllib.parse import urlsplit

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/controller-room'
host_out = root / '.local/dota/validation/platform/browser'
for path in [out, host_out, *(out / name for name in ['profile', 'home', 'config', 'tmp', 's', 'cache', 'go-build', 'go-mod', 'go-path', 'go-tmp'])]:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(out / 'home'), TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(out), AGENT_BROWSER_NO_VERSION_CHECK='1', GOTOOLCHAIN='local', GOCACHE=str(out / 'go-build'), GOMODCACHE=str(out / 'go-mod'), GOPATH=str(out / 'go-path'), GOTMPDIR=str(out / 'go-tmp'), GOTELEMETRY='off', DOTA_PLATFORM_BROWSER='1')
proxies = [root / '.local/dota/cache/go-mod/cache/download', root / '.local/go-mod/cache/download']
env['GOPROXY'] = ','.join([path.as_uri() for path in proxies if path.is_dir()] + [os.environ.get('GOPROXY', 'https://proxy.golang.org')])
session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dotactrl'], cwd=out, env=env, text=True).strip()
frame = 'iframe[title="DotA 战场"]'
dialog = '.controller-settings'
report = {'passed': False, 'scope': 'Authenticated platform room with one computer opponent. Real controller editor and browser-trusted keyboard input. Keypad scan code via CDP. No physical keyboard or gamepad tested.', 'stages': [], 'settings': {}, 'snapshots': {}, 'screenshots': {}, 'intents': [], 'inputs': []}


def stage(name):
    report['stages'].append(name)
    (out / 'result.json').write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
    print(name, flush=True)


def browser(*args):
    try:
        process = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), '--ignore-https-errors', *map(str, args)], cwd=out, env=env, capture_output=True, text=True, timeout=125)
    except subprocess.TimeoutExpired:
        raise TimeoutError('Browser action exceeded its deadline') from None
    if process.returncode:
        if args[0] == 'fill':
            raise RuntimeError('Platform form field was unavailable')
        raise RuntimeError((process.stderr or process.stdout)[:500])
    return process.stdout.strip()


def ev(source):
    script = base64.b64encode(source.encode()).decode()
    return json.loads(browser('eval', '-b', script, '--json'))['data']['result']


def wait(condition, timeout=30000):
    browser('wait', '--fn', condition, '--timeout', timeout)


def game(source):
    return ev('(()=>{const w=document.querySelector(' + json.dumps(frame) + ').contentWindow;return (' + source + ')})()')


def game_wait(source, timeout=30000):
    wait('(()=>{const w=document.querySelector(' + json.dumps(frame) + ')?.contentWindow;return !!w?.dota&&(' + source + ')})()', timeout)


def eventually(action, condition, name, timeout=20):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        value = action()
        if condition(value):
            return value
        time.sleep(.075)
    raise TimeoutError(name)


def cdp(action, *args):
    result = subprocess.run(['node', str(root / 'games/dota/tests/controller_room_input.mjs'), browser('get', 'cdp-url'), origin, action, *args], env=env, cwd=out, capture_output=True, text=True, timeout=20)
    if result.returncode:
        raise RuntimeError('Browser event or clipped screenshot failed for ' + action)


def capture(name, selector=frame):
    clip = ev('(()=>{const b=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();const x=Math.ceil(Math.max(0,b.x)),y=Math.ceil(Math.max(0,b.y));return {x,y,width:Math.floor(Math.min(innerWidth,b.right)-x),height:Math.floor(Math.min(innerHeight,b.bottom)-y)}})()')
    assert clip['width'] > 50 and clip['height'] > 50
    file = name + '.png'
    cdp('capture', json.dumps(clip), file)
    report['screenshots'][file] = {'width': clip['width'], 'height': clip['height'], 'sha256': hashlib.sha256((out / file).read_bytes()).hexdigest()}


def scroll_center(selector):
    query = json.dumps(selector)
    browser('wait', selector, '--timeout', 5500)
    ev('document.querySelector(' + query + ').scrollIntoView({block:"center",inline:"center",behavior:"instant"})||true')
    wait('(()=>{const b=document.querySelector(' + query + '),r=b?.getBoundingClientRect();return !!r&&r.width>0&&r.height>0&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()', 5500)


def click(selector):
    scroll_center(selector)
    browser('click', selector)


def point_click(point, button='left'):
    wait('(()=>{const f=document.querySelector(' + json.dumps(frame) + '),r=f.getBoundingClientRect(),p=' + json.dumps(point) + ';return document.elementFromPoint(r.x+p[0],r.y+p[1])===f})()', 5000)
    offset = ev('(()=>{const r=document.querySelector(' + json.dumps(frame) + ').getBoundingClientRect();return [r.x,r.y]})()')
    browser('mouse', 'move', round(offset[0] + point[0]), round(offset[1] + point[1]))
    browser('mouse', 'down', button)
    browser('mouse', 'up', button)


def frame_click(selector):
    query = json.dumps(selector)
    game_wait('!!w.document.querySelector(' + query + ')&&!w.document.querySelector(' + query + ').disabled', 36000)
    point = game('(()=>{const r=w.document.querySelector(' + query + ').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()')
    point_click(point)


def exit_fullscreen():
    if ev('!!document.querySelector("[data-room-fullscreen]")'):
        click('[data-room-fullscreen] [data-fullscreen-toggle]')
        wait('!document.querySelector("[data-room-fullscreen]")&&!document.fullscreenElement')


def watch_inputs():
    module = (root / 'games/dota/shared/movement.mjs').read_text().replace('export ', '')
    ev('(()=>{' + module + '''
      window.readHostOrders=value=>{
        if(value.type!=="hostFrame")return value.type==="operation"?[value]:[];
        const bytes=Uint8Array.from(atob(value.operations||""),c=>c.charCodeAt(0));
        return decodeOperations(bytes).filter(o=>o.actor===0).map(({type,...fields})=>({...fields,command:type}));
      };
      return true;
    })()''')
    ev('''(()=>{
      const f=document.querySelector('iframe[title="DotA 战场"]'),actions=[],keys=[],forwarded=[],problems=[];
      window.addEventListener("error",e=>{
        const url=e.filename||e.target?.src||e.target?.href;
        problems.push({message:e.message,source:url?new URL(url,location.href).pathname:null,line:e.lineno,column:e.colno});
      },true);
      window.addEventListener("unhandledrejection",e=>problems.push({promise:String(e.reason).split("?")[0].slice(0,240)}));
      document.addEventListener("securitypolicyviolation",e=>problems.push({directive:e.effectiveDirective,blocked:e.blockedURI.split("?")[0]}));
      const capture=source=>event=>keys.push({source,code:event.code,trusted:event.isTrusted,editor:!!document.querySelector(".controller-settings")});
      window.addEventListener("keydown",capture("platform"),true);
      f.contentWindow.addEventListener("keydown",capture("battle"),true);
      f.contentWindow.addEventListener("message",event=>{
        if(event.source===window&&event.origin===location.origin&&event.data?.type==="controller-action")forwarded.push(event.data.value.action);
      });
      window.addEventListener("message",event=>{
        if(event.origin!==location.origin||event.source!==f.contentWindow||event.data?.type!=="operation")return;
        for(const op of window.readHostOrders(event.data.value))actions.push({...op,editor:!!document.querySelector(".controller-settings")});
      });
      window.roomEvidence={actions,keys,forwarded,problems};
      return true;
    })()''')


def input_record():
    evidence = ev('window.roomEvidence')
    assert evidence['keys'] and all(key['trusted'] for key in evidence['keys']), 'Untrusted keyboard event'
    assert not any(row['editor'] for row in evidence['actions']), 'Controller editor leaked an operation'
    return evidence


def platform_room():
    fixture = (root / 'games/dota/tests/platform_e2e_test.go').read_text().split('func TestPlatformBrowserHost(')[1]
    user, secret = re.search(r'AdminUsername:\s*"([^"]+)",\s*AdminPassword:\s*"([^"]+)"', fixture).groups()
    browser('set', 'viewport', 1440, 1000)
    browser('open', origin)
    browser('wait', 'input[name=name]')
    browser('fill', 'input[name=name]', user)
    browser('fill', 'input[name=password]', secret)
    browser('find', 'role', 'button', 'click', '--name', '进入游戏大厅')
    browser('wait', '.lobby')
    browser('find', 'role', 'button', 'click', '--name', '创建房间')
    browser('fill', '[aria-label="搜索可选游戏"]', 'DotA')
    browser('wait', '.choose-games button')
    wait('document.querySelector(".choose-games button img")?.naturalWidth===480')
    wait('!document.getAnimations().some(a=>a.effect?.target?.contains(document.querySelector(".choose-games button img"))&&a.playState==="running")')
    browser('click', '.choose-games button')
    browser('wait', '.waiting-seats,[data-create-step=setup] input[name=name]')
    if ev('!!document.querySelector("[data-create-step=setup] input[name=name]")'):
        browser('fill', '[data-create-step=setup] input[name=name]', 'DotA 改键验收')
        browser('click', '[data-create-step=setup] button[type=submit]')
    browser('wait', '.waiting-seats')
    assert ev('document.querySelectorAll("[data-dota-faction]").length') == 2
    browser('click', '[data-add-bot]')
    eventually(lambda: ev('fetch("/api/state").then(r=>r.json()).then(s=>s.room.seats.length)'), lambda count: count == 2, 'Second seat')
    for label in ['我准备好了', '开始游戏']:
        wait('[...document.querySelectorAll(".waiting-actions button")].some(b=>b.textContent.includes(' + json.dumps(label) + ')&&!b.disabled)')
        browser('find', 'role', 'button', 'click', '--name', label)
    return ev('fetch("/api/state").then(r=>r.json()).then(s=>s.room.id)')


def ready():
    browser('wait', frame, '--timeout', 20000)
    game_wait('w.document.querySelector("main").dataset.dotaReady==="true"', 90000)
    eventually(lambda: ev('fetch("/api/state").then(r=>r.json()).then(s=>s.room?.loading?false:s.room?.kind==="dota"&&s.room?.seats.length===2)'), bool, 'Platform game loading', 35)
    game_wait('w.dotaPlatform.enabled&&w.dota.inspect().network.controller')
    wait('!document.querySelector(\'[data-game-loading="dota"]\')')
    exit_fullscreen()
    scroll_center(frame)
    watch_inputs()


def authority():
    return replay(ev, room_id, 'controller')


def snapshot(name, condition=None):
    game_wait('w.dota.inspect().network.pending===0')
    value = eventually(authority, condition, name) if condition else authority()
    assert value['phase'] == 'playing' and value['actor'] == 0 and value['hero'] == 'sven', value
    report['snapshots'][name] = value
    return value


def profile():
    return ev('''fetch("/api/controllers?game=dota").then(r=>r.json()).then(data=>{
      const m=data.models?.find(row=>row.id==="game:dota"),p=data.profiles?.["game:dota"];
      if(!m||!p)return null;
      return {name:m.name,labels:Object.fromEntries(m.buttons.map(b=>[b.id,b.label])),revision:p.revision,
        keyboard:p.keyboard,alternates:p.keyboardAlt??{},defaults:m.defaults.keyboard};
    })''')


def open_editor():
    exit_fullscreen()
    click('button[aria-label="控制器设置"]')
    browser('wait', '.controller-settings [data-controller-model]', '--timeout', 8000)
    wait('document.querySelector("[data-controller-model]").value==="game:dota"')
    wait('!!document.querySelector(".controller-settings [data-controller-save]")&&!document.querySelector(".controller-settings [data-controller-save]").disabled')
    wait('!document.getAnimations().some(a=>a.effect?.target?.contains(document.querySelector(".controller-settings"))&&a.playState==="running")', 3500)
    resources = ev('performance.getEntriesByType("resource").filter(r=>/Settings-|Controller-|touch-overlay-/.test(r.name)).map(r=>({path:new URL(r.name).pathname,status:r.responseStatus,bytes:r.transferSize}))')
    report.setdefault('controllerResources', []).append(resources)
    assert not any((entry.get('status') or 0) >= 400 for entry in resources)
    return profile()


def action_button(action, kind='primary'):
    label = labels[action]
    name = {'primary': '修改 ' + label + ' 按键', 'alternate': '添加 ' + label + ' 替代按键', 'clear': '清除 ' + label + ' 按键'}[kind]
    return '.controller-settings button[aria-label=' + json.dumps(name, ensure_ascii=False) + ']'


def key_text(action):
    return ev('document.querySelector(' + json.dumps(action_button(action)) + ').textContent')


def button_labels(name, item, skill):
    values = {action: key_text(action) for action in ['item1', 'skill1', 'skill6']}
    report.setdefault('buttonLabels', {})[name] = values
    assert values == {'item1': item, 'skill1': skill, 'skill6': '英雄原键'}, values


def rebind(action, key, kind='primary'):
    click(action_button(action, kind))
    wait('!!document.querySelector(".controller-settings .controller-key.recording")')
    browser('press', key)
    wait('!document.querySelector(".controller-settings .controller-key.recording")')
    assert key.upper() in key_text(action)


def save(name):
    click('.controller-settings [data-controller-save]')
    wait('document.querySelector(".controller-notice")?.textContent.includes("控制器设置已保存")')
    saved = profile()
    report['settings'][name] = saved
    return saved


def ground_cursor():
    point = ev('(()=>{const r=document.querySelector(' + json.dumps(frame) + ').getBoundingClientRect();return [r.x+r.width*.5,r.y+r.height*.48]})()')
    x, y = map(round, point)
    browser('mouse', 'move', x + 3, y)
    browser('mouse', 'move', x, y)


def focus_game():
    exit_fullscreen()
    scroll_center(frame)
    frame_click('.dota-hero-icon')
    wait('document.activeElement===document.querySelector(' + json.dumps(frame) + ')')
    game_wait('w.dotaPlatform.enabled&&w.dota.inspect().selection?.battleId===1')
    ground_cursor()


def close_editor():
    click('.controller-settings button[aria-label="关闭"]')
    wait('!document.querySelector(".controller-settings")')
    focus_game()


def idle_key(key, expected=None, shot=None):
    if expected:
        ground_cursor()
    before = game('w.dota.inspect().input.sequence')
    if key == 'Numpad7':
        cdp('numpad')
    else:
        browser('press', key)
    game_wait('w.dota.inspect().targeting.intent===' + json.dumps(expected), 2600)
    code = 'Key' + key.upper() if len(key) == 1 and key.isalpha() else 'Digit7' if key == '7' else key
    sample = game('''(async()=>{
      for(let i=0;i<3;i++)await new Promise(r=>w.requestAnimationFrame(r));
      const s=w.dota.inspect();
      return {target:s.targeting,sequence:s.input.sequence,slot:s.match.hero.inventory[0]?.id};
    })()''')
    last = ev('window.roomEvidence.keys.at(-1)')
    assert last['trusted'] and last['source'] == 'battle' and last['code'] == code, last
    assert sample['target']['intent'] == expected and sample['sequence'] == before, sample
    if expected == 'cast':
        assert sample['target']['area'] and sample['target']['range'], sample
    report['intents'].append({'code': code, 'expected': expected, **sample})
    if shot:
        capture(shot)
    if expected:
        browser('press', 'Escape')
        game_wait('w.dota.inspect().targeting.intent===null', 2600)
        assert game('w.dota.inspect().input.sequence') == before


def buy_ward():
    point_click(game('w.dota.inspect().taverns.find(t=>t.type==="n01B").screen'))
    frame_click('[data-command="pick-sven"]')
    game_wait('w.dota.inspect().match.phase==="playing"', 15000)
    assert game('w.dota.inspect().match.hero.key') == 'sven'
    browser('press', 'Home')
    point_click(game('''(()=>{const o=w.dota.inspect().visibleObjects.find(o=>o.id==="II0"),r=w.document.querySelector(".dota-minimap").getBoundingClientRect();return [r.x+(o.x+8192)*r.width/16384,r.y+(8192-o.y)*r.height/16384]})()'''))
    point_click(game('w.dota.inspect().visibleObjects.find(o=>o.id==="II0").screen'))
    frame_click('[data-command="buy-I05G"]')
    game_wait('w.dota.inspect().match.hero.inventory[0]?.id==="I05G"')
    focus_game()


def place_ward():
    target = game('''(()=>{
      const s=w.dota.inspect(),h=s.hero;
      for(const [dx,dy]of [[240,0],[0,240],[-240,0],[0,-240],[200,200],[200,-200],[-200,200],[-200,-200],[360,0],[0,360],[-360,0],[0,-360]]){
        const p=w.dota.inspectTerrain(h.x+dx,h.y+dy).screen;
        if(p[0]<20||p[0]>w.innerWidth-20||p[1]<20||p[1]>w.innerHeight*.7)continue;
        if(s.visibleObjects.some(o=>Math.hypot(o.screen[0]-p[0],o.screen[1]-p[1])<90))continue;
        return p;
      }
      throw Error("No valid clear ground near Sven");
    })()''')
    browser('press', 'k')
    game_wait('w.dota.inspect().targeting.intent==="item"')
    game_wait('w.dota.inspect().match.frame%20>=2&&w.dota.inspect().match.frame%20<=8', 3500)
    game('''(()=>{
      const mana=w.document.querySelector(".dota-mana");
      w.wardMana=[Number(mana.textContent.split("/")[0])];
      const changes=new w.MutationObserver(()=>{
        const value=Number(mana.textContent.split("/")[0]);
        if(value!==w.wardMana.at(-1))w.wardMana.push(value);
      });
      changes.observe(mana,{subtree:true,childList:true,characterData:true});
      w.setTimeout(()=>changes.disconnect(),4000);
      return true;
    })()''')
    point_click(target)
    game_wait('w.dota.inspect().match.hero.inventory[0]?.charges===1')
    game_wait('w.dota.inspect().visibleObjects.some(o=>o.kind==="summoned")')
    samples = game('w.wardMana')
    cost = json.loads((root / '.local/dota/assets/combat.json').read_bytes())['itemCatalog']['I05G']['active']['manaCostHundredths']
    report['wardDebit'] = {'sampledMana': samples, 'costHundredths': cost}
    assert cost == 500 and (samples[0] - min(samples)) * 100 == cost, samples
    capture('placed-ward')


def mobile_editor():
    def viewport(step):
        browser('set', 'viewport', 320, 720)
        wait('innerWidth===320&&innerHeight===720&&!!document.querySelector(".controller-settings")')
        measured = ev('''(async()=>{
          for(let i=0;i<3;i++)await new Promise(resolve=>requestAnimationFrame(resolve));
          const panel=document.querySelector(".controller-settings");
          return {width:innerWidth,height:innerHeight,panel:panel.getBoundingClientRect().width,scroll:panel.scrollWidth,client:panel.clientWidth};
        })()''')
        report.setdefault('viewportChecks', {})[step] = measured
        assert measured['width'] == 320 and measured['panel'] <= 320 and measured['scroll'] <= measured['client'] + 1, measured

    def phone_shot(name):
        assert ev('innerWidth') == 320
        file = name + '.png'
        browser('screenshot', out / file)
        body = (out / file).read_bytes()
        assert int.from_bytes(body[16:20], 'big') == 320
        report['screenshots'][file] = {'width': 320, 'height': 720, 'sha256': hashlib.sha256(body).hexdigest()}

    viewport('model')
    scroll_center('[data-controller-model]')
    assert ev('innerWidth') == 320
    phone_shot('phone-settings')
    report['widthAfterCapture'] = ev('innerWidth')
    sizes = {}
    for action in ['skill1', 'skill6', 'item1', 'item6']:
        viewport(action)
        selector = action_button(action)
        scroll_center(selector)
        assert ev('innerWidth') == 320
        rect = ev('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return {width:r.width,height:r.height,left:r.left,right:r.right}})()')
        assert rect['width'] >= 40 and rect['height'] >= 40 and rect['left'] >= 0 and rect['right'] <= 320, rect
        sizes[action] = rect
        if action in ['item1', 'skill1']:
            phone_shot('phone-' + action)
    viewport('save')
    scroll_center('[data-controller-save]')
    assert ev('innerWidth') == 320
    phone_shot('phone-save')
    report['phone'] = sizes
    browser('set', 'viewport', 1440, 1000)
    wait('innerWidth===1440')


def setting_checks():
    initial = open_editor()
    scroll_center('.controller-diagram')
    report['settings']['default'] = initial
    diagram = ev('''[...document.querySelectorAll("[data-control-slot]")].map(node=>{
      const r=node.getBoundingClientRect();
      return {id:node.dataset.controlSlot,left:Math.round(r.x),top:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height),key:node.querySelector("kbd").textContent};
    })''')
    cells = {item['id']: item for item in diagram}
    assert len(cells) == len(diagram) == 12, cells
    for i in range(1, 7):
        current = cells['item' + str(i)]
        assert current['left'] == cells['item' + str(1 if i % 2 else 2)]['left']
        assert current['top'] == cells['item' + str(i if i % 2 else i - 1)]['top']
        if i > 2:
            assert current['top'] > cells['item' + str(i - 2)]['top']
    assert cells['item1']['left'] < cells['item2']['left'] < cells['skill1']['left']
    assert cells['skill5']['top'] == cells['skill6']['top'] < cells['skill1']['top']
    assert cells['skill5']['left'] == cells['skill2']['left'] and cells['skill6']['left'] == cells['skill3']['left']
    assert len({cells['skill' + str(i)]['top'] for i in range(1, 5)}) == 1
    assert all(cells['skill' + str(i)]['left'] < cells['skill' + str(i + 1)]['left'] for i in range(1, 4))
    report['diagram'] = diagram
    capture('controller-diagram', dialog)
    expected = {'item' + str(slot): 'Numpad' + key for slot, key in enumerate('784512', 1)}
    expected.update({'skill' + str(slot): '' for slot in range(1, 7)})
    for action, code in expected.items():
        assert initial['keyboard'].get(action) == code and initial['defaults'].get(action) == code, action
        assert not initial['alternates'].get(action)
    return initial


def custom_profile(initial):
    assert [labels['skill' + str(index)] for index in range(1, 7)] == ['主技能 1', '主技能 2', '主技能 3', '主技能 4（大招）', '附加技能 1', '附加技能 2']
    button_labels('initial', 'Numpad7', '英雄原键')
    previous = snapshot('before-recording')
    operations = ev('window.roomEvidence.actions.length')
    keys = ev('window.roomEvidence.keys.length')
    scroll_center(action_button('item1'))
    assert '7' in key_text('item1')
    capture('default-items', dialog)
    click('.controller-settings input[type="search"]')
    browser('press', 's')
    browser('press', 'Backspace')
    wait('!!document.querySelector(".controller-settings [data-controller-save]")')
    click('[data-control-slot="item1"]')
    wait('!!document.querySelector("[data-control-slot=item1].recording")')
    browser('press', 's')
    wait('document.querySelector("[data-control-slot=item1] kbd").textContent==="S"')
    rebind('item1', 'j')
    rebind('item1', 'k', 'alternate')
    click(action_button('skill1'))
    wait('!!document.querySelector(".controller-key.recording")')
    browser('press', 'j')
    wait('document.querySelector(".controller-error")?.textContent.includes("每个按键只能对应一个操作")', 4500)
    assert ev('document.querySelector("[data-controller-save]").disabled')
    scroll_center('.controller-error')
    capture('duplicate-key', dialog)
    browser('press', 'u')
    wait('!document.querySelector(".controller-error,.controller-key.recording")')
    rebind('skill1', 'i', 'alternate')
    scroll_center(action_button('skill1'))
    capture('remapped-skills', dialog)
    assert profile()['revision'] == initial['revision']
    saved = save('remapped')
    button_labels('saved', 'J / K', 'U / I')
    assert saved['revision'] > initial['revision']
    assert saved['keyboard']['item1'] == 'KeyJ' and saved['alternates']['item1'] == ['KeyK']
    assert saved['keyboard']['skill1'] == 'KeyU' and saved['alternates']['skill1'] == ['KeyI']
    current = snapshot('after-recording')
    assert current['sequence'] == previous['sequence'] and current['inventory'] == previous['inventory'] and current['skills'] == previous['skills']
    evidence = input_record()
    assert len(evidence['actions']) == operations
    recorded = evidence['keys'][keys:]
    assert all(event['editor'] and event['source'] == 'platform' for event in recorded), recorded
    assert [event['code'] for event in recorded] == ['KeyS', 'Backspace', 'KeyS', 'KeyJ', 'KeyK', 'KeyJ', 'KeyU', 'KeyI']
    report['recording'] = {'noGameActions': True, 'conflictRejected': True, 'editorKeys': recorded}
    close_editor()
    return saved


def title(name, selector, suffix):
    query = json.dumps(selector)
    game_wait('!!w.document.querySelector(' + query + ')', 4000)
    text, label, native = game('(()=>{const button=w.document.querySelector(' + query + ');return [button.dataset.tooltipTitle,button.getAttribute("aria-label"),button.hasAttribute("title")]})()')
    assert not native and text and label and text.splitlines()[0] == label, (selector, text, label, native)
    value = text.splitlines()[0]
    report.setdefault('titles', {})[name] = value
    if suffix:
        assert value.endswith('(' + suffix + ')'), value
    else:
        assert '(J / K)' not in value and 'Numpad7' not in value, value


def learn_storm_bolt():
    before = snapshot('before-learning')
    assert before['skills'][0] == 0 and before['points'] > 0
    browser('press', 'o')
    game_wait('!!w.document.querySelector(\'[data-command="learn-0"]\')')
    title('learning', '[data-command="learn-0"]', 'U / I')
    idle_key('t')
    assert game('w.dota.inspect().match.hero.skills[0]') == 0
    assert game('!!w.document.querySelector(\'[data-command="learn-0"]\')')
    browser('press', 'u')
    game_wait('w.dota.inspect().match.hero.skills[0]===1', 5000)
    learned = snapshot('learned', lambda row: row['skills'][0] == 1)
    assert learned['sequence'] == before['sequence'] + 1 and learned['points'] == before['points'] - 1
    assert [row['command'] for row in input_record()['actions']].count('learn') == 1
    return learned


def remapped_keys():
    title('changed-item', '[data-item="0"]', 'J / K')
    title('changed-skill', '[data-command="cast-0"]', 'U / I')
    idle_key('Numpad7')
    idle_key('j', 'item', 'changed-item')
    idle_key('k', 'item')
    idle_key('t')
    idle_key('u', 'cast', 'changed-skill')
    idle_key('i', 'cast')


def parent_focus():
    before = game('w.dota.inspect().input.sequence')
    assert not input_record()['forwarded']
    click('header.topbar .nav-active')
    wait('document.activeElement===document.querySelector(' + json.dumps(frame) + ')', 4500)
    idle_key('j', 'item')
    assert not input_record()['forwarded']
    browser('focus', '[data-fullscreen-board]')
    wait('document.activeElement===document.querySelector("[data-fullscreen-board]")', 4500)
    browser('press', 'j')
    game_wait('w.dota.inspect().targeting.intent==="item"', 3500)
    focus_game()
    game_wait('w.dota.inspect().targeting.intent===null', 3500)
    assert input_record()['forwarded'] == ['item1']
    assert game('w.dota.inspect().input.sequence') == before
    report['focus'] = {'backgroundRestored': True, 'frameForwarded': 0, 'boardForwarded': 1, 'gameOperations': 0}


def clear_keys(saved):
    assert open_editor() == saved
    assert key_text('item1') == 'J / K' and key_text('skill1') == 'U / I'
    for action in ['skill1', 'item1']:
        click(action_button(action, 'clear'))
    empty = save('cleared')
    button_labels('cleared', '未绑定', '英雄原键')
    assert empty['revision'] > saved['revision']
    for action in ['skill1', 'item1']:
        assert empty['keyboard'][action] == '' and not empty['alternates'].get(action)
    close_editor()
    title('cleared-item', '[data-item="0"]', None)
    title('cleared-skill', '[data-command="cast-0"]', 'T')
    for key in ['Numpad7', 'j', 'k', 'u', 'i']:
        idle_key(key)
    idle_key('t', 'cast', 'native-storm-bolt')
    return empty


def reset_profile(initial, empty):
    assert open_editor() == empty
    click('.controller-actions button.secondary')
    restored = save('restored')
    button_labels('restored', 'Numpad7', '英雄原键')
    assert restored['revision'] > empty['revision'] and restored['keyboard'] == initial['keyboard']
    assert '7' in key_text('item1')
    for action in ['skill1', 'item1']:
        assert not restored['alternates'].get(action)
    mobile_editor()
    close_editor()
    title('restored-item', '[data-item="0"]', 'Numpad7')
    title('restored-skill', '[data-command="cast-0"]', 'T')
    idle_key('q')
    idle_key('Numpad7', 'item', 'restored-item')
    idle_key('t', 'cast')
    idle_key('j')
    idle_key('i')


def final_inspection():
    summary = game('''(()=>{
      const s=w.dota.inspect();
      return {hero:s.match.hero.key,skills:s.match.hero.skills,errors:s.errors,frame:s.match.frame,sequence:s.input.sequence,
        pending:s.network.pending,maxBytes:s.network.maxPayloadBytes,lateAssets:s.lateAssetRequests};
    })()''')
    assert not summary['errors'] and not summary['lateAssets'] and not summary['pending'], summary
    assert 0 < summary['maxBytes'] <= 20 and summary['skills'][0] == 1, summary
    return summary


host_file = host_out / 'server.json'
stamp = host_file.stat().st_mtime_ns if host_file.is_file() else None
host = None
opened = False
try:
    stage('host-start')
    with (out / 'host.log').open('w') as log:
        host = subprocess.Popen(['go', 'test', './games/dota/tests', '-run', '^TestPlatformBrowserHost$', '-count=1', '-v'], cwd=root, env=env, stdout=log, stderr=subprocess.STDOUT)
    deadline = time.monotonic() + 300
    while not host_file.is_file() or host_file.stat().st_mtime_ns == stamp:
        if host.poll() is not None or time.monotonic() > deadline:
            raise RuntimeError('Platform test host did not become ready')
        time.sleep(.2)
    origin = json.loads(host_file.read_text())['url']
    assert urlsplit(origin).hostname == '127.0.0.1' and urlsplit(origin).scheme == 'http'
    stage('authenticated-platform-room')
    opened = True
    room_id = platform_room()
    ready()
    stage('pick-sven-and-purchase-observer')
    buy_ward()
    first = snapshot('ward-bought', lambda row: row['inventory'][0] and row['inventory'][0]['id'] == 'I05G')
    assert first['inventory'][0]['charges'] == 2
    idle_key('7')
    idle_key('Numpad7', 'item', 'default-item')
    stage('platform-editor')
    defaults = setting_checks()
    labels = defaults['labels']
    changed = custom_profile(defaults)
    stage('remapped-learning')
    learned = learn_storm_bolt()
    remapped_keys()
    parent_focus()
    current = snapshot('after-aiming')
    assert current['sequence'] == learned['sequence'] and current['mana'] == learned['mana']
    assert current['cooldowns'] == learned['cooldowns'] and current['inventory'] == learned['inventory']
    report['inputs'].append(input_record())
    report['preReload'] = final_inspection()
    stage('reload-authenticated-match')
    browser('reload')
    ready()
    focus_game()
    assert profile() == changed
    recovered = snapshot('recovered')
    assert recovered['hero'] == learned['hero'] and recovered['sequence'] == learned['sequence']
    assert recovered['inventory'] == learned['inventory'] and recovered['skills'] == learned['skills']
    remapped_keys()
    stage('place-real-ward-with-alternate')
    place_ward()
    placed = snapshot('ward-placed', lambda row: row['wards'] == recovered['wards'] + 1)
    assert placed['sequence'] == recovered['sequence'] + 1 and placed['inventory'][0]['charges'] == 1
    assert [row['command'] for row in input_record()['actions']] == ['usePoint']
    stage('clear-and-restore-controller')
    cleared = clear_keys(changed)
    reset_profile(defaults, cleared)
    final = snapshot('final')
    assert final['sequence'] == placed['sequence'] and final['inventory'] == placed['inventory']
    assert final['cooldowns'] == placed['cooldowns'] and placed['mana'] <= final['mana'] <= final['maxMana']
    report['inputs'].append(input_record())
    report['final'] = final_inspection()
    report['passed'] = True
except Exception as error:
    report['failure'] = {'type': type(error).__name__, 'stage': report['stages'][-1]}
    if opened:
        try:
            report['last'] = ev('''(()=>{
              const frame=document.querySelector('iframe[title="DotA 战场"]'),w=frame?.contentWindow,s=w?.dota?.inspect(),d=document.querySelector(".controller-settings");
              return {dialog:!!d,model:d?.querySelector("[data-controller-model]")?.value,recording:!!d?.querySelector(".recording"),
                editorError:d?.querySelector(".controller-error")?.textContent,focused:document.activeElement===frame,fullscreen:!!document.querySelector("[data-room-fullscreen]"),
                game:s&&{intent:s.targeting,hero:s.match?.hero?.key,skills:s.match?.hero?.skills,inventory:s.match?.hero?.inventory?.map(e=>e&&e.id),actions:s.input?.sequence,frame:s.match?.frame,actor:s.match?.actor,selected:s.selection?.battleId},
                events:window.roomEvidence,app:document.querySelector("#root")?.childElementCount,frames:document.querySelectorAll("iframe").length,
                login:!!document.querySelector("input[type=password]"),modals:document.querySelectorAll("[role=dialog]").length,
                settingsResources:performance.getEntriesByType("resource").filter(r=>/Settings-|controllers|Controller-/.test(r.name)).map(r=>({path:new URL(r.name).pathname,status:r.responseStatus,bytes:r.transferSize}))};
            })()''')
            if report['last']['dialog'] or report['last'].get('game'):
                capture('failure', dialog if report['last']['dialog'] else frame)
        except Exception:
            pass
    raise
finally:
    (out / 'result.json').write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
    if opened:
        try:
            browser('close')
        except Exception:
            pass
    if host and host.poll() is None:
        (host_out / 'stop').touch()
        try:
            host.wait(timeout=20)
        except subprocess.TimeoutExpired:
            host.terminate()
            host.wait(timeout=10)
    profile_dir = out / 'profile'
    if profile_dir.is_dir() and not profile_dir.is_symlink() and not (profile_dir / 'SingletonLock').is_symlink() and profile_dir.resolve().is_relative_to(out):
        shutil.rmtree(profile_dir)
print(json.dumps({'passed': report['passed'], 'screenshots': len(report['screenshots']), 'intentChecks': len(report['intents'])}))
