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
out = root / '.local/dota/validation/command-tips/room'
host_out = root / '.local/dota/validation/platform/browser'
for path in [out, host_out, *(out / name for name in ['profile', 'home', 'config', 'tmp', 's', 'cache', 'go-build', 'go-mod', 'go-path', 'go-tmp'])]:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(out / 'home'), TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(out), AGENT_BROWSER_NO_VERSION_CHECK='1', GOTOOLCHAIN='local', GOCACHE=str(out / 'go-build'), GOMODCACHE=str(out / 'go-mod'), GOPATH=str(out / 'go-path'), GOTMPDIR=str(out / 'go-tmp'), GOTELEMETRY='off', DOTA_PLATFORM_BROWSER='1')
proxies = [root / '.local/dota/cache/go-mod/cache/download', root / '.local/go-mod/cache/download']
env['GOPROXY'] = ','.join([path.as_uri() for path in proxies if path.is_dir()] + ['off'])
session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dotatips'], cwd=out, env=env, text=True).strip()
frame = 'iframe[title="DotA 战场"]'
dialog = '.controller-settings'
env['GOSUMDB'] = 'off'
report = {'passed': False, 'scope': 'Authenticated two-seat DotA platform match, original shop and skill menus. Chromium trusted mouse and keyboard events. No hardware or native Warcraft desktop observations.', 'stages': [], 'settings': {}, 'screenshots': {}, 'tips': {}, 'snapshots': {}}
combat_bytes = (root / '.local/dota/assets/combat.json').read_bytes()
data = json.loads(combat_bytes)
report['combatSha256'] = hashlib.sha256(combat_bytes).hexdigest()


def helpers(file, selection):
    path = Path(__file__).with_name(file)
    source = ast.parse(path.read_text(), str(path))
    names = set(selection.split())
    subset = [entry for entry in source.body if isinstance(entry, ast.FunctionDef) and entry.name in names]
    assert {entry.name for entry in subset} == names
    exec(compile(ast.Module(body=subset, type_ignores=[]), str(path), 'exec'), globals())


helpers('controller_room_browser.py', 'stage browser ev wait game game_wait eventually scroll_center click point_click frame_click exit_fullscreen watch_inputs input_record platform_room ready profile open_editor action_button key_text rebind save ground_cursor focus_game close_editor')
helpers('inventory_room_browser.py', 'capture')


def observe():
    ready()
    ev('''(()=>{
      const f=document.querySelector('iframe[title="DotA 战场"]'),w=f.contentWindow,log={moves:0,blur:0,untrusted:0};
      w.addEventListener("pointermove",event=>{log.moves++;if(!event.isTrusted)log.untrusted++;},true);
      w.addEventListener("blur",()=>log.blur++);
      window.commandTipLog=log;
      return true;
    })()''')


def authority():
    return ev('fetch(' + json.dumps('/api/rooms/' + room_id + '/sync') + ''').then(r=>r.json()).then(({data:d})=>{
      const h=d.state.units.find(u=>u.id===d.actor+1);
      return {phase:d.state.phase,frame:d.state.frame,actor:d.actor,sequence:d.state.sequences[d.actor],hero:h?.key,team:h?.team,skills:h?.skills,
        pending:d.state.pending.filter(q=>q.actor===d.actor).length,gold:h?.gold,mana:h?.mana,maxMana:h?.maxMana,cooldowns:h?.cooldowns,
        windows:h?.skillState?.cooldowns,inventory:h?.inventory?.map(item=>item&&{id:item.id,charges:item.charges})};
    })''')


def snapshot(name, ready):
    result = eventually(authority, lambda row: not row['pending'] and ready(row), name, 12)
    report['snapshots'][name] = result
    assert result['actor'] == 0 and result['hero'] == 'sven' and result['phase'] == 'playing', result
    game_wait('w.dota.inspect().network.pending===0&&w.dota.inspect().network.confirmedFrame>=' + str(result['frame']), 6500)
    return result


def command(action):
    return '[data-command="' + action + '"]'


def item(slot):
    return '[data-item="' + str(slot) + '"]'


