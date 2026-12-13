import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile
import traceback

root = Path(__file__).resolve().parents[3]
parser = argparse.ArgumentParser()
parser.add_argument('--label', choices=['red', 'check', 'final', 'lan'], default='final')
parser.add_argument('--url')
args = parser.parse_args()
out = root / '.local/dota/validation/widescreen/browser' / args.label
out.mkdir(parents=True, exist_ok=True)
work = Path(tempfile.mkdtemp(dir=out, prefix='run-'))
for name in ['profile', 'home', 'config', 'tmp', 'cache', 's']:
    (work / name).mkdir(exist_ok=True)
env = dict(os.environ, HOME=str(work / 'home'), TMPDIR=str(work / 'tmp'), XDG_CACHE_HOME=str(work / 'cache'),
           XDG_CONFIG_HOME=str(work / 'config'), AGENT_BROWSER_HOME=str(work / 'home'), AGENT_BROWSER_SOCKET_DIR='s',
           AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(out))
session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dowide'], cwd=work, env=env, text=True).strip()
report = {'passed': False, 'layouts': [], 'screens': {}, 'orders': [], 'nativeRuntimeObserved': False}
host = None


def browser(*cmd):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(work / 'profile'), *map(str, cmd)],
                            cwd=work, env=env, text=True, capture_output=True, timeout=90)
    if result.returncode:
        raise RuntimeError((result.stderr or result.stdout)[-800:])
    return result.stdout.strip()


def ev(code):
    return json.loads(browser('eval', code, '--json'))['data']['result']


def wait(expression, timeout=18000):
    browser('wait', '--fn', expression, '--timeout', timeout)


def shot(name):
    file = out / (name + '.png')
    browser('screenshot', file)
    report['screens'][name] = hashlib.sha256(file.read_bytes()).hexdigest()


def click(x, y, button='left'):
    browser('mouse', 'move', round(x), round(y))
    browser('mouse', 'down', button)
    browser('mouse', 'up', button)


def rect(selector):
    return ev('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()')


def layout():
    return ev("""(()=>{
 const g=window.dota,s=g.inspect(),l=g.inspectLayout(),root=document.querySelector(".dota-game").getBoundingClientRect();
 const scale=root.height/1200,rect=q=>{const box=document.querySelector(q)?.getBoundingClientRect();return box&&[box.x-root.x,box.y-root.y,box.width,box.height].map(n=>Math.round(4*n/scale));};
 const ui=document.querySelector(".dota-hud"),ctx=ui.getContext("2d"),overlay=document.querySelector(".dota-unit-bars");
 const minimap=g.inspectMinimap?.(),region=minimap?.viewport?.mapFixed?.map(p=>p[0])??[];
 const terrain=g.inspectTerrain(256,128).frameScreen;
 return {l,scale:Math.round(1e6*scale),camera:s.camera,delta:[terrain[0]-l.logical[0]/2,terrain[1]],hero:s.match.hero?.key??null,
 layers:[ui.width,ui.height,overlay.width,overlay.height],box:[root.left,root.top,root.width,root.height].map(v=>Math.round(v*256)),
 mini:rect(".dota-minimap"),portrait:rect(".dota-portrait-focus"),stats:rect(".dota-unit-details"),bag:rect(".dota-inventory"),
 commands:rect(".dota-commands"),slot:rect(".dota-commands button"),inventory:rect(".dota-inventory button"),
 viewport:minimap?.viewport?.frame,span:region.length?Math.max(...region)-Math.min(...region):0,drawn:minimap?.viewportDrawn,
 centerAlpha:ctx.getImageData(ui.width/2,35,1,1).data[3],seam:ctx.getImageData(ui.width/2,914,1,1).data[3],errors:s.errors,late:s.lateAssetRequests};
})()""")


def measure(w, h, full):
    browser('set', 'viewport', w, h)
    wait('innerWidth===' + str(w) + '&&innerHeight===' + str(h) + '&&window.dota.inspectLayout().viewport.join(",")==="' + str(w) + ',' + str(h) + '"')
    wait('window.dota.inspect().frame>' + str(ev('window.dota.inspect().frame') + 3))
    value = layout()
    report['layouts'].append(value)
    expected = max(1600, 2 * math.ceil(600 * w / h)) if full else 1600
    more = expected - 1600
    logical = [expected, 1200]
    name = ('full-' if full else 'window-') + str(w) + 'x' + str(h)
    shot(name)
    assert value['l']['logical'] == logical, (name, value)
    assert value['layers'] == logical * 2 and value['viewport'] == logical and value['drawn'], (name, value)
    assert value['mini'] == [72, 3656, 1068, 1068] and value['portrait'] == [1660, 3870, 720, 685]
    assert value['stats'][0] == 2475 + more * 2 and value['bag'][0] == 4130 + more * 4
    assert value['commands'] == [4936 + more * 4, 3732, 1364, 1016]
    assert abs(value['slot'][2] - value['slot'][3]) <= 1 and value['bag'][2:] == [570, 860]
    if value.get('inventory'):
        assert abs(value['inventory'][2] - value['inventory'][3]) <= 1
    assert value['seam'] == 0, 'opaque margin above the leaves'
    assert value['l']['portraitAspectMillionths'] == 1051402 and value['centerAlpha'] > 0
    assert abs(value['l']['cameraAspectMillionths'] * 1200 - expected * 1000000) <= 600
    left, top, width, height = value['box']
    if full and w * 3 > h * 4:
        assert left <= 0 and abs(left) <= math.ceil(h * 256 / 1200) and width >= 256 * w - 1
        assert top == 0 and abs(height - 256 * h) <= 1
    assert not value['errors'] and value['late'] == 0
    return value


