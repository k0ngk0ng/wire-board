import argparse
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import traceback

sys.dont_write_bytecode = True
from registered_hero_browser import HeroBrowser, DEVICES, ROOT
from unit_pick_browser import PickBrowser


models = {
    'objects\\inventoryitems\\potofgold\\potofgold.mdx': '7417c6ee1fb504d732e7a1daee3b16b2d05890dd13295f0e3dbfdb0ba3409d81',
    'war3mapimported\\runewithoutdeath.mdx': '0ad1bdcf1f39af2b5fb711dec312eec898dcbb340139b3a617378ee8e50d1192',
}
sizes = {**DEVICES, 'wide': (1600, 900)}


class RuneBrowser(PickBrowser):
    host_options = ('--rune-pick',)
    session_prefix = 'dotarunepick'

    def __init__(self, label):
        HeroBrowser.__init__(self, 'tp-62/rune-pick', 'sven', 'H001', '')
        self.out = ROOT / '.local/dota/validation/tp-62/rune-pick' / label
        self.out.mkdir(parents=True, exist_ok=True)
        self.runtime = Path(tempfile.mkdtemp(dir=self.out, prefix='session-'))
        manifest = json.loads((ROOT / '.local/dota/assets/manifest.json').read_bytes())
        for path, expected in models.items():
            record = manifest['assets'][path]
            assert hashlib.sha256((ROOT/'.local/dota/assets'/record['file']).read_bytes()).hexdigest() == record['sha256'] == expected
        self.report['models'] = models

    def read(self, phase):
        state = self.probe('runeRead', phase)
        self.row[phase] = state
        return state

    def use_bottle(self):
        self.tap(self.evaluate("""(()=>{const r=document.querySelector('[data-item="0"]').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()"""))

    def scenario(self, device, side, ident, bottle, distance=1650):
        label = '-'.join([device, str(side), ident, 'bottle' if bottle else 'eat'])
        self.row = {'device': label, 'screenshots': {}, 'checks': {}, 'viewport': sizes[device], 'distance': distance}
        self.report['cases'].append(self.row)
        self.tap(self.probe('reset', 'sven')['tavern'])
        self.button('pick-sven')
        scene = self.probe('runePlace', side, ident, bottle, distance)
        self.row['scene'] = scene
        shape, expected = scene['geometry'], scene['id']
        point = shape['first']['screen']
        is_gold = ident == 'I0RC'
        self.check(scene['hidden'] and scene['initial'] == is_gold and scene['model'] in models, 'natural-visible')
        self.check(shape['node'] == (12 if is_gold else 11) and shape['kind'] == ('box' if is_gold else 'sphere')
                   and shape['radius'] == (0 if is_gold else 50), 'native-shape')
        self.check(scene['art']['pixels'] >= 4 and scene['art']['maximum'] > 12, 'model-pixels')
        self.check(len(shape['hits']) > 5 and all(point['hit'] == expected for point in shape['hits']), 'collision')
        self.check(shape['misses'] and all(point['hit'] != expected for point in shape['misses']), 'outside')
        if not self.mobile:
            self.browser('mouse', 'move', *point)
            hover = self.read('hover')
            self.check(hover['tip'] == scene['name'], 'native-tooltip')
            if not bottle:
                self.tap(point)
                self.check(self.read('selected')['selection'] == 'item-'+str(expected), 'select')
                self.browser('press', 'F1')
                self.read('return')
        if bottle:
            self.use_bottle()
            if not self.mobile:
                self.browser('mouse', 'move', *scene['invalid'])
                self.check(self.read('invalid')['mode'] == 'invalid', 'bottle-ground')
                self.browser('mouse', 'move', *point)
                preview = self.read('preview')
                self.check(preview['mode'] == 'target' and preview['area'] == scene['position'], 'bottle-target')
        if is_gold or device == 'pc':
            self.shot('target')
        if self.mobile or bottle:
            self.tap(point)
        else:
            self.browser('mouse', 'move', *point)
            self.browser('mouse', 'down', 'right')
            self.browser('mouse', 'up', 'right')
        start = self.read('start')
        op = start['operations'][-1]
        valid = (op['type'] == 'usePoint' and [op['x'],op['y']] == scene['position'] and op['bytes'] == 20) if bottle else (
            op['type'] == 'pickup' and op['target'] == expected and op['bytes'] == 16)
        self.check(start['remaining'] and start['pointer']['trusted'] and valid, 'encoded-order')
        if not valid:
            return
        end = self.read('approach')
        self.check(end['hero'] != scene['hero'] and len(end['moved']) >= 2 and not end['remaining'] and not end['rendered'], 'walk-and-remove')
        if bottle:
            self.check(end['slot'] == scene['form'] and end['stored'] == ident and [e['kind'] for e in end['events']] == ['bottleStore'], 'store-once')
            self.read('ready')
            self.use_bottle()
            end = self.read('released')
            self.check(end['slot'] == 'I0AP' and len([e for e in end['events'] if e['kind'] == 'bottleRelease']) == 1, 'release-once')
        self.check([e['itemId'] for e in end['events'] if e['kind'] == 'pickup'] == [ident], 'consume-once')
        if is_gold:
            self.check([e['gold'] for e in end['events'] if e['kind'] == 'runeBounty'] == [50 if bottle else 100], 'bounty')
        trace = self.probe('trace')
        self.row['trace'] = trace
        self.check(not trace['errors'] and not trace['lateAssetRequests'] and all(p['trusted'] and p['kind']==('touch' if self.mobile else 'mouse') for p in trace['pointers']), 'input')
        self.check([op['type'] for op in trace['operations']] == (['pick','usePoint','use'] if bottle else ['pick','pickup']), 'only-intended-orders')
        self.row['passed'] = all(self.row['checks'].values())
        self.save()

    def exercise(self, device):
        self.mobile = device not in ['pc','wide']
        size = sizes[device]
        self.browser('set', 'viewport', *size)
        self.browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + ','.join(map(str, size)) + '"')
        if device == 'wide':
            self.button('fullscreen')
            self.browser('wait', '--fn', 'window.dota.inspectLayout().logical[0]>1600')
        self.scenario(device, 0, 'I0RC', False)
        self.scenario(device, 1, 'I0RC', True)
        if device == 'pc':
            self.scenario(device, 1, 'I0RC', False)
            self.scenario(device, 0, 'I0RC', True)
            for index, ident in enumerate(['I006','I008','I00J','I00K','I007']):
                self.scenario(device, index%2, ident, False, [700, 1650, 2450, 3000, 1650][index])
                self.scenario(device, 1-index%2, ident, True)
        else:
            self.scenario(device, 1, 'I00K', False)
            self.scenario(device, 0, 'I006', True)
        if device == 'wide':
            self.browser('press', 'Escape')
            self.browser('wait', '--fn', '!document.fullscreenElement')


parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=sizes, default=['pc','wide','phone-landscape','phone-portrait','pad-landscape','pad-portrait'])
parser.add_argument('--label', choices=['red','check','final'], default='final')
args = parser.parse_args()
page = RuneBrowser(args.label)
try:
    page.start()
    for device in args.devices:
        page.exercise(device)
    page.report['passed'] = all(c.get('passed') for c in page.report['cases']) and not page.report['failures']
except Exception:
    page.report['error'] = traceback.format_exc()
    page.shot('failure')
finally:
    page.stop()
    page.save()
print(json.dumps({key:page.report.get(key) for key in ['passed','failures','error']}))
assert page.report['passed']
