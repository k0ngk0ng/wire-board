import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/controls'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-controls'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def click(point):
    browser('mouse', 'move', *map(round, point))
    browser('mouse', 'down', 'left')
    browser('mouse', 'up', 'left')


def wait(expression, timeout=30000):
    browser('wait', '--fn', expression, '--timeout', timeout)


report = {'passed': False, 'clock': 'normal', 'source': '6.83d original controls and models'}
live = len(sys.argv) > 1
host = None if live else subprocess.Popen(['node', 'games/dota/build/serve.mjs', '--port', '0'], cwd=root, env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
origin = sys.argv[1].rstrip('/') if live else host.stdout.readline().strip()
report['url'] = origin
peer = None
try:
    room = 'controls-' + secrets.token_hex(5)
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '/?room=' + room)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 60000)
    assert not ev('document.querySelector("main").dataset.dotaError'), ev('document.querySelector(".dota-loading").textContent')
    click(ev('window.dota.inspect().taverns.find(t=>t.type==="n01B").screen'))
    browser('click', '[data-command="pick-sven"]')
    wait('window.dota.inspect().match?.hero?.key==="sven"')
    peer = subprocess.Popen(['node', 'games/dota/tests/visual_partner.mjs', origin, room, '1', '-300', '960', '--stationary'], cwd=root, env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    wait('window.dota.inspect().match.phase==="playing"')
    browser('press', 'Home')
    browser('press', 'o')
    browser('wait', '[data-command="learn-0"]')
    browser('click', '[data-command="learn-0"]')
    wait('window.dota.inspect().match.hero.skills[0]===1')
    report['baseShadows'] = ev('window.dota.inspectShadows()')
    assert any(s['id'] == 1 for s in report['baseShadows']['units']['records'])
    report['commands'] = ev('Array.from(document.querySelectorAll(".dota-commands button")).map(b=>({id:b.dataset.command,position:b.style.gridArea}))')
    assert next(c for c in report['commands'] if c['id'] == 'attack')['position'] == '1 / 4'
    browser('press', 'a')
    wait('window.dota.inspect().targeting.intent==="attack"&&window.dota.inspect().targeting.mode==="target"')
    report['attackCursor'] = ev('window.dota.inspect().targeting')
    browser('screenshot', out / 'attack-cursor.png')
    browser('press', 'Escape')
    assert ev('document.querySelector(".dota-feedback").textContent') == ''
    browser('wait', '[data-command="cast-0"]')
    browser('click', '[data-command="cast-0"]')
    wait('window.dota.inspect().targeting.area&&window.dota.inspect().targeting.range')
    before = ev('window.dota.inspect().hero.mana')
    click([850, 350])
    report['invalidGround'] = ev('({mana:window.dota.inspect().hero.mana,targeting:window.dota.inspect().targeting,cooldowns:window.dota.inspect().match.hero.cooldowns})')
    assert report['invalidGround']['mana'] >= before
    assert report['invalidGround']['cooldowns'][0] == 0
    assert report['invalidGround']['targeting']['intent'] == 'cast'
    browser('screenshot', out / 'storm-target.png')
    browser('press', 'Escape')
    browser('press', 'm')
    mini = ev('(()=>{const b=document.querySelector(".dota-minimap").getBoundingClientRect();return [b.x+b.width*(8192-800)/16384,b.y+b.height*(8192-960)/16384]})()')
    click(mini)
    wait('Math.hypot(window.dota.inspect().hero.x+800,window.dota.inspect().hero.y-960)<130', 45000)
    browser('press', 'h')
    browser('press', 'Home')
    wait('window.dota.inspect().visibleObjects.some(o=>o.kind==="hero"&&o.team===1)', 45000)
    ev('''(()=>{window.stunTrail={samples:[],done:false};let seen=false,last=-1;function tick(){const state=window.dota.inspect(),target=state.visibleObjects.find(o=>o.kind==="hero"&&o.team===1),frame=state.match.frame;if(frame!==last){last=frame;window.stunTrail.samples.push({frame,until:target?.stunUntil??0,action:target?.action,status:window.dota.inspectEffects().statuses.some(s=>s.target===target?.battleId)});if(target?.stunUntil>frame)seen=true;else if(seen){window.stunTrail.done=true;return;}}if(window.stunTrail.samples.length<300)requestAnimationFrame(tick);}requestAnimationFrame(tick);})()''')
    browser('click', '[data-command="cast-0"]')
    click(ev('window.dota.inspect().visibleObjects.find(o=>o.kind==="hero"&&o.team===1).screen'))
    wait('window.dota.inspect().match.events.some(e=>e.kind==="cast"&&e.skill===0)', 25000)
    report['validCast'] = ev('({hero:window.dota.inspect().hero,events:window.dota.inspect().match.events})')
    assert any(e['kind'] == 'cast' for e in report['validCast']['events'])
    assert ev('window.dota.inspect().targeting.intent') is None
    assert ev('document.querySelector(".dota-feedback").textContent') == ''
    browser('screenshot', out / 'storm-release.png')
    wait('window.dota.inspectEffects().statuses.some(s=>s.kind==="stun"&&s.painted&&s.opacity>=.8)')
    report['stunEffects'] = ev('window.dota.inspectEffects().statuses')
    browser('screenshot', out / 'storm-stunned.png')
    wait('window.stunTrail.done', 10000)
    report['stunTimeline'] = ev('window.stunTrail')
    samples = report['stunTimeline']['samples']
    active = [s for s in samples if s['until'] > s['frame']]
    assert active and all(s['action'] == 'stand' and s['status'] for s in active)
    assert active[0]['until'] - active[0]['frame'] == 40
    assert samples[-1]['frame'] == active[0]['until'] and not samples[-1]['status']
    wait('window.dota.inspect().animations.some(a=>a.key==="edry")', 30000)
    report['animations'] = ev('window.dota.inspect().animations')
    assert all('alternate' not in a['sequence'].lower() for a in report['animations'] if a['key'] == 'edry')
    report['shadows'] = ev('window.dota.inspect().buildingShadows')
    report['unitShadows'] = ev('window.dota.inspectShadows().units')
    report['network'] = ev('window.dota.inspect().network')
    report['performance'] = ev('window.dota.inspect().performance')
    assert report['network']['checkpoints'] == 1
    assert report['network']['maxPayloadBytes'] <= 20
    assert report['shadows'] > 20
    report['errors'] = ev('window.dota.inspect().errors')
    assert not report['errors'], report['errors']
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.dota.inspect()')
            report['console'] = browser('console')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError):
            pass
    (out / ('live-browser.json' if live else 'browser.json')).write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    for process in [peer, host]:
        if process is not None and process.poll() is None:
            process.terminate()
            process.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'shadows': report.get('shadows')}))