try:
    if args.url:
        origin = args.url.rstrip('/')
    else:
        host = subprocess.Popen(['node', str(root / 'games/dota/tests/layout_host.mjs')], cwd=root, env=env, text=True, stdout=subprocess.PIPE)
        origin = host.stdout.readline().strip()
        assert origin.startswith('http://127.0.0.1:')
    url = origin + '/?practice=wide-' + secrets.token_hex(8)
    report['origin'] = origin
    browser('set', 'viewport', 1280, 720)
    browser('open', url)
    browser('wait', '[data-dota-ready=true]', '--timeout', 95000)
    click(*rect('[data-command=fullscreen]'))
    wait('window.dota.inspect().camera.fullscreen')
    report['opening'] = []
    for width, height in [(1280, 720), (1680, 720), (2560, 720), (1280, 720)]:
        browser('set', 'viewport', width, height)
        wait('window.dota.inspectLayout().viewport[0]===' + str(width))
        browser('press', 'Home')
        browser('mouse', 'move', width // 2, height // 2)
        wait('window.dota.inspect().frame>' + str(ev('window.dota.inspect().frame') + 3))
        row = ev('(()=>{const state=window.dota.inspect();return {camera:state.camera,layout:state.layout,taverns:state.taverns.map(t=>({...t,hit:window.dota.inspectPick(...t.screen)?.type}))}})()')
        report['opening'].append(row)
        shot('taverns-' + str(width))
    report['taverns'] = ev('window.dota.inspect().taverns')
    tavern = next(row for row in report['taverns'] if row['type'] == 'n01N')
    click(*tavern['screen'])
    browser('wait', '[data-command=pick-sniper]:enabled', '--timeout', 26000)
    browser('click', '[data-command=pick-sniper]')
    wait('window.dota.inspect().match.hero?.key==="sniper"')
    browser('press', 'h')
    click(*rect('.dota-minimap'))
    browser('mouse', 'move', 600, 350)
    wait('Math.abs(window.dota.inspect().camera.target[0])<90')
    browser('press', 'Escape')
    wait('!window.dota.inspect().camera.fullscreen')
    baseline = measure(1280, 720, False)
    click(*rect('[data-command=fullscreen]'))
    wait('window.dota.inspect().camera.fullscreen')
    for w, h in [(1280, 720), (1920, 1080), (1680, 1050), (2520, 1080), (2560, 720), (1024, 768), (390, 844), (844, 390), (1600, 900)]:
        item = measure(w, h, True)
        assert all(item['l'][key] == baseline['l'][key] for key in ['portraitSkeleton', 'bodySkeleton', 'bodyInstance', 'portraitInstance'])
        assert item['delta'] == baseline['delta'], item
        if w * 3 > h * 4:
            assert item['span'] > baseline['span']
    for x in [80, 1520]:
        before = ev('window.dota.inspect().input.sequence')
        click(x, 370, 'right')
        wait('window.dota.inspect().input.sequence>' + str(before))
        report['orders'].append({'x': x, 'sequence': ev('window.dota.inspect().input.sequence')})
    browser('press', 'h')
    browser('press', 'Home')
    browser('press', 'o')
    browser('wait', '[data-command=learn-0]:enabled', '--timeout', 5000)
    click(*rect('[data-command=learn-0]'))
    wait('window.dota.inspect().match.hero.skills[0]===1')
    browser('wait', '[data-command=cast-0]:enabled', '--timeout', 5000)
    click(*rect('[data-command=cast-0]'))
    wait('window.dota.inspect().targeting.intent==="groundCast"')
    hero = ev('window.dota.inspect().hero')
    target = ev('window.dota.inspectTerrain(' + str(round(hero['x'] + 160)) + ',' + str(round(hero['y'] + 80)) + ').screen')
    click(*target)
    wait('window.dota.inspect().match.events.some(e=>e.kind==="cast"&&e.skill===0)')
    shot('cast')
    browser('press', 'Escape')
    wait('!window.dota.inspect().camera.fullscreen')
    restored = measure(1600, 900, False)
    assert restored['l']['bodySkeleton'] == baseline['l']['bodySkeleton']
    for entry in report['opening']:
        w, h = entry['layout']['viewport']
        assert len(entry['taverns']) == 12, entry
        for tavern in entry['taverns']:
            x, y = tavern['screen']
            assert 8 <= x < w-8 and h*4 <= y*100 <= h*70 and tavern.get('hit') == tavern['type'], (w, h, tavern)
    report['passed'] = True
except BaseException as error:
    report.update(error=str(error)[:1800], traceback=traceback.format_exc()[-1800:])
    try:
        shot('failure')
    except Exception:
        pass
    raise
finally:
    (out / 'result.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=work, env=env, capture_output=True)
    if host:
        host.terminate()
        host.wait(timeout=12)
    shutil.rmtree(work, ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'views': len(report['layouts']), 'orders': len(report['orders'])}))
