import ast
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
out = root / '.local/dota/validation/inventory-room'
host_out = root / '.local/dota/validation/platform/browser'
for path in [out, host_out, *(out / name for name in ['profile', 'home', 'config', 'tmp', 's', 'cache', 'go-build', 'go-mod', 'go-path', 'go-tmp'])]:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(out / 'home'), TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(out), AGENT_BROWSER_NO_VERSION_CHECK='1', GOTOOLCHAIN='local', GOCACHE=str(out / 'go-build'), GOMODCACHE=str(out / 'go-mod'), GOPATH=str(out / 'go-path'), GOTMPDIR=str(out / 'go-tmp'), GOTELEMETRY='off', DOTA_PLATFORM_BROWSER='1')
proxies = [root / '.local/dota/cache/go-mod/cache/download', root / '.local/go-mod/cache/download']
env['GOPROXY'] = ','.join([path.as_uri() for path in proxies if path.is_dir()] + ['off'])
session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dotabag'], cwd=out, env=env, text=True).strip()
frame = 'iframe[title="DotA 战场"]'
dialog = '.controller-settings'
env['GOSUMDB'] = 'off'
report = {'passed': False, 'scope': 'Authenticated DotA platform room, original shop, mouse and keyboard events in one browser. No direct gameplay injection, native runtime or physical devices.', 'stages': [], 'settings': {}, 'snapshots': {}, 'screenshots': {}, 'inputs': [], 'carried': [], 'hotkeys': [], 'cooldowns': {}}
asset_data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
ward, dust = 'I05G', 'I0GH'
catalog = asset_data['itemCatalog']
dust_group = catalog[dust]['cooldownGroup']
dust_duration = catalog[dust]['active']['cooldownMs']
assert dust_duration == 60000 and catalog[dust]['initialCharges'] == 2
assert catalog[ward]['initialCharges'] == 2
item_ids = sorted(catalog)


def load_platform_helpers():
    path = Path(__file__).with_name('controller_room_browser.py')
    source = ast.parse(path.read_text(), str(path))
    names = set('stage browser ev wait game game_wait eventually scroll_center click point_click frame_click exit_fullscreen watch_inputs input_record platform_room ready profile open_editor action_button key_text rebind save ground_cursor focus_game close_editor'.split())
    helpers = [statement for statement in source.body if isinstance(statement, ast.FunctionDef) and statement.name in names]
    assert {definition.name for definition in helpers} == names
    exec(compile(ast.Module(body=helpers, type_ignores=[]), str(path), 'exec'), globals())


load_platform_helpers()


def capture(name, selector=frame):
    rect = ev('(()=>{const b=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect(),x=Math.max(0,Math.ceil(b.x)),y=Math.max(0,Math.ceil(b.y));return [x,y,Math.floor(Math.min(b.right,innerWidth))-x,Math.floor(Math.min(b.bottom,innerHeight))-y]})()')
    x, y, width, height = rect
    file, raw = out / (name + '.png'), out / 'tmp/surface.png'
    try:
        browser('screenshot', raw)
        if shutil.which('sips', path=env['PATH']):
            command = ['sips', '-c', str(height), str(width), '--cropOffset', str(y), str(x), raw, '--out', file]
        else:
            command = ['convert', raw, '-crop', f'{width}x{height}+{x}+{y}', '+repage', file]
        subprocess.run(command, cwd=out, env=env, check=True, capture_output=True, timeout=15)
    finally:
        raw.unlink(missing_ok=True)
    body = file.read_bytes()
    assert int.from_bytes(body[16:20], 'big') == width and int.from_bytes(body[20:24], 'big') == height
    report['screenshots'][file.name] = {'width': width, 'height': height, 'sha256': hashlib.sha256(body).hexdigest()}


def cdp(action, *args):
    result = subprocess.run(['node', str(root / 'games/dota/tests/inventory_room_input.mjs'), browser('get', 'cdp-url'), origin, action, *args], env=env, cwd=out, capture_output=True, text=True, timeout=20)
    if result.returncode:
        raise RuntimeError('Inventory keyboard or screenshot capture failed')


