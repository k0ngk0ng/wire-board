import base64
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import sys
from urllib.request import urlopen

root = Path(__file__).resolve().parents[3]
snapshot = '--snapshot' in sys.argv
out = root / '.local/dota/validation' / ('cooldown-finish/client' if snapshot else 'cooldown/browser')
for path in [out / 'profile', out / 'tmp', out / 'config', out / 'cache', out / 'home', out / 's']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), HOME=str(out / 'home'), XDG_CACHE_HOME=str(out / 'cache'), AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(out), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'cooldown'], cwd=out, env=env, check=True, capture_output=True, text=True).stdout.strip()


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=out, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def wait(source):
    browser('wait', '--fn', source, '--timeout', 20000)


def fixture(query=''):
    with urlopen(origin + '/fixture' + query) as response:
        return json.load(response)


def click(point):
    browser('mouse', 'move', *map(round, point))
    browser('mouse', 'down', 'left')
    browser('mouse', 'up', 'left')


def point(selector):
    return ev('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')


def touch(point):
    subprocess.run(['node', str(root / 'games/dota/tests/touch_input.mjs'), browser('get', 'cdp-url'), browser('get', 'url'), *map(lambda value: str(round(value)), point)], cwd=out, env=env, check=True, capture_output=True)


def inspect(kind, slot):
    return ev('window.dota.inspectCooldown(' + json.dumps(kind) + ',' + str(slot) + ')')


def charges(slot):
    return ev('Array.from(document.querySelectorAll("[data-item]")).find(node=>Number(node.dataset.item)===' + str(slot) + ').querySelector(".dota-command-count").textContent')


def cast(slot, target='self', touch_input=False):
    button = '[data-command=cast-' + str(slot) + ']'
    if touch_input:
        touch(point(button))
    else:
        click(point(button))
    wait('window.dota.inspect().targeting.intent!==null')
    team = 0 if target == 'self' else 1
    destination = ev('window.dota.inspect().visibleObjects.find(value=>value.kind==="hero"&&value.team===' + str(team) + ').selectionScreen')
    touch(destination) if touch_input else click(destination)
    wait('window.dota.inspectCooldown("ability",' + str(slot) + ').phase==="stand"')


def start(hero='dazzle'):
    process = subprocess.Popen(['node', 'games/dota/tests/cooldown_host.mjs', *(['--snapshot'] if snapshot else [])], cwd=root, env=dict(env, DOTA_CD_HERO=hero), stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    address = process.stdout.readline().strip()
    if not address:
        raise RuntimeError(process.stderr.read())
    browser('open', address)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 60000)
    assert not ev('document.querySelector("main").dataset.dotaError')
    browser('press', 'F1')
    return process, address


