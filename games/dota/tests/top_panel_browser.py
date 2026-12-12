import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import traceback

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/top-panel/browser'
DEVICES = {'pc': [1280, 960], 'phone-landscape': [844, 390], 'phone-portrait': [390, 844], 'pad-landscape': [1024, 768], 'pad-portrait': [768, 1024]}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
args = parser.parse_args()
OUT.mkdir(parents=True, exist_ok=True)
assets = ROOT / '.local/dota/assets'
combat_raw = (assets / 'combat.json').read_bytes()
manifest_raw = (assets / 'manifest.json').read_bytes()
manifest, combat = json.loads(manifest_raw), json.loads(combat_raw)
report = {'passed': False, 'scope': 'Real HUD and original BLP, MasterFont glyph subset and score toggle in the browser. Compact loopback match with two tavern picks and a stepped 50 ms clock.', 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'combatSha256': hashlib.sha256(combat_raw).hexdigest(), 'manifestSha256': hashlib.sha256(manifest_raw).hexdigest(), 'cases': []}


def browser(*parts):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(directory / 'profile'), *map(str, parts)], cwd=directory, env=env, capture_output=True, text=True, timeout=160)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def evaluate(source):
    return json.loads(browser('eval', '-b', base64.b64encode(source.encode()).decode(), '--json'))['data']['result']


def call(method, *args):
    return evaluate('window.registeredEffects.' + method + '(' + ','.join(map(json.dumps, args)) + ')')


def inspect():
    return evaluate('''(()=>{
      const root=document.querySelector(".dota-game"),area=root.getBoundingClientRect(),score=root.querySelector(".dota-score"),toggle=score.querySelector("button");
      const box=node=>{const r=node.getBoundingClientRect();return [(r.left-area.left)*1600/area.width,(r.top-area.top)*1200/area.height,r.width*1600/area.width,r.height*1200/area.height].map(value=>Math.round(value*1000)/1000);};
      const rgba=node=>node.getContext("2d").getImageData(0,0,node.width,node.height).data;
      const pixels=node=>rgba(node).filter((v,i)=>i%4===3&&v>80).length;
      const fields=Object.fromEntries([...root.querySelectorAll("[data-resource]")].map(node=>[node.dataset.resource,{value:node.textContent,box:box(node),size:getComputedStyle(node).fontSize,font:getComputedStyle(node).fontFamily}]));
      const icons=[...root.querySelectorAll(".dota-resources canvas")].map(node=>({source:node.dataset.source,box:box(node),pixels:pixels(node)}));
      return {fields,icons,hidden:score.hidden,score:score.innerText,box:box(score),expanded:toggle?.getAttribute("aria-expanded"),arrow:toggle&&box(toggle),font:[...document.fonts].find(entry=>entry.family==="DotA Master")?.status,boardPixels:[...score.querySelectorAll("canvas")].map(pixels)};
    })()''')


