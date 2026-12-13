import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/allied-targeting/bounty-compat'
for path in [out, out / 'profile', out / 'tmp', out / 'config', out / 'cache', out / 'socket']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), XDG_CACHE_HOME=str(out / 'cache'), AGENT_BROWSER_SOCKET_DIR='socket', AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dota-bcompat'], cwd=out, env=env, check=True, capture_output=True, text=True).stdout.strip()


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=out, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
manifest = json.loads((root / '.local/dota/assets/manifest.json').read_bytes())
report = {'passed': False, 'scope': 'Actual Bounty Hunter original-map casts, target-team visual audience, native-source floating text and explicit original audio', 'nativeRuntimeObserved': False}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=bountyHunter')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed'), ev('document.body.dataset.failed')
    browser('snapshot', '-i')
    browser('click', 'main canvas')
    report['audioPrepared'] = ev('window.heroEffectsTest.inspect().platformAudio')
    assert report['audioPrepared']['prepared'] > 0, report['audioPrepared']
    ev('window.heroEffectsTest.castSkill(3)')
    ev('window.heroEffectsTest.pauseCombat()')
    model = data['abilities']['A0B4']['effect']['model']
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.attachments.some(a=>a.path===' + json.dumps(model) + '&&a.painted)')
    report['track'] = ev('window.heroEffectsTest.inspect()')
    assert any(value['path'] == model for value in report['track']['effects']['attachments'])
    report['targetTeamEffects'] = ev('window.heroEffectsTest.viewEffects(1)')
    assert not any(value['path'] == model for value in report['targetTeamEffects']['attachments'])
    browser('screenshot', out / 'track-original-model.png')
    gold_before = ev('window.heroEffectsTest.inspect().hero.gold')
    report['goldEvents'] = ev('window.heroEffectsTest.killEnemy()')
    report['gold'] = ev('window.heroEffectsTest.inspect()')
    report['trackGoldEvents'] = [event for event in report['goldEvents'] if event.get('skill') == 3]
    report['nativeGoldEvents'] = [event for event in report['goldEvents'] if event.get('effect', {}).get('model') == data['combatFeedback']['bounty']['effect']['model'] and event.get('gold', 0) > 0 and event.get('reason') == 'heroKill']
    hero, target = report['gold']['hero'], report['gold']['target']
    assert target['level'] == 16
    assert len(report['goldEvents']) == 4 and len(report['trackGoldEvents']) == len(report['nativeGoldEvents']) == 1
    nearby, main, first = [row for row in report['goldEvents'] if row.get('skill') != 3]
    assert [event['reason'] for event in (nearby, main, first)] == ['nearby', 'heroKill', 'firstBlood']
    assert nearby['gold'] == 40 + 7 * 16 and nearby['text'] == '+152'
    assert nearby['target'] == nearby['textTarget'] == nearby['recipient'] == hero['id']
    assert nearby['origin'] == 'recipient-captured' and nearby['effect']['attachment'] == 'overhead'
    assert nearby['effect']['model'] == data['combatFeedback']['bounty']['effect']['model']
    assert nearby['audienceActor'] == hero['actor'] and nearby['observers'] is False
    assert first['gold'] == 150 and first['recipient'] == hero['id']
    track_gold, native_gold = report['trackGoldEvents'][0], report['nativeGoldEvents'][0]
    assert track_gold['amount'] == 200 and track_gold['text'] == '+200'
    assert native_gold == main and native_gold['gold'] == 200 + 9 * 16
    assert native_gold['recipient'] == hero['id'] and native_gold['target'] == target['id']
    assert native_gold['text'] == '+' + str(native_gold['gold']) and native_gold['effect']['sequence'] == 'stand'
    assert hero['gold'] - gold_before == track_gold['amount'] + nearby['gold'] + native_gold['gold'] + first['gold']
    assert hero['skillState']['buyback']['reliableGold'] == 646
    assert hero['xp'] - report['track']['hero']['xp'] == 1400 + 20 * 16
    assert any(text['text'] == nearby['text'] and text['color'] == 'rgb(255, 220, 0)' for text in report['gold']['texts'])
    assert any(text['text'] == '+150' and text['color'] == 'rgb(255, 220, 0)' for text in report['gold']['texts'])
    assert any(text['text'] == '+200' and text['color'] == 'rgb(255, 220, 0)' for text in report['gold']['texts'])
    assert any(text['text'] == native_gold['text'] and text['color'] == 'rgb(255, 220, 0)' for text in report['gold']['texts'])
    report['foreignGold'] = ev('window.heroEffectsTest.foreignGold()')
    assert report['foreignGold']['before'] == report['foreignGold']['after']
    assert report['foreignGold']['burstsBefore'] == report['foreignGold']['burstsAfter']
    browser('screenshot', out / 'track-original-gold.png')
    ev('window.heroEffectsTest.reset()')
    ev('window.heroEffectsTest.castSkill(2)')
    wind_key = manifest['assets'][data['sounds']['bountyHunterWindWalk'][0]]['sha256']
    wind_media = 'window.heroEffectsTest.inspect().platformAudio.media.find(media=>!media.paused&&!media.muted&&media.readyState>=2&&media.currentTimeMs>0&&media.voices.some(voice=>voice.key.includes(' + json.dumps(wind_key) + ')&&voice.started&&voice.gainMillionths>0))'
    browser('wait', '--fn', 'Boolean(' + wind_media + ')', '--timeout', 5000)
    report['windAudioBefore'] = ev(wind_media)
    browser('wait', '--fn', '(()=>{const media=' + wind_media + ';return media&&media.currentTimeMs>=' + str(report['windAudioBefore']['currentTimeMs'] + 100) + '})()', '--timeout', 3000)
    report['windAudioAfter'] = ev(wind_media)
    assert report['windAudioAfter']['currentTimeMs'] - report['windAudioBefore']['currentTimeMs'] >= 100
    ev('window.heroEffectsTest.pauseCombat()')
    ev('window.heroEffectsTest.advance(25)')
    report['wind'] = ev('window.heroEffectsTest.inspect()')
    assert report['wind']['hero']['skillState']['invisibility'][0]['enabled']
    assert any(sound['key'] == 'bountyHunterWindWalk' for sound in report['wind']['explicitSounds'])
    report['backstabEvents'] = ev('window.heroEffectsTest.attackFromWind()')
    report['backstab'] = ev('window.heroEffectsTest.inspect()')
    assert any(event['kind'] == 'windWalkBackstab' for event in report['backstabEvents'])
    assert any(text['text'] == '30' and text['color'] == 'rgb(216, 0, 0)' for text in report['backstab']['texts'])
    browser('screenshot', out / 'windwalk-original-number.png')
    assert not report['backstab']['errors'], report['backstab']['errors']
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.heroEffectsTest?.inspect()')
            report['console'] = browser('console')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError):
            pass
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=out, env=env, capture_output=True)
    if host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    for name in ['profile', 'tmp', 'config', 'cache', 'socket']:
        shutil.rmtree(out / name, ignore_errors=True)
    report['cleanup'] = {'scope': 'Only this private Bounty Hunter compatibility browser profile, tmp, config, cache and socket directories', 'directoriesRemoved': ['profile', 'tmp', 'config', 'cache', 'socket']}
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed']}))
