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
out = root / '.local/dota/validation/rune-items/browser'
tests = root / 'games/dota/tests'
devices = {'pc': (1280, 960), 'phone-landscape': (844, 390), 'phone-portrait': (390, 844), 'pad-landscape': (1024, 768), 'pad-portrait': (768, 1024)}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=devices, default=list(devices))
parser.add_argument('--cases', nargs='+', choices=['creep','deny','rune','bottle'], default=['creep','deny','rune','bottle'])
args = parser.parse_args()
directories = ['profile', 'tmp', 'config', 'cache', 'home', 's']
for directory in directories:
    (out / directory).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(out / 'home'), TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), XDG_CACHE_HOME=str(out / 'cache'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(out), AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_HOME=str(out / 'home'))
session = subprocess.check_output(['agent-browser','session','id','--scope','worktree','--prefix','rune'],cwd=out,env=env,text=True).strip()


def browser(*parts):
    result = subprocess.run(['agent-browser','--session',session,'--profile',str(out / 'profile'),*map(str, parts)],cwd=out,env=env,capture_output=True,text=True,timeout=150)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def evaluate(expression):
    encoded = base64.b64encode(expression.encode()).decode()
    return json.loads(browser('eval','-b',encoded,'--json'))['data']['result']


def action(name, *arguments):
    return evaluate('window.registeredEffects.' + name + '(' + ','.join(map(json.dumps, arguments)) + ')')


def click(point, mobile, right=False):
    if mobile:
        subprocess.run(['node',str(tests / 'touch_input.mjs'),endpoint,origin+'/',*map(str,point)],cwd=out,env=env,timeout=20,check=True)
    else:
        button = 'right' if right else 'left'
        browser('mouse','move',*point)
        browser('mouse','down',button)
        browser('mouse','up',button)


