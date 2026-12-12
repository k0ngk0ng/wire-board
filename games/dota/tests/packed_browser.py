import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/packed-browser'
OUT.mkdir(parents=True, exist_ok=True)
for name in ['tmp', 'profile', 'config', 'sockets']:
    (OUT / name).mkdir(parents=True, exist_ok=True)
socket_dir = ROOT / '.local/dota/tmp'
socket_dir.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(OUT / 'tmp'), XDG_CONFIG_HOME=str(OUT / 'config'), AGENT_BROWSER_SOCKET_DIR=str(socket_dir), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dota-packed'], cwd=ROOT, env=env, text=True).strip()


def browser(*args, source=None):
    result = subprocess.run(['agent-browser', '--session', session, '--profile', str(OUT / 'profile'), *args], cwd=ROOT, env=env, input=source, text=True, capture_output=True)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout


def evaluate(source):
    result = json.loads(browser('eval', '--stdin', '--json', source=source))
    if not result.get('success', True):
        raise ValueError(result)
    data = result.get('data', result)
    return data.get('result', data)


def inspect():
    browser('wait', '[data-dota-ready="true"], [data-dota-error="true"]', '--timeout', '60000')
    error = evaluate('document.querySelector("main").dataset.dotaError')
    assert error is None, evaluate('document.querySelector(".dota-loading").textContent')
    return evaluate('window.dota.inspect()')


