import base64
import json
import os
from pathlib import Path
import shutil
import secrets
import sys
import subprocess

root=Path(__file__).resolve().parents[3]
out=root/'.local/dota/validation/effects'
sockets=root/'.local/dota/tmp'
for p in [out/'profile',out/'tmp',out/'config',sockets]:p.mkdir(parents=True,exist_ok=True)
env=dict(os.environ,TMPDIR=str(out/'tmp'),XDG_CONFIG_HOME=str(out/'config'),AGENT_BROWSER_SOCKET_DIR=str(sockets),AGENT_BROWSER_NO_VERSION_CHECK='1')
session='dfx'
def browser(*args):
    r=subprocess.run(['agent-browser','--session',session,'--profile',str(out/'profile'),*map(str,args)],cwd=root,env=env,capture_output=True,text=True)
    if r.returncode:raise RuntimeError(r.stderr or r.stdout)
    return r.stdout.strip()
def ev(src):
    return json.loads(browser('eval',src,'--json'))['data']['result']
def click(point):
    browser('mouse','move',*point);browser('mouse','down','left');browser('mouse','up','left')
def ui(command):
    selector='[data-command="'+command+'"]';browser('wait',selector);browser('click',selector)
def wait(expr,ms=15000):
    browser('wait','--fn',expr,'--timeout',ms)
def mini(x,y):
    r=ev('(()=>{const b=document.querySelector(".dota-minimap").getBoundingClientRect();return [b.x,b.y,b.width,b.height]})()')
    click([round(r[0]+r[2]*(8192+x)/16384),round(r[1]+r[3]*(8192-y)/16384)])
capture=(root/'games/dota/tests/effect_capture.mjs').read_text().replace('export function recordEffect','function')
def record(path,kind,source=1):
    ev('('+capture+')('+json.dumps(path)+','+json.dumps(kind)+','+str(source)+')')
def collect(name):
    wait('window.effectRecording.done',10000)
    sheet=ev('''(async()=>{const fs=window.effectRecording.frames.filter(f=>["launch","flight","impact"].includes(f.name));const c=document.createElement("canvas");c.width=480*fs.length;c.height=370;const g=c.getContext("2d");g.fillStyle="#101610";g.fillRect(0,0,c.width,c.height);for(let i=0;i<fs.length;i++){const f=fs[i],im=new Image();im.src=f.image;await im.decode();const x=i*480;g.drawImage(im,x,0);g.imageSmoothingEnabled=false;g.drawImage(im,Math.max(0,Math.min(448,f.cropPoint[0]-16)),Math.max(0,Math.min(218,f.cropPoint[1]-16)),32,32,x+192,260,96,96);g.fillStyle="#eee7c9";g.font="20px sans-serif";g.fillText(({launch:"发射",flight:"飞行",impact:"命中"})[f.name],x+20,303);}return c.toDataURL("image/png");})()''')
    (out/(name+'-sequence.png')).write_bytes(base64.b64decode(sheet.partition(',')[2]))
    record=ev('window.effectRecording')
    for frame in record['frames']:
        body=frame.pop('image').partition(',')[2]
        (out/(name+'-'+frame['name']+'.png')).write_bytes(base64.b64decode(body))
    return record
report={'passed':False}
live=len(sys.argv)>1
host=None
if live:
    origin=sys.argv[1].rstrip('/')