def tap(selector, mobile):
    browser('wait',selector,'--timeout',5000)
    point = evaluate('(()=>{const r=document.querySelector('+json.dumps(selector)+').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
    click(point,mobile)


def run(record):
    device, scenario = record['device'], record['scenario']
    mobile = device != 'pc'
    rune = scenario in ['rune', 'bottle']
    deny = scenario == 'deny'
    tavern = action('reset','sven')
    assert tavern['type'] == data['heroes']['sven']['tavern']
    click(tavern['tavern'],mobile)
    tap('[data-command="pick-sven"]:not([disabled])',mobile)
    before = action('arrangeReward',scenario)
    record['before'] = before
    target = before['target']
    if not rune:
        if mobile:
            tap('[data-command="attack"]:not([disabled])',True)
        else:
            browser('press','a')
        assert evaluate('window.dota.inspect().targeting.intent') == 'attack'
        click(target['screen'],mobile)
        commands = ['pick','attack']
    elif scenario == 'rune':
        click(target['screen'],mobile,True)
        commands = ['pick','pickup']
    else:
        tap('[data-item="0"]',mobile)
        assert evaluate('window.dota.inspect().targeting.intent') == 'item'
        click(target['screen'],mobile)
        stored = action('runeState')
        record['stored'] = stored
        assert stored['bottle'] == 'I0RE' and stored['gold'] == before['gold']
        assert target['id'] not in stored['drops'] and not stored['pickups'] and not stored['credit']
        action('step',10)
        tap('[data-item="0"]',mobile)
        commands = ['pick','usePoint','use']
    after = action('reward',scenario)
    record['after'] = after
    image = out / (device + '-' + scenario + '.png')
    browser('screenshot',image)
    record['image'] = {'file':image.name,'sha256':hashlib.sha256(image.read_bytes()).hexdigest()}
    trace = action('trace')
    record['trace'] = trace
    assert [op['type'] for op in trace['operations']] == commands
    assert all(op['bytes'] <= 20 for op in trace['operations'])
    assert all(p['trusted'] and p['kind'] == ('touch' if mobile else 'mouse') for p in trace['pointers'])
    if not mobile and not rune:
        assert any(p['key']=='a' and p['trusted'] for p in trace['keys'])
    assert not trace['errors'] and trace['lateAssetRequests'] == 0
    event = after['event']
    assert len(after['credit']) == 1
    assert after['denies'] == before['denies'] + int(deny)
    assert after['lastHits'] == before['lastHits'] + int(scenario == 'creep')
    assert after['gold'] - before['gold'] - after['passive'] == event.get('gold',0)
    tags = after['tags']
    assert len(tags) == 1 and not tags[0]['hidden'] and tags[0]['opacityThousandths'] > 0
    if not rune:
        assert after['corpse']['model'] == target['model'] and after['corpse']['phase'] == 'death'
        assert [event['x'],event['y']] == after['corpse']['position']
    if deny:
        assert event['target'] == target['id'] and tags[0]['text'] == '!'
        assert not after['effects'] and not after['models']
    else:
        assert event['recipient'] == before['id'] and event['audienceActor'] == 0 and event['observers'] is False
        assert tags[0]['text'] == '+' + str(event['gold']) and tags[0]['color'] == 'rgb(255, 220, 0)'
        assert event['effect']['model'] == model
        assert len(after['effects']) == 1 and after['models'], 'Missing original GoldCredit render'
        effect, sample = after['effects'][0], after['models'][-1]
        assert sample['roots'] == 1 and sample['pixels'] >= 4 and sample['maximum'] > 12, sample
        assert effect['sequence'].lower() == 'stand' and effect['source'] == before['id']
        if rune:
            assert target['model'] == data['powerups']['items']['I0RC']['groundModel']
            assert target['id'] not in after['drops'] and after['pickups'] == 1
            assert event['gold'] == (100 if scenario == 'rune' else 50)
            assert [event['x'],event['y']] == [after['x'],after['y']]
            assert effect['target'] == before['id'] and 'overhead' in effect['attachment'].lower()
            if scenario == 'bottle':
                assert after['bottle'] == 'I0AP'
                op = trace['operations'][1]
                assert [op['x'],op['y']] == [target['x'],target['y']]
        else:
            assert event['target'] == target['id']
            assert effect['world'][:2] == after['corpse']['position']
        viewers = action('otherViewers')
        record['viewers'] = viewers
        assert all(not row['addedLabels'] and not row['addedEffects'] for row in viewers)
    replay = action('replay',0)
    record['checkpoint'] = replay['originalSha256']
    assert replay['before'] == replay['restored'] and replay['expected'] == replay['actual']
    assert replay['originalSha256'] == replay['restoredSha256']
    record['passed'] = True


host = None
report = {'passed':False,'cases':[],'scope':'Controlled clock in registered match, original Three.js resources and HUD, encoded loopback operations. Touch emulated. Native runtime not observed.'}
try:
    body = (assets/'combat.json').read_bytes()
    data = json.loads(body)
    manifest = json.loads((assets/'manifest.json').read_bytes())
    model = data['combatFeedback']['bounty']['effect']['model']
    assert model == data['runeRules']['bounty']['effect']['model']
    report.update(model=model,modelSha256=manifest['assets'][model]['sha256'])
    with (out/'host.log').open('w') as log:
        host = subprocess.Popen(['node',str(tests/'rune_items_browser_host.mjs')],cwd=out,env=env,stdout=subprocess.PIPE,stderr=log,text=True)
        launch = json.loads(host.stdout.readline())
    origin = launch.pop('origin')
    assert origin.startswith('http://127.0.0.1:') and launch['combatSha256']==hashlib.sha256(body).hexdigest()
    report.update(launch)
    browser('set','viewport',*devices[args.devices[0]])
    browser('open',origin)
    browser('wait','[data-dota-ready="true"],[data-dota-error="true"]','--timeout',120000)
    assert not evaluate('document.querySelector("main").dataset.dotaError'), evaluate('document.querySelector(".dota-loading").textContent')
    endpoint = browser('get','cdp-url')
    for device in args.devices:
        width, height = devices[device]
        browser('set','viewport',width,height)
        browser('wait','--fn',f'window.dota.inspectLayout().viewport.join(",")==="{width},{height}"','--timeout',8000)
        for scenario in args.cases:
            case = {'scenario':scenario,'device':device,'passed':False}
            report['cases'].append(case)
            try:
                run(case)
            except Exception:
                case['error'] = traceback.format_exc()
                case['diagnostics'] = action('trace')
            print(json.dumps({name:case.get(name) for name in ['device','scenario','passed','error']}),flush=True)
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
