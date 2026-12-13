import argparse
import json
from pathlib import Path
import sys
import tempfile
import traceback

sys.dont_write_bytecode = True
from registered_hero_browser import HeroBrowser, DEVICES, ROOT
from unit_pick_browser import PickBrowser


sizes = {**DEVICES, 'wide': (1600, 900)}


class FogBrowser(PickBrowser):
    session_prefix = 'dotafogcast'
    host_options = ('--fog-cast',)

    def __init__(self, red):
        HeroBrowser.__init__(self, 'tp-62/fog-cast', 'sniper', 'Usyl', '')
        self.out = ROOT / '.local/dota/validation/tp-62/fog-cast' / ('red' if red else 'final')
        self.out.mkdir(parents=True, exist_ok=True)
        self.runtime = Path(tempfile.mkdtemp(dir=self.out, prefix='session-'))

    def state(self, key, step=0):
        row = self.probe('fogState', step)
        self.row[key] = row
        return row

    def exercise(self, device, action, mini=False):
        self.mobile = device.startswith(('phone', 'pad'))
        suffix = 'mini' if mini else 'ground'
        label = '-'.join([device, action, suffix])
        self.row = {'device': label, 'checks': {}, 'screenshots': {}, 'viewport': sizes[device]}
        self.report['cases'].append(self.row)
        hero = 'jakiro' if action == 'tower' else 'sven' if action == 'unit' else 'sniper'
        spell = action in ['tower','unit','shrapnel']
        self.tap(self.probe('reset', hero)['tavern'])
        self.button('pick-'+hero)
        if spell:
            self.button('skills')
            self.button('learn-0')
        scene = self.probe('fogSetup', action)
        self.row['scene'] = scene
        before = scene['before']
        self.check(before['seen'] == 1 and not before['observedEnemy'] and not before['enemyModel'] and
                   scene['ground'][1] > scene['ground'][0], 'explored-hidden-high-ground')
        if action == 'tower':
            self.check(scene['staticPick'] == scene['tower'] and not before['towerVisible'], 'occluded-tower')
        else:
            self.check(scene['staticPick'] is None, 'no-hidden-pick')
        letter = 'd' if hero == 'jakiro' else 'r' if hero == 'sniper' else 't'
        if spell:
            self.command('cast-0', letter)
        else:
            self.tap(scene['slot'])
        point = scene['minimap' if mini else 'screen']
        if not self.mobile:
            self.browser('mouse', 'move', *point)
        armed = self.state('armed')
        self.check(armed['seen'] == 1 and armed['intent'] and not armed['enemyModel'] and not armed['observedEnemy'], 'no-vision-preview')
        if action == 'lock':
            self.state('damage', 'damage')
        if not self.mobile:
            cursor = self.state('preview')
            self.check(cursor['mode'] == ('invalid' if action == 'lock' else 'target') and not cursor['tip'], 'cursor')
        if not mini:
            self.shot('aim')
        self.tap(point)
        after = self.state('after')
        issued = after['operations'][len(before['operations']):]
        if action in ('unit','lock'):
            self.check(not issued and after['hero'] == before['hero'] and after['mana'] == before['mana'] and not after['cooldown'], 'no-command')
            self.check(after['seen'] == 1 and not after['observedEnemy'], 'no-leak')
            if action == 'lock':
                self.browser('press', 'Escape')
                self.state('blocked', 59)
                self.tap(scene['slot'])
                self.check(self.state('no-arm')['intent'] is None, 'blocked-until-3000ms')
                self.state('ready', 1)
                self.tap(scene['slot'])
                self.check(self.state('usable')['intent'] == 'item', 'ready-3000ms')
        else:
            good = len(issued) == 1 and issued[0]['type'] == ('groundCast' if spell else 'usePoint') and issued[0]['bytes'] == 20
            self.check(good, 'point-operation')
            if good:
                op = issued[0]
                self.check(not op.get('target') and (mini or [op['x'],op['y']] == scene['pointer']), 'coordinates')
                if action == 'shrapnel':
                    self.check(after['seen'] == 1 and not after['cast'], 'cast-pending')
                    cast = self.state('released', 8)
                    self.check(len(cast['cast']) == 1 and cast['seen'] == 2 and cast['charges'] == before['charges']-1, 'actual-area')
                elif action == 'tower':
                    self.check(after['order'] == 'groundCast', 'mixed-walk')
                else:
                    x, y = after['hero']
                    self.check(after['hero'] != before['hero'] and after['walkable'] and after['trees'] == before['trees'] and after['cooldown'] > 0, 'actual-blink')
                    if action == 'trees':
                        self.check(not scene['pointWalkable'] and (x-op['x']*256)**2+(y-op['y']*256)**2 <= (384*256)**2, 'tree-nearest')
                    else:
                        self.check(after['hero'] == [op['x']*256,op['y']*256] and after['seen'] == 2, 'exact-landing')
                if not mini:
                    self.shot('cast')
        trace = self.probe('trace')
        self.row['trace'] = trace
        self.check(not trace['errors'] and not trace['lateAssetRequests'] and all(p['trusted'] and p['kind'] == ('touch' if self.mobile else 'mouse') for p in trace['pointers']), 'native-input')
        self.row['passed'] = all(self.row['checks'].values())
        self.save()

    def run_device(self, name):
        self.mobile = name.startswith(('phone','pad'))
        self.browser('set', 'viewport', *sizes[name])
        self.browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="'+','.join(map(str,sizes[name]))+'"')
        if name == 'wide':
            self.button('fullscreen')
            self.browser('wait', '--fn', 'window.dota.inspectLayout().logical[0]>1600')
        for case in ['blink','shrapnel','trees','tower','unit']:
            self.exercise(name, case)
        for case in ['blink','shrapnel']:
            self.exercise(name, case, True)
        if name == 'wide':
            self.browser('press', 'Escape')
            self.browser('wait', '--fn', '!document.fullscreenElement')
        if name == 'pc':
            self.exercise(name, 'lock')


parser = argparse.ArgumentParser()
parser.add_argument('--red', action='store_true')
parser.add_argument('--devices', choices=sizes, nargs='+', default=['pc','wide','phone-landscape','phone-portrait','pad-portrait','pad-landscape'])
args = parser.parse_args()
page = FogBrowser(args.red)
try:
    page.start()
    for device in args.devices:
        page.run_device(device)
    page.report['passed'] = not page.report['failures']
except Exception:
    page.report['error'] = traceback.format_exc()
    if page.report['cases']:
        page.shot('failure')
finally:
    page.stop()
    page.save()
print(json.dumps({key:page.report.get(key)for key in ['passed','failures','error']}))
assert page.report['passed']
