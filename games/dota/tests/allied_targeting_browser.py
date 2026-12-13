import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/allied-targeting/browser'
for folder in [out, out / 'profile', out / 'tmp', out / 'config', out / 'socket']:
    folder.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), XDG_CACHE_HOME=str(out / 'cache'), AGENT_BROWSER_SOCKET_DIR='socket', AGENT_BROWSER_NO_VERSION_CHECK='1')
(out / 'cache').mkdir(parents=True, exist_ok=True)
session = None
host = None
opened = False
report = {'passed': False, 'scope': 'Actual Match gold/army-deny events and original GoldCredit GPU pixels, native floating text and captured recipient audience', 'clockProfile': 'Explicit50ms fixture rule frames and browser MDX animation; WarcraftIII runtime not observed', 'nativeRuntimeObserved': False, 'productionReady': False, 'cases': [], 'viewports': []}


def browser(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=out, env=env, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


def view():
    return ev('window.heroEffectsTest.inspect()')


def visible_text():
    return ev('Array.from(document.querySelectorAll(".dota-miss-text")).filter(e=>!e.hidden).map(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {text:e.textContent,color:s.color,opacityThousandths:Math.round(Number(s.opacity)*1000),fontPixelsThousandths:Math.round(Number.parseFloat(s.fontSize)*1000),box:[Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)],inside:r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight}})')


try:
    report['stage'] = 'loading'
    candidate = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else root / '.local/dota/assets/combat.json'
    combat_bytes = candidate.read_bytes()
    data = json.loads(combat_bytes)
    assert 'combatFeedback' in data, 'Complete original candidate must contain source-derived combatFeedback before browser verification'
    manifest = json.loads((root / '.local/dota/assets/manifest.json').read_bytes())
    model = data['combatFeedback']['bounty']['effect']['model']
    assert model in manifest['assets'], 'Original GoldCredit model must be extracted before rendering'
    report['combatSha256'] = hashlib.sha256(combat_bytes).hexdigest()
    report['originalModel'] = {'model': model, 'sha256': manifest['assets'][model]['sha256']}
    session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dota-deny'], cwd=out, env=env, check=True, capture_output=True, text=True).stdout.strip()
    host = subprocess.Popen(['node', 'games/dota/tests/allied_targeting_host.mjs', str(candidate)], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=sven')
    opened = True
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 50000)
    assert ev('document.body.dataset.failed??null') is None
    assert not view()['errors']
    report['stage'] = 'gold-render'
    ev('performance.setResourceTimingBufferSize(100000);performance.clearResourceTimings()')
    loaded_requests = ev('performance.getEntriesByType("resource").length')
    ev('window.heroEffectsTest.reset()')
    before = view()
    events = ev('window.heroEffectsTest.killEnemy()')
    assert len(events) == 3, events
    nearby, event, report['firstBlood'] = events
    report['nearby'] = nearby
    assert before['target']['level'] == 16
    assert nearby['reason'] == 'nearby' and nearby['gold'] == 40 + 7 * 16 and nearby['text'] == '+152'
    assert nearby['recipient'] == nearby['target'] == nearby['textTarget'] == event['recipient'] == before['hero']['id']
    assert nearby['origin'] == 'recipient-captured' and nearby['effect']['attachment'] == 'overhead'
    assert nearby['effect']['model'] == model and nearby['effect']['sequence'] == 'stand'
    assert nearby['audienceActor'] == 0 and nearby['observers'] is False
    assert event['reason'] == 'heroKill' and report['firstBlood']['reason'] == 'firstBlood'
    assert report['firstBlood']['gold'] == 150 and report['firstBlood']['recipient'] == event['recipient']
    assert event['gold'] == 200 + 9 * 16 and event['text'] == '+' + str(event['gold'])
    assert event['target'] == before['target']['id'] and event['origin'] == 'victim-captured'
    assert event['effect']['model'] == model and event['effect']['sequence'] == 'stand'
    assert event['effect']['modelDurationMs'] == 1334 and event['audienceActor'] == 0
    report['goldEvent'] = event
    gold_checkpoint = ev('window.heroEffectsTest.save()')
    browser('wait', '--fn', '(()=>{const effects=window.heroEffectsTest.inspect().effects;return Object.values(effects).some(list=>Array.isArray(list)&&list.some(e=>e.path===' + json.dumps(model) + '&&e.painted))})()', '--timeout', 20000)
    pixels = ev('window.heroEffectsTest.visualPixels(' + json.dumps(model) + ')')
    assert pixels['pixels'] > 0, pixels
    settled = view()
    assert settled['hero']['gold'] - before['hero']['gold'] == 152 + 344 + 150
    assert settled['hero']['skillState']['buyback']['reliableGold'] == 646
    assert settled['hero']['xp'] - before['hero']['xp'] == 1400 + 20 * 16
    visual = next(item for item in settled['effects']['bursts'] if item['path'] == model)
    assert visual['sequence'].lower() == 'stand', visual
    assert visual['world'][:2] == [event['x'], event['y']], visual
    overhead = [item for item in settled['effects']['skillEffects'] if item['path'] == model and item['target'] == nearby['recipient']]
    assert len(overhead) == 2 and all(item['sequence'].lower() == 'stand' for item in overhead), overhead
    amounts = [row['text'] for row in events]
    labels = visible_text()
    assert all(any(item['text'] == amount and item['color'] == 'rgb(255, 220, 0)' and item['inside'] for item in labels) for amount in amounts), labels
    browser('screenshot', str(out / 'gold-desktop.png'))
    report['gold'] = {'event': event, 'pixels': pixels, 'visual': visual, 'overhead': overhead, 'visibleText': labels}
    report['cases'].append('actual-settled-gold-event-original-nonlooping-goldcredit-gpu-pixels-and-original-yellow-text')
    report['stage'] = 'gold-expiry-and-checkpoint'
    for frames, opacity in [(40, 1000), (1, 950)]:
        ev('window.heroEffectsTest.advance(' + str(frames) + ')')
        labels = visible_text()
        assert all(any(item['text'] == amount and item['opacityThousandths'] == opacity for item in labels) for amount in amounts), labels
    ev('window.heroEffectsTest.advance(18)')
    assert set(amounts).issubset({item['text'] for item in visible_text()})
    ev('window.heroEffectsTest.advance(1)')
    assert not any(item['text'] in amounts for item in visible_text())
    hidden = ev('window.heroEffectsTest.audienceText(' + json.dumps(event['floatingText']) + ',' + json.dumps({'audienceActor': event['audienceActor'], 'observers': event['observers']}) + ',{actor:1,team:0,observer:false})')
    assert not hidden
    browser('wait', '--fn', '!window.heroEffectsTest.inspect().effects.bursts.some(item=>item.path===' + json.dumps(model) + ')', '--timeout', 5000)
    ev('window.heroEffectsTest.restore()')
    assert view()['checksum'] == gold_checkpoint
    assert not visible_text()
    assert not any(item['path'] == model for item in view()['effects']['bursts'])
    foreign_actor = ev('window.heroEffectsTest.foreignGold({actor:1,team:0,observer:false},' + json.dumps([event]) + ')')
    report['foreignActor'] = foreign_actor
    assert len(foreign_actor['captured']) == 1 and foreign_actor['captured'][0]['n'] == event['n'] and foreign_actor['captured'][0]['target'] == event['target'], foreign_actor
    assert foreign_actor['before'] == foreign_actor['after'] == 0, foreign_actor
    assert foreign_actor['burstsBefore'] == foreign_actor['burstsAfter'] == 0, foreign_actor
    observer = ev('window.heroEffectsTest.foreignGold({actor:0,team:0,observer:true},' + json.dumps([event]) + ')')
    report['observer'] = observer
    assert len(observer['captured']) == 1 and observer['captured'][0]['n'] == event['n'] and observer['captured'][0]['target'] == event['target'], observer
    assert observer['before'] == observer['after'] == 0, observer
    assert observer['burstsBefore'] == observer['burstsAfter'] == 0, observer
    report['cases'].append('gold-exact2000ms-fade-plus50ms-and3000ms-expiry-actor-audience-isolation-and-checkpoint-does-not-replay-old-feedback')
    report['stage'] = 'missing-victim'
    ev('window.heroEffectsTest.reset()')
    extra = ev('window.heroEffectsTest.setupLich()')
    ev('window.heroEffectsTest.setEnemyTeam(0)')
    ev('window.heroEffectsTest.killSummon(' + str(extra) + ')')
    captured = ev('window.heroEffectsTest.inspectEvents().filter(event=>event.kind==="bountyGold"&&event.target===' + str(extra) + ').at(-1)')
    assert captured['gold'] > 0 and captured['audienceActor'] == 1, captured
    capture_context = ev('window.heroEffectsTest.foreignGold({actor:0,team:0,observer:true},[])')
    ev('window.heroEffectsTest.reset()')
    restored = ev('window.heroEffectsTest.foreignGold({actor:1,team:0,observer:false},' + json.dumps([captured]) + ')')
    report['missingVictim'] = {'event': captured, 'capturedRound': capture_context['round'], 'delivery': restored}
    assert restored['victimsPresent'] == [False], restored
    assert restored['round'] == capture_context['round'], restored
    assert restored['before'] == restored['burstsBefore'] == 0, restored
    assert restored['after'] == restored['burstsAfter'] == 1, restored
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().effects.bursts.some(item=>item.path===' + json.dumps(model) + '&&item.painted)', '--timeout', 5000)
    missing_visual = next(item for item in view()['effects']['bursts'] if item['path'] == model)
    assert missing_visual['world'][:2] == [captured['x'], captured['y']], missing_visual
    missing_pixels = ev('window.heroEffectsTest.visualPixels(' + json.dumps(model) + ')')
    assert missing_pixels['pixels'] > 0, missing_pixels
    assert any(item['text'] == captured['text'] and item['inside'] for item in visible_text())
    report['missingVictim'].update(visual=missing_visual, pixels=missing_pixels, visibleText=visible_text())
    browser('screenshot', str(out / 'gold-missing-victim.png'))
    report['cases'].append('captured-real-actor1-gold-event-replayed-only-through-renderer-after-baseline-reset-removes-victim-and-preserves-world-origin')
    report['stage'] = 'deny-render'
    ev('window.heroEffectsTest.reset()')
    extra = ev('window.heroEffectsTest.setupLich()')
    before = ev('window.heroEffectsTest.inspectEvents().at(-1)?.n??0')
    ev('window.heroEffectsTest.killSummon(' + str(extra) + ')')
    denies = ev('window.heroEffectsTest.inspectEvents(' + str(before) + ').filter(e=>e.kind==="deny")')
    assert len(denies) == 1 and denies[0]['target'] == extra, denies
    labels = visible_text()
    assert any(item['text'] == '!' and item['color'] == 'rgb(255, 127, 127)' and item['inside'] and item['opacityThousandths'] == 847 for item in labels), labels
    browser('screenshot', str(out / 'deny-desktop.png'))
    report['deny'] = {'event': denies[0], 'visibleText': labels}
    ev('window.heroEffectsTest.advance(29)')
    assert any(item['text'] == '!' and item['opacityThousandths'] == 847 for item in visible_text())
    ev('window.heroEffectsTest.advance(1)')
    assert not any(item['text'] == '!' for item in visible_text())
    report['cases'].append('actual-friendly-army-death-exclamation-native-player-seven-bj-color-and1500ms-life-before3000ms-fade')
    for label, width, height in [('phone-portrait', 390, 844), ('phone-landscape', 844, 390), ('pad-portrait', 820, 1180), ('pad-landscape', 1180, 820)]:
        report['stage'] = label
        browser('set', 'viewport', width, height)
        ev('window.heroEffectsTest.reset()')
        extra = ev('window.heroEffectsTest.setupLich()')
        ev('window.heroEffectsTest.killSummon(' + str(extra) + ')')
        labels = visible_text()
        assert any(item['text'] == '!' and item['inside'] for item in labels), (label, labels)
        browser('screenshot', str(out / ('deny-' + label + '.png')))
        report['viewports'].append({'name': label, 'viewport': [width, height], 'visibleText': labels, 'errors': view()['errors']})
    assert all(not item['errors'] for item in report['viewports'])
    gameplay_requests = ev('performance.getEntriesByType("resource").map(item=>({name:item.name,initiatorType:item.initiatorType,transferSize:item.transferSize}))')
    report['gameplayRequests'] = gameplay_requests
    assert len(gameplay_requests) == loaded_requests
    report['gameplayResourceRequests'] = len(gameplay_requests)
    report['cases'].append('phone-pad-four-orientations-visible-original-deny-text-and-zero-gameplay-resource-requests')
    report['passed'] = True
    report['stage'] = 'complete'
except Exception as error:
    report['error'] = type(error).__name__ + ': ' + str(error)
    report['traceback'] = traceback.format_exc()
    if opened:
        try:
            browser('screenshot', str(out / 'failure.png'))
        except Exception:
            pass
finally:
    if opened:
        try:
            browser('close')
        except Exception:
            pass
    if host:
        host.terminate()
        host.communicate(timeout=10)
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    for name in ['profile', 'tmp', 'config', 'socket', 'cache']:
        shutil.rmtree(out / name)
print(json.dumps(report))
if not report['passed']:
    raise SystemExit(1)
