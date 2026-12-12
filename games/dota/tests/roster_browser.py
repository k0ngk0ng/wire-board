import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/roster-browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-roster-browser'
origin = sys.argv[1].rstrip('/')
data = json.loads((root / sys.argv[2]).read_bytes())
picked = sys.argv[3] if len(sys.argv) > 3 else 'phantomAssassin'
report = {'passed': False, 'url': origin, 'scope': 'Original tavern roster and positions, real keyboard/mouse and CDP touch movement, packed warm reload', 'heroes': list(data['heroes']), 'picked': picked}


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def click(point, button='left'):
    browser('mouse', 'move', *map(round, point))
    browser('mouse', 'down', button)
    browser('mouse', 'up', button)


def pull_roshan():
    boss = 'window.dota.inspect().visibleObjects.find(u=>u.kind==="roshan")'
    row = report['roshan'] = {}
    left, top, width, height = ev('(()=>{const b=document.querySelector(".dota-minimap").getBoundingClientRect();return [b.x,b.y,b.width,b.height]})()')
    click([left + width * (8192 + 3650) / 16384, top + height * (8192 + 2288) / 16384])
    row['approach'] = ev('window.dota.inspectTerrain(4050,-2288).screen')
    click(row['approach'], 'right')
    browser('wait', '--fn', 'window.dota.inspect().hero.x>=3800&&!!' + boss, '--timeout', 80000)
    row['first'] = ev(boss)
    target = ev('''(()=>{
      const u=window.dota.inspect().visibleObjects.find(o=>o.kind==="roshan");
      for(const point of [u.selectionScreen,u.screen]) {
        const [x,y]=point.map(Math.round);
        if(window.dota.inspectPick(x,y)?.battleId===u.battleId)return [x,y];
      }
      throw Error("Visible Roshan could not be selected");
    })()''')
    click(target, 'right')
    browser('wait', '--fn', '(' + boss + '?.hp??Infinity)<' + str(row['first']['hp']), '--timeout', 5500)
    row['hit'] = ev(boss)
    browser('screenshot', out / 'roshan-fight.png')
    ev('''(()=>{
      window.dotaPull=[];
      const start=performance.now();
      const tick=()=>{
        const s=window.dota.inspect(),r=s.visibleObjects.find(u=>u.kind==="roshan");
        window.dotaPull.push({frame:s.match.frame,heroX:Math.round(s.hero.x),hp:s.hero.hp,x:r?Math.round(r.x):null,y:r?Math.round(r.y):null,action:r?.action});
        if(performance.now()-start<7000)setTimeout(tick,50);
        else window.dotaPullDone=true;
      };
      tick();
      return true;
    })()''')
    click(ev('window.dota.inspectTerrain(3160,-2288).screen'), 'right')
    browser('wait', '--fn', 'window.dotaPull.some(p=>p.x!==null&&p.x<4050)', '--timeout', 5000)
    browser('screenshot', out / 'roshan-pull.png')
    browser('wait', '--fn', '!!window.dotaPullDone', '--timeout', 8500)
    row['samples'] = ev('window.dotaPull')
    row['maxVisibleGap'] = max(round(((s['x'] - 4176) ** 2 + (s['y'] + 2288) ** 2) ** 0.5) for s in row['samples'] if s['x'] is not None)
    assert 126 <= row['maxVisibleGap'] <= 600 and row['samples'][-1]['heroX'] < 3400
    click(ev('window.dota.inspectTerrain(3870,-2288).screen'), 'right')
    browser('wait', '--fn', 'window.dota.inspect().hero.x>=3770&&!!' + boss, '--timeout', 6000)
    browser('press', 'h')
    row['home'] = ev(boss)
    row['hero'] = ev('window.dota.inspect().hero')
    browser('screenshot', out / 'roshan-home.png')
    assert row['home']['battleId'] == row['first']['battleId'] and [round(row['home'][axis]) for axis in ['x','y']] == [4176,-2288], row['home']
    assert row['hero']['hp'] > 0
    assert ev('window.dota.inspect().lateAssetRequests===0&&window.dota.inspect().network.maxPayloadBytes<=20')


def ready():
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 60000)
    assert not ev('document.querySelector("main").dataset.dotaError'), ev('document.querySelector(".dota-loading").textContent')
    return ev('window.dota.inspect()')


