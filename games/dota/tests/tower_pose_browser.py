import base64
import json
import os
from pathlib import Path
import shutil
import subprocess

root = Path(__file__).resolve().parents[3]
output = root / '.local/dota/validation/towers'
for path in [output / 'pose-profile', output / 'tmp', output / 'config', root / '.local/dota/tmp']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(output / 'tmp'), XDG_CONFIG_HOME=str(output / 'config'), AGENT_BROWSER_SOCKET_DIR=str(root / '.local/dota/tmp'), AGENT_BROWSER_NO_VERSION_CHECK='1')
session = 'dota-tower-pose'


def browser(*args):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(output / 'pose-profile'), *map(str, args)], cwd=root, env=env, text=True, capture_output=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def ev(source):
    return json.loads(browser('eval', source, '--json'))['data']['result']


host = subprocess.Popen(['node', 'games/dota/tests/tower_host.mjs'], cwd=root, env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
report = {'passed': False, 'scope': 'Original textured MDX rendered with independent skeletons and static GPU batches', 'models': []}
try:
    origin = host.stdout.readline().strip()
    browser('set', 'viewport', 1100, 760)
    browser('open', origin)
    browser('wait', '[data-ready="true"]', '--timeout', 60000)
    for index in range(5):
        modes = {}
        for alternate, static_mode, label in [(False, False, 'walking'), (True, False, 'rooted-reference'), (True, True, 'rooted-static')]:
            modes[label] = ev('window.towerPose.render(' + json.dumps(index) + ',' + json.dumps(alternate) + ',' + json.dumps(static_mode) + ')')
            browser('screenshot', output / (str(index) + '-' + label + '.png'))
        report['models'].append({'index': index, 'modes': modes, 'rootDelta': ev('window.towerPose.difference(' + json.dumps(modes['walking']['key']) + ',' + json.dumps(modes['rooted-reference']['key']) + ')'), 'gpuDelta': ev('window.towerPose.difference(' + json.dumps(modes['rooted-reference']['key']) + ',' + json.dumps(modes['rooted-static']['key']) + ')')})
        (output / (str(index) + '-pose-pair.png')).write_bytes(base64.b64decode(ev('towerPose.pair(' + str(index) + ')')))
        birth = ev('towerPose.render(' + str(index) + ',false,false,true)')
        browser('screenshot', output / (str(index) + '-birth-end.png'))
        report['models'][-1]['birthVsNormal'] = ev('towerPose.difference(' + json.dumps(birth['key']) + ',' + json.dumps(modes['walking']['key']) + ')')
        report['models'][-1]['birthVsAlternate'] = ev('towerPose.difference(' + json.dumps(birth['key']) + ',' + json.dumps(modes['rooted-reference']['key']) + ')')
    assert all(row['rootDelta']['pixels'] > 1000 for row in report['models'])
    assert all(row['gpuDelta']['pixels'] < 1000 for row in report['models']), report['models']
    report['passed'] = True
finally:
    (output / 'pose.json').write_text(json.dumps(report, indent=2) + '\n')
    subprocess.run(['agent-browser', '--session', session, 'close'], cwd=root, env=env, capture_output=True)
    host.terminate()
    host.wait(timeout=10)
    shutil.rmtree(output / 'pose-profile', ignore_errors=True)
print(json.dumps(report))
