import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/hero-kits/browser'
sockets = root / '.local/dota/tmp'
for path in [out / 'profile', out / 'tmp', out / 'config', sockets]:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(sockets), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-hero-effects'


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


report = {'passed': False, 'scope': 'Real match cast/death commands in an isolated original-map Three.js rendering fixture', 'cases': []}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin)
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('click', '.dota-world')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().audioState==="running"')
    ev('window.heroEffectsTest.advance(4)')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.length>=2')
    report['aura'] = ev('window.heroEffectsTest.inspect()')
    keys = [item['key'] for item in report['aura']['effects']['attachments']]
    ev('window.heroEffectsTest.advance(20)')
    assert keys == [item['key'] for item in ev('window.heroEffectsTest.inspect().effects.attachments')]
    browser('screenshot', out / 'aura.png')
    ev('window.heroEffectsTest.cast()')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().soundEvents.some(event=>event.event==="MFRB")')
    report['launch'] = ev('window.heroEffectsTest.inspect()')
    assert report['launch']['effects']['flights'][0]['path'].endswith(r'lordofflamemissile.mdx')
    assert report['launch']['animation'].lower().startswith('attack')
    browser('screenshot', out / 'hellfire-flight.png')
    ev('window.heroEffectsTest.impact()')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(item=>item.phase==="fire"&&item.painted)')
    report['impact'] = ev('window.heroEffectsTest.inspect()')
    report['pixels'] = ev('window.heroEffectsTest.visualPixels()')
    assert report['pixels']['pixels'] > 50 and report['pixels']['maximum'] > 40, report['pixels']
    assert report['impact']['target']['stunUntil'] == report['impact']['frame'] + 40
    browser('screenshot', out / 'hellfire-impact.png')
    ev('window.heroEffectsTest.restore()')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(item=>item.phase==="fire"&&item.painted)')
    report['restored'] = ev('window.heroEffectsTest.inspect()')
    assert sorted(item['key'] for item in report['restored']['effects']['attachments']) == sorted(item['key'] for item in report['impact']['effects']['attachments'])
    ev('window.heroEffectsTest.advance(80)')
    assert not any(item['phase'] == 'fire' for item in ev('window.heroEffectsTest.inspect().effects.attachments'))
    ev('window.heroEffectsTest.death()')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(item=>item.phase==="reincarnate"&&item.painted)')
    report['death'] = ev('window.heroEffectsTest.inspect()')
    assert not any(item['phase'] == 'auraOwner' for item in report['death']['effects']['attachments'])
    browser('screenshot', out / 'reincarnation.png')
    ev('window.heroEffectsTest.advance(60)')
    report['revived'] = ev('window.heroEffectsTest.inspect()')
    assert report['revived']['hero']['hp'] == report['revived']['hero']['maxHp']
    assert not any(item['phase'] == 'reincarnate' for item in report['revived']['effects']['attachments'])
    browser('screenshot', out / 'revived.png')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().soundEvents.some(event=>event.event==="AORE")')
    report['sound'] = ev('({events:window.heroEffectsTest.inspect().soundEvents,played:window.heroEffectsTest.inspect().playedSounds})')
    assert any(event['event'] == 'MFRB' for event in report['launch']['soundEvents'])
    assert any(event['event'] == 'ANFI' for event in report['impact']['soundEvents'])
    assert report['sound']['played'] >= 1
    report['cases'] = ['stable-original-owner-and-ranged-aura', 'original-attack-cast-animation-and-projectile', 'visible-native-fire-and-stun', 'fire-checkpoint-reconstruction', 'exact-expiration', 'death-ground-effect-and-revival-cleanup']
    report['cases'].append('original-model-sound-events-and-actual-unlocked-browser-playback')
    assert not report['revived']['errors'], report['revived']['errors']
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.heroEffectsTest?.inspect()')
            report['console'] = browser('console')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError):
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    if host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
