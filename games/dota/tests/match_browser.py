import json
import os
from pathlib import Path
import shutil
import subprocess
import time

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/match'
sockets = root / '.local/dota/tmp'
for path in (out, out / 'tmp', out / 'profile', out / 'config', sockets):
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(sockets), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dmatch'

def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str,args)], cwd=root, env=env, text=True, capture_output=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()

def ev(code):
    return json.loads(browser('eval',code,'--json'))['data']['result']

def state():
    return ev('window.dota.inspect()')

def click(x, y):
    browser('mouse','move',round(x),round(y))
    browser('mouse','down','left')
    browser('mouse','up','left')

def mini(x, y):
    pos = ev('(()=>{const r=document.querySelector(".dota-minimap").getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()')
    click(round(pos[0]+pos[2]*(x+8192)/16384),round(pos[1]+pos[3]*(8192-y)/16384))

def wait_for(expression, limit=12000):
    browser('wait','--fn',expression,'--timeout',limit)

def ui(command):
    selector='[data-command="'+command+'"]'
    browser('wait',selector)
    browser('click',selector)

def center(selector):
    browser('wait',selector)
    return ev('(()=>{const r=document.querySelector('+json.dumps(selector)+').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')

def tap(endpoint, url, point):
    subprocess.run(['node','games/dota/tests/touch_input.mjs',endpoint,url,*map(str,point)],cwd=root,env=env,check=True)

servers=[]
def start():
    host=subprocess.Popen(['node','games/dota/build/serve.mjs','--port','0'],cwd=root,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    servers.append(host)
    return host.stdout.readline().strip()

def open_match(url, width, height):
    browser('set','viewport',width,height)
    browser('open',url)
    browser('click','[data-start="solo"]')
    browser('click','[data-faction="0"]')
    browser('wait','[data-dota-ready="true"],[data-dota-error="true"]','--timeout',60000)
    assert ev('document.querySelector("main").dataset.dotaError') is None, ev('document.querySelector(".dota-loading").textContent')
    wait_for('!!window.dota.inspect().match')
    return ev('location.href')

report={'passed':False}
try:
    url=start()
    open_match(url,1280,720)
    tavern=next(o for o in state()['taverns'] if o['type']=='n01B')
    click(*tavern['screen'])
    browser('wait','[data-command="pick-sven"]:enabled','--timeout',24000)
    ui('pick-sven')
    wait_for('window.dota.inspect().match.phase === "playing"')
    browser('press','o')
    ui('learn-0')
    wait_for('window.dota.inspect().match.hero.skills[0] === 1')
    mini(-6870,-7090)
    wait_for('window.dota.inspect().camera.target.map(Math.round)[1]<-7000')
    shop=next(o for o in state()['visibleObjects'] if o['id']=='QQ')
    click(*shop['screen'])
    ui('buy-I02O')
    wait_for('window.dota.inspect().match.hero.bag.includes("Boots of Speed")')
    browser('screenshot',out / 'shop.png')
    browser('press','F1')
    browser('press','m')
    mini(-500,-940)
    limit=time.monotonic()+60
    cast=False
    while time.monotonic()<limit:
        browser('press','Home')
        snap=state()
        points=[]
        for obj in snap['visibleObjects']:
            if obj.get('team')!=1 or obj.get('kind') not in ('hero','creep') or not obj.get('hp'):
                continue
            x,y=obj['screen']
            gap=(obj['x']-snap['hero']['x'])**2+(obj['y']-snap['hero']['y'])**2
            if 10<x<1250 and 30<y<490 and round(gap)<700**2:
                points.append((gap,x,y))
        cast=cast or any(e['kind']=='cast' for e in snap['match']['events'])
        if points and not cast and ev("""Boolean(document.querySelector('[data-command="cast-0"]')?.matches(":enabled"))"""):
            _,x,y=min(points)
            ui('cast-0')
            click(x,y)
        if any(e['kind']=='impact' for e in snap['match']['events']):
            break
        browser('wait',250)
    snap=state()
    assert any(e['kind']=='impact' for e in snap['match']['events']),snap['match']
    assert snap['network']['checkpoints']==1 and not snap['errors'] and snap['lateAssetRequests']==0
    report['desktop']={'match':snap['match'],'network':snap['network'],'inputMs':snap['nativeInputToFrameMs']}
    browser('screenshot',out/'river-combat.png')
    browser('reload')
    browser('wait','[data-dota-ready="true"]','--timeout',60000)
    wait_for('window.dota.inspect().match?.hero?.bag.includes("Boots of Speed")')
    warm=state()
    report['warm']={'reused':warm['reusedBytes'],'total':warm['loadedBytes'],'downloads':ev('performance.getEntriesByType("resource").filter(e=>new URL(e.name).pathname.startsWith("/objects/")).length')}
    assert report['warm']['downloads']==0 and warm['reusedBytes']==warm['loadedBytes']
    phone=open_match(start(),844,390)
    endpoint=browser('get','cdp-url')
    tavern=next(o for o in state()['taverns'] if o['type']=='n01N')
    tap(endpoint,phone,tavern['screen'])
    browser('wait','[data-command="pick-sniper"]:enabled','--timeout',24000)
    tap(endpoint,phone,center('[data-command="pick-sniper"]'))
    wait_for('window.dota.inspect().match.hero?.key==="sniper"')
    tap(endpoint,phone,center('[data-command="skills"]'))
    tap(endpoint,phone,center('[data-command="learn-0"]'))
    wait_for('window.dota.inspect().match.hero.skills[0]===1')
    tap(endpoint,phone,center('[data-command="cast-0"]'))
    tap(endpoint,phone,[485,142])
    wait_for('window.dota.inspect().match.events.some(e=>e.kind==="cast")')
    mobile=state()
    assert mobile['hero']['mana']<195 and mobile['network']['checkpoints']==1 and mobile['lateAssetRequests']==0 and not mobile['errors']
    report['touch']={'match':mobile['match'],'mana':mobile['hero']['mana'],'viewport':[844,390]}
    browser('screenshot',out/'touch-shrapnel.png')
    browser('set','viewport',390,844)
    tap(endpoint,phone,center('.dota-hero-icon'))
    tap(endpoint,phone,center('[data-command="move"]'))
    tap(endpoint,phone,[275,386])
    wait_for('Math.abs(window.dota.inspect().hero.x+6864)>30')
    tap(endpoint,phone,center('[data-command="stop"]'))
    report['portrait']={'viewport':[390,844],'moved':True}
    browser('screenshot',out/'touch-portrait.png')
    report['console']=browser('console')
    assert '[error]' not in report['console'],report['console']
    report['passed']=True
finally:
    if not report['passed']:
        try:
            report['last']=state()
            browser('screenshot',out/'failure.png')
            report['console']=browser('console')
        except (RuntimeError,KeyError,ValueError):
            pass
    (out/'browser.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    subprocess.run(['agent-browser','--session',session,'close'],cwd=root,env=env,capture_output=True)
    shutil.rmtree(out/'profile',ignore_errors=True)
    for host in servers:
        host.terminate()
        host.wait(timeout=10)
print(json.dumps({'passed':report['passed'],'warm':report['warm']}))