report = {'passed': False, 'scope': 'Real production-client PC/touch original Dazzle four skills, Ogre auxiliary and native item cooldowns; explicit accelerated deadline/checkpoint samples, original Warcraft model pixels', 'samples': [], 'operations': []}
source = json.loads((root / '.local/dota/validation/cooldown/source.json').read_text())
host = None
try:
    browser('set', 'viewport', 1280, 960)
    host, origin = start()
    tile_samples = [sample for tile in source['tileSamples'] for sample in tile['samples']]
    report['nativeTileSamples'] = ev('(' + json.dumps(tile_samples) + ').map(sample=>({...sample,actual:Array.from(document.querySelector(".dota-hud").getContext("2d").getImageData(sample.x,sample.y,1,1).data)}))')
    assert all(value['rgba'] == value['actual'] for value in report['nativeTileSamples']), report['nativeTileSamples']
    report['inventoryQuarterPixels'] = ev('Array.from(document.querySelectorAll(".dota-inventory [data-item]")).map(node=>{const root=document.querySelector(".dota-game"),frame=root.getBoundingClientRect(),rect=node.getBoundingClientRect();return {slot:Number(node.dataset.item),x:Math.round((rect.left-frame.left)*root.offsetWidth/frame.width*4),y:Math.round((rect.top-frame.top)*root.offsetHeight/frame.height*4),width:Math.round(rect.width*root.offsetWidth/frame.width*4),height:Math.round(rect.height*root.offsetHeight/frame.height*4)}})')
    for item in report['inventoryQuarterPixels']:
        assert (item['x'], item['y'], item['width'], item['height']) == (4130 + item['slot'] % 2 * 320, 3905 + item['slot'] // 2 * 305, 250, 250), item
    assert ev('typeof window.dota.inspectCooldown') == 'function'
    assert all(inspect('ability', slot)['maskPixels'] == 0 for slot in range(4))
    for slot, target in [(0, 'enemy'), (1, 'self'), (2, 'self'), (3, 'enemy')]:
        cast(slot, target)
        sample = inspect('ability', slot)
        assert sample['model'] == r'ui\feedback\cooldown\ui-cooldown-indicator.mdx'
        assert sample['untilFrame'] > sample['beginFrame'] and sample['painted'] and sample['maskPixels'] > 0
        assert not ev('!!document.querySelector("[data-command=cast-' + str(slot) + '] .dota-command-count")')
        report['samples'].append(sample)
    click(point('[data-item="0"]'))
    wait('window.dota.inspectCooldown("item",0).phase==="stand"')
    assert inspect('item', 0)['untilMs'] == inspect('item', 1)['untilMs']
    assert charges(0) == '1'
    assert charges(1) == '2'
    report['samples'].extend([inspect('item', 0), inspect('item', 1)])
    item_deadline = inspect('item', 0)['untilMs']
    fixture('?item0=0')
    wait('!Array.from(document.querySelectorAll("[data-item]")).some(node=>node.dataset.item==="0")&&window.dota.inspectCooldown("item",0).maskPixels===0')
    fixture('?item0=1')
    wait('window.dota.inspectCooldown("item",0).phase==="stand"')
    assert inspect('item', 0)['untilMs'] == item_deadline
    click(point('[data-item="2"]'))
    wait('window.dota.inspect().targeting.intent!==null')
    click(ev('window.dota.inspect().visibleObjects.find(value=>value.kind==="hero"&&value.team===0).selectionScreen'))
    wait('!Array.from(document.querySelectorAll("[data-item]")).some(node=>node.dataset.item==="2")')
    assert inspect('item', 2)['phase'] == 'idle' and inspect('item', 2)['maskPixels'] == 0
    report['zeroCooldownItem'] = inspect('item', 2)
    source = inspect('ability', 3)
    checksums = []
    for fraction in [250, 500, 750, 975]:
        at = source['beginFrame'] + (source['untilFrame'] - source['beginFrame']) * fraction // 1000
        fixture('?advanceTo=' + str(at))
        wait('window.dota.inspectCooldown("ability",3).progressPermille>=' + str(fraction))
        sample = inspect('ability', 3)
        checksums.append(sample['pixelChecksum'])
        report['samples'].append(sample)
        body = ev('document.querySelector(".dota-cooldown-overlay").toDataURL()')
        (out / ('native-mask-' + str(fraction) + '.png')).write_bytes(base64.b64decode(body.split(',')[1]))
    assert len(set(checksums)) == 4
    assert report['samples'][-1]['maskPixels'] * 8 < report['samples'][3]['maskPixels']
    saved_frame = fixture('?save=1')['state']['frame']
    saved = inspect('ability', 3)
    ev('window.cooldownBoundary=[];window.cooldownWatch=true;function watchCooldown(){const sample=window.dota.inspectCooldown("ability",3);if(sample.remainingFrames<=4)window.cooldownBoundary.push({remainingFrames:sample.remainingFrames,phase:sample.phase,maskPixels:sample.maskPixels,pixels:sample.pixels,sequence:sample.sequence,painted:sample.painted,disabled:document.querySelector("[data-command=cast-3]").disabled});if(window.cooldownWatch)requestAnimationFrame(watchCooldown)}requestAnimationFrame(watchCooldown)')
    current = fixture()['state']['frame']
    if current < source['untilFrame'] - 4:
        fixture('?advanceTo=' + str(source['untilFrame'] - 4))
    wait('!document.querySelector("[data-command=cast-3]").disabled&&window.dota.inspectCooldown("ability",3).maskPixels===0')
    report['boundary'] = ev('window.cooldownWatch=false;window.cooldownBoundary')
    assert any(value['remainingFrames'] == 1 and value['disabled'] and value['phase'] == 'stand' for value in report['boundary']), report['boundary']
    assert any(value['remainingFrames'] == 0 and not value['disabled'] and value['maskPixels'] == 0 for value in report['boundary']), report['boundary']
    ready = [sample for sample in report['boundary'] if sample['remainingFrames'] == 0]
    assert ready and all(sample['phase'] == 'idle' and sample['sequence'] is None and not sample['painted'] and sample['pixels'] == 0 for sample in ready), ready
    report['ready'] = inspect('ability', 3)
    assert report['ready']['phase'] == 'idle' and report['ready']['pixels'] == 0
    fixture('?restore=1')
    wait('window.dota.inspectCooldown("ability",3).phase==="stand"')
    restored = inspect('ability', 3)
    assert (restored['beginFrame'], restored['untilFrame']) == (saved['beginFrame'], saved['untilFrame'])
    assert restored['nowMs'] >= saved_frame * 50 and restored['progressPermille'] < 1000
    assert restored['progressPermille'] >= (restored['nowMs'] - restored['beginMs']) * 1000 // restored['durationMs']
    report['restored'] = restored
    assert ev('(()=>{const before=window.dota.inspect().network.checksum;window.dota.inspectCooldown();return before===window.dota.inspect().network.checksum})()')
    browser('screenshot', out / 'desktop-original-masks-and-real-charges.png')
    report['operations'].extend(fixture()['operations'])
    host.terminate()
    host.wait(timeout=10)
    browser('set', 'viewport', 844, 390)
    host, origin = start('ogreMagi')
    cast(0, 'enemy', True)
    original = inspect('ability', 0)
    browser('press', 'o')
    wait('!!document.querySelector("[data-command=learn-3]")')
    touch(point('[data-command=learn-3]'))
    browser('press', 'Escape')
    wait('!!document.querySelector("[data-command=cast-0]")')
    upgraded = inspect('ability', 0)
    assert (upgraded['beginFrame'], upgraded['untilFrame']) == (original['beginFrame'], original['untilFrame'])
    report['midCooldownUpgrade'] = {'before': original, 'after': upgraded}
    cast(5, 'enemy', True)
    auxiliary = inspect('ability', 5)
    assert auxiliary['cooldownSlot'] == 5 and auxiliary['untilFrame'] - auxiliary['beginFrame'] == 120
    assert (auxiliary['beginFrame'], auxiliary['untilFrame']) != (inspect('ability', 0)['beginFrame'], inspect('ability', 0)['untilFrame'])
    fixture('?scepter=0')
    wait('!document.querySelector("[data-command=cast-5]")&&window.dota.inspectCooldown("ability",5).maskPixels===0')
    fixture('?scepter=1')
    wait('window.dota.inspectCooldown("ability",5).phase==="stand"')
    assert inspect('ability', 5)['untilFrame'] == auxiliary['untilFrame']
    browser('press', 'o')
    wait('!document.querySelector("[data-command=cast-0]")&&window.dota.inspectCooldown("ability",0).maskPixels===0')
    browser('press', 'Escape')
    wait('window.dota.inspectCooldown("ability",0).phase==="stand"')
    touch(point('[data-item="0"]'))
    wait('window.dota.inspectCooldown("item",0).phase==="stand"')
    assert charges(0) == '1'
    assert ev('getComputedStyle(document.querySelector(".dota-cooldown-overlay")).pointerEvents') == 'none'
    browser('screenshot', out / 'touch-original-main-aux-item-masks.png')
    report['operations'].extend(fixture()['operations'])
    assert all(value['bytes'] <= 20 for value in report['operations'])
    assert not ev('window.dota.inspect().errors'), ev('window.dota.inspect().errors')
    assert ev('window.dota.inspect().lateAssetRequests') == 0
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.dota?.inspect()')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError):
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=out, env=env, capture_output=True)
    if host is not None and host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed']}))
