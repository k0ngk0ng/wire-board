import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import traceback

ROOT = Path(__file__).resolve().parents[3]
ASSETS = ROOT / '.local/dota/assets'
DEVICES = {'pc': (1280, 960), 'phone-landscape': (844, 390), 'phone-portrait': (390, 844), 'pad-landscape': (1024, 768), 'pad-portrait': (768, 1024)}


class HeroBrowser:
    def __init__(self, directory, key, ident, digest):
        self.out = ROOT / '.local/dota/validation' / directory / 'browser'
        self.runtime = self.out / 'runtime'
        self.key = key
        self.ident = ident
        self.session = None
        self.host = None
        self.digest = digest
        self.report = {'passed': False, 'hero': key, 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'cases': []}

    def browser(self, *parts):
        command = ['agent-browser', '--session', self.session, '--profile', str(self.runtime / 'profile'), *map(str, parts)]
        result = subprocess.run(command, cwd=self.runtime, env=self.env, capture_output=True, text=True, timeout=150)
        if result.returncode:
            raise RuntimeError(result.stderr or result.stdout)
        return result.stdout.strip()

    def evaluate(self, source):
        payload = base64.b64encode(source.encode()).decode()
        return json.loads(self.browser('eval', '-b', payload, '--json'))['data']['result']

    def probe(self, name, *values):
        return self.evaluate('window.registeredEffects.' + name + '(' + ','.join(map(json.dumps, values)) + ')')

    def start(self, first):
        for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
            (self.runtime / name).mkdir(parents=True, exist_ok=True)
        raw = (ASSETS / 'combat.json').read_bytes()
        assert self.digest == hashlib.sha256(raw).hexdigest()
        self.combat = json.loads(raw)
        self.hero = self.combat['heroes'][self.key]
        assert self.hero['id'] == self.ident
        self.spells = [self.combat['abilities'][key] for key in self.hero['abilities']]
        match = json.loads((self.out.parent / 'match.json').read_bytes())
        assert match['passed'] and not match['isolatedRegistration'] and match['combatSha256'] == self.digest
        body = (ASSETS / 'manifest.json').read_bytes()
        self.assets = json.loads(body)['assets']
        self.report.update({'combatSha256': self.digest, 'manifestSha256': hashlib.sha256(body).hexdigest(), 'heroCount': len(self.combat['heroes'])})
        self.env = dict(os.environ, HOME=str(self.runtime / 'home'), TMPDIR=str(self.runtime / 'tmp'), XDG_CACHE_HOME=str(self.runtime / 'cache'), XDG_CONFIG_HOME=str(self.runtime / 'config'), AGENT_BROWSER_HOME=str(self.runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(self.out))
        self.session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', self.key.lower()], cwd=self.runtime, env=self.env, text=True).strip()
        with (self.out / 'host.log').open('w') as log:
            self.host = subprocess.Popen(['node', str(ROOT / 'games/dota/tests/registered_hero_effects_host.mjs')], cwd=self.runtime, env=self.env, text=True, stdout=subprocess.PIPE, stderr=log)
            self.origin = self.host.stdout.readline().strip()
        assert self.origin.startswith('http://127.0.0.1:')
        self.browser('set', 'viewport', *DEVICES[first])
        self.browser('open', self.origin)
        self.browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
        assert not self.evaluate('document.querySelector("main").dataset.dotaError')
        self.endpoint = self.browser('get', 'cdp-url')

    def stop(self):
        if self.session:
            try:
                self.browser('close')
            except (RuntimeError, subprocess.TimeoutExpired) as error:
                self.report.update({'closeError': str(error), 'passed': False})
        if self.host:
            self.host.terminate()
            self.host.wait(timeout=15)
        if self.runtime.is_dir():
            shutil.rmtree(self.runtime)

    def save(self):
        (self.out / 'result.json').write_text(json.dumps(self.report, indent=2) + '\n')

    def tap(self, point):
        if self.mobile:
            subprocess.run(['node', str(ROOT / 'games/dota/tests/touch_input.mjs'), self.endpoint, self.origin + '/', *map(str, point)], cwd=self.runtime, env=self.env, check=True, timeout=25)
        else:
            self.browser('mouse', 'move', *point)
            self.browser('mouse', 'down', 'left')
            self.browser('mouse', 'up', 'left')

    def button(self, command):
        query = '[data-command="' + command + '"]:not([disabled])'
        self.browser('wait', query, '--timeout', 7000)
        self.tap(self.evaluate('(()=>{const r=document.querySelector(' + json.dumps(query) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()'))

    def command(self, name, hotkey):
        if self.mobile:
            self.button(name)
        else:
            self.browser('press', hotkey.lower())

    def cast(self, slot):
        if slot >= 5:
            extra = next(v for v in self.hero['auxiliaryAbilities'] if v['command'] == slot)
            spell = self.combat['abilities'][extra['abilityId']]
        else:
            spell = self.spells[slot]
        self.command('cast-' + str(slot), spell['hotkey'])
        if spell['target'] != 'none':
            self.tap(self.probe('aim', 'ground' if spell['target'] == 'point' else 'unit'))
        event = self.probe('awaitEvent', 'cast', slot)
        if spell['levels'][0]['cooldownMs'] == 0:
            return event
        state = self.probe('state', slot)
        assert state['until'] == event['frame'] + (spell['levels'][0]['cooldownMs'] + 49) // 50
        overlay = self.evaluate('window.dota.inspectCooldown("ability",' + str(slot) + ')')
        assert overlay['untilFrame'] == state['until'] and overlay['maskPixels'] > 0, overlay
        self.row['cooldowns'][slot] = {key: overlay.get(key) for key in ('untilFrame', 'remainingFrames', 'maskPixels', 'model', 'sequence')}
        return event

    def shot(self, name):
        file = self.out / (self.row['device'] + '-' + name + '.png')
        self.browser('screenshot', file)
        self.row['screenshots'][name] = {'file': file.name, 'sha256': hashlib.sha256(file.read_bytes()).hexdigest()}

    def pixels(self, name, path, current=False):
        sample = self.probe('measureCurrent' if current else 'measure', path)
        self.row['pixels'][name] = dict(sample, model=path, sha256=self.assets[path]['sha256'])
        assert sample['roots'] > 0, (name, sample)
        if not current:
            assert sample['pixels'] >= 4 and sample['maximum'] > 12, (name, sample)
        return sample

    def replay(self, slot):
        check = self.probe('replay', slot)
        assert check['before'] == check['restored'] and check['visibleBefore'] == check['visibleRestored']
        assert check['originalSha256'] == check['restoredSha256'] and check['expected'] == check['actual']
        self.row['replay'] = check['originalSha256']

    def run_case(self, device, check):
        self.mobile = device != 'pc'
        width, height = DEVICES[device]
        self.row = {'device': device, 'passed': False, 'viewport': [width, height], 'screenshots': {}, 'pixels': {}, 'cooldowns': {}}
        self.report['cases'].append(self.row)
        self.browser('set', 'viewport', width, height)
        self.browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 7000)
        tavern = self.probe('reset', self.key)
        assert tavern['type'] == self.hero['tavern']
        self.tap(tavern['tavern'])
        self.button('pick-' + self.key)
        start = self.probe('arrange')
        assert start['hero'] == self.key and start['skills'] == [0, 0, 0, 0]
        self.button('skills')
        for slot in range(4):
            self.button('learn-' + str(slot))
        self.button('back')
        self.browser('wait', '[data-command="cast-3"]:not([disabled])', '--timeout', 7000)
        assert self.probe('state', 0)['skills'] == [1, 1, 1, 1]
        expected = check(self, start)
        trace = self.probe('trace')
        self.row['trace'] = trace
        assert [value['type'] for value in trace['operations']] == ['pick'] + ['learn'] * 4 + expected, trace
        assert all(0 < value['bytes'] <= 20 for value in trace['operations'])
        assert not trace['errors'] and not trace['lateAssetRequests'], trace
        assert trace['pointers'] and all(p['trusted'] and p['kind'] == ('touch' if self.mobile else 'mouse') for p in trace['pointers'])
        if not self.mobile:
            assert {spell['hotkey'].lower() for spell in self.spells if spell['kind'] != 'passive'} <= {k['key'] for k in trace['keys'] if k['trusted']}
        self.row['passed'] = True
        self.save()
        print(json.dumps({'device': device, 'passed': True}), flush=True)


def run_browser(directory, key, ident, check):
    parser = argparse.ArgumentParser()
    parser.add_argument('--sha256', required=True)
    parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
    args = parser.parse_args()
    page = HeroBrowser(directory, key, ident, args.sha256)
    try:
        page.start(args.devices[0])
        for device in args.devices:
            page.run_case(device, check)
        page.report['passed'] = True
    except Exception:
        page.report['error'] = traceback.format_exc()
        if page.report['cases']:
            try:
                page.row['trace'] = page.probe('trace')
                page.shot('failure')
            except Exception:
                page.row['traceError'] = traceback.format_exc()
    finally:
        page.stop()
        page.save()
    print(json.dumps({name: page.report.get(name) for name in ['hero', 'passed', 'heroCount', 'error']}))
    raise SystemExit(0 if page.report['passed'] else 1)