def monitor():
    ready()
    ev('''(()=>{
      const f=document.querySelector('iframe[title="DotA 战场"]'),events=[],mouse=[],changes=[],presses=new Map();
      for(const kind of ["blur","resize"])f.contentWindow.addEventListener(kind,()=>changes.push({kind,intent:f.contentWindow.dota.inspect().targeting.intent,at:Math.round(performance.now())}));
      f.contentWindow.addEventListener("pointerdown",e=>{
        const element=e.target.closest("button"),entry={button:e.button,slot:element?.dataset.item,command:element?.dataset.command,trusted:e.isTrusted,intent:f.contentWindow.dota.inspect().targeting.intent};
        mouse.push(entry);
        presses.set(e.pointerId,{element,entry});
      },true);
      f.contentWindow.addEventListener("pointerup",e=>{
        const press=presses.get(e.pointerId);
        if(!press)return;
        const current=e.target.closest("button");
        press.entry.releasedOn=current?.dataset.command;
        press.entry.sameElement=press.element===current;
        press.entry.removed=!!press.element&&!press.element.isConnected;
        presses.delete(e.pointerId);
      },true);
      f.contentWindow.addEventListener("click",e=>{
        if(mouse.length)mouse.at(-1).clicked=e.target.closest("button")?.dataset.command;
      },true);
      window.addEventListener("message",e=>{
        if(e.origin!==location.origin||e.source!==f.contentWindow||e.data?.type!=="operation")return;
        const {sequence,command,arg=0,unit,x,y,target}=e.data.value;
        events.push({sequence,command,arg,unit,x,y,target});
      });
      window.inventoryEvidence={events,mouse,changes};
      return true;
    })()''')


def record_inputs():
    evidence = input_record()
    pointer = ev('window.inventoryEvidence')
    assert not evidence['problems'] and pointer['mouse'] and all(row['trusted'] for row in pointer['mouse']), pointer
    network = game('w.dota.inspect().network')
    assert network['pending'] == 0 and network['maxPayloadBytes'] <= 20
    assert game('!w.dota.inspect().errors.length&&w.dota.inspect().lateAssetRequests===0')
    assert len(evidence['actions']) == len(pointer['events'])
    report['inputs'].append({'keys': evidence['keys'], **pointer, 'maxBytes': network['maxPayloadBytes'], 'bytes': {row['type']: row['bytes'] for row in network['messages']}})


def authority():
    return ev('fetch(' + json.dumps('/api/rooms/' + room_id + '/sync') + ''').then(r=>r.json()).then(({data:d})=>{
      const h=d.state.units.find(u=>u.id===d.actor+1);
      return {phase:d.state.phase,frame:d.state.frame,started:d.state.started,actor:d.actor,sequence:d.state.sequences[d.actor],hero:h?.key,team:h?.team,x:h?.x/256,y:h?.y/256,order:h?.order?.type??null,
        inventory:h?.inventory,deadline:h?.itemCooldowns,windows:h?.skillState?.itemCooldowns,
        pending:d.state.pending?.filter(order=>order.actor===d.actor).length??0,
        wards:d.state.units.filter(u=>u.kind==="summoned"&&u.key==="o004"&&u.team===h?.team&&u.hp>0).length,
        drops:d.state.drops.filter(item=>["I05G","I0GH"].includes(item.itemId)).map(item=>({id:item.id,itemId:item.itemId,charges:item.charges,x:item.x/256,y:item.y/256,acquiredAtMs:item.entry?.acquiredAtMs}))};
    })''')


def snapshot(name, slots, sequence=None, ground=False, applied=None):
    game_wait('w.dota.inspect().network.pending===0')
    expected = list(slots) + [None] * (6 - len(slots))

    def matching(value):
        return not value['pending'] and (sequence is None or value['sequence'] == sequence) and [entry and entry['id'] for entry in value['inventory']] == expected and len(value['drops']) == int(ground) and (not applied or applied(value))

    result = eventually(authority, matching, name, 8)
    report['snapshots'][name] = result
    assert result['hero'] == 'sven' and result['actor'] == 0 and result['phase'] == 'playing'
    actual = game('w.dota.inspect().match.hero.inventory.map(entry=>entry?.id??null)')
    assert actual == expected, (actual, expected)
    ids = [entry for entry in result['inventory'] if entry] + [{'id': item['itemId'], 'charges': item['charges']} for item in result['drops']]
    assert sorted(item['id'] for item in ids) == sorted([ward, dust])
    assert result['wards'] in [0, 1]
    assert next(item['charges'] for item in ids if item['id'] == ward) == 2 - result['wards']
    assert next(item['charges'] for item in ids if item['id'] == dust) == (1 if result.get('deadline', {}).get(dust_group) else 2)
    return result


