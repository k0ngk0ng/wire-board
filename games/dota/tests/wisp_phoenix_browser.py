import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
assets = root / '.local/dota/assets'
out = root / '.local/dota/validation/wisp/browser'
devices = {'pc': (1280, 960), 'phone-landscape': (844, 390), 'phone-portrait': (390, 844), 'pad-landscape': (1024, 768), 'pad-portrait': (768, 1024)}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=devices, default=list(devices))
parser.add_argument('--heroes', nargs='+', choices=['phoenix','wisp'], default=['phoenix','wisp'])
parser.add_argument('--slots', nargs='+', type=int, choices=range(4), default=list(range(4)))
args = parser.parse_args()
directories = ['profile', 'tmp', 'config', 'cache', 'home', 's']
for directory in directories:
    (out / directory).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(out / 'home'), TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), XDG_CACHE_HOME=str(out / 'cache'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(out), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser','session','id','--scope','worktree','--prefix','orbital'],cwd=out,env=env,capture_output=True,text=True,check=True).stdout.strip()


def browser(*parts):
    result = subprocess.run(['agent-browser','--session',session,'--profile',str(out / 'profile'),*map(str, parts)],cwd=out,env=env,capture_output=True,text=True,timeout=145)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def evaluate(expression):
    encoded = base64.b64encode(expression.encode()).decode()
    return json.loads(browser('eval','-b',encoded,'--json'))['data']['result']


def action(name, *arguments):
    return evaluate('window.registeredEffects.' + name + '(' + ','.join(map(json.dumps, arguments)) + ')')


def click(point, mobile):
    if mobile:
        subprocess.run(['node',str(root / 'games/dota/tests/touch_input.mjs'),endpoint,origin+'/',*map(str,point)],cwd=out,env=env,timeout=20,check=True)
    else:
        browser('mouse','move',*point)
        browser('mouse','down','left')
        browser('mouse','up','left')


def button(name, mobile):
    selector = '[data-command="' + name + '"]:not([disabled])'
    browser('wait',selector,'--timeout',6000)
    point = evaluate('(()=>{const r=document.querySelector('+json.dumps(selector)+').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
    click(point,mobile)


def observe(record):
    device, slot, key = record['device'], record['slot'], record['hero']
    mobile = device != 'pc'
    hero = data['heroes'][key]
    skill = data['abilities'][hero['abilities'][slot]]
    tap = action('reset',key)
    assert tap['type'] == hero['tavern']
    click(tap['tavern'],mobile)
    button('pick-'+key,mobile)
    initial = action('arrangeTeam')
    assert initial['hero']==key and initial['skills'][slot]==0
    button('skills',mobile)
    button('learn-'+str(slot),mobile)
    button('back',mobile)
    assert action('state',slot)['skills'][slot]==1
    record['models']=[]
    stem=f'{device}-{key}-{slot}'

    def command(index, hotkey):
        if mobile:
            button('cast-'+str(index),True)
        else:
            browser('press',hotkey.lower())

    def measure(name,current=False):
        model=skill[name]['model']
        pixels=action('measureCurrent' if current else 'measure',model)
        record['models'].append({**pixels,'model':model,'sha256':manifest['assets'][model]['sha256']})
        assert pixels['roots']>0 and pixels['pixels']>=4 and pixels['maximum']>12, pixels
        browser('screenshot',out/f'{stem}-{name}.png')

    def lightning(kind,count):
        browser('wait','--fn',f'window.dota.inspectEffects().lightnings.filter(v=>v.type==="{kind}"&&v.finite&&v.painted).length==={count}','--timeout',6000)
        record['lightning']=evaluate('window.dota.inspectEffects().lightnings')
        browser('screenshot',out/f'{stem}-lightning.png')

    command(slot,skill['hotkey'])
    if skill['target']=='unit':
        click(action('teamAim',initial['ally']),mobile)
    elif skill['target']=='point':
        click(action('aim','ground'),mobile)
    cast=action('awaitEvent','cast',slot)
    record['cast']=cast
    assert cast['source']==initial['source'] and cast['skill']==slot
    expected=['pick','learn','groundCast' if skill['target']=='point' else 'cast']
    if key=='wisp':
        if slot==0:
            assert cast['target']==initial['ally']
            action('step',2)
            lightning('CHIM',1)
            assert action('state',0)['slows']
            command(5,'T')
            action('awaitEvent','cast',5)
            expected.append('cast')
        elif slot==1:
            record['hit']=action('awaitEvent','wispExplosion',1)
            measure('explosion')
            for index,hotkey,mode in [(7,'E',1),(6,'D',-1)]:
                command(index,hotkey)
                action('awaitEvent','cast',index)
                assert action('inspectTeam')['mode']==mode
                expected.append('cast')
        elif slot==2:
            assert action('inspectTeam')['charge']
            model=skill['effects'][1]['model']
            pixels=action('measure',model)
            record['models'].append({**pixels,'model':model,'sha256':manifest['assets'][model]['sha256']})
            assert pixels['pixels']>=4 and pixels['maximum']>12 and pixels['roots']>0,pixels
            browser('screenshot',out/f'{stem}-charge.png')
        else:
            action('step',8)
            record['ping']=action('measurePing')
            assert all(sample['red']>8 and sample['other']==0 and len(sample['pings'])==1 for sample in record['ping']),record['ping']
            measure('ground',True)
            action('awaitEvent','relocateTrip',3)
            trip=action('inspectTeam')
            pans=[event for event in trip['events'] if event['kind']=='cameraPan']
            assert len(pans)==1 and trip['camera']==[pans[0]['x'],pans[0]['y']],trip
            action('step',239)
            returned=action('inspectTeam')
            assert returned['camera']==[-960,832],returned
            record.update(outgoing=trip,returned=returned)
    else:
        if slot==0:
            action('step',5)
            assert action('inspectTeam')['x']!=-960*256
            measure('burn',True)
            command(5,'D')
            action('awaitEvent','cast',5)
            expected.append('cast')
        elif slot==1:
            measure('carrier')
            command(6,'F')
            click(action('aim','ground'),mobile)
            action('awaitEvent','cast',6)
            expected.append('groundCast')
            record['hit']=action('awaitEvent','fireSpiritImpact',1)
            measure('impact')
            assert action('state',1)['slows']
            for _ in range(3):
                command(6,'F')
                click(action('aim','ground'),mobile)
                action('step',2)
                expected.append('groundCast')
        elif slot==2:
            action('step',5)
            lightning('SRAY',5)
            record['splats']=evaluate('window.dota.inspectEffects().abilitySplats')
            assert record['splats']
            assert action('state',2)['targetHp']<initial['targetHp']
            command(8,'E')
            action('step',3)
            assert action('inspectTeam')['moving']
            expected.append('abilityOrder')
            command(7,'R')
            action('awaitEvent','cast',7)
            expected.append('cast')
        else:
            record['egg']=action('inspectTeam')
            egg=record['egg']['egg']
            assert egg['key']=='h0CV' and egg['hp']==500 and record['egg']['hidden']
            assert any(event['target']==egg['id'] for event in record['egg']['events'] if event['kind']=='selectUnit')
            measure('sun')
            action('step',55)
            record['rebirth']=action('awaitEvent','supernovaRebirth',3)
            measure('explosion',True)
            restored=action('inspectTeam')
            assert not restored['hidden'] and restored['hp']==2000000
            assert any(event['target']==initial['source'] for event in restored['events'] if event['kind']=='selectUnit')
            record['restored']=restored
    mask=evaluate('window.dota.inspectCooldown("ability",'+str(slot)+')')
    assert mask and mask['maskPixels']>0 and mask['untilFrame']==cast['frame']+skill['levels'][0]['cooldownMs']//50,mask
    replay=action('replay',slot)
    assert replay['before']==replay['restored'] and replay['expected']==replay['actual']
    assert replay['visibleBefore']==replay['visibleRestored']
    assert replay['originalSha256']==replay['restoredSha256']
    record['checkpoint']=replay['originalSha256']
    trace=action('trace')
    assert [item['type'] for item in trace['operations']]==expected,trace
    assert all(item['bytes']<=20 for item in trace['operations'])
    assert any(item['trusted'] and item['kind']==('touch' if mobile else 'mouse') for item in trace['pointers'])
    if not mobile:
        assert any(item['trusted'] and item['key']==skill['hotkey'].lower() for item in trace['keys'])
    assert not trace['errors'] and trace['lateAssetRequests']==0,trace
    record.update(trace=trace,passed=True)


host = None
report = {'passed':False,'cases':[],'scope':'Registered original assets, real match and Three.js through the controlled operation loopback. Emulated touch. No native game or external room.'}
try:
    body = (assets/'combat.json').read_bytes()
    data = json.loads(body)
    manifest = json.loads((assets/'manifest.json').read_bytes())
    report.update(combatSha256=hashlib.sha256(body).hexdigest(),heroes=len(data['heroes']))
    assert all(path in manifest['assets'] for name in args.heroes for path in data['heroKits'][name]['resources'])
    with (out/'host.log').open('w') as log:
        host = subprocess.Popen(['node',str(root/'games/dota/tests/wisp_phoenix_host.mjs')],cwd=out,env=env,stdout=subprocess.PIPE,stderr=log,text=True)
        origin = host.stdout.readline().strip()
    assert origin.startswith('http://127.0.0.1:')
    browser('set','viewport',*devices[args.devices[0]])
    browser('open',origin)
    browser('wait','[data-dota-ready="true"],[data-dota-error="true"]','--timeout',110000)
    assert not evaluate('document.querySelector("main").dataset.dotaError'), evaluate('document.querySelector(".dota-loading").textContent')
    endpoint = browser('get','cdp-url')
    for device in args.devices:
        width, height = devices[device]
        browser('set','viewport',width,height)
        browser('wait','--fn',f'window.dota.inspectLayout().viewport.join(",")==="{width},{height}"','--timeout',8000)
        for key,slot in [(name,index) for name in args.heroes for index in args.slots]:
            case = {'hero':key,'device':device,'slot':slot,'passed':False}
            report['cases'].append(case)
            try:
                observe(case)
            except Exception:
                case['error'] = traceback.format_exc()
                case['diagnostics'] = action('trace')
            print(json.dumps({name:case.get(name) for name in ['hero','device','slot','passed','error']}),flush=True)
            (out/'result.json').write_text(json.dumps(report,indent=2)+'\n')
    report['passed'] = all(case['passed'] for case in report['cases'])
except Exception:
    report['error'] = traceback.format_exc()
finally:
    if host:
        try:
            browser('close')
        except RuntimeError as error:
            report['closeError'] = str(error)
        host.terminate()
        host.wait(timeout=10)
    (out/'result.json').write_text(json.dumps(report,indent=2)+'\n')
    for directory in directories:
        shutil.rmtree(out / directory,ignore_errors=True)
print(json.dumps({'passed':report['passed'],'error':report.get('error')}))
raise SystemExit(0 if report['passed'] else 1)
