import json
import sys
import tempfile
from pathlib import Path
import traceback

sys.dont_write_bytecode = True
from registered_hero_browser import HeroBrowser
from unit_pick_browser import PickBrowser


class PortalBrowser(PickBrowser):
    host_options = ('--portal',)
    session_prefix = 'dotaportal'

    def __init__(self):
        HeroBrowser.__init__(self, 'shops-61/tp', 'sven', 'H001', '')
        self.out.mkdir(exist_ok=True, parents=True)
        self.runtime = Path(tempfile.mkdtemp(dir=self.out, prefix='session-'))

    def observe(self, label, action=0):
        state = self.probe('portalObserve', action)
        self.row['frames'][label] = state
        return state

    def exercise(self, device, size, count):
        self.mobile = device != 'pc'
        self.row = {'device': device, 'viewport': size, 'screenshots': {}, 'frames': {}, 'checks': {}, 'pixels': {}}
        self.report['cases'].append(self.row)
        self.browser('set', 'viewport', *size)
        self.browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + ','.join(map(str, size)) + '"', '--timeout', 10000)
        self.tap(self.probe('reset', 'sven')['tavern'])
        self.button('pick-sven')
        scene = self.probe('portalArrange', count)
        self.row['scene'] = scene
        self.tap(scene['slot']['center'])
        self.check(self.observe('armed')['mode'] == 'item', 'item-armed')
        self.tap(scene['target'])
        start = self.observe('cast')
        self.check(start['pointer']['trusted'] and start['op']['type'] == 'usePoint' and start['op']['bytes'] == 20, 'native-point')
        self.check(start['mana'] == scene['mana'] - 7500 and start['hero'] == scene['hero'], 'paid-before-travel')
        self.check(start.get('channel') == 'A1R5' and start['at'] == start['frame'] + 60, 'channel')
        self.check(start['item'] is None if count == 1 else start['item']['charges'] == count - 1, 'one-charge-consumed')
        if not start.get('channel'):
            return
        active = self.observe('active', 18)
        self.shot('channel')
        self.check(active['slot'] and active['slot']['icon'] and active['slot']['disabled'] == (count == 1), 'cooldown-icon')
        self.check(active['clock']['durationMs'] == 65000 and active['clock']['maskPixels'] > 0 and active['clock']['painted'], 'native-mask')
        self.check(active['splat'] and active['splat'][0]['painted'], 'splat-painted')
        for name in ['teleportfromfaded.mdx', 'teleportto_delayedversion_blue.mdx']:
            path = next(p for p in scene['models'] if p.endswith(name))
            sample = self.probe('measureCurrent', path)
            self.row['pixels'][name] = sample
            self.check(sample['pixels'] >= 4, name)
        self.tap(scene['slot']['center'])
        self.check(self.observe('reuse')['ops'] == start['ops'], 'no-recast')
        if count == 1:
            restored = self.observe('restored', 'restore')
            self.check(restored['clock']['maskPixels'] > 0 and restored['clock']['untilMs'] == start['clock']['untilMs'], 'restore-clock')
            self.check(restored['at'] == start['at'], 'restore-channel')
        before = self.observe('before', 41)
        self.check(before['hero'] == scene['hero'] and before['frame'] == start['at'] - 1, 'pre-arrival')
        after = self.observe('arrival', 1)
        self.check(after['hero'] != scene['hero'] and not after.get('channel') and not after['splat'], 'arrived')
        landing = self.observe('landing', 5)
        self.shot('arrival')
        path = next(p for p in scene['models'] if p.endswith('teleporttarget_blue.mdx'))
        arrival = self.probe('measureCurrent', path)
        self.row['pixels']['arrival'] = arrival
        self.check(arrival['pixels'] >= 4, 'arrival-pixels')
        self.check(landing['clock']['remainingMs'] == 61750, 'landing-clock')
        if device == 'pad':
            replaced = self.observe('replaced', 'replace')
            self.check(replaced['item']['id'] == 'I04G' and not replaced['slot']['icon'] and replaced['clock']['maskPixels'] == 0, 'slot-free')
        else:
            middle = self.observe('middle', 585)
            self.shot('half')
            self.check(middle['clock']['remainingMs'] == 32500 and middle['clock']['maskPixels'] > 0, 'halfway')
            self.check(self.observe('last', 649)['clock']['remainingMs'] == 50, 'last-frame')
            ready = self.observe('ready', 1)
            self.check(not ready['clock']['maskPixels'] and not ready['clock']['completionPixels'] and bool(ready['slot']) == (count > 1), 'ready')
            self.check(not self.observe('ready-next', 1)['clock']['completionPixels'], 'no-flash')
        self.save()


page = PortalBrowser()
try:
    page.start()
    for label, viewport, count in [('pc', [1280, 960], 1), ('phone', [844, 390], 2), ('pad', [768, 1024], 1)]:
        page.exercise(label, viewport, count)
    page.report['passed'] = not page.report['failures']
except Exception:
    page.report['error'] = traceback.format_exc()
    try:
        page.browser('screenshot', page.out / 'failure.png')
    except Exception:
        page.report['diagnosticError'] = traceback.format_exc()
finally:
    page.stop()
    page.save()
print(json.dumps({key: page.report.get(key) for key in ['passed', 'error', 'failures']}))
raise SystemExit(0 if page.report['passed'] else 1)