else:
    host=subprocess.Popen(['node','games/dota/build/serve.mjs','--port','0'],cwd=root,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    origin=host.stdout.readline().strip()
report['url']=origin
peers=[]
try:
    c=json.loads((root/'.local/dota/assets/combat.json').read_bytes())
    for hero in ['sniper','sven']:
        room='visual-'+hero+'-'+secrets.token_hex(4)
        browser('set','viewport',1280,720)
        browser('open',origin+'/?room='+room)
        browser('wait','[data-dota-ready="true"],[data-dota-error="true"]','--timeout',60000)
        assert not ev('document.querySelector("main").dataset.dotaError'),ev('document.querySelector(".dota-loading").textContent')
        tavern=c['heroes'][hero]['tavern']
        click(ev('window.dota.inspect().taverns.find(t=>t.type==='+json.dumps(tavern)+').screen'))
        ui('pick-'+hero)
        wait('window.dota.inspect().match?.hero?.key==='+json.dumps(hero))
        peer=subprocess.Popen(['node','games/dota/tests/visual_partner.mjs',origin,room,'0' if hero=='sniper' else '1'],cwd=root,env=env,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
        peers.append(peer)
        wait('window.dota.inspect().match.phase==="playing"')
        browser('press','o');ui('learn-0')
        browser('press','m');mini(-1200,960)
        wait('Math.hypot(window.dota.inspect().hero.x+1200,window.dota.inspect().hero.y-960)<100',65000)
        browser('press','s');browser('press','Home');browser('wait',1100)
        def target():
            return ev('window.dota.inspect().visibleObjects.find(o=>o.kind==="hero" && o.team===1)?.screen')
        wait('window.dota.inspect().visibleObjects.some(o=>o.kind==="hero" && o.team===1)',16000)
        if hero=='sniper':
            record(c['heroes']['sniper']['projectile'],'attack')
            browser('press','a');click(target())
            report['rifle']=collect('rifle')
            browser('press','s')
            record(c['abilities']['A2ZO']['artillery']['model'],'artillery')
            ui('cast-0');click(target())
            report['shrapnel']=collect('shrapnel')
        else:
            record(c['abilities']['A190']['projectile'],'spell')
            ui('cast-0');click(target())
            report['storm']=collect('storm')
        report[hero+'Network']=ev('window.dota.inspect().network')
        assert not ev('window.dota.inspect().errors')
        peer.terminate();peer.wait(timeout=10)
    room='visual-tower-'+secrets.token_hex(4)
    browser('open',origin+'/?room='+room)
    browser('wait','[data-dota-ready="true"]','--timeout',60000)
    click(ev('window.dota.inspect().taverns.find(t=>t.type==="n01B").screen'))
    ui('pick-sven')
    wait('window.dota.inspect().match?.hero?.key==="sven"')
    peer=subprocess.Popen(['node','games/dota/tests/visual_partner.mjs',origin,room,'1','-1490','-1570'],cwd=root,env=env,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    peers.append(peer)
    wait('window.dota.inspect().match.phase==="playing"')
    tower=next(d for d in c['structures'] if d['id']=='I80')
    mini(*tower['xy'])
    tower_id=ev('window.dota.inspect().visibleObjects.find(o=>o.id==="I80").battleId')
    record(tower['projectile'],'attack',tower_id)
    wait('window.effectRecording.done',60000)
    report['tower']=collect('tower')
    report['towerNetwork']=ev('window.dota.inspect().network')
    assert not ev('window.dota.inspect().errors')
    peer.terminate();peer.wait(timeout=10)
    for name in ['rifle','storm','shrapnel','tower']:
        case=report[name]
        assert len({tuple(p['screen']) for p in case['trail']})>=3,name
        assert any(f['name']=='flight' and f['pixels']>0 for f in case['frames']),name
        assert any(f['name']=='impact' and f['pixels']>0 for f in case['frames']),name
        assert not case['particles']['errors'] and case['particles']['emitted']>0,name
    report['passed']=True
finally:
    if not report['passed']:
        try:
            report['last']=ev('window.dota.inspect()')
            report['effects']=ev('window.dota.inspectEffects()')
            last=ev('window.effectRecording??null')
            if last:
                for f in last['frames']:f.pop('image',None)
            report['recording']=last
            browser('screenshot',out/'failure.png')
            report['console']=browser('console')
        except (RuntimeError,ValueError,KeyError):pass
    (out/('live-actual.json' if live else 'actual.json')).write_text(json.dumps(report,indent=2)+'\n')
    subprocess.run(['agent-browser','--session',session,'close'],env=env,cwd=root,capture_output=True)
    shutil.rmtree(out/'profile',ignore_errors=True)
    for p in [*peers,host]:
        if p is not None and p.poll() is None:p.terminate();p.wait(timeout=10)
print(json.dumps({'passed':report['passed'],'frames':{k:len(report[k]['frames']) for k in ['rifle','storm','shrapnel','tower']}}))
