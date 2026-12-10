import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
output = root / '.local/dota/validation/towers'
for path in [output / 'battle-profile', output / 'tmp', output / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(output / 'tmp'), XDG_CONFIG_HOME=str(output / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-tower-battle'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(output / 'battle-profile'), *map(str, args)], cwd=root, env=env, text=True, capture_output=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


host = subprocess.Popen(['node', 'games/dota/tests/tower_host.mjs', '--battle'], cwd=root, env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
report = {'passed': False, 'scope': 'Original-map tower with real match windup/projectile/impact and final framebuffer comparisons'}
try:
    browser('set', 'viewport', 1280, 720)
    browser('open', host.stdout.readline().strip())
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    report['idle'] = ev('towerTest.inspect()')
    browser('screenshot', output / 'tower-idle-before.png')
    assert report['idle']['tower']['independent'], report['idle']['tower']
    assert ev('towerTest.hit()') == report['idle']['tower']['id']
    ev('towerTest.play()')
    browser('wait', '--fn', 'towerTest.inspect().tower.sequence?.toLowerCase().includes("attack")&&towerTest.inspect().tower.elapsed>=200')
    report['windup'] = ev('towerTest.inspect()')
    report['attackPixels'] = ev('towerTest.attackPixels()')
    assert report['attackPixels']['changed'] > 100
    browser('screenshot', output / 'tower-throw.png')
    browser('wait', '--fn', 'towerTest.inspect().effects.flights.some(shot=>shot.source===towerTest.inspect().tower.id&&shot.fraction>.2)')
    report['pixels'] = ev('towerTest.projectilePixels()')
    assert report['pixels']['changed'] >= 10, report['pixels']
    browser('screenshot', output / 'tower-stone-flight.png')
    ev('towerTest.play()')
    browser('wait', '--fn', 'towerTest.inspect().effects.flights.some(shot=>shot.source===towerTest.inspect().tower.id&&shot.fraction>.6)')
    report['latePixels'] = ev('towerTest.projectilePixels()')
    assert report['latePixels']['changed'] >= 10
    assert sum(round(b * 256) != round(a * 256) for a, b in zip(report['pixels']['position'], report['latePixels']['position'])) >= 2
    browser('screenshot', output / 'tower-stone-flight-late.png')
    ev('towerTest.play()')
    browser('wait', '--fn', 'towerTest.inspect().effects.bursts.some(shot=>shot.source===towerTest.inspect().tower.id)')
    report['impact'] = ev('towerTest.inspect()')
    report['impactPixels'] = ev('towerTest.impactPixels()')
    assert report['impactPixels']['changed'] >= 10
    browser('screenshot', output / 'tower-impact.png')
    assert report['impact']['target']['hp'] < report['idle']['target']['hp']
    ev('towerTest.pause()')
    report['dead'] = ev('towerTest.dead()')
    assert not report['dead']['visible']
    assert not report['dead']['selected']
    assert report['dead']['shadowPixels'] > 0
    report['restored'] = ev('towerTest.restore()')
    assert report['restored']['visible']
    report['newRound'] = ev('towerTest.newRound()')
    assert 'attack' not in report['newRound']['sequence'].lower()
    assert not report['newRound']['oneShot']
    assert not report['impact']['errors'], report['impact']['errors']
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.towerTest?.inspect()')
            report['console'] = browser('console')
            browser('screenshot', output / 'battle-failure.png')
        except RuntimeError:
            pass
    (output / 'battle.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    host.terminate()
    host.wait(timeout=10)
    shutil.rmtree(output / 'battle-profile', ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'pixels': report.get('pixels')}))
