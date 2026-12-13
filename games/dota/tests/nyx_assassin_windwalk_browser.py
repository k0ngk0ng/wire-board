import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import traceback

from registered_hero_browser import ASSETS, HeroBrowser

parser = argparse.ArgumentParser()
parser.add_argument('--sha256', required=True)
args = parser.parse_args()
page = HeroBrowser('nyx-assassin/alpha', 'nyxAssassin', 'U000', args.sha256)
page.mobile = False
for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
    (page.runtime / name).mkdir(parents=True, exist_ok=True)
page.env = dict(os.environ, HOME=str(page.runtime / 'home'), TMPDIR=str(page.runtime / 'tmp'), XDG_CACHE_HOME=str(page.runtime / 'cache'), XDG_CONFIG_HOME=str(page.runtime / 'config'), AGENT_BROWSER_HOME=str(page.runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(page.out))
try:
    raw = (ASSETS / 'combat.json').read_bytes()
    assert hashlib.sha256(raw).hexdigest() == page.digest
    data = json.loads(raw)
    page.report.update({'combatSha256': page.digest, 'heroCount': len(data['heroes'])})
    page.session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'windwalk'], cwd=page.runtime, env=page.env, text=True).strip()
    host = Path(__file__).resolve().with_name('registered_hero_effects_host.mjs')
    source = host.read_text().replace('registered_hero_effects_scene.mjs', 'nyx_assassin_windwalk_scene.mjs').replace('import.meta.url', json.dumps(host.as_uri()))
    with (page.out / 'host.log').open('w') as log:
        page.host = subprocess.Popen(['node', '--input-type=module', '-e', source], cwd=page.runtime, env=page.env, text=True, stdout=subprocess.PIPE, stderr=log)
        page.origin = page.host.stdout.readline().strip()
    assert page.origin.startswith('http://127.0.0.1:')
    page.browser('set', 'viewport', 1280, 960)
    page.browser('open', page.origin)
    page.browser('wait', '[data-dota-ready="true"]', '--timeout', 110000)
    for key, slot, fade in [('nyxAssassin', 3, 0), ('clinkz', 2, 12), ('weaver', 1, 5), ('bountyHunter', 2, 20), ('templarAssassin', 1, 0)]:
        row = page.row = {'device': key, 'hero': key, 'slot': slot, 'passed': False, 'screenshots': {}}
        page.report['cases'].append(row)
        skill = data['abilities'][data['heroes'][key]['abilities'][slot]]
        assert skill['nativeFields']['code'] == 'AOwk'
        page.tap(page.probe('reset', key)['tavern'])
        page.button('pick-' + key)
        page.probe('arrange')
        page.button('skills')
        page.button('learn-' + str(slot))
        page.button('back')
        row['base'] = page.evaluate('window.windWalk.sample()')
        assert row['base']['opacity'] == 255
        page.button('cast-' + str(slot))
        page.probe('awaitEvent', 'cast', slot)
        row['cast'] = page.evaluate('window.windWalk.sample()')
        if fade:
            page.probe('step', fade - 1)
            row['fading'] = page.evaluate('window.windWalk.sample()')
            assert row['fading']['opacity'] == 255
            page.probe('step', 1)
        row['hidden'] = page.evaluate('window.windWalk.sample()')
        page.shot('concealed')
        assert row['hidden']['invisible'] and row['hidden']['opacity'] == 127 and 127 in row['hidden']['alpha'], row
        check = row['variants'] = page.evaluate('window.windWalk.variants()')
        assert check['checksumPreserved']
        assert not check['hiddenEnemy']['visible'] and not check['hiddenEnemy']['exists']
        assert check['detectedEnemy']['visible'] and check['detectedEnemy']['opacity'] == 127
        assert check['allied']['opacity'] == 127
        assert check['explicit']['opacity'] == 75 and check['transparent']['opacity'] == 0
        assert all(check[k]['opacity'] == 255 for k in ['disabled', 'expired', 'other'])
        page.replay(slot)
        row['restored'] = page.evaluate('window.windWalk.sample()')
        assert row['restored']['opacity'] == 127, row
        page.command('attack', 'a')
        page.tap(page.probe('aim', 'unit'))
        page.probe('step', 30)
        row['after'] = page.evaluate('window.windWalk.sample()')
        assert row['after']['opacity'] == 255 and not row['after']['invisible'], row
        page.shot('revealed')
        trace = row['trace'] = page.probe('trace')
        assert not trace['errors'] and not trace['lateAssetRequests']
        assert [v['type'] for v in trace['operations']] == ['pick', 'learn', 'cast', 'attack']
        row['passed'] = True
        page.save()
        print(key, 'pass', flush=True)
    page.report['passed'] = True
except Exception:
    page.report['error'] = traceback.format_exc()
finally:
    page.stop()
    page.save()
print(json.dumps({key: page.report.get(key) for key in ['passed', 'combatSha256', 'error']}))
raise SystemExit(0 if page.report['passed'] else 1)