def measure():
    return ev('''(()=>{
      const w=document.querySelector('iframe[title="DotA 战场"]').contentWindow,s=w.dota.inspect();
      const battle=w.performance.getEntriesByType("resource"),host=performance.getEntriesByType("resource").filter(r=>!new URL(r.name).pathname.startsWith("/api/"));
      return {frame:s.match.frame,sequence:s.input.sequence,intent:s.targeting.intent,actions:window.roomEvidence.actions.length,
        late:s.lateAssetRequests,battleRequests:battle.length,hostRequests:host.length,
        battleBytes:battle.reduce((n,r)=>n+r.transferSize,0),hostBytes:host.reduce((n,r)=>n+r.transferSize,0),...window.commandTipLog};
    })()''')


def check_unchanged(before, after):
    for field in ['sequence', 'intent', 'actions', 'late', 'battleRequests', 'battleBytes', 'hostRequests', 'hostBytes', 'untrusted']:
        assert before[field] == after[field], (field, before, after)
    assert after['moves'] > before['moves'] and not after['untrusted'] and not after['late']


def move_over(selector):
    query = json.dumps(selector)
    game_wait('!!w.document.querySelector(' + query + ')', 6000)
    position = ev('''(()=>{
      const f=document.querySelector('iframe[title="DotA 战场"]'),r=f.getBoundingClientRect();
      const control=f.contentDocument.querySelector(''' + query + '''),c=control.getBoundingClientRect();
      const x=Math.round(r.x+c.x+c.width/2),y=Math.round(r.y+c.y+c.height/2);
      return {x,y,uncovered:document.elementFromPoint(x,y)===f};
    })()''')
    assert position['uncovered'], position
    browser('mouse', 'move', position['x'] - 2, position['y'])
    browser('mouse', 'move', position['x'], position['y'])


def tip_state(selector):
    return game('''(async()=>{
      const doc=w.document,button=doc.querySelector(''' + json.dumps(selector) + '''),root=doc.querySelector(".dota-game");
      const get=()=>root.querySelector(".dota-command-tip");
      for(let i=0;i<45;i++){
        await new Promise(resolve=>w.requestAnimationFrame(resolve));
        const t=get();
        if(i>=2&&t&&!t.hidden&&t.getBoundingClientRect().width>0)break;
      }
      const tip=get(),box=tip?.getBoundingClientRect(),frame=root.getBoundingClientRect(),heading=tip?.querySelector("[data-tip-heading]");
      const colors=[...heading?.querySelectorAll("*")??[]].map(n=>({text:n.textContent.trim(),color:w.getComputedStyle(n).color}));
      const costs=Object.fromEntries([...(tip?.querySelectorAll("[data-cost]")??[])].map(n=>[n.dataset.cost,n.textContent.trim()]));
      const images=[...(tip?.querySelectorAll("canvas")??[])].map(canvas=>{
        const image=canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height);
        let pixels=0;
        for(let n=3;n<image.data.length;n+=4)if(image.data[n])pixels++;
        return {pixels,path:canvas.dataset.path??null,width:canvas.width,height:canvas.height};
      });
      return {title:button?.dataset.tooltipTitle??null,nativeTitle:button?.getAttribute("title")??null,aria:button?.getAttribute("aria-label")??null,described:!!tip?.id&&button?.getAttribute("aria-describedby")===tip.id,images,disabled:button?.disabled??null,
        count:root.querySelectorAll(".dota-command-tip").length,visible:!!tip&&!tip.hidden&&!!box.width&&!!box.height&&w.getComputedStyle(tip).visibility!=="hidden",
        heading:heading?.textContent?.trim()??"",colors,costs,text:tip?.innerText??"",content:tip?.textContent??"",
        geometry:tip&&{x:box.x,y:box.y,width:box.width,height:box.height,inside:box.left>=frame.left-1&&box.top>=frame.top-1&&box.right<=frame.right+1&&box.bottom<=frame.bottom+1,
          overflow:tip.scrollWidth>tip.clientWidth+1||tip.scrollHeight>tip.clientHeight+1,hitTest:w.getComputedStyle(tip).pointerEvents}};
    })()''')