try:
    original = '--original' in sys.argv
    room = 'd5ap0t0_' + secrets.token_hex(12) if original else 'roster-' + secrets.token_hex(8)
    url = origin + '/?practice=' + room
    browser('set', 'viewport', 1280, 720)
    browser('open', url)
    report['initial'] = ready()
    browser('snapshot', '-i')
    available = {}
    for tavern in report['initial']['taverns']:
        click(tavern['screen'])
        entries = ev('Array.from(document.querySelectorAll("[data-command^=pick-]")).map(button=>({key:button.dataset.command.slice(5),position:button.style.gridArea,name:button.getAttribute("aria-label"),tooltip:button.dataset.tooltipTitle,native:button.hasAttribute("title")}))')
        for entry in entries:
            assert not entry['native'] and entry['name'] and entry['tooltip'].splitlines()[0] == entry['name'], entry
            definition = data['heroes'][entry['key']]
            assert definition['tavern'] == tavern['type']
            assert entry['position'] == str(definition['button'][1] + 1) + ' / ' + str(definition['button'][0] + 1)
            available[entry['key']] = entry
    assert set(available) == set(data['heroes']), available
    report['available'] = available
    tavern = next(value for value in report['initial']['taverns'] if value['type'] == data['heroes'][picked]['tavern'])
    click(tavern['screen'])
    browser('wait', '[data-command="pick-' + picked + '"]:enabled', '--timeout', 23000)
    browser('click', '[data-command="pick-' + picked + '"]')
    browser('wait', '[data-selected="' + picked + '"]')
    report['selected'] = ev('window.dota.inspect()')
    before = report['selected']['hero']
    browser('mouse', 'move', 900, 250)
    browser('mouse', 'down', 'right')
    browser('mouse', 'up', 'right')
    browser('wait', '--fn', 'Math.round(Math.hypot(window.dota.inspect().hero.x-(' + str(before['x']) + '),window.dota.inspect().hero.y-(' + str(before['y']) + ')))>100')
    browser('press', 's')
    browser('wait', '--fn', 'window.dota.inspect().network.pending===0')
    report['walking'] = ev('window.dota.inspect()')
    browser('screenshot', out / 'desktop.png')
    before = report['walking']['hero']
    events = [{'type': 'touchStart', 'points': [{'x': 900, 'y': 250, 'id': 1}]}, {'type': 'touchEnd', 'points': []}]
    subprocess.run(['node', 'games/dota/tests/touch_input.mjs', browser('get', 'cdp-url'), url, 'gesture', json.dumps(events)], cwd=root, env=env, check=True)
    browser('wait', '--fn', 'Math.round(Math.hypot(window.dota.inspect().hero.x-(' + str(before['x']) + '),window.dota.inspect().hero.y-(' + str(before['y']) + ')))>60')
    browser('press', 's')
    browser('wait', '--fn', 'window.dota.inspect().network.pending===0')
    report['touch'] = ev('window.dota.inspect()')
    browser('screenshot', out / 'touch.png')
    for value in [report['walking'], report['touch']]:
        assert not value['errors'] and not value['unresolved']
        assert value['lateAssetRequests'] == 0
        assert value['packRequests'] == report['initial']['packRequests']
        assert value['network']['checkpoints'] == 1 and value['network']['maxPayloadBytes'] <= 20
    browser('open', url)
    report['warm'] = ready()
    assert report['warm']['packRequests'] == 0 and report['warm']['wireBytes'] == 0
    assert report['warm']['match']['hero']['key'] == picked
    if '--roshan' in sys.argv and original:
        assert picked == 'sven'
        pull_roshan()
    if '--opening' in sys.argv:
        wave_at = 3020 if original else 1200
        assert report['warm']['match']['stockAt'] == 300 and report['warm']['match']['waveAt'] == wave_at
        assert report['selected']['match']['hero']['gold'] == 4125
        assert report['warm']['match']['wave'] == 0
        box = ev('(()=>{const b=document.querySelector(".dota-minimap").getBoundingClientRect();return [b.left,b.top,b.width,b.height]})()')
        click([box[0] + box[2] * (8192 - 4770) / 16384, box[1] + box[3] * (8192 + 5450) / 16384])
        browser('mouse', 'move', 770, 450)
        report['opening'] = {}
        for label, frame in [('countdown', wave_at-220), ('ready', wave_at-30), ('departure', wave_at+5), ('march', wave_at+30)]:
            browser('wait', '--fn', 'window.dota.inspect().match.frame>=' + str(frame), '--timeout', 200000)
            sample = ev('''(()=>{
              const s=window.dota.inspect(),value=field=>Number(document.querySelector('[data-resource="'+field+'"]').textContent);
              return {frame:s.match.frame,wave:s.match.wave,minutes:value("minutes"),seconds:value("seconds"),late:s.lateAssetRequests,errors:s.errors,checkpoints:s.network.checkpoints,
                creeps:s.visibleObjects.filter(u=>u.kind==="creep"&&u.team===0&&u.lane==="middle"&&Math.abs(u.x+4770)<1200&&Math.abs(u.y+5450)<1200)};
            })()''')
            report['opening'][label] = sample
            browser('screenshot', out / (label + '.png'))
            assert not sample['errors'] and sample['late'] == 0 and sample['checkpoints'] == 1, sample
            if frame < wave_at:
                assert sample['frame'] < wave_at and sample['wave'] == 0 and not sample['creeps'] and sample['seconds'] > 0, sample
            else:
                assert sample['wave'] == 1 and len(sample['creeps']) == 4, sample
                assert sorted(row['role'] for row in sample['creeps']) == ['melee', 'melee', 'melee', 'ranged']
        for first, last in zip(report['opening']['departure']['creeps'], report['opening']['march']['creeps']):
            assert first['battleId'] == last['battleId'] and round(last['y']) > round(first['y'])
    if '--roshan' in sys.argv and not original:
        assert picked == 'sven'
        pull_roshan()
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.dota?.inspect()')
            report['console'] = browser('console')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError):
            pass
    (out / 'result.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'heroes': len(report['heroes'])}))
