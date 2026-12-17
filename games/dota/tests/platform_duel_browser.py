import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile
import time
import traceback

parser = argparse.ArgumentParser()
scenario = parser.add_mutually_exclusive_group()
scenario.add_argument('--full', action='store_true')
scenario.add_argument('--pressure', action='store_true')
args = parser.parse_args()
if args.full and os.environ.get('CI'):
    parser.error('Full real-time observation runs outside CI')
root = Path(__file__).resolve().parents[3]
local = root / '.local/dota'
parent = local / 'validation/platform-duel'
for directory in [parent, local / 'tmp', local / 'platform', local / 'cache']:
    directory.mkdir(parents=True, exist_ok=True)
out = Path(tempfile.mkdtemp(dir=parent, prefix='run-'))
runtime = Path(tempfile.mkdtemp(dir=local / 'tmp', prefix='duel-'))
for item in ['home', 'cache', 'config', 's', 'tmp', 'a', 'b']:
    (runtime / item).mkdir(parents=True, exist_ok=True)
for key in ['go-build', 'go-mod', 'go-path', 'go-tmp']:
    (local / 'cache' / key).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(runtime / 'home'), TMPDIR=str(runtime / 'tmp'), XDG_CONFIG_HOME=str(runtime / 'config'), XDG_CACHE_HOME=str(runtime / 'cache'), AGENT_BROWSER_HOME=str(runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', GOTOOLCHAIN='local', GOTELEMETRY='off', GOCACHE=str(local / 'cache/go-build'), GOMODCACHE=str(local / 'cache/go-mod'), GOPATH=str(local / 'cache/go-path'), GOTMPDIR=str(local / 'cache/go-tmp'), DOTA_PLATFORM_BROWSER='1')
env.pop('GOFLAGS', None)
frame = 'iframe[title="DotA 战场"]'
report = {'passed': False, 'stages': [], 'states': {}, 'screens': {}, 'naturalVictory': False, 'hardwareTouch': False}
began = time.monotonic_ns()
env['DOTA_DUEL_INVITE'] = secrets.token_urlsafe(24)
env['DOTA_DUEL_RUN'] = out.name


def stage(name):
    report['stages'].append([name, (time.monotonic_ns() - began) // 1000000])
    (out / 'result.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(name, flush=True)


class Player:
    def __init__(self, key, width, height):
        self.key = key
        self.size = (width, height)
        self.session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dotaduel' + key], cwd=runtime, env=env, text=True).strip()
        self.profile = runtime / key

    def browser(self, *args):
        cmd = ['agent-browser', '--session', self.session, '--profile', str(self.profile), '--ignore-https-errors', *map(str, args)]
        try:
            completed = subprocess.run(cmd, cwd=runtime, env=env, capture_output=True, text=True, timeout=145)
        except subprocess.TimeoutExpired:
            raise TimeoutError('Browser deadline for ' + self.key + ' ' + args[0]) from None
        if completed.returncode:
            raise RuntimeError(self.key + ' ' + args[0] + ' ' + (completed.stderr or completed.stdout)[:270] if args[0] != 'fill' else 'Account form unavailable')
        return completed.stdout.strip()

    def ev(self, source):
        encoded = base64.b64encode(source.encode()).decode()
        return json.loads(self.browser('eval', '-b', encoded, '--json'))['data']['result']

    def wait(self, condition, timeout=25000):
        self.browser('wait', '--fn', condition, '--timeout', timeout)

    def game(self, expression):
        return self.ev('(()=>{const f=document.querySelector(' + json.dumps(frame) + '),w=f.contentWindow;return (' + expression + ')})()')

    def until(self, expression, timeout=25000):
        self.wait('(()=>{const f=document.querySelector(' + json.dumps(frame) + '),w=f?.contentWindow;return !!w?.dota&&(' + expression + ')})()', timeout)

    def screenshot(self, name):
        path = out / (self.key + '-' + name + '.png')
        self.browser('screenshot', path)
        report['screens'][path.name] = hashlib.sha256(path.read_bytes()).hexdigest()

    def button(self, text):
        self.browser('find', 'role', 'button', 'click', '--name', text)

    def register(self, url, code):
        self.browser('set', 'viewport', *self.size)
        self.browser('open', url)
        self.browser('wait', 'input[name=name]')
        self.button('创建账号')
        self.browser('wait', 'input[name=invite]')
        password = secrets.token_urlsafe(16)
        self.player_name = '双端' + self.key + secrets.token_hex(3)
        for name, value in [('name', self.player_name), ('password', password), ('passwordConfirm', password), ('invite', code)]:
            self.browser('fill', 'input[name=' + name + ']', value)
        self.button('创建账号，入座')
        self.browser('wait', '.lobby')

    def room(self):
        return self.ev('''fetch('/api/state').then(r=>r.json()).then(({room:r})=>r&&({
          id:r.id,match:r.matchId,status:r.status,actor:r.you,factions:r.options.factions??r.options.playerTeams,seconds:r.options.preparationSeconds??60,
          ready:r.seats.map(p=>!!p.ready),bots:r.seats.map(p=>!!p.bot||!!p.autoPlay),loading:!!r.loading
        }))''')

    def expect(self, check, timeout=20):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            row = self.room()
            if row and check(row):
                return row
            time.sleep(0.12)
        raise TimeoutError((self.key, self.room()))

    def switch(self, team):
        selector = '[data-join-faction="' + str(team) + '"]:not([disabled])'
        self.wait('!!document.querySelector(' + json.dumps(selector) + ')')
        self.browser('click', selector + ':first-of-type')
        self.expect(lambda r: r['factions'][r['actor']] == team)

    def ready(self):
        self.browser('wait', frame, '--timeout', 75000)
        self.until('w.document.querySelector("main")?.dataset.dotaReady==="true"', 75000)
        self.expect(lambda r: not r['loading'], 75)
        self.wait('!document.querySelector(\'[data-game-loading="dota"]\')')
        self.browser('scrollintoview', frame)
        self.until('w.dotaPlatform.enabled')
        self.game('''(()=>{
          const receipts=w.duel={views:[],inputs:[],impacts:[],units:[],commands:[]};
          w.addEventListener("message",e=>{
            if(e.source!==window||e.data?.type!=="view")return;
            const v=e.data.value;
            receipts.views.push({revision:v.revision,frame:v.frame,checksum:v.checksum,commands:v.operations||"",snapshot:!!v.state,recover:!!v.recover});
          });
          for(const type of ["pointerdown","keydown"])w.addEventListener(type,e=>receipts.inputs.push({type,trusted:e.isTrusted,kind:e.pointerType||"key",at:Math.round(w.performance.now()*1000)}),true);
          return true;
        })()''')

    def click(self, point, button='left'):
        x, y = self.game('(()=>{const r=f.getBoundingClientRect(),p=' + json.dumps(point) + ';return [Math.round(r.x+p[0]),Math.round(r.y+p[1])]})()')
        assert self.ev('document.elementFromPoint(' + str(x) + ',' + str(y) + ')===document.querySelector(' + json.dumps(frame) + ')'), (self.key, x, y)
        self.browser('mouse', 'move', x, y)
        self.browser('mouse', 'down', button)
        self.browser('mouse', 'up', button)

    def ui(self, selector):
        sel = json.dumps(selector)
        self.until('w.document.querySelector(' + sel + ')?.disabled===false')
        self.click(self.game('(()=>{const r=w.document.querySelector(' + sel + ').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()'))

    def tavern(self, key, code):
        self.click(self.game('w.dota.inspect().taverns.find(t=>t.type===' + json.dumps(code) + ').screen'))
        self.until('!!w.document.querySelector(\'[data-command="pick-' + key + '"]\')')

    def pick(self, key):
        self.ui('[data-command="pick-' + key + '"]')
        self.until('w.dota.inspect().match.hero?.key===' + json.dumps(key))
        self.ui('[data-command="skills"]')
        self.ui('[data-command="learn-0"]')
        self.until('w.dota.inspect().match.hero.skills[0]===1&&w.dota.inspect().network.pending===0')

    def center(self):
        self.click(self.game('(()=>{const r=w.document.querySelector(".dota-minimap").getBoundingClientRect();return [r.x+7600*r.width/16384,r.y+8900*r.height/16384]})()'))
        self.until('Math.abs(Math.round(w.dota.inspect().camera.target[0])+592)<120')

    def move(self, x, y):
        self.center()
        self.ui('[data-command="move"]')
        self.click(self.game('w.dota.inspectTerrain(' + str(x) + ',' + str(y) + ').screen'))
        self.until('w.dota.inspect().network.pending===0&&w.dota.inspect().input.sequence>=3')

    def status(self):
        return self.game('''(()=>{
          const info=w.dota.inspect(),m=info.match,n=info.network;
          return {team:m.team,actor:n.actor,hero:m.hero?.key,skills:m.hero?.skills,phase:m.phase,waveAt:m.waveAt,wave:m.wave,winner:m.winner,level:m.hero?.level,
            frame:m.frame,confirmed:n.confirmedFrame,sequence:info.input.sequence,position:n.position?.map(v=>Math.round(v*256)),
            pending:n.pending,recoveries:n.recoveries,checkpoints:n.checkpoints,maxBytes:n.maxPayloadBytes,
            requestedPacks:performance.getEntriesByType("resource").filter(r=>r.name.endsWith(".pack.gz")&&r.transferSize>0).length,
            loaded:info.loadedBytes,reused:info.reusedBytes,errors:info.errors,late:info.lateAssetRequests,
            units:info.visibleObjects.filter(o=>o.kind==="hero").map(o=>[o.battleId,o.hp,o.stunUntil])};
        })()''')

    def trace(self):
        self.game('''(()=>{
          const d=w.duel;
          let last=-1;
          const tick=()=>{
            const now=Math.round(w.performance.now());
            if(last<0||now-last>=36){
              last=now;
              const info=w.dota.inspect(),u=info.visibleObjects.find(o=>o.battleId===2&&o.kind==="hero");
              if(u&&d.units.at(-1)?.frame!==info.match.frame)d.units.push({frame:info.match.frame,hp:u.hp,stun:u.stunUntil,pos:[Math.round(u.x*256),Math.round(u.y*256)]});
              for(const e of info.match.events)if(["cast","impact"].includes(e.kind)&&!d.impacts.some(v=>v.n===e.n))d.impacts.push(e);
            }
            if(d.units.length<420)d.loop=w.requestAnimationFrame(tick);
          };
          tick();
          return true;
        })()''')

    def hero_point(self, actor):
        point = self.game('''(()=>{
          const id=''' + str(actor + 1) + ''',o=w.dota.inspect().visibleObjects.find(u=>u.kind==="hero"&&u.battleId===id);
          if(!o)return null;
          for(const p of [o.selectionScreen,o.screen])for(const x of [0,-5,5])for(const y of [0,-8,8,-16]){
            const px=Math.round(p[0])+x,py=Math.round(p[1])+y;
            if(w.dota.inspectPick(px,py)?.battleId===id)return [px,py];
          }
          return null;
        })()''')
        assert point, (self.key, actor, self.status())
        return point

    def history(self):
        return self.game('''(()=>{const d=w.duel;w.cancelAnimationFrame(d.loop);return {inputs:d.inputs,views:d.views,units:d.units,impacts:d.impacts}})()''')


def authoritative():
    data = a.ev('fetch(' + json.dumps('/api/rooms/' + room_id + '/sync') + ').then(r=>r.json()).then(r=>r.data)')
    assert data['hosted'] and 'state' not in data and data['actor'] == 0
    reference.stdin.write(json.dumps(data) + '\n')
    reference.stdin.flush()
    return json.loads(reference.stdout.readline())


def snapshot(key):
    report['states'][key] = {'a': a.status(), 'b': b.status(), 'server': authoritative()}
    return report['states'][key]


def start():
    for client in (b, a):
        if not client.room()['ready'][client.room()['actor']]:
            client.wait('[...document.querySelectorAll(".waiting-actions button")].some(b=>b.textContent.includes("我准备好了")&&!b.disabled)')
            client.button('我准备好了')
    a.expect(lambda r: all(r['ready']))
    a.wait('document.querySelector(".waiting-actions .gold")?.disabled===false')
    a.button('开始游戏')
    a.ready()
    b.ready()


def manual_control():
    b.button('取消托管')
    b.expect(lambda r: not r['bots'][r['actor']])
    b.wait('!!document.querySelector(".autoplay-control[aria-pressed=false]:not([disabled])")')
    b.button('开启托管')
    b.expect(lambda r: r['bots'][r['actor']])


def complete_match():
    for client in players:
        client.button('开启托管')
    a.expect(lambda r: all(r['bots']))
    stage('autoplay')
    start_time = time.monotonic_ns()
    history = []
    last_shot = -1
    next_control = 480000
    while True:
        elapsed = (time.monotonic_ns() - start_time) // 1000000
        state = authoritative()
        row = {'ms': elapsed, 'server': state, 'a': a.status(), 'b': b.status()}
        if len(state['fallen']) > last_shot:
            last_shot = len(state['fallen'])
            a.screenshot('structures-' + str(last_shot))
        history.append(row)
        with (out / 'timeline.jsonl').open('a') as log:
            log.write(json.dumps(row) + '\n')
        if len(history) % 6 == 1:
            print('play', elapsed, state['frame'], state['wave'], len(state['fallen']), state['sequences'], flush=True)
        if state['phase'] == 'ended':
            break
        if elapsed > 5400000 or len(history) > 6 and history[-6]['server']['frame'] == state['frame']:
            raise TimeoutError('No settlement or timer stopped')
        if elapsed >= next_control:
            manual_control()
            report.setdefault('manualControlsMs', []).append(elapsed)
            next_control = elapsed + 480000
        time.sleep(10)
    assert any(role == 'ancient' and team != state['winner'] for _, team, role in state['fallen'])
    assert state['wave'] >= 7 and len(state['fallen']) >= 6
    report['naturalVictory'] = True
    report['final'] = state
    report['wallMs'] = elapsed
    report['samples'] = len(history)
    report['failures'] = [[row['server']['frame'], key, row[key]['recoveries'], row[key]['errors']] for row in history for key in ['a', 'b'] if row[key]['errors'] or row[key]['recoveries'] != report['states']['migrated'][key]['recoveries'] or row[key]['late'] or row[key]['maxBytes'] > 20]
    stage('settlement')
    for client in players:
        client.browser('wait', '.match-result-modal')
        client.screenshot('result')
        client.browser('click', '.result-review')
        client.screenshot('last-frame')
        client.browser('click', '.result-reopen')
        client.browser('wait', '.match-result-modal')
        report[client.key + 'Final'] = client.status()
        report[client.key + 'Summary'] = client.ev('document.querySelector(".match-result-modal").innerText')
        with (out / (client.key + '-views.json')).open('w') as log:
            json.dump(client.game('w.duel.views'), log)
    stage('reviewed')
    a.browser('click', '.result-return')


def run(url):
    global room_id
    for client in players:
        client.register(url, env['DOTA_DUEL_INVITE'])
    stage('registered')
    a.button('创建房间')
    a.browser('fill', '[aria-label="搜索可选游戏"]', 'DotA')
    a.browser('wait', '.choose-games button')
    a.browser('click', '.choose-games button')
    a.browser('wait', '.waiting-seats')
    home = a.room()
    room_id = home['id']
    assert home['actor'] == 0 and home['seconds'] == 60
    if args.pressure:
        from host_pressure_browser import pressure
        pressure(a, root, env, out, report, stage, authoritative)
        return
    a.browser('select', '.room-settings select[aria-label="准备时间"]', '90')
    a.expect(lambda r: r['seconds'] == 90)
    b.browser('open', url + '/?room=' + room_id)
    b.browser('wait', '.waiting-seats')
    b.expect(lambda r: r['id'] == room_id and r['actor'] == 1 and r['factions'] == [0, 1])
    a.switch(1)
    a.wait('document.querySelector(".waiting-actions .gold")?.disabled===true&&!!document.querySelector(".waiting-seats [role=status]")')
    b.switch(0)
    report['room'] = a.expect(lambda r: r['factions'] == [1, 0])
    assert report['room']['bots'] == [False, False]
    for client in players:
        client.screenshot('sides')
    stage('swapped')
    start()
    opening = snapshot('opening')
    assert opening['a']['waveAt'] == opening['b']['waveAt'] == 1800
    for client in players:
        assert client.game('w.dotaPlatform.playerNames ?? []') == [a.player_name, b.player_name]
    report['announcementNames'] = True
    a.tavern('sven', 'n01B')
    b.tavern('sniper', 'n01N')
    stage('both-taverns')
    a.pick('sven')
    b.pick('sniper')
    picked = snapshot('picked')
    assert [(u['actor'], u['team'], u['key']) for u in picked['server']['heroes']] == [(0, 1, 'sven'), (1, 0, 'sniper')], picked
    assert all(picked[key]['team'] == team and picked[key]['sequence'] == 2 for key, team in [('a', 1), ('b', 0)])
    a.move(-480, -700)
    b.move(-624, -784)
    moving = snapshot('moving')
    stage('walking')
    b.browser('open', 'about:blank')
    a.until('w.dota.inspect().network.confirmedFrame>=' + str(moving['a']['confirmed'] + 32))
    detached = authoritative()
    assert detached['frame'] > moving['server']['frame'] and a.room()['bots'] == [False, False]
    report['detached'] = detached
    b.browser('open', url)
    b.ready()
    b.center()
    resumed = snapshot('resumed')
    assert resumed['server']['epoch'] == moving['server']['epoch'] and resumed['server']['sequences'] == [3, 3]
    assert resumed['b']['hero'] == 'sniper' and resumed['b']['actor'] == 1 and resumed['b']['team'] == 0 and resumed['b']['requestedPacks'] == 0
    for key in ['a', 'b']:
        assert resumed[key]['position'] != moving[key]['position'], resumed
    stage('rejoined')
    a.until('(()=>{const heroes=w.dota.inspect().visibleObjects.filter(u=>u.kind==="hero");return heroes.length===2&&heroes.every(u=>Math.abs(Math.round(u.x)+690)<480&&Math.abs(Math.round(u.y)+800)<420)})()', 55000)
    b.until('w.dota.inspect().visibleObjects.filter(u=>u.kind==="hero").length===2')
    for client in players:
        client.trace()
    a.ui('[data-command="cast-0"]')
    a.until('w.dota.inspect().targeting.area&&w.dota.inspect().targeting.range')
    a.click(a.hero_point(0))
    assert a.game('w.dota.inspect().targeting.intent==="cast"&&w.dota.inspect().input.sequence===3')
    a.screenshot('aim')
    a.click(a.hero_point(1))
    a.until('w.duel.units.some(u=>u.stun>u.frame)', 10000)
    b.until('w.duel.units.some(u=>u.stun>u.frame)', 10000)
    a.until('w.duel.impacts.some(e=>e.kind==="impact"&&e.ability==="A190"&&e.frame<=w.dota.inspect().network.confirmedFrame)')
    report['hit'] = authoritative()
    for client in players:
        client.screenshot('bolt')
    stage('storm-bolt')
    b.until('w.duel.units.some(u=>u.stun>0&&u.frame>=u.stun)')
    b.until('w.duel.units.some(u=>u.stun>0&&w.dota.inspect().network.confirmedFrame>=u.stun)')
    b.ui('[data-command="cast-0"]')
    b.until('w.dota.inspect().targeting.intent==="groundCast"')
    b.click(b.game('w.dota.inspectTerrain(-680,-810).screen'))
    b.until('w.duel.impacts.some(e=>e.kind==="cast"&&e.source===2&&e.skill===0)')
    a.until('w.dota.inspect().network.messages.some(m=>m.type==="groundCast")')
    b.until('w.duel.impacts.some(e=>e.kind==="cast"&&e.source===2&&e.skill===0&&e.frame<=w.dota.inspect().network.confirmedFrame)')
    fired = snapshot('counter')
    assert fired['server']['sequences'] == [4, 4] and any(z['source'] == 2 for z in fired['server']['zones']), fired
    for client in players:
        client.screenshot('counter')
    stage('shrapnel')
    histories = {player.key: player.history() for player in players}
    report['histories'] = histories
    hit = next(e for e in histories['a']['impacts'] if e['kind'] == 'impact' and e.get('ability') == 'A190')
    end = hit['frame'] + 40
    assert hit['target'] == 2 and report['hit']['heroes'][1]['stun'] == end
    clocks = []
    for key, history in histories.items():
        units = history['units']
        stunned = [x for x in units if x['frame'] < x['stun']]
        assert len(stunned) >= 8 and all(x['stun'] == end for x in stunned), key
        assert all(x['pos'] == stunned[0]['pos'] for x in stunned)
        assert max(x['hp'] for x in units if x['frame'] < hit['frame']) > stunned[0]['hp']
        assert any(x['frame'] >= end for x in units)
        assert history['inputs'] and all(i['trusted'] for i in history['inputs'])
        assert all(not v['snapshot'] and not v['recover'] for v in history['views'])
        assert 0 < fired[key]['maxBytes'] <= 20
        clocks.append({v['frame']: v['checksum'] for v in history['views'] if v['checksum']})
    common = set(clocks[0]) & set(clocks[1])
    assert len(common) >= 5 and all(clocks[0][frame_id] == clocks[1][frame_id] for frame_id in common)
    report['sharedFrames'] = len(common)
    report['stun'] = [hit['frame'], end]
    for key, state in report['states'].items():
        for side in ['a', 'b']:
            assert not state[side]['errors'] and not state[side]['recoveries'] and not state[side]['late'], (key, state[side])
    current = authoritative()
    assert current['host'] == 0 and current['term'] == 1
    a.browser('open', 'about:blank')
    b.until('w.dota.inspect().network.host===1&&w.dota.inspect().network.term===2', 12500)
    b.until('w.dota.inspect().network.confirmedFrame>' + str(current['frame'] + 15))
    a.browser('open', url)
    a.ready()
    a.until('w.dota.inspect().network.host===1&&w.dota.inspect().network.term===2')
    migrated = snapshot('migrated')
    assert migrated['server']['sequences'] == current['sequences'] and migrated['server']['frame'] > current['frame']
    assert a.room()['bots'] == [False, False]
    assert not migrated['a']['recoveries'] and [event['reason'] for event in migrated['b']['recoveries']] == ['host-change']
    stage('host-transferred')
    if args.full:
        complete_match()
    else:
        b.ev('''(()=>{
          const request=window.fetch;
          window.fetch=async(...args)=>{
            const response=await request(...args);
            if(args[1]?.method==="POST"&&String(args[1]?.body).includes('"autoplay"')){
              window.fetch=request;
              await new Promise(resolve=>setTimeout(resolve,750));
              window.delayedAutoplay=true;
            }
            return response;
          };
          return true;
        })()''')
        b.button('开启托管')
        b.expect(lambda r: r['bots'][r['actor']])
        b.wait('window.delayedAutoplay===true')
        b.wait('!!document.querySelector(".autoplay-control[aria-pressed=true]:not([disabled])")')
        manual_control()
        b.until('w.dota.inspect().network.confirmedFrame>' + str(migrated['server']['frame'] + 40))
        assert b.status()['recoveries'] == migrated['b']['recoveries']
        stage('manual-control')
        a.button('结束牌桌')
        a.button('确认结束')
        a.browser('wait', '.closed-panel')
        a.button('返回房间')
    for client in players:
        client.browser('wait', '.waiting-seats')
        assert client.room()['factions'] == [1, 0]
    stage('returned')
    start()
    fresh = snapshot('new')
    assert fresh['server']['epoch'] != fired['server']['epoch'] and fresh['server']['sequences'] == [0, 0] and fresh['server']['heroes'] == [], fresh
    for key in ['a', 'b']:
        assert fresh[key]['phase'] == 'picking' and fresh[key]['waveAt'] == 1800 and fresh[key]['requestedPacks'] == 0
    if args.full:
        for key in ['aFinal', 'bFinal']:
            result = report[key]
            assert result['phase'] == 'ended' and result['winner'] == report['final']['winner'] and result['confirmed'] == report['final']['frame'], result
        assert not report['failures'], report['failures'][:2]
    report['passed'] = True
    stage('complete')


print(out, flush=True)
a = Player('a', 1280, 900)
b = Player('b', 1024, 768)
players = (a,) if args.pressure else (a, b)
host = None
reference = subprocess.Popen(['node', 'games/dota/tests/browser_host_replay.mjs'], cwd=root, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
try:
    executable = runtime / 'duelhost'
    with (out / 'host.log').open('w') as log:
        subprocess.run(['go', 'build', '-o', str(executable), './games/dota/cmd/duelhost'], cwd=root, env=env, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=120)
        host = subprocess.Popen([str(executable)], cwd=root, env=env, stdin=subprocess.PIPE, stdout=log, stderr=subprocess.STDOUT)
    deadline = time.monotonic() + 90
    while not (out / 'server.json').exists():
        if host.poll() is not None or time.monotonic() >= deadline:
            raise RuntimeError('Platform fixture failed to start')
        time.sleep(.15)
    run(json.loads((out / 'server.json').read_text())['url'])
except Exception:
    report['error'] = traceback.format_exc()[-2000:]
    for player in players:
        try:
            player.screenshot('failure')
            report.setdefault('failure', {})[player.key] = player.status()
        except Exception:
            pass
    stage('failed')
    raise
finally:
    reference.stdin.close()
    reference.wait(timeout=10)
    for player in players:
        try:
            player.browser('close')
        except Exception:
            pass
    if host is not None:
        host.stdin.close()
        try:
            host.wait(timeout=15)
        except subprocess.TimeoutExpired:
            host.terminate()
            host.wait(timeout=10)
    shutil.rmtree(runtime, ignore_errors=True)