def hidden():
    game_wait('(()=>{const tip=w.document.querySelector(".dota-game .dota-command-tip");return !tip||tip.hidden||!tip.getClientRects().length})()', 3200)


def normalized(text):
    return re.sub(r'\s+', ' ', text).strip()


def hover(name, selector, required, disabled=False, money=None, mana=None, binding='', blur=False):
    ground_cursor()
    hidden()
    before = measure()
    confirmed = authority()
    move_over(selector)
    tip = tip_state(selector)
    report['tips'][name] = tip
    capture(name)
    after = measure()
    server = authority()
    tip.update(before=before, after=after, authority=[confirmed['sequence'], server['sequence']])
    assert tip['visible'] and tip['count'] == 1, name
    assert tip['nativeTitle'] is None and tip['title'] and tip['aria'] and tip['described'], name
    assert any(not image['path'] and image['pixels'] > 50 for image in tip['images']), name
    assert tip['disabled'] == disabled, (name, tip['disabled'])
    assert tip['geometry']['inside'] and not tip['geometry']['overflow'] and tip['geometry']['hitTest'] == 'none', (name, tip['geometry'])
    assert tip['heading'] and not re.search(r'\|[cnr]|%d|<[^>]+,[^>]+>', tip['content'], re.I), name
    body = normalized(tip['text'])
    for phrase in required:
        assert normalized(phrase) in body, (name, phrase, body[:300])
    for kind, expected in [('gold', money), ('mana', mana)]:
        if expected is not None:
            assert str(expected) == tip['costs'].get(kind), (name, tip['costs'], expected)
            assert any(image['path'] == data['tooltipFrame']['icons'][kind] and image['pixels'] > 8 for image in tip['images']), name
    if binding:
        assert binding in tip['heading'], (name, tip['heading'], binding)
    check_unchanged(before, after)
    assert confirmed['sequence'] == server['sequence'] and not server['pending'], name
    if blur:
        browser('focus', '[data-fullscreen-board]')
        wait('window.commandTipLog.blur>' + str(after['blur']), 3000)
        hidden()
        lost = measure()
        assert lost['moves'] == after['moves'] and lost['actions'] == after['actions']
        tip['blur'] = lost
        focus_game()
    else:
        ground_cursor()
        hidden()
    assert not game('w.document.querySelector(' + json.dumps(selector) + ')?.hasAttribute("aria-describedby")')
    return tip


def visit_shop(ident):
    target = json.dumps(ident)
    point_click(game('''(()=>{const o=w.dota.inspect().visibleObjects.find(o=>o.id===''' + target + '''),r=w.document.querySelector(".dota-minimap").getBoundingClientRect();return [r.x+(o.x+8192)*r.width/16384,r.y+(8192-o.y)*r.height/16384]})()'''))
    point_click(game('w.dota.inspect().visibleObjects.find(o=>o.id===' + target + ').screen'))


def shop_card(ident, code):
    offer = next(offer for row in data['shopCatalog'] if row['id'] == ident for offer in row['offers'] if offer['itemId'] == code)
    card = data['commandTips']['shops'][offer['proxyId']]
    assert card['cost'] == offer['cost']
    title = re.sub(r'\|c[0-9a-f]{8}|\|r', '', card['tip'], flags=re.I)
    record = {'shop': ident, 'item': code, 'proxy': offer['proxyId'], 'title': title, 'price': offer['cost']}
    report.setdefault('shopCards', []).append(record)
    return record


def required_level(tip, level):
    assert '需要' in tip['text'] and re.search(r'英雄等级\s*[：:]?\s*' + str(level) + r'\b', normalized(tip['text'])), tip['text']


def configure():
    global labels
    current = open_editor()
    labels = current['labels']
    rebind('skill3', 'u')
    rebind('skill3', 'i', 'alternate')
    rebind('item1', 'j')
    rebind('item1', 'k', 'alternate')
    configured = save('remapped')
    assert configured['keyboard']['skill3'] == 'KeyU' and configured['alternates']['skill3'] == ['KeyI']
    assert configured['keyboard']['item1'] == 'KeyJ' and configured['alternates']['item1'] == ['KeyK']
    close_editor()


