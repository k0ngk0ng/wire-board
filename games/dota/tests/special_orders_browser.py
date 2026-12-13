from pathlib import Path
import json
import os
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/special-orders'
for folder in ['home', 'profile', 'cache', 'tmp', 'config']:
    (out / folder).mkdir(parents=True, exist_ok=True)
(base / 'tmp').mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(out / 'home'), AGENT_BROWSER_HOME=str(out / 'home'), TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), XDG_CACHE_HOME=str(out / 'cache'), AGENT_BROWSER_SOCKET_DIR=str(base / 'tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.check_output(['agent-browser','session','id','--scope','worktree','--prefix','dota-orders'],cwd=root,env=env,text=True).strip()
host = subprocess.Popen(['node','games/dota/tests/registered_hero_effects_host.mjs'],cwd=root,env=env,stdout=subprocess.PIPE,text=True)
command = ['agent-browser','--session',session,'--profile',str(out / 'profile')]
report = {'passed': False, 'scope': 'Real hero commands with arranged positions and levels in a loopback browser fixture'}


def browser(*args):
    return subprocess.check_output([*command,*map(str,args)],env=env,cwd=root,text=True,timeout=90).strip()


def evaluate(source):
    return json.loads(browser('eval',source,'--json'))['data']['result']


def click(point):
    browser('mouse','move',*point)
    browser('mouse','down','left')
    browser('mouse','up','left')


def select(hero):
    click(evaluate('window.registeredEffects.reset('+json.dumps(hero)+').tavern'))
    browser('click','[data-command="pick-'+hero+'"]')
    evaluate('window.registeredEffects.arrange()')
    browser('press','o')
    browser('wait','[data-command="learn-3"]')


try:
    url = host.stdout.readline().strip()
    assert url.startswith('http://127.0.0.1:')
    browser('set','viewport',1280,960)
    browser('open',url)
    browser('wait','[data-dota-ready="true"]','--timeout',60000)
    select('huskar')
    browser('press','b')
    browser('press','Escape')
    browser('wait','[data-command="cast-2"]')
    report['learn'] = evaluate('window.specialOrders.views()')
    assert report['learn']['skills'][2] == 1
    browser('screenshot',out / 'blood.png')
    select('lifestealer')
    browser('click','[data-command="learn-3"]')
    browser('press','Escape')
    browser('wait','[data-command="cast-3"]')
    target = evaluate('window.specialOrders.host()')
    browser('click','[data-command="cast-3"]')
    click(target)
    evaluate('window.registeredEffects.awaitEvent("lifestealerInfest",3)')
    report['infest'] = evaluate('window.specialOrders.views()')
    assert report['infest']['active'] and report['infest']['hidden'] and not report['infest']['visible']
    assert 'cast-5' in report['infest']['commands']
    browser('screenshot',out / 'consume.png')
    peer = evaluate('window.registeredEffects.replay(3)')
    assert peer['before'] == peer['restored'] and peer['expected'] == peer['actual']
    browser('press','t')
    report['released'] = evaluate('window.specialOrders.views()')
    assert not report['released']['active'] and report['released']['visible']
    report['trace'] = evaluate('window.registeredEffects.trace()')
    assert report['trace']['operations'][-1]['type'] == 'abilityOrder'
    assert not report['trace']['lateAssetRequests'] and not report['trace']['errors']
    assert evaluate('window.specialOrders.pan(1,true)') == [-845,832]
    assert evaluate('window.specialOrders.pan(0,false)') == [-845,832]
    assert evaluate('window.specialOrders.pan(0,true)') == [500,500]
    for actor, distance, moved in [(1,0,False),(0,1451,False),(0,1449,True),(0,0,True)]:
        view = evaluate('window.specialOrders.teleport('+str(actor)+','+str(distance)+')')
        assert view['camera'] == (view['target'] if moved else [-845,832])
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = evaluate('window.registeredEffects.trace()')
            browser('screenshot',out / 'failure.png')
        except Exception:
            pass
    subprocess.run([*command,'close'],env=env,cwd=root,capture_output=True)
    host.terminate()
    host.wait(timeout=10)
    shutil.rmtree(out / 'profile',ignore_errors=True)
    (out / 'result.json').write_text(json.dumps(report,indent=2))
print('Special order checks passed')
