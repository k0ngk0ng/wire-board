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
out = root / '.local/dota/validation/ancient-apparition/browser'
devices = {'pc': (1280, 960), 'phone-landscape': (844, 390), 'phone-portrait': (390, 844), 'pad-landscape': (1024, 768), 'pad-portrait': (768, 1024)}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=devices, default=list(devices))
args = parser.parse_args()
directories = ['profile', 'tmp', 'config', 'cache', 'home', 's']
for directory in directories:
    (out / directory).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(out / 'home'), TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), XDG_CACHE_HOME=str(out / 'cache'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(out), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser','session','id','--scope','worktree','--prefix','aa'],cwd=out,env=env,capture_output=True,text=True,check=True).stdout.strip()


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
    device, slot = record['device'], record['slot']
    mobile = device != 'pc'
    ability = data['abilities'][hero['abilities'][slot]]
    tap = action('reset','ancientApparition')
    assert tap['type'] == 'n0LH'
    click(tap['tavern'],mobile)
    button('pick-ancientApparition',mobile)
    initial = action('arrange')
    assert initial['hero'] == 'ancientApparition' and initial['skills'][slot] == 0
    button('skills',mobile)
    button('learn-'+str(slot),mobile)
    button('back',mobile)
    assert action('state',slot)['skills'][slot] == 1
    if mobile:
        button('cast-'+str(slot),True)
    else:
        browser('press',ability['hotkey'].lower())
    click(action('aim','unit' if slot==0 else 'ground'),mobile)
    cast = action('awaitEvent','cast',slot)
    record['cast'] = cast
    assert cast['source'] == initial['source'] and cast['skill'] == slot
    record['models'] = []

    def measure(name, current=False):
        model = ability[name]['model']
        pixels = action('measureCurrent' if current else 'measure',model)
        record['models'].append({**pixels,'model':model,'sha256':manifest['assets'][model]['sha256']})
        assert pixels['roots']>0 and pixels['pixels']>=4 and pixels['maximum']>12, pixels
        browser('screenshot',out / f'{device}-{slot}-{name}.png')

    if slot==0:
        measure('ground')
        record['hit'] = action('awaitEvent','coldFeetFreeze',0)
        frozen = action('state',0)
        assert frozen['targetHp']<initial['targetHp'] and frozen['stunBuff']=='B0CF'
        assert frozen['stunUntil']==record['hit']['frame']+25
        measure('stunBuff',True)
    elif slot==1:
        measure('proxy')
        action('step',2)
        assert any(item.get('moveBasisPoints')==1500 for item in action('state',1)['slows'])
    elif slot==2:
        measure('handEffect')
        assert all(item['attachedTo']==initial['source'] for item in record['models'][-1]['roles'])
    else:
        browser('wait','[data-command="cast-5"]:not([disabled])','--timeout',5000)
        assert not evaluate('Boolean(document.querySelector(\'[data-command="cast-3"]\'))')
        text, label, native = evaluate('''(()=>{const button=document.querySelector('[data-command="cast-5"]');return [button.dataset.tooltipTitle,button.getAttribute("aria-label"),button.hasAttribute("title")]})()''')
        assert not native and text and label and text.splitlines()[0] == label, (text, label, native)
        assert 'Activate to release the Ice Blast' in text
        measure('tracer',True)
        record['tracerMotion'] = action('motion',ability['tracer']['model'])
        assert record['tracerMotion']['startFixed']!=record['tracerMotion']['endFixed']
        if mobile:
            button('cast-5',True)
        else:
            browser('press','t')
        record['release'] = action('awaitEvent','cast',5)
        record['launch'] = action('awaitEvent','iceBlastLaunch',3)
        assert record['launch']['frame']==record['release']['frame']
        measure('projectile',True)
        record['projectileMotion'] = action('motion',ability['projectile']['model'])
        assert record['projectileMotion']['startFixed']!=record['projectileMotion']['endFixed']
        record['impact'] = action('awaitEvent','iceBlastImpact',3)
        assert initial['target'] in record['impact']['targets']
        assert action('state',3)['targetHp']<initial['targetHp']
        browser('wait','[data-command="cast-3"][disabled]','--timeout',5000)
        assert not evaluate('Boolean(document.querySelector(\'[data-command="cast-5"]\'))')
    mask = evaluate('window.dota.inspectCooldown("ability",'+str(slot)+')')
    assert mask['maskPixels']>0 and mask['untilFrame']==cast['frame']+ability['levels'][0]['cooldownMs']//50
    record['cooldown'] = {key:mask[key] for key in ['maskPixels','untilFrame','remainingFrames']}
    replay = action('replay',slot)
    assert replay['before']==replay['restored'] and replay['expected']==replay['actual']
    assert replay['visibleBefore']==replay['visibleRestored']
    assert replay['originalSha256']==replay['restoredSha256']
    record['checkpoint'] = replay['originalSha256']
    trace = action('trace')
    assert [item['type'] for item in trace['operations']]==['pick','learn','cast' if slot==0 else 'groundCast']+(['cast'] if slot==3 else []), trace
    assert all(item['bytes']<=20 for item in trace['operations'])
    assert any(item['trusted'] and item['kind']==('touch' if mobile else 'mouse') for item in trace['pointers'])
    if not mobile:
        assert sum(item['trusted'] and item['key']==ability['hotkey'].lower() for item in trace['keys'])==(2 if slot==3 else 1)
    assert not trace['errors'] and trace['lateAssetRequests']==0, trace
    record.update(trace=trace, passed=True)


host = None
report = {'passed':False,'cases':[],'scope':'Registered original assets, real match and Three.js through the controlled operation loopback. Emulated touch. No native game or external room.'}
try:
    body = (assets/'combat.json').read_bytes()
    data = json.loads(body)
    manifest = json.loads((assets/'manifest.json').read_bytes())
    hero = data['heroes']['ancientApparition']
    report.update(combatSha256=hashlib.sha256(body).hexdigest(),heroes=len(data['heroes']))
    assert all(path in manifest['assets'] for path in data['heroKits']['ancientApparition']['resources'])
    with (out/'host.log').open('w') as log:
        host = subprocess.Popen(['node',str(root/'games/dota/tests/registered_hero_effects_host.mjs')],cwd=out,env=env,stdout=subprocess.PIPE,stderr=log,text=True)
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
        for slot in range(4):
            case = {'device':device,'slot':slot,'passed':False}
            report['cases'].append(case)
            try:
                observe(case)
            except Exception:
                case['error'] = traceback.format_exc()
                case['diagnostics'] = action('trace')
            print(json.dumps({name:case.get(name) for name in ['device','slot','passed','error']}),flush=True)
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
