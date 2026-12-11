import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/support/browser'
for path in [out / 'profile', out / 'tmp', out / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-native-feedback-audience'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, args)], cwd=root, env=env, capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


definition = json.loads((root / '.local/dota/validation/dazzle/data.json').read_bytes())['abilities']['A10L']['countdown']
report = {'passed': False, 'scope': 'Actual original countdown text and registered sound presenters, ally/team/actor/observer visibility', 'nativeRuntimeObserved': False, 'cases': []}
host = subprocess.Popen(['node', 'games/dota/tests/hero_effects_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', 1280, 720)
    browser('open', origin + '?hero=sven')
    browser('wait', '[data-ready="true"],[data-failed]', '--timeout', 60000)
    assert not ev('document.body.dataset.failed')
    browser('click', 'main canvas')
    browser('wait', '--fn', 'window.heroEffectsTest.inspect().audioState==="running"')
    for audience, receiver, allowed in [({'audienceTeam': 0, 'observers': True}, {'actor': 0, 'team': 0, 'observer': False}, True), ({'audienceTeam': 0, 'observers': True}, {'actor': 1, 'team': 1, 'observer': False}, False), ({'audienceTeam': 0, 'observers': True}, {'actor': -1, 'team': 1, 'observer': True}, True), ({'audienceTeams': [0]}, {'actor': -1, 'team': 0, 'observer': True}, False), ({'audienceTeams': [0]}, {'actor': 2, 'team': 0, 'observer': False}, True), ({'audienceActor': 0}, {'actor': 2, 'team': 0, 'observer': False}, False), ({'audienceActor': 0}, {'actor': -1, 'team': 0, 'observer': True}, False), ({}, {'actor': 1, 'team': 1, 'observer': False}, True)]:
        text = ev('window.heroEffectsTest.audienceText(' + ','.join(json.dumps(value) for value in [definition, audience, receiver]) + ')')
        sound = ev('window.heroEffectsTest.audienceSound(' + ','.join(json.dumps(value) for value in [audience, receiver]) + ')')
        assert bool(text) == allowed, (audience, receiver, text)
        assert (sound['after'] > sound['before']) == allowed, (audience, receiver, sound)
        report['cases'].append({'audience': audience, 'receiver': receiver, 'allowed': allowed})
    browser('screenshot', out / 'original-allowed-countdown.png')
    report['errors'] = ev('window.heroEffectsTest.inspect().errors')
    assert not report['errors'], report['errors']
    report['passed'] = True
finally:
    if not report['passed']:
        try:
            report['last'] = ev('window.heroEffectsTest?.inspect()')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError):
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    if host.poll() is None:
        host.terminate()
        host.wait(timeout=10)
    shutil.rmtree(out / 'profile', ignore_errors=True)
print(json.dumps({'passed': report['passed']}))