def equipment_title(slot, ident, expected):
    selector = json.dumps('[data-item="' + str(slot) + '"]')
    value, label, native = game('(()=>{const button=w.document.querySelector(' + selector + ');return [button.dataset.tooltipTitle,button.getAttribute("aria-label"),button.hasAttribute("title")]})()')
    assert not native and value == label == catalog[ident]['name'] + ' (' + expected + ')', (value, label, native)
    return value


def shop():
    point_click(game('w.dota.inspect().taverns.find(t=>t.type==="n01B").screen'))
    frame_click('[data-command="pick-sven"]')
    game_wait('w.dota.inspect().match.phase==="playing"', 15000)
    browser('press', 'Home')
    point_click(game('''(()=>{const o=w.dota.inspect().visibleObjects.find(o=>o.id==="II0"),r=w.document.querySelector(".dota-minimap").getBoundingClientRect();return [r.x+(o.x+8192)*r.width/16384,r.y+(8192-o.y)*r.height/16384]})()'''))
    point_click(game('w.dota.inspect().visibleObjects.find(o=>o.id==="II0").screen'))
    for slot, code in enumerate([ward, dust]):
        frame_click('[data-command="buy-' + code + '"]')
        game_wait('w.dota.inspect().match.hero.inventory[' + str(slot) + ']?.id===' + json.dumps(code), 5500)
        confirmed = eventually(authority, lambda row: row['inventory'][slot] and row['inventory'][slot]['id'] == code, 'Confirm purchase ' + code, 6)
        report['snapshots']['buy-' + code] = confirmed
        game_wait('w.dota.inspect().network.pending===0&&w.dota.inspect().network.confirmedFrame>=' + str(confirmed['frame']), 5000)
    focus_game()


def press(code, expected=None):
    ground_cursor()
    before = game('w.dota.inspect().input.sequence')
    if code.startswith('Numpad'):
        cdp('numpad', code[-1])
    else:
        browser('press', code[3:].lower())
    game_wait('w.dota.inspect().targeting.intent===' + json.dumps(expected), 3000)
    sample = game('''(async()=>{
      for(let i=0;i<3;i++)await new Promise(r=>w.requestAnimationFrame(r));
      const s=w.dota.inspect();
      return {target:s.targeting,sequence:s.input.sequence};
    })()''')
    last = ev('window.roomEvidence.keys.at(-1)')
    assert last['trusted'] and last['source'] == 'battle' and last['code'] == code, last
    assert sample['target']['intent'] == expected and sample['sequence'] == before, sample
    report['hotkeys'].append({'code': code, 'expected': expected, **sample})
    if expected:
        browser('press', 'Escape')
        game_wait('w.dota.inspect().targeting.intent===null', 2500)


def slot_click(slot, button='left'):
    query = json.dumps('[data-item="' + str(slot) + '"]')
    point = game('(()=>{const el=w.document.querySelector(' + query + ');if(!el||el.disabled)throw Error("Unavailable inventory slot");const r=el.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()')
    point_click(point, button)


def carrying():
    return game('''(async()=>{
      for(let i=0;i<3;i++)await new Promise(resolve=>w.requestAnimationFrame(resolve));
      const s=w.dota.inspect(),icon=w.document.querySelector(".dota-game canvas.dota-carried-item");
      const visible=!!icon&&!icon.hidden&&icon.getBoundingClientRect().width>0&&w.getComputedStyle(icon).visibility!=="hidden";
      const raw=visible&&icon.getContext("2d")?.getImageData(0,0,icon.width,icon.height).data;
      return {target:s.targeting,selected:s.selection?.battleId,sequence:s.input.sequence,visible,
        pixels:raw?raw.filter((v,i)=>i%4===3&&v!==0).length:0,
        slots:Array.from(w.document.querySelectorAll("[data-item]"),b=>Number(b.dataset.item)).sort()};
    })()''')


