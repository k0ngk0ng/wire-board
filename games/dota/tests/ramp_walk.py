import json
import os
from pathlib import Path
import shutil
import sys
import subprocess

root=Path(__file__).resolve().parents[3]
out=root/'.local/dota/validation/ramps'
sockets=root/'.local/dota/tmp'
for path in (out/'profile',out/'tmp',out/'config',sockets):
    path.mkdir(parents=True,exist_ok=True)
env=dict(os.environ,TMPDIR=str(out/'tmp'),XDG_CONFIG_HOME=str(out/'config'),AGENT_BROWSER_SOCKET_DIR=str(sockets),AGENT_BROWSER_NO_VERSION_CHECK='1')
session='dramp'
def browser(*args):
    r=subprocess.run(['agent-browser','--session',session,'--profile',str(out/'profile'),*map(str,args)],cwd=root,env=env,capture_output=True,text=True)
    if r.returncode:raise RuntimeError(r.stderr or r.stdout)
    return r.stdout.strip()
def ev(script):
    return json.loads(browser('eval',script,'--json'))['data']['result']
def click(point):
    browser('mouse','move',*point)
    browser('mouse','down','left')
    browser('mouse','up','left')
def issue(x,y):
    browser('press','m')
    click(ev('window.dota.inspectTerrain('+str(x)+','+str(y)+').screen'))
def arrived(x,y):
    browser('wait','--fn',f'Math.round(Math.hypot(window.dota.inspect().hero.x-({x}),window.dota.inspect().hero.y-({y})))<6','--timeout',20000)
def cross(x,y):
    ev("""(()=>{const rows=[];let active=true,previous=null;function sample(){const h=window.dota.inspect().hero;if(!previous||h.x!==previous.x||h.y!==previous.y){rows.push(h);previous=h;}if(active)requestAnimationFrame(sample);}sample();window.readRampTrail=()=>{active=false;return rows};return true})()""")
    issue(x,y)
    arrived(x,y)
    browser('wait',120)
    return ev('window.readRampTrail()')
host=None
if len(sys.argv)>1:
    url=sys.argv[1].rstrip('/')+'/'
else:
    host=subprocess.Popen(['node','games/dota/build/serve.mjs','--port','0'],cwd=root,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    url=host.stdout.readline().strip()
report={'passed':False,'url':url}
try:
    browser('set','viewport',1280,720)
    browser('open',url)
    browser('wait','[data-dota-ready="true"]','--timeout',60000)
    click(ev('window.dota.inspect().taverns.find(x=>x.type==="n01B").screen'))
    browser('wait','[data-command="pick-sven"]')
    browser('click','[data-command="pick-sven"]')
    browser('wait','[data-selected="sven"]')
    issue(-6144,-6592)
    arrived(-6144,-6592)
    browser('press','Home')
    report['up']=cross(-6400,-6592)
    browser('screenshot',out/'sven-high.png')
    report['down']=cross(-6144,-6592)
    browser('screenshot',out/'sven-low.png')
    for name,direction in [('up',1),('down',-1)]:
        heights=[round(p['z']) for p in report[name]]
        assert len(set(heights))>=8 and 120<=direction*(heights[-1]-heights[0])<=132,heights
        assert all(-1<=direction*(b-a)<=25 for a,b in zip(heights,heights[1:])),heights
    report['network']=ev('window.dota.inspect().network')
    assert report['network']['checkpoints']==1 and not ev('window.dota.inspect().errors')
    report['passed']=True
finally:
    (out/('live-walk.json' if len(sys.argv)>1 else 'walk.json')).write_text(json.dumps(report,indent=2)+'\n')
    subprocess.run(['agent-browser','--session',session,'close'],cwd=root,env=env,capture_output=True)
    shutil.rmtree(out/'profile',ignore_errors=True)
    if host:
        host.terminate()
        host.wait(timeout=10)
print(json.dumps({'passed':True,'up':[report['up'][0]['z'],report['up'][-1]['z']],'down':[report['down'][0]['z'],report['down'][-1]['z']]}))
