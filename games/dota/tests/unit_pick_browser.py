import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import traceback

sys.dont_write_bytecode = True
from registered_hero_browser import HeroBrowser

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/unit-picking'
OUT.mkdir(parents=True, exist_ok=True)


class PickBrowser(HeroBrowser):
    host_options = ()
    session_prefix = 'upick'

    def __init__(self, label):
        super().__init__('unit-picking', 'sven', 'H001', '')
        self.out = OUT / 'browser' / label
        self.out.mkdir(exist_ok=True, parents=True)
        self.runtime = Path(tempfile.mkdtemp(dir=self.out, prefix='session-'))

    def start(self):
        for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
            (self.runtime / name).mkdir(exist_ok=True)
        self.env = dict(os.environ, HOME=str(self.runtime / 'home'), TMPDIR=str(self.runtime / 'tmp'), XDG_CACHE_HOME=str(self.runtime / 'cache'), XDG_CONFIG_HOME=str(self.runtime / 'config'), AGENT_BROWSER_HOME=str(self.runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(self.out))
        self.session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', self.session_prefix], cwd=self.runtime, env=self.env, text=True).strip()
        with (self.out / 'host.log').open('w') as log:
            self.host = subprocess.Popen(['node', str(ROOT / 'games/dota/tests/unit_pick_host.mjs'), *self.host_options], cwd=self.runtime, env=self.env, text=True, stdout=subprocess.PIPE, stderr=log)
            setup = json.loads(self.host.stdout.readline())
        self.origin = setup['origin']
        assert self.origin.startswith('http://127.0.0.1:')
        self.report['build'] = setup

        self.report['failures'] = []
        self.browser('set', 'viewport', 1280, 960)
        self.browser('open', self.origin)
        self.browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
        assert not self.evaluate('document.querySelector("main").dataset.dotaError')
        self.endpoint = self.browser('get', 'cdp-url')
        self.report['snapshot'] = self.browser('snapshot', '-i')
        self.save()

    def check(self, condition, label):
        self.row['checks'][label] = bool(condition)
        if not condition:
            self.report['failures'].append(self.row['device'] + '-' + label)
        self.save()

    def read(self, point):
        return self.probe('pickRead', point)

    def setup(self, device, width, height, zoom, close=False, mobile=False):
        self.mobile = mobile
        self.row = {'device': device, 'viewport': [width, height], 'screenshots': {}, 'samples': {}, 'checks': {}}
        self.report['cases'].append(self.row)
        self.browser('set', 'viewport', width, height)
        self.browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 7500)
        self.tap(self.probe('reset', 'sven')['tavern'])
        self.button('pick-sven')
        assert self.probe('arrange')['hero'] == 'sven'
        self.button('skills')
        self.button('learn-0')
        self.button('back')
        self.check(self.probe('state', 0)['skills'][0] == 1, 'learn-storm')
        layout = self.probe('pickLayout', zoom, close)
        self.row['layout'] = layout
        self.shot('lineup')
        for role, target in layout['targets'].items():
            target['modelSha256'] = self.models[target['model']]['sha256']
            self.check(target['tested'] > 0 and not target['triangles'] and target['gap'] < target['radius'], 'clid-' + role)
        return layout

    def point(self, point):
        if not self.mobile:
            self.browser('mouse', 'move', *point)
        return self.read(point)

    def sample(self, name, target, right=False, command=None, expected=None):
        point = target['point']
        initial = self.read(point)
        if command:
            self.command(*command)
        before = self.point(point)
        if target.get('role'):
            before['geometry'] = self.probe('pickGeometry', point, target['role'])
            self.check(before['geometry'].get('inside'), name + '-inside')
        if command:
            self.shot(name + '-cursor')
        if right:
            self.browser('mouse', 'down', 'right')
            self.browser('mouse', 'up', 'right')
        else:
            self.tap(point)
        after = self.read(point)
        self.row['samples'][name] = {'point': point, 'before': before, 'after': after}
        hit = before['hit']
        click = after['click']
        self.check(click['trusted'] and click['button'] == (2 if right else 0) and [click['x'], click['y']] == point, name + '-pointer')
        if 'ids' in target:
            self.check(hit in target['ids'], name + '-overlap')
        else:
            self.check(hit == target['id'], name + '-id')
        if not self.mobile:
            self.check(before['hover'] == hit, name + '-hover')
            cursor = before['cursor']
            self.check(cursor['atlas'] and cursor['position'] and cursor['mode'] == before['targeting']['mode'], name + '-atlas')
            if 'name' in target:
                self.check(before['tip'] == target['name'], name + '-tip')
        if command:
            targeting = before['targeting']
            intent = 'cast' if command[0] == 'cast-0' else 'attack'
            self.check(targeting['intent'] == intent and before['operations'] == initial['operations'], name + '-armed')
            if not self.mobile:
                mode = 'invalid' if expected == 'invalid' else 'enemy' if hit else 'target'
                self.check(targeting['mode'] == mode, name + '-cursor')
                if intent == 'cast':
                    self.check(targeting['range'] and targeting['area'], name + '-circles')
        sent = after['operations'] - before['operations']
        if expected == 'invalid':
            self.check(not sent and after['targeting']['intent'] == 'cast', name + '-blocked')
        elif expected:
            op = after['last']
            self.check(sent == 1 and op['type'] == expected and op['target'] == (hit or 0), name + '-operation')
        else:
            self.check(not sent and hit is not None and after['selection'] == hit, name + '-selected')
            if name in ['sniper', 'sven', 'wheel-far', 'touch-sven', 'overlap-0', 'overlap-1', 'rim-inside']:
                self.shot(name)
        if self.mobile:
            self.check(after['camera']['target'] == before['camera']['target'], name + '-no-drag')
        return after

    def moved_target(self, target):
        role = target['role']
        previous = self.probe('pickGeometry', target['point'], role)
        if previous['visible']:
            current = self.probe('pickLocation', role)
        else:
            self.check(not previous['revealed'] and self.read(target['point'])['hit'] is None, 'out-of-sight-' + role)
            current = self.probe('pickLayout')['targets'][role]
        self.row.setdefault('afterOrders', {})[role] = {'priorPoint': previous, 'current': current}
        return current

    def complete(self):
        trace = self.probe('trace')
        self.row['trace'] = trace
        self.check(not trace['errors'] and not trace['lateAssetRequests'], 'assets')
        self.check(trace['pointers'] and all(p['trusted'] and p['kind'] == ('touch' if self.mobile else 'mouse') for p in trace['pointers']), 'pointer-source')
        self.check(all(op['bytes'] <= 20 for op in trace['operations']), 'compact-packets')
        self.check(all(key['trusted'] for key in trace['keys']), 'keyboard')
        self.save()

    def storm(self, layout):
        enemy = layout['targets']['sniper']
        if not self.mobile:
            self.sample('storm-allied', layout['targets']['sentinel-melee'], command=('cast-0', self.hotkey), expected='invalid')
            self.browser('press', 'Escape')
        after = self.sample('storm', enemy, command=('cast-0', self.hotkey), expected='cast')
        if after['last']['type'] == 'cast':
            cast = self.probe('awaitEvent', 'cast', 0)
            impact = self.probe('awaitEvent', 'impact', 0)
            state = self.probe('state', 0)
            self.row['storm'] = {'cast': cast, 'impact': impact, 'state': state}
            self.check(cast['target'] == impact['target'] == enemy['id'] and state['stunUntil'] - impact['frame'] == self.stun_frames, 'hammer')
            self.shot('impact')
        else:
            self.check(False, 'storm-not-cast')
            self.browser('press', 'Escape')

    def visibility(self, layout):
        target = layout['targets']['sniper']
        point = target['point']
        for kind in ['invisible', 'fog', 'dead']:
            if kind != 'invisible':
                self.probe('pickVisibility', 'visible', point)
                self.probe('pickLayout')
            self.browser('press', self.hotkey)
            before = self.point(point)
            removed = self.probe('pickVisibility', kind, point)
            self.tap(point)
            after = self.read(point)
            self.row['samples'][kind] = {'point': point, 'before': before, 'removed': removed, 'after': after}
            self.check(before['hover'] == before['hit'] == target['id'] and before['targeting']['mode'] == 'enemy', kind + '-before')
            self.check(not removed['rendered'] and removed['alive'] == (kind != 'dead'), kind + '-object')
            if kind == 'fog':
                self.check(removed['vision'] != 2 and not removed['visible'], kind + '-state')
            if kind == 'invisible':
                self.check(not removed['visible'], kind + '-state')
            self.check(removed['hit'] is None and removed['hover'] is None and not removed['tip'] and removed['targeting']['mode'] != 'enemy', kind + '-removed')
            self.check(after['operations'] == before['operations'] and after['targeting']['intent'] == 'cast', kind + '-no-cast')
            self.shot(kind)
            self.browser('press', 'Escape')

    def run(self):
        self.models = json.loads((ROOT / '.local/dota/assets/manifest.json').read_bytes())['assets']
        combat = json.loads((ROOT / '.local/dota/assets/combat.json').read_bytes())
        storm = combat['abilities'][combat['heroes']['sven']['abilities'][0]]
        self.hotkey = storm['hotkey'].lower()
        self.stun_frames = storm['levels'][0]['stunMs'] // 50
        assert self.hotkey == 't'
        layout = self.setup('desktop', 1280, 960, 1650)
        targets = layout['targets']
        for role, target in targets.items():
            self.sample(role, target)
        self.sample('attack', targets['sniper'], command=('attack', 'a'), expected='attack')
        self.sample('right-melee', self.moved_target(targets['scourge-melee']), right=True, expected='attack')
        self.sample('attack-ranged', self.moved_target(targets['scourge-ranged']), command=('attack', 'a'), expected='attack')
        self.sample('ground', {'point': layout['ground'], 'id': None, 'name': None}, command=('attack', 'a'), expected='attackMove')
        self.storm(self.probe('pickLayout'))
        self.complete()
        self.check({'a', self.hotkey} <= {entry['key'] for entry in self.row['trace']['keys']}, 'actual-hotkeys')
        layout = self.setup('boundary', 1280, 960, 1650)
        rim = self.probe('pickRim')
        self.row['rim'] = rim
        self.check(rim['inside']['gap'] <= rim['radius'] < rim['outside']['gap'], 'radius-straddled')
        self.check(sum(abs(a-b) for a,b in zip(rim['inside']['point'], rim['outside']['point'])) == 1, 'adjacent-pixels')
        self.sample('rim-inside', rim['inside'])
        self.sample('sven', layout['targets']['sven'])
        self.sample('rim-outside', rim['outside'], command=('attack', 'a'), expected='attackMove')
        self.complete()
        layout = self.setup('wide', 1440, 810, 1200, close=True)
        for role in ['sentinel-melee', 'scourge-melee', 'sniper']:
            self.sample('close-' + role, layout['targets'][role])
        for index, sample in enumerate(layout['overlaps']):
            self.sample('overlap-' + str(index), sample)
        self.sample('sven', layout['targets']['sven'])
        self.sample('aim-rival', layout['targets']['scourge-melee'], command=('attack', 'a'), expected='attack')
        self.sample('aim-sniper', layout['targets']['sniper'], right=True, expected='attack')
        self.probe('pickLayout', 1200)
        self.browser('mouse', 'move', 720, 405)
        self.browser('mouse', 'wheel', 650)
        far = self.probe('pickSamples')
        self.row['zoomed'] = far
        self.check(far['zoom'] > 2000, 'wheel')
        self.sample('wheel-far', far['targets']['sniper'])
        self.sample('wheel-far-sven', far['targets']['sven'])
        self.complete()
        layout = self.setup('visibility', 1024, 768, 1650)
        self.visibility(layout)
        self.complete()
        layout = self.setup('touch', 844, 390, 1350, mobile=True)
        self.sample('touch-sven', layout['targets']['sven'])
        self.sample('touch-ally', layout['targets']['sentinel-melee'])
        self.sample('touch-return', layout['targets']['sven'])
        self.sample('touch-attack', layout['targets']['scourge-ranged'], expected='attack')
        self.storm(self.probe('pickLayout', 1350))
        self.complete()
        self.report['passed'] = not self.report['failures']


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--label', choices=['red', 'check', 'final'], default='final')
    page = PickBrowser(parser.parse_args().label)
    try:
        page.start()
        page.run()
    except Exception:
        page.report['error'] = traceback.format_exc()
        try:
            page.report['trace'] = page.probe('trace')
            page.browser('screenshot', page.out / 'failure.png')
        except Exception:
            page.report['diagnosticError'] = traceback.format_exc()
    finally:
        page.stop()
        page.save()
    print(json.dumps({key: page.report.get(key) for key in ['passed', 'error', 'failures']}))
    raise SystemExit(0 if page.report['passed'] else 1)


if __name__ == '__main__':
    main()