def take(slot, ident, name):
    before = game('w.dota.inspect().input.sequence')
    slot_click(slot, 'right')
    ground_cursor()
    proof = carrying()
    report['carried'].append({'stage': name, **proof})
    capture(name)
    assert proof['target']['intent'] == 'inventory' and proof['target'].get('carried') == {'unit': 1, 'slot': slot, 'itemId': ident}, proof
    assert proof['selected'] == 1 and proof['visible'] and proof['pixels'] > 16 and proof['sequence'] == before
    assert proof['slots'] == list(range(6)), proof
    assert carrying()['target']['carried'] == proof['target']['carried'], 'Capture changed inventory state'


def released():
    game_wait('w.dota.inspect().targeting.intent===null&&w.dota.inspect().targeting.carried===null', 3000)
    current = carrying()
    assert not current['visible'] and current['selected'] == 1


def encoded(ident, source, target=0):
    return (item_ids.index(ident) + 1) * 64 + source * 8 + target


def operation(command, sequence, arg=None):
    sent = ev('window.inventoryEvidence.events.at(-1)')
    assert sent['command'] == command and sent['sequence'] == sequence, sent
    if arg is not None:
        assert sent['arg'] == arg and sent['unit'] == 1, sent
    game_wait('w.dota.inspect().network.messages.some(m=>m.type===' + json.dumps(command) + '&&m.bytes<=20)', 3500)
    size = game('w.dota.inspect().network.messages.findLast(m=>m.type===' + json.dumps(command) + ').bytes')
    report.setdefault('receipts', []).append({**sent, 'bytes': size})
    assert 0 < size <= 20
    return sent


def cooldown(name, slot, data):
    expected = report['snapshots']['dust-used']['windows'][dust_group]
    assert data['windows'][dust_group] == expected and data['deadline'][dust_group] == expected['untilMs']
    assert expected['untilMs'] - expected['beginMs'] == dust_duration
    game_wait('w.dota.inspectCooldown("item",' + str(slot) + ').maskPixels>0', 3500)
    overlay = game('w.dota.inspectCooldown("item",' + str(slot) + ')')
    report['cooldowns'][name] = overlay
    assert not overlay['errors'] and overlay['painted'] and overlay['item'] == dust
    assert overlay['beginMs'] == expected['beginMs'] and overlay['untilMs'] == expected['untilMs']
    assert overlay['durationMs'] == dust_duration and overlay['remainingMs'] > 0


def ground(away=False):
    return game('''(()=>{
      const s=w.dota.inspect(),h=s.hero;
      for(const [x,y]of ''' + ('[[-6570,-6784],[-6590,-6900],[-6600,-6630],[-7060,-6820]]' if away else '[[h.x-90,h.y-52],[h.x-118,h.y],[h.x+100,h.y-66],[h.x,h.y-110]]') + '''){
        const p=w.dota.inspectTerrain(x,y).screen;
        if(p[0]<20||p[0]>w.innerWidth-20||p[1]<20||p[1]>w.innerHeight*.67||w.dota.inspectPick(...p))continue;
        if(s.visibleObjects.some(o=>Math.hypot(o.screen[0]-p[0],o.screen[1]-p[1])<32))continue;
        return p;
      }
      throw Error("No open ground near Sven");
    })()''')


def pickup_pixel(drop):
    return game('''(()=>{
      const item=w.dota.inspect().visibleObjects.find(o=>o.groundItem?.id===''' + str(drop['id']) + ''');
      if(!item)throw Error("Ground item not rendered");
      for(const [x,y] of [item.selectionScreen,item.screen,w.dota.inspectTerrain(item.x,item.y).screen]){
        for(const dy of [0,5,-5,10,-10,15,-15,22,-22])for(const dx of [0,5,-5,10,-10,15,-15]){
          const a=Math.round(x+dx),b=Math.round(y+dy);
          if(w.dota.inspectPick(a,b)?.id===item.id)return [a,b];
        }
      }
      throw Error("No ground item pixel");
    })()''')