def run_case(record):
    mobile = record['device'] != 'pc'
    record['screenshotsSha256'] = {}

    def wait(expression):
        browser('wait', '--fn', expression, '--timeout', 8000)

    def capture(label):
        name = OUT / (record['device'] + '-' + label + '.png')
        browser('screenshot', name)
        body = name.read_bytes()
        assert len(body) > 1000 and [int.from_bytes(body[i:i + 4], 'big') for i in [16, 20]] == record['viewport']
        record['screenshots'].append(name.name)
        record['screenshotsSha256'][name.name] = hashlib.sha256(body).hexdigest()

    def click(point):
        if mobile:
            subprocess.run(['node', str(ROOT / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=directory, env=env, check=True, timeout=30)
        else:
            browser('mouse', 'move', *point)
            browser('mouse', 'down', 'left')
            browser('mouse', 'up', 'left')

    def button(selector):
        browser('wait', selector, '--timeout', 8000)
        point = evaluate('(()=>{const node=document.querySelector(' + json.dumps(selector) + '),rect=node.getBoundingClientRect(),x=Math.round(rect.x+rect.width/2),y=Math.round(rect.y+rect.height/2);if(!node.contains(document.elementFromPoint(x,y)))throw Error("Occluded control");return [x,y]})()')
        click(point)

    def score(value):
        wait('document.querySelector(".dota-score button")?.getAttribute("aria-expanded")===' + json.dumps('true' if value else 'false'))
        data = inspect()
        assert data['expanded'] == ('true' if value else 'false') and not data['hidden']
        assert data['box'][0] + data['box'][2] >= 1599
        assert abs(data['box'][1] - panel['bar']['height']) < 0.1
        assert all(count > 0 for count in data['boardPixels'])
        assert len(data['boardPixels']) >= (6 if value else 2)
        return data

    position = call('reset', 'sven')
    call('step', 39)
    wait('Array.from(document.fonts).some(f=>f.family==="DotA Master"&&f.status==="loaded")')
    wait('document.querySelector("[data-resource=seconds]")?.textContent==="14"')
    record['initial'] = first = inspect()
    fields = first['fields']
    assert first['hidden'] and first['font'] == 'loaded'
    assert [fields[key]['value'] for key in ['gold', 'minutes', 'seconds', 'version']] == ['4375', '0', '14', 'v6.83d']
    assert len(first['icons']) == 3
    for expected, actual in zip(panel['icons'], first['icons']):
        assert actual['source'] == expected['path']
        assert actual['pixels'] > 0
        assert all(abs(a - b) < 0.1 for a, b in zip(actual['box'], [expected['left'], expected['top'], expected['size'], expected['size']]))
    for key, right in zip(['gold', 'minutes', 'seconds', 'version'], panel['bar']['right']):
        x, y, width, height = fields[key]['box']
        assert abs(x + width - (1600 - right)) < 0.1
        assert abs(y - panel['bar']['top']) < 0.1 and abs(height - panel['bar']['textHeight']) < 0.1
        assert 'DotA Master' in fields[key]['font'] and fields[key]['size'] == '20px'
    capture('native-14')
    click(position['tavern'])
    button('[data-command="pick-sven"]')
    call('arrange')
    selected = evaluate('window.dota.inspect().match')
    record['selectedGold'] = selected_gold = selected['hero']['gold']
    debit = combat['rules']['setupModes']['gold']['apDebit']
    assert debit == 250 and selected_gold == int(first['fields']['gold']['value']) - debit == 4125
    record['collapsed'] = collapsed = score(False)
    assert collapsed['fields']['gold']['value'] == str(selected_gold)
    assert '(0/0/0 - 0/0 - 0 )' in collapsed['score']
    capture('collapsed')
    button('.dota-score button')
    record['expanded'] = expanded = score(True)
    assert 'The Sentinel' in expanded['score'] and 'The Scourge' in expanded['score']
    assert expanded['fields']['gold']['value'] == str(selected_gold)
    assert expanded['score'].count(str(selected_gold)) == 1
    capture('expanded')
    button('.dota-score button')
    record['closed'] = score(False)
    call('step', 20)
    wait('document.querySelector("[data-resource=seconds]")?.textContent==="1"')
    replay = call('replay', 0)
    assert replay['originalSha256'] == replay['restoredSha256'] and replay['actual'] == replay['expected']
    record['trace'] = trace = call('trace')
    assert [op['type'] for op in trace['operations']] == ['pick']
    assert len(trace['pointers']) == 4 and all(entry['kind'] == ('touch' if mobile else 'mouse') and entry['trusted'] for entry in trace['pointers'])
    assert not trace['lateAssetRequests'] and not trace['errors']
    record['passed'] = True


with tempfile.TemporaryDirectory(dir=OUT, prefix='session-') as temporary:
    directory = Path(temporary)
    for name in ['profile', 'tmp', 'cache', 'config', 'home', 's']:
        (directory / name).mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, HOME=str(directory / 'home'), TMPDIR=str(directory / 'tmp'), AGENT_BROWSER_HOME=str(directory / 'home'), XDG_CACHE_HOME=str(directory / 'cache'), XDG_CONFIG_HOME=str(directory / 'config'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(OUT), AGENT_BROWSER_NO_VERSION_CHECK='1')
    host = None
    opened = False
    try:
        hero = combat['heroes']['sven']
        panel = combat['topPanel']
        assert all(icon['path'] in manifest['assets'] for icon in panel['icons'])
        session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'toppanel'], cwd=directory, env=env, text=True).strip()
        with (OUT / 'host.log').open('w') as log:
            host = subprocess.Popen(['node', str(ROOT / 'games/dota/tests/registered_hero_effects_host.mjs')], cwd=directory, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
            origin = host.stdout.readline().strip()
        assert origin.startswith('http://127.0.0.1:')
        browser('set', 'viewport', *DEVICES[args.devices[0]])
        opened = True
        browser('open', origin)
        browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
        assert not evaluate('document.querySelector("main").dataset.dotaError'), evaluate('document.querySelector(".dota-loading")?.textContent ?? document.querySelector("main").dataset.dotaError')
        endpoint = browser('get', 'cdp-url')
        report['clientSha256'] = evaluate('fetch("/client.js").then(r=>r.arrayBuffer()).then(b=>crypto.subtle.digest("SHA-256",b)).then(b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,"0")).join(""))')
        for device in args.devices:
            width, height = DEVICES[device]
            browser('set', 'viewport', width, height)
            browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 8000)
            record = {'passed': False, 'device': device, 'viewport': [width, height], 'screenshots': []}
            report['cases'].append(record)
            try:
                run_case(record)
            except Exception:
                record['error'] = traceback.format_exc()
                record['diagnostics'] = call('trace')
                record['diagnosticState'] = inspect()
                browser('screenshot', OUT / (device + '-failure.png'))
                raise
            finally:
                (OUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
            print(json.dumps({'device': device, 'passed': True}), flush=True)
        report['passed'] = True
    except Exception:
        report['error'] = traceback.format_exc()
    finally:
        if opened:
            try:
                browser('close')
            except Exception:
                report['closeError'] = traceback.format_exc()
        if host:
            host.terminate()
            host.wait(timeout=20)
        (OUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({key: report.get(key) for key in ['passed', 'combatSha256', 'error']}))
raise SystemExit(0 if report['passed'] else 1)
