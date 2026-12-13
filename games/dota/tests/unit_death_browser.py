import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import traceback

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/unit-death/browser'
for directory in [out, out / 'profile', out / 'tmp', out / 'config', out / 'sockets']:
    directory.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str((out / 'sockets').relative_to(root)), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.run(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'udeath'], cwd=root, env=env, capture_output=True, text=True, check=True).stdout.strip()
log = (out / 'host.log').open('w')
host = subprocess.Popen(['node', 'games/dota/tests/unit_death_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
report = {'passed': False, 'scope': 'Real original-map DotaMatch damage to registered hero and actual wave creep, original model death rendering and captured checkpoint lifecycle', 'cases': [], 'nativeRuntimeObserved': False, 'releaseReady': False}


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True, timeout=90)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


try:
    origin = host.stdout.readline().strip()
    browser('set', 'viewport', 1280, 960)
    browser('open', origin)
    browser('wait', '--fn', 'document.querySelector("main").dataset.unitRenderReady==="true"||document.querySelector("main").dataset.unitRenderError==="true"', '--timeout', 90000)
    assert not ev('document.querySelector("main").dataset.unitRenderError'), ev('document.querySelector(".dota-loading").textContent')
    for label, function in [('hero', 'killHero'), ('creep', 'killCreep')]:
        initial = ev('window.unitRenderTest.' + function + '()')
        ev('window.unitRenderTest.step(1)')
        first = ev('window.unitRenderTest.deathState(' + str(initial['id']) + ')')
        report[label] = {'initial': initial, 'first': first}
        assert first['rendered'], first
        assert all(item['sequence'].lower().startswith('death') for item in first['rendered']), first
        assert any(item['painted'] for item in first['rendered']), first
        assert all(item['path'] == initial['death']['model'] for item in first['rendered']), first
        death_sounds = [event for event in first['sounds'] if any(descriptor['key'] in event['token'] for descriptor in first['descriptors'])]
        assert death_sounds, first
        for event in death_sounds:
            samples = [row for row in first['soundNodes'] if all(row[key] == event[key] for key in ('token', 'atMs', 'sequence', 'event'))]
            assert len(samples) == 1 and samples[0]['node'] >= 0, samples
            actual = [math.floor(event['origin'][axis] * 256 + 0.5) for axis in ('x', 'y', 'z')]
            assert actual == samples[0]['fixedPosition'], (actual, samples[0])
        assert len(death_sounds) == len({(row['token'], row['event'], row['sequence'], row['atMs']) for row in death_sounds})
        proof = ev('window.unitRenderTest.corpsePixels(' + str(initial['id']) + ')')
        report[label]['firstPixels'] = proof
        assert proof['pixels'] > 10, proof
        browser('screenshot', out / (label + '-original-death-first-frame.png'))
        ev('window.unitRenderTest.step(5)')
        saved = ev('window.unitRenderTest.deathState(' + str(initial['id']) + ')')
        ev('window.unitRenderTest.checkpoint()')
        ev('window.unitRenderTest.step(3)')
        ev('window.unitRenderTest.restore()')
        restored = ev('window.unitRenderTest.deathState(' + str(initial['id']) + ')')
        report[label].update({'saved': saved, 'restored': restored})
        assert restored['descriptors'] == saved['descriptors'], restored
        assert len(restored['rendered']) == len(saved['rendered']), restored
        assert [item['sequence'] for item in restored['rendered']] == [item['sequence'] for item in saved['rendered']], restored
        assert [item['elapsedMs'] // 50 for item in restored['rendered']] == [item['elapsedMs'] // 50 for item in saved['rendered']], restored
        ev('window.unitRenderTest.restoreFresh()')
        joined = ev('window.unitRenderTest.deathState(' + str(initial['id']) + ')')
        report[label]['joined'] = joined
        assert joined['rendered'] and [item['elapsedMs'] // 50 for item in joined['rendered']] == [item['elapsedMs'] // 50 for item in saved['rendered']], joined
        assert not [event for event in joined['sounds'] if any(descriptor['key'] in event['token'] for descriptor in joined['descriptors'])], joined
        pure = ev('window.unitRenderTest.renderPure()')
        assert pure['before'] == pure['after'], pure
        report['cases'].append(label + '-real-damage-original-death-painted-frame-and-checkpoint-age-without-simulation-mutation')
        death_phase = first['descriptors'][0]['phases'][0]
        if label == 'creep':
            remove_frame = initial['death']['at'] + (initial['death']['definition']['deathMs'] + 49) // 50
            current = ev('window.unitRenderTest.deathState(' + str(initial['id']) + ')')
            ev('window.unitRenderTest.step(' + str(max(0, remove_frame - current['frame'])) + ')')
            removed = ev('window.unitRenderTest.deathState(' + str(initial['id']) + ')')
            report[label]['entityRemoved'] = removed
            assert not removed['entityPresent'] and removed['rendered'], removed
            proof = ev('window.unitRenderTest.corpsePixels(' + str(initial['id']) + ')')
            report[label]['removedPixels'] = proof
            assert proof['pixels'] > 10, proof
        current = ev('window.unitRenderTest.deathState(' + str(initial['id']) + ')')
        ev('window.unitRenderTest.step(' + str(max(0, death_phase['until'] - 1 - current['frame'])) + ')')
        before_edge = ev('window.unitRenderTest.deathState(' + str(initial['id']) + ')')
        ev('window.unitRenderTest.step(1)')
        at_edge = ev('window.unitRenderTest.deathState(' + str(initial['id']) + ')')
        report[label].update({'beforePhaseBoundary': before_edge, 'atPhaseBoundary': at_edge})
        assert all(item['sequence'].lower().startswith('death') for item in before_edge['rendered']), before_edge
        assert at_edge['rendered'] and all(item['phase'] != 'death' for item in at_edge['rendered']), at_edge
        assert at_edge['rendered'][0]['sequence'] == at_edge['descriptors'][0]['sequence'], at_edge
        browser('screenshot', out / (label + '-source-next-phase.png'))
        report['cases'].append(label + '-source-death-last-frame-and-misc-preview-next-phase-boundary')
    assert not ev('window.unitRenderTest.inspect().errors')
    browser('open', origin + '/?hero=sven')
    browser('wait', '--fn', 'document.querySelector("main").dataset.unitRenderReady==="true"||document.querySelector("main").dataset.unitRenderError==="true"', '--timeout', 90000)
    assert not ev('document.querySelector("main").dataset.unitRenderError'), ev('document.querySelector(".dota-loading").textContent')
    strength = ev('window.unitRenderTest.godStrength()')
    assert strength['model'] == 'units\\demon\\felgaurd\\felgaurd.mdx', strength
    sven = ev('window.unitRenderTest.killOwnHero()')
    ev('window.unitRenderTest.step(1)')
    current = ev('window.unitRenderTest.deathState(' + str(sven['id']) + ')')
    report['sven'] = {'strength': strength, 'initial': sven, 'first': current}
    assert current['rendered'] and all(item['path'] == strength['model'] and item['sequence'] == 'Death' for item in current['rendered']), current
    assert current['descriptors'][0]['sequenceIndex'] == 3 and current['descriptors'][0]['sequenceDurationMs'] == 2200, current
    proof = ev('window.unitRenderTest.corpsePixels(' + str(sven['id']) + ')')
    report['sven']['pixels'] = proof
    assert proof['pixels'] > 10, proof
    ev('window.unitRenderTest.step(5)')
    ev('window.unitRenderTest.checkpoint()')
    ev('window.unitRenderTest.restoreFresh()')
    joined = ev('window.unitRenderTest.deathState(' + str(sven['id']) + ')')
    report['sven']['joined'] = joined
    assert joined['rendered'] and all(item['path'] == strength['model'] for item in joined['rendered']), joined
    assert not [event for event in joined['sounds'] if any(descriptor['key'] in event['token'] for descriptor in joined['descriptors'])], joined
    browser('screenshot', out / 'original-red-god-strength-sven-death-restored.png')
    report['cases'].append('real-god-strength-cast-captures-red-felgaurd-original-death-index-duration-pixels-and-restored-form')
    report['passed'] = True
except BaseException as error:
    report.update({'error': str(error), 'traceback': traceback.format_exc()})
    try:
        browser('screenshot', out / 'failure.png')
    except BaseException:
        pass
    raise
finally:
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    if host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    log.close()
    for name in ['profile', 'tmp', 'config', 'sockets']:
        shutil.rmtree(out / name, ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
