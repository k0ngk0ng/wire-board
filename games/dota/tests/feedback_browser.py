import argparse
import json
from pathlib import Path
import tempfile
import traceback

from registered_hero_browser import DEVICES, HeroBrowser
from unit_pick_browser import PickBrowser


class FeedbackBrowser(PickBrowser):
    session_prefix = 'dotasalve'
    host_options = ('--feedback',)

    def __init__(self, before):
        HeroBrowser.__init__(self, 'feedback-64/regen', 'sven', 'H001', '')
        if before:
            self.out = self.out.parent / 'before-browser'
        self.out.mkdir(parents=True, exist_ok=True)
        self.runtime = Path(tempfile.mkdtemp(dir=self.out, prefix='session-'))

    def view(self, label, action, actor=0):
        result = self.probe('feedbackView', action, actor)
        self.row[label] = result
        return result

    def exercise(self, device):
        self.mobile = device != 'pc'
        self.row = {'device': device, 'viewport': DEVICES[device], 'screenshots': {}, 'checks': {}}
        self.report['cases'].append(self.row)
        self.browser('set', 'viewport', *DEVICES[device])
        self.browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + ','.join(map(str, DEVICES[device])) + '"')
        self.tap(self.probe('reset', 'sven')['tavern'])
        self.button('pick-sven')
        arena = self.probe('feedbackArena')
        self.tap(arena['slot'])
        self.tap(arena['hero'])
        self.view('start', 0)
        active = self.view('active', 24)
        self.check(active.get('buff') == 'B02Z' and active['hp'] > self.row['start']['hp'], 'health')
        self.shot('salve')
        restored = self.view('restored', 'restore')
        self.check(active['hash'] == restored['hash'], 'rejoin')
        for label, phase in [('active', active), ('restored', restored)]:
            visual = phase['salve'] or {}
            self.check(visual.get('roles') == [{'kind': 'attachment', 'attachedTo': arena['id'], 'attachment': 'chest'}]
                       and visual['pixels'] >= 4 and phase['sequence'].lower() == 'stand', label + '-chest')
        self.check(not self.view('interrupted', 'interrupt')['salve'], 'interrupted')
        self.check(not self.view('removed', 4)['salve'], 'removed')
        actor = 1 if self.mobile else 0
        self.view('before', 'restore', actor)
        message = self.view('kill', 'kill', actor)
        self.shot('first-blood')
        self.check(len(message['lines']) == 1 and message['lines'][0]['text'] == 'Axe <one> just drew first blood! (+150 gold!)', 'line')
        if message['lines']:
            line = message['lines'][0]
            self.check(line['width'] > 0 and line['full'] and line['color'] == ['rgb(0, 66, 255)', 'rgb(255, 3, 3)'], 'original-colors')
        if actor == 0:
            self.command('stop', 's')
        self.check(len(self.view('last', 199 - (actor == 0), actor)['lines']) == 1, 'retained')
        self.check(not self.view('end', 1, actor)['lines'], 'expired')
        self.check(not self.view('rejoined', 'restore', actor)['lines'], 'no-replay')
        self.view('observer', 'restore', -1)
        self.view('owner', 'restore')
        trace = self.probe('trace')
        self.row['trace'] = trace
        self.check(not trace['errors'] and not trace['lateAssetRequests'] and all(p['trusted'] for p in trace['pointers']), 'trusted')
        self.check([op['type'] for op in trace['operations']][:2] == ['pick', 'useTarget'] and max(op['bytes'] for op in trace['operations']) <= 20, 'operations')
        self.save()


parser = argparse.ArgumentParser()
parser.add_argument('--before', action='store_true')
parser.add_argument('--devices', choices=DEVICES, nargs='+', default=['pc', 'phone-landscape'])
args = parser.parse_args()
page = FeedbackBrowser(args.before)
try:
    page.start()
    for device in args.devices:
        page.exercise(device)
    page.report['passed'] = not page.report['failures']
except Exception:
    page.report['error'] = traceback.format_exc()
    if page.report['cases']:
        page.shot('failure')
finally:
    page.stop()
    page.save()
print(json.dumps({key: page.report.get(key) for key in ['passed', 'failures', 'error']}))
assert page.report['passed']