host = None
report = {'passed': False}
try:
    packed = OUT / 'cold-production'
    if packed.exists():
        shutil.rmtree(packed)
    subprocess.run(['python3', '-B', 'games/dota/build/pack.py', '--output', str(packed)], cwd=ROOT, env=env, check=True, capture_output=True)
    env['DOTA_PACK_DIRECTORY'] = str(packed)
    history = OUT / 'history-production'
    if history.exists():
        shutil.rmtree(history)
    subprocess.run(['python3', '-B', 'games/dota/build/pack.py', '--output', str(history), '--previous', str(ROOT / '.local/dota/production/manifest.json')], cwd=ROOT, env=env, check=True, capture_output=True)
    env['DOTA_PACK_HISTORY'] = str(history)
    host = subprocess.Popen(['node', 'games/dota/tests/packed_browser_host.mjs'], cwd=ROOT, env=env, text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    ready = host.stdout.readline().strip()
    if not ready:
        raise RuntimeError(host.stderr.read())
    config = json.loads(ready)

    def control(message):
        host.stdin.write(json.dumps(message) + '\n')
        host.stdin.flush()
        result = json.loads(host.stdout.readline())
        if result.get('error'):
            raise RuntimeError(result['error'])
        return result

    browser('set', 'viewport', '1280', '720')
    browser('open', config['app'])
    browser('wait', '--fn', 'document.querySelector(".dota-pregame img")?.naturalWidth===1024')
    preview = control({'type': 'logs'})
    assert not any(row['path'].endswith('.pack.gz') for row in preview['cdn'])
    assert [row['contentType'] for row in preview['cdn'] if row['path'].endswith('.jpg')] == ['image/jpeg']
    browser('click', '[data-start=solo]')
    browser('click', '[data-faction="0"]')
    cold = inspect()
    logs = control({'type': 'logs'})
    packs = [row for row in logs['cdn'] if row['path'].endswith('.pack.gz')]
    assert len(packs) == config['packs']
    assert all(row['status'] == 200 and row['contentEncoding'] is None and row['origin'] == config['app'].rstrip('/') for row in packs)
    assert sum(row['bytes'] for row in packs) == cold['wireBytes']
    assert cold['packRequests'] == config['packs']
    assert all(row['path'] in ['/', '/manifest.json'] for row in logs['app'])
    assert sorted(path.name for path in (OUT / 'release/app').iterdir()) == ['index.html', 'manifest.json']
    assert sorted(path.name for path in (OUT / 'release/rules').iterdir()) == ['combat.json', 'pathing.bin']
    assert len(logs['cdn']) == config['packs'] + 3
    assert any(row['path'].endswith('.js') for row in logs['cdn']) and any(row['path'].endswith('.css') for row in logs['cdn'])
    tavern = next(row for row in cold['taverns'] if row['type'] == 'n01B')
    browser('mouse', 'move', str(tavern['screen'][0]), str(tavern['screen'][1]))
    browser('mouse', 'down', 'left')
    browser('mouse', 'up', 'left')
    browser('wait', '[data-command="pick-sven"]:enabled', '--timeout', 22000)
    browser('click', '[data-command="pick-sven"]')
    browser('wait', '[data-selected="sven"]')
    before = evaluate('window.dota.inspect().hero')
    browser('mouse', 'move', '900', '250')
    browser('mouse', 'down', 'right')
    browser('mouse', 'up', 'right')
    browser('wait', '--fn', 'Math.round(Math.hypot(window.dota.inspect().hero.x-(' + str(before['x']) + '),window.dota.inspect().hero.y-(' + str(before['y']) + ')))>60')
    browser('press', 's')
    browser('wait', '--fn', 'window.dota.inspect().network.pending===0')
    browser('screenshot', str(OUT / 'cold-playing.png'))
    playing = evaluate('window.dota.inspect()')
    assert not playing['errors'] and not playing['unresolved']
    assert playing['packRequests'] == cold['packRequests']
    assert playing['network']['maxPayloadBytes'] <= 20 and playing['network']['checkpoints'] == 1
    count = len(logs['cdn'])
    browser('reload')
    hot = inspect()
    after = control({'type': 'logs'})
    assert not [row for row in after['cdn'][count:] if row['path'].endswith('.pack.gz')]
    assert hot['packRequests'] == 0 and hot['wireBytes'] == 0
    assert hot['reusedBytes'] == hot['loadedBytes']
    browser('screenshot', str(OUT / 'warm-playing.png'))
    browser('open', config['app'])
    browser('wait', '.dota-pregame')
    evaluate('import(' + json.dumps(config['probe']) + ').then(()=>true)')
    manifest = control({'type': 'manifest'})['manifest']
    entry = next(record for record in manifest['assets'].values() if record['bytes'] > 1000)
    target_pack = manifest['delivery']['members'][entry['file']][0]

    def run_probe(candidate):
        return evaluate('window.packProbe.run(' + json.dumps(candidate) + ')')

    evaluate('window.packProbe.legacy(' + json.dumps(entry) + ')')
    migrated = run_probe(manifest)
    assert migrated['passed'] and migrated['packRequests'] == 0, migrated
    evaluate('window.packProbe.removeLegacy(' + json.dumps(entry) + ')')
    migration_repeated = run_probe(manifest)
    assert migration_repeated['passed'] and migration_repeated['packRequests'] == 0, migration_repeated
    cancelled = evaluate('window.packProbe.cancel(' + json.dumps(manifest) + ')')
    assert not cancelled['passed'] and cancelled['packRequests'] == 0 and cancelled['members'] == 0
    evaluate('window.packProbe.remove(' + json.dumps(entry) + ')')
    missing = run_probe(manifest)
    report.update(migration=migrated, migrationRepeat=migration_repeated, cancelled=cancelled, missing=missing)
    assert missing['passed'] and missing['packRequests'] == 1, missing
    increment = control({'type': 'increment'})['manifest']
    added = run_probe(increment)
    assert added['passed'] and added['packRequests'] == 1, added
    repeated = run_probe(increment)
    assert repeated['passed'] and repeated['packRequests'] == 0, repeated
    failures = []
    for kind in ['corrupt', 'truncated', 'oversized', 'http', 'bad-gzip', 'bomb', 'member']:
        evaluate('window.packProbe.remove(' + json.dumps(entry) + ')')
        faulty = control({'type': 'fault', 'kind': kind, 'pack': target_pack})['manifest']
        result = run_probe(faulty)
        assert not result['passed'] and result['packRequests'] == 1, (kind, result)
        failures.append({'case': kind, **result})
        restored = run_probe(manifest)
        assert restored['passed'] and restored['packRequests'] == 1, (kind, restored)
    for kind in ['range', 'overlap', 'baseURL']:
        faulty = control({'type': 'manifest-fault', 'kind': kind})['manifest']
        result = run_probe(faulty)
        assert not result['passed'] and result['packRequests'] == 0, (kind, result)
        failures.append({'case': kind, **result})
    evaluate('window.packProbe.corrupt(' + json.dumps(entry) + ')')
    corrupt = run_probe(manifest)
    assert not corrupt['passed'] and corrupt['packRequests'] == 0
    evaluate('window.packProbe.restore()')
    failures.append({'case': 'cache-body', **corrupt})
    versions = control({'type': 'versions'})
    evaluate('window.packProbe.clear()')
    historical_cold = run_probe(versions['old'])
    historical_update = run_probe(versions['history'])
    historical_repeat = run_probe(manifest)
    assert historical_cold['passed'] and historical_cold['packRequests'] == versions['oldPacks'], historical_cold
    assert historical_update['passed'] and historical_update['packRequests'] == versions['newPacks'], historical_update
    assert historical_repeat['passed'] and historical_repeat['packRequests'] == 0, historical_repeat
    final_logs = control({'type': 'logs'})
    assert all(row['path'] in ['/', '/manifest.json'] for row in final_logs['app'])
    report.update(passed=True, config=config, cold=cold, playing=playing, hot=hot, migration=migrated, migrationRepeat=migration_repeated, cancelled=cancelled, missing=missing, incremental=added, incrementalRepeat=repeated, historicalCold=historical_cold, historicalUpdate=historical_update, historicalRepeat=historical_repeat, failures=failures, requests=final_logs)
except Exception as error:
    report.update(error=str(error), traceback=traceback.format_exc())
finally:
    (OUT / 'result.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=ROOT, env=env, capture_output=True)
    if host:
        host.terminate()
        try:
            host.wait(timeout=10)
        except subprocess.TimeoutExpired:
            host.kill()
    shutil.rmtree(OUT / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed'], 'error': report.get('error'), 'result': str(OUT / 'result.json')}))
raise SystemExit(0 if report['passed'] else 1)