def use_observer():
    point = game('''(()=>{
      const s=w.dota.inspect(),h=s.hero;
      for(const [dx,dy]of [[240,0],[0,240],[-240,0],[0,-240],[200,200],[200,-200],[-200,200],[-200,-200],[360,0],[0,360],[-360,0],[0,-360]]){
        const p=w.dota.inspectTerrain(h.x+dx,h.y+dy).screen;
        if(p[0]<20||p[0]>w.innerWidth-20||p[1]<20||p[1]>w.innerHeight*.67||w.dota.inspectPick(...p))continue;
        if(s.visibleObjects.some(o=>Math.hypot(o.screen[0]-p[0],o.screen[1]-p[1])<90))continue;
        return p;
      }
      throw Error("No clear ground for Observer Ward");
    })()''')
    cdp('numpad', '7')
    game_wait('w.dota.inspect().targeting.intent==="item"', 3000)
    point_click(point)
    game_wait('w.dota.inspect().match.hero.inventory[0]?.charges===1', 5000)


def reload_game():
    record_inputs()
    browser('reload')
    monitor()
    focus_game()


def run_inventory():
    global labels
    monitor()
    stage('shop-and-default-key')
    shop()
    owned = snapshot('bought', [ward, dust])
    report['settings']['baseline'] = [equipment_title(0, ward, 'Numpad7'), equipment_title(1, dust, 'Numpad8')]
    press('Numpad7', 'item')
    stage('pickup-and-cancellation')
    take(0, ward, 'carry-escape')
    browser('press', 'Escape')
    released()
    take(1, dust, 'carry-right-cancel')
    point_click(ground(), 'right')
    released()
    unchanged = snapshot('cancelled', [ward, dust], owned['sequence'])
    assert unchanged['inventory'] == owned['inventory'] and [unchanged['x'], unchanged['y']] == [owned['x'], owned['y']]
    stage('remapped-inventory-key')
    initial = open_editor()
    labels = initial['labels']
    rebind('item2', 'j')
    changed = save('item2')
    assert changed['keyboard']['item2'] == 'KeyJ'
    close_editor()
    equipment_title(1, dust, 'J')
    press('Numpad8')
    stage('drop-and-reconnect')
    take(0, ward, 'carry-drop')
    point_click(ground())
    released()
    dropped = snapshot('dropped', [None, dust], owned['sequence'] + 1, True)
    sent = operation('unitDropItem', dropped['sequence'], encoded(ward, 0))
    drop = dropped['drops'][0]
    assert drop['itemId'] == ward and drop['charges'] == 2
    assert (drop['x'], drop['y']) == (sent['x'], sent['y'])
    assert drop['acquiredAtMs'] == owned['inventory'][0]['acquiredAtMs']
    capture('ground')
    reload_game()
    recovered = snapshot('reconnected-ground', [None, dust], dropped['sequence'], True)
    assert recovered['drops'] == [drop]
    assert profile()['keyboard']['item2'] == 'KeyJ'
    stage('walk-to-ground-item')
    point_click(ground(True), 'right')
    distance = lambda row: (row['x'] - drop['x']) ** 2 + (row['y'] - drop['y']) ** 2
    eventually(authority, lambda row: distance(row) > 260 ** 2, 'Walk away from dropped item', 7)
    browser('press', 's')
    away = snapshot('away', [None, dust], recovered['sequence'] + 2, True)
    assert distance(away) > 230 ** 2
    point_click(pickup_pixel(drop), 'right')
    picked = snapshot('picked-up', [ward, dust], away['sequence'] + 1)
    sent = operation('pickup', picked['sequence'])
    assert sent['target'] == drop['id'] and distance(picked) < 150.5 ** 2
    assert picked['inventory'][0]['charges'] == 2
    assert picked['inventory'][0]['acquiredAtMs'] == drop['acquiredAtMs']
    capture('picked-up')
    stage('use-picked-ward-and-dust')
    use_observer()
    placed = snapshot('ward-placed', [ward, dust], picked['sequence'] + 1, applied=lambda value: value['wards'] == 1 and value['inventory'][0]['charges'] == 1)
    operation('usePoint', placed['sequence'])
    assert placed['wards'] == 1 and placed['inventory'][0]['charges'] == 1
    browser('press', 'j')
    used = snapshot('dust-used', [ward, dust], placed['sequence'] + 1, applied=lambda value: value['inventory'][1]['charges'] == 1 and dust_group in value['deadline'])
    operation('use', used['sequence'])
    assert used['inventory'][1]['charges'] == 1
    lock = asset_data['inventoryOrders']['profiles'][dust]['lockSeconds']
    assert lock == 60
    assert used['inventory'][1]['dropUntil'] == used['started'] + (used['windows'][dust_group]['beginMs'] // 1000 + lock) * 20
    cooldown('original-slot', 1, used)
    stage('empty-slot-and-exchange')
    take(0, ward, 'carry-empty-slot')
    slot_click(5)
    released()
    moved = snapshot('empty-slot', [None, dust, None, None, None, ward], used['sequence'] + 1)
    operation('unitSwapItem', moved['sequence'], encoded(ward, 0, 5))
    assert moved['inventory'][5] == used['inventory'][0]
    cooldown('after-empty', 1, moved)
    equipment_title(5, ward, 'Numpad2')
    press('Numpad7')
    press('Numpad2', 'item')
    take(1, dust, 'carry-exchange')
    slot_click(5)
    released()
    swapped = snapshot('occupied-slot', [None, ward, None, None, None, dust], moved['sequence'] + 1)
    operation('unitSwapItem', swapped['sequence'], encoded(dust, 1, 5))
    assert swapped['inventory'][5] == used['inventory'][1] and swapped['inventory'][1] == used['inventory'][0]
    cooldown('after-swap', 5, swapped)
    assert not game('w.dota.inspectCooldown("item",1).maskPixels')
    report['settings']['swapped'] = [equipment_title(1, ward, 'J'), equipment_title(5, dust, 'Numpad2')]
    press('KeyJ', 'item')
    press('Numpad2')
    capture('swapped')
    stage('gi0-drop-protection')
    take(5, dust, 'carry-protected')
    before = ev('window.inventoryEvidence.events.length')
    point_click(ground())
    locked = carrying()
    report['dropProtection'] = locked
    assert locked['visible'] and locked['pixels'] > 16
    assert locked['target']['intent'] == 'inventory' and locked['target']['carried'] == {'unit': 1, 'slot': 5, 'itemId': dust}
    assert locked['sequence'] == swapped['sequence'] and ev('window.inventoryEvidence.events.length') == before
    capture('protected-no-drop')
    browser('press', 'Escape')
    released()
    protected = snapshot('protected', [None, ward, None, None, None, dust], swapped['sequence'])
    assert protected['inventory'] == swapped['inventory']
    assert protected['inventory'][5]['dropUntil'] > protected['frame']
    cooldown('protected', 5, protected)
    stage('reconnect-restored-inventory')
    reload_game()
    final = snapshot('reconnected-bag', [None, ward, None, None, None, dust], swapped['sequence'])
    assert final['inventory'] == swapped['inventory']
    cooldown('restored', 5, final)
    equipment_title(5, dust, 'Numpad2')
    equipment_title(1, ward, 'J')
    press('Numpad7')
    press('KeyJ', 'item')
    assert authority()['sequence'] == final['sequence']
    capture('restored')
    record_inputs()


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
    run_inventory()
    report["passed"] = True
except Exception as error:
    report['failure'] = {'type': type(error).__name__, 'stage': report['stages'][-1]}
    if opened:
        try:
            report['last'] = ev('''(()=>{
              const frame=document.querySelector('iframe[title="DotA 战场"]'),w=frame?.contentWindow,s=w?.dota?.inspect(),d=document.querySelector(".controller-settings");
              return {dialog:!!d,model:d?.querySelector("[data-controller-model]")?.value,recording:!!d?.querySelector(".recording"),
                editorError:d?.querySelector(".controller-error")?.textContent,focused:document.activeElement===frame,fullscreen:!!document.querySelector("[data-room-fullscreen]"),
                game:s&&{intent:s.targeting,hero:s.match?.hero?.key,skills:s.match?.hero?.skills,inventory:s.match?.hero?.inventory?.map(e=>e&&e.id),actions:s.input?.sequence,frame:s.match?.frame,actor:s.match?.actor,selected:s.selection?.battleId},
                events:window.roomEvidence,inventoryEvidence:window.inventoryEvidence,app:document.querySelector("#root")?.childElementCount,frames:document.querySelectorAll("iframe").length,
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
print(json.dumps({'passed': report['passed'], 'screenshots': len(report['screenshots']), 'intentChecks': len(report['hotkeys'])}))
