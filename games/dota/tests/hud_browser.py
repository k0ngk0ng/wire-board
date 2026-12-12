import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/hud'
for path in [out / 'acceptance-profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-hud-acceptance'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'acceptance-profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def ev_stdin(source):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'acceptance-profile'), 'eval', '--stdin', '--json'], input=source, cwd=root, env=env, text=True, capture_output=True, check=True)
    return json.loads(result.stdout)['data']['result']

def click(point):
    browser('mouse', 'move', *map(round, point))
    browser('mouse', 'down', 'left')
    browser('mouse', 'up', 'left')


report = {'passed': False, 'scope': 'Native HUD black-slot pixel alignment and real game A cursor', 'layouts': [], 'cursors': [], 'issues': []}
hosts = []
try:
    hud_host = subprocess.Popen(['node', 'games/dota/tests/hud_host.mjs'], cwd=root, env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    hosts.append(hud_host)
    hud_origin = hud_host.stdout.readline().strip()
    browser('set', 'viewport', 1600, 1200)
    browser('open', hud_origin)
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    rows = ev('''(()=>{const c=document.querySelector(".dota-hud"),d=c.getContext("2d").getImageData(0,0,1600,1200).data;let start=-1;const spans=[];for(let y=900;y<1200;y++){const i=(y*1600+1270)*4,b=d[i]===0&&d[i+1]===0&&d[i+2]===0;if(b&&start<0)start=y;if((!b||y===1199)&&start>=0){if(y-start>30)spans.push([start,y]);start=-1;}}return spans;})()''')
    columns = ev('window.hudFixture.holes()[0].spans')
    assert len(rows) == 3 and len(columns) == 4
    report['nativeOpenings'] = {'columns': columns, 'rows': rows}
    for width, height in [(1600, 1200), (1280, 720), (844, 390), (390, 844)]:
        browser('set', 'viewport', width, height)
        for mode in ['pick', 'hero', 'learn']:
            ev('window.hudFixture.show(' + json.dumps(mode) + ')')
            layout = ev('window.hudFixture.inspect()')
            layout['mode'] = mode
            frame_left, frame_top, frame_width, frame_height = layout['frame']
            assert round(frame_width * 256) * 3 == round(frame_height * 256) * 4
            assert round(frame_width * 256) == width * 256 or round(frame_height * 256) == height * 256
            for command in layout['commands']:
                row, column = map(int, command['area'].split('/'))
                left, top, button_width, button_height = command['rect']
                center_x = round((left - frame_left + button_width / 2) * 1600 * 1000 / frame_width)
                center_y = round((top - frame_top + button_height / 2) * 1200 * 1000 / frame_height)
                expected_x = (columns[column - 1][0] + columns[column - 1][1]) * 500
                expected_y = (rows[row - 1][0] + rows[row - 1][1]) * 500
                drift = [abs(center_x - expected_x), abs(center_y - expected_y)]
                command['centerDriftMilliTexels'] = drift
                if max(drift) > 1100:
                    report['issues'].append({'viewport': [width, height], 'mode': mode, 'command': command['id'], 'driftMilliTexels': drift})
                if mode == 'learn' and command['counts']:
                    report['issues'].append({'mode': mode, 'command': command['id'], 'unexpectedDigits': command['text']})
            report['layouts'].append(layout)
            browser('screenshot', out / (str(width) + 'x' + str(height) + '-' + mode + '.png'))
    browser('set', 'viewport', 1280, 720)
    report['missText'] = ev('window.hudFixture.miss(0)')
    assert report['missText'] and report['missText'][0]['color'] == 'rgb(255, 0, 0)'
    browser('screenshot', out / 'miss-text.png')
    import base64
    encoded = base64.b64encode((out / 'miss-text.png').read_bytes()).decode()
    report['missTextPixels'] = ev_stdin('''(async()=>{const image=new Image();image.src="data:image/png;base64,''' + encoded + '''";await image.decode();const c=document.createElement("canvas");c.width=image.width;c.height=image.height;const g=c.getContext("2d");g.drawImage(image,0,0);const b=document.querySelector(".dota-miss-text").getBoundingClientRect(),d=g.getImageData(Math.floor(b.x),Math.floor(b.y),Math.ceil(b.width),Math.ceil(b.height)).data;let red=0;for(let i=0;i<d.length;i+=4)if(d[i]>120&&d[i+1]<90&&d[i+2]<90)red++;return red;})()''')
    assert report['missTextPixels'] > 10
    faded = ev('window.hudFixture.miss(2000)')
    assert faded[0]['opacityThousandths'] == 500
    assert not ev('window.hudFixture.miss(3000)')
    game_host = subprocess.Popen(['node', 'games/dota/build/serve.mjs', '--port', '0'], cwd=root, env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    hosts.append(game_host)
    origin = game_host.stdout.readline().strip()
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '/?practice=hud-' + secrets.token_hex(4))
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 60000)
    assert not ev('document.querySelector("main").dataset.dotaError')
    click(ev('window.dota.inspect().taverns.find(t=>t.type==="n01B").screen'))
    browser('wait', '[data-command="pick-sven"]:not([disabled])', '--timeout', 36000)
    browser('click', '[data-command="pick-sven"]')
    browser('wait', '--fn', 'window.dota.inspect().match?.phase==="playing"')
    points = ev('''(()=>{const s=window.dota.inspect(),center=q=>{const r=document.querySelector(q).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]};return [{name:"hero",point:s.visibleObjects.find(o=>o.battleId===1).screen},{name:"ground",point:[900,300]},{name:"commands",point:center('[data-command="attack"]')},{name:"minimap",point:center(".dota-minimap")}]})()''')
    browser('press', 'a')
    browser('wait', '--fn', 'window.dota.inspect().targeting.intent==="attack"')
    for point in points:
        browser('mouse', 'move', *map(round, point['point']))
        state = ev(r'''(async()=>{await new Promise(requestAnimationFrame);const mode=window.dota.inspect().targeting,root=document.querySelector("main"),cursor=getComputedStyle(root).cursor,url=cursor.match(/url\(["']?([^"')]+)/)?.[1],image=new Image();image.src=url;await image.decode();const c=document.createElement("canvas");c.width=c.height=32;c.getContext("2d").drawImage(image,0,0);const data=c.getContext("2d").getImageData(0,0,32,32).data;let visible=0;for(let i=3;i<data.length;i+=4)if(data[i]>0)visible++;return {mode,cursor,visible};})()''')
        state['region'] = point['name']
        report['cursors'].append(state)
        if state['mode']['mode'] == 'invalid' or state['visible'] < 30:
            report['issues'].append({'region': point['name'], 'cursorMode': state['mode']['mode'], 'cursorPixels': state['visible']})
    browser('screenshot', out / 'attack-cursor.png')
    report['errors'] = ev('window.dota.inspect().errors')
    assert not report['errors'], report['errors']
    report['passed'] = not report['issues']
    assert report['passed'], report['issues']
finally:
    if not report['passed']:
        try:
            browser('screenshot', out / 'failure.png')
        except RuntimeError:
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    for host in hosts:
        if host.poll() is None:
            host.terminate()
            host.wait(timeout=10)
    shutil.rmtree(out / 'acceptance-profile', ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'layouts': len(report['layouts']), 'cursorRegions': len(report['cursors'])}))