def cast_warcry():
    rank = data['abilities']['A2IS']['levels'][0]
    before = snapshot('precast', lambda row: row['skills'][2] == 1 and row['cooldowns'][2] == 0 and row['mana'] == row['maxMana'])
    game_wait('w.dota.inspect().match.frame%20>=2&&w.dota.inspect().match.frame%20<=8', 3500)
    game('''(()=>{
      const mana=w.document.querySelector(".dota-mana");
      w.castSamples=[Number(mana.textContent.split("/")[0])];
      const observer=new w.MutationObserver(()=>{
        const value=Number(mana.textContent.split("/")[0]);
        if(value!==w.castSamples.at(-1))w.castSamples.push(value);
      });
      observer.observe(mana,{subtree:true,characterData:true,childList:true});
      w.setTimeout(()=>observer.disconnect(),4000);
      return true;
    })()''')
    browser('press', 'u')
    cast = snapshot('cast', lambda row: row['cooldowns'][2] > row['frame'])
    window = cast['windows']['2']
    assert cast['sequence'] == before['sequence'] + 1 and window['untilFrame'] == cast['cooldowns'][2]
    assert (window['untilFrame'] - window['beginFrame']) * 50 == rank['cooldownMs'] == 32000
    game_wait('w.dota.inspectCooldown("ability",2).maskPixels>0')
    samples = game('w.castSamples')
    report['actualCost'] = {'mana': samples, 'window': window, 'overlay': game('w.dota.inspectCooldown("ability",2)')}
    assert samples[0] - min(samples) == rank['mana'] == 25, samples
    assert report['actualCost']['overlay']['painted'] and not report['actualCost']['overlay']['errors']


