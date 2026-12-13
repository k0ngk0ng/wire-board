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
        HeroBrowser.__init__(self, 'tp-62/inventory', 'sven', 'H001', '')
        self.out.mkdir(exist_ok=True, parents=True)
        self.runtime = Path(tempfile.mkdtemp(dir=self.out, prefix='session-'))

    def observe(self, label, action=0):
        state = self.probe('portalObserve', action)
        self.row['frames'][label] = state
        return state

    def exercise(self, device, size, count):
        self.mobile = device != 'pc'
        self.row = {'device': device + '-' + str(count), 'viewport': size, 'count': count, 'screenshots': {}, 'frames': {}, 'checks': {}, 'pixels': {}}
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
        def check_slot(frame, label):
            self.check(frame['groupDeadline'] == (start['frame'] - start['started']) * 50 + 65000, label + '-real-deadline')
            clock = frame['clock']
            if count == 1:
                self.check(frame['slot'] is None and frame['item'] is None and not frame['button'], label + '-empty')
                self.check(clock['absent'] and not clock['maskPixels'] and not clock['completionPixels'] and not clock['remainingMs'], label + '-no-mask')
            else:
                self.check(frame['slot'] and frame['slot']['icon'] and not frame['slot']['disabled'] and frame['slot']['count'] == str(count - 1), label + '-icon')
                self.check(clock['durationMs'] == 65000 and clock['maskPixels'] > 0 and clock['painted'], label + '-native-mask')
        check_slot(start, 'cast')
        check_slot(active, 'active')
        self.check(active['splat'] and active['splat'][0]['painted'], 'splat-painted')
        for name in ['teleportfromfaded.mdx', 'teleportto_delayedversion_blue.mdx']:
            path = next(p for p in scene['models'] if p.endswith(name))
            sample = self.probe('measureCurrent', path)
            self.row['pixels'][name] = sample
            self.check(sample['pixels'] >= 4, name)
        self.tap(scene['slot']['center'])
        self.check(self.observe('reuse')['ops'] == start['ops'], 'no-recast')
        restored = self.observe('restored', 'restore')
        check_slot(restored, 'restored')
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
        check_slot(landing, 'landing')
        self.check(landing['clock']['remainingMs'] == (61750 if count > 1 else 0), 'landing-clock')
        if device == 'pad' and count == 1:
            replaced = self.observe('replaced', 'replace')
            self.check(replaced['item']['id'] == 'I04G' and not replaced['slot']['icon'] and replaced['clock']['maskPixels'] == 0, 'slot-free')
        elif device == 'phone' and count == 1:
            bought = self.observe('bought', 'buy')
            self.check(bought['item']['id'] == 'I05I' and bought['slot']['icon'] and bought['clock']['maskPixels'] and
                       bought['clock']['untilMs'] == start['groupDeadline'], 'repurchase-shares-clock')
        else:
            middle = self.observe('middle', 585)
            self.shot('half')
            check_slot(middle, 'middle')
            self.check(middle['clock']['remainingMs'] == (32500 if count > 1 else 0), 'halfway')
            self.check(self.observe('last', 649)['clock']['remainingMs'] == (50 if count > 1 else 0), 'last-frame')
            ready = self.observe('ready', 1)
            self.check(not ready['clock']['maskPixels'] and not ready['clock']['completionPixels'] and bool(ready['slot']) == (count > 1), 'ready')
            self.check(not self.observe('ready-next', 1)['clock']['completionPixels'], 'no-flash')
        self.save()


page = PortalBrowser()
try:
    page.start()
    for label, viewport in [('pc', [1280, 960]), ('phone', [844, 390]), ('pad', [768, 1024])]:
        for count in [1, 2]:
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