def run_tips():
    observe()
    stage('locked-and-ready-tavern')
    point_click(game('w.dota.inspect().taverns.find(t=>t.type==="n01B").screen'))
    sven = ['Rogue Knight', 'Sven', 'A follower of the great God of Order', 'Attack range of 128', 'Movement speed of 295']
    hover('tavern-locked', command('pick-sven'), sven, disabled=True, money=250)
    game_wait('!w.document.querySelector(\'[data-command="pick-sven"]\').disabled', 36000)
    hover('tavern', command('pick-sven'), sven, money=250)
    frame_click(command('pick-sven'))
    game_wait('w.dota.inspect().match.phase==="playing"', 18000)
    snapshot('picked', lambda row: row.get('hero') == 'sven')
    focus_game()
    stage('original-warcraft-commands')
    for code, heading, phrase in [
        ('move', '移动', '在移动的过程中对于敌人的攻击他们将不予理睬'),
        ('attack', '攻击', '在移动过程中他们会攻击遇到的所有敌人'),
        ('stop', '停止', '无论你的单位先前得到什么命令'),
        ('hold', '保持原位', '你的单位不会去追捕敌人的单位'),
        ('patrol', '巡逻', '在指定的两地之间进行巡逻'),
        ('skills', '英雄技能', '打开技能菜单'),
    ]:
        hover('command-' + code, command(code), [heading, phrase], blur=code == 'attack')
    stage('shop-and-inventory')
    visit_shop('II0')
    ward_card = shop_card('II0', 'I05G')
    ward = ['Observer Wards', 'Drops an Observer Ward to spy upon an area.', 'Lasts 7 minutes.']
    hover('shop-wards', command('buy-I05G'), [ward_card['title'], *ward[1:], 'Contains 2 charges.', 'Replenish Time'], money=ward_card['price'])
    frame_click(command('buy-I05G'))
    snapshot('ward-bought', lambda row: row['inventory'][0] and row['inventory'][0]['id'] == 'I05G')
    hover('shop-pawn-wards', item(0), ward, money=75, mana=5)
    visit_shop('QQ')
    dagger_card = shop_card('QQ', 'I04H')
    cost = dagger_card['price']
    assert (ward_card['price'], cost) == (150, 2250)
    dagger = ["Kelen's Dagger", 'Teleport up to 1200 distance away.', 'Cooldown: 12']
    hover('shop-dagger', command('buy-I04H'), [dagger_card['title'], *dagger[1:]], money=cost)
    frame_click(command('buy-I04H'))
    purchase = snapshot('dagger-bought', lambda row: row['inventory'][1] and row['inventory'][1]['id'] == 'I04H')
    assert purchase['gold'] < cost
    hover('shop-insufficient', command('buy-I04H'), [dagger_card['title'], *dagger[1:]], disabled=True, money=cost)
    focus_game()
    hover('inventory-wards', item(0), ward, mana=5, binding='小键盘7')
    hover('inventory-dagger', item(1), dagger, binding='小键盘8')
    stage('learn-next-rank-and-cast')
    browser('press', 'o')
    bolt = data['abilities']['A190']['levels'][0]
    hover('learn-bolt', command('learn-0'), ['Storm Bolt', '100 damage', '325 damage', 'Cooldown: 13', 'Manacost: 140'])
    assert bolt['mana'] == 140 and bolt['cooldownMs'] == 13000
    locked = hover('learn-ultimate-locked', command('learn-3'), ["God's Strength", 'Sven gets pumped up!', 'Cooldown: 80'], disabled=True)
    required_level(locked, data['abilities']['A1WH']['minHeroLevel'])
    warcry = ['Warcry', 'With the righteous anger of one wielding Justice', 'Cooldown: 32']
    learn = [*warcry, '+4 Armor', '+16 Armor']
    hover('learn-warcry', command('learn-2'), [*learn, 'Level 1'])
    frame_click(command('learn-2'))
    snapshot('learned', lambda row: row['skills'][2] == 1)
    active = [*warcry, '+4 bonus armor for 8 seconds.']
    native = hover('warcry', command('cast-2'), active, mana=25)
    assert 'Level 1' in native['heading']
    assert any(span['text'] == 'W' and span['color'] == 'rgb(255, 204, 0)' for span in native['colors'])
    browser('press', 'o')
    upgrade = hover('upgrade-warcry', command('learn-2'), learn, disabled=True)
    assert 'Level 2' in upgrade['heading'], upgrade['heading']
    required_level(upgrade, data['abilities']['A2IS']['minHeroLevel'] + data['abilities']['A2IS']['levelSkip'])
    browser('press', 'Escape')
    stage('updated-hotkeys')
    configure()
    hover('new-ward-keys', item(0), ward, binding='(J / K)')
    browser('press', 'o')
    hover('new-learn-keys', command('learn-2'), learn, disabled=True, binding='(U / I)')
    browser('press', 'Escape')
    changed = hover('new-warcry-keys', command('cast-2'), active, mana=25, binding='(U / I)')
    assert not any(span['text'] == 'W' for span in changed['colors'])
    assert any(span['text'] == 'U / I' and span['color'] == 'rgb(254, 211, 18)' for span in changed['colors'])
    assert any(span['text'] == 'Level 1' and span['color'] == 'rgb(255, 204, 0)' for span in changed['colors'])
    cast_warcry()
    hover('warcry-cooling', command('cast-2'), active, disabled=True, mana=25, binding='(U / I)')
    stage('authorization-and-requests')
    state = snapshot('finished', lambda row: row['skills'][2] == 1)
    evidence = input_record()
    report['input'] = evidence
    assert [entry['command'] for entry in evidence['actions']] == ['pick', 'buy', 'buy', 'learn', 'cast']
    assert state['sequence'] == 5 and not evidence['problems']
    assert game('!w.dota.inspect().errors.length&&w.dota.inspect().lateAssetRequests===0')
    report['maxPacket'] = game('w.dota.inspect().network.maxPayloadBytes')
    assert report['maxPacket'] <= 20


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
    run_tips()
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
                events:window.roomEvidence,hover:window.commandTipLog,app:document.querySelector("#root")?.childElementCount,frames:document.querySelectorAll("iframe").length,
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
print(json.dumps({'passed': report['passed'], 'screenshots': len(report['screenshots']), 'tipChecks': len(report['tips'])}))
