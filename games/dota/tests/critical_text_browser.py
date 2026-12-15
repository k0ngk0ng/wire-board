import argparse
import json
from pathlib import Path
import tempfile
import traceback

from registered_hero_browser import DEVICES, HeroBrowser
from unit_pick_browser import PickBrowser


class CriticalBrowser(PickBrowser):
    session_prefix = 'dotacrit'
    host_options = ('--critical',)

    def __init__(self, before):
        HeroBrowser.__init__(self, 'critical-65', 'juggernaut', 'Nbbc', '')
        if before:
            self.out = self.out.parent / 'before-browser'
        self.out.mkdir(parents=True, exist_ok=True)
        self.runtime = Path(tempfile.mkdtemp(dir=self.out, prefix='session-'))

    def read_phase(self, name, action, actor=0):
        result = self.probe('criticalObserve', action, actor)
        self.row[name] = result
        return result

    def start_case(self, device, key, mode, slots):
        self.row = {'device': device + '-' + key + '-' + mode, 'checks': {}, 'screenshots': {}, 'viewport': DEVICES[device]}
        self.report['cases'].append(self.row)
        self.tap(self.probe('reset', key)['tavern'])
        self.button('pick-' + key)
        arena = self.probe('criticalArena', mode, len(slots))
        self.row['arena'] = arena
        if slots:
            self.button('skills')
            for slot in slots:
                self.button('learn-' + str(slot))
        learned = self.probe('criticalSeed', mode)
        self.check(all(learned[i] == slots.count(i) for i in range(4)), 'learn')
        if mode in ['grave', 'glaives', 'dagger']:
            self.button('cast-0' if mode == 'dagger' else 'cast-1')
            self.tap(arena['hero' if mode == 'grave' else 'target'])
        else:
            self.command('attack', 'a')
            self.tap(arena['target'])
        return self.read_phase('initial', mode)

    def finish_case(self):
        trace = self.probe('trace')
        self.row['trace'] = trace
        self.check(not trace['errors'] and not trace['lateAssetRequests'], 'client')
        self.check(all(p['trusted'] and p['kind'] == ('touch' if self.mobile else 'mouse') for p in trace['pointers']), 'input')
        self.check(any(op['type'] in ['cast', 'attack', 'attackMove'] for op in trace['operations']) and max(op['bytes'] for op in trace['operations']) <= 20, 'operation')
        self.save()

    def hits(self, device, hero, mode, skills):
        sample = self.start_case(device, hero, mode, skills)
        if mode == 'ranged':
            self.check(not sample['tags'] and sample['roll'] and sample['hp'] == self.row['arena']['hp'], 'in-flight')
            sample = self.read_phase('impact', 'impact')
        if mode == 'miss':
            self.check(sample.get('miss') == 'blind' and sample['roll'] and [v['text'] for v in sample['tags']] == ['丢失'], 'miss-only')
            self.finish_case()
            return
        self.check(sample['roll'] and sample['roll'] == sample['crit'] and sample['hp'] < self.row['arena']['hp'], 'rolled-hit')
        expected = str((sample['roll'] or 0) // 100) + '!'
        tags = self.read_phase('repeated', 'repeat')['tags']
        self.check(len(tags) == 1 and tags[0]['text'] == expected and tags[0]['visible'], 'exact-once')
        self.check(bool(tags) and tags[0]['size'] == 24 and tags[0]['color'] == 'rgb(255, 0, 0)' and tags[0]['alpha'] == 1000, 'red')
        self.check(bool(tags) and tags[0]['family'].split(',')[0].strip('"') == 'DotA Master' and tags[0]['loaded']
                   and tags[0]['weight'] == '400' and tags[0]['back'] == 'rgba(0, 0, 0, 0)', 'native-font')
        self.check(bool(tags) and tags[0]['shadow'] == 'rgb(0, 0, 0) 1.8px 1.8px 0px', 'native-shadow')
        self.check(bool(tags) and [tags[0]['x'], tags[0]['y']] == sample['source'], 'attacker')
        self.command('stop', 's')
        self.read_phase('raised', 12)
        self.shot('hit')
        if hero == 'juggernaut':
            held = self.read_phase('held', 27)['tags']
            self.check(bool(held) and held[0]['alpha'] == 1000 and held[0]['y'] == round(sample['source'][1] - sample['height'] * 80 / 1000), 'rise-two-seconds')
            fading = self.read_phase('fade', 30)['tags']
            self.check(bool(fading) and fading[0]['alpha'] == 500, 'half-fade')
            self.check(not self.read_phase('expired', 30)['tags'], 'expired')
        else:
            self.check(not self.read_phase('restored', 'restore')['tags'], 'no-replay')
        self.finish_case()

    def extras(self, device):
        sample = self.start_case(device, 'dazzle', 'grave', [1])
        self.check(sample.get('skillText') and [v['text'] for v in sample['tags']] == [sample['skillText']], 'one-counter')
        self.check(not self.read_phase('enemy', 10, 1)['tags'], 'grave-private')
        self.check(len(self.read_phase('observer', 10, -1)['tags']) == 1, 'observer')
        self.read_phase('restored', 'restore')
        self.finish_case()
        sample = self.start_case(device, 'silencer', 'glaives', [1])
        self.check(sample.get('manaText') and [v['text'] for v in sample['tags']] == [sample['manaText']], 'glaives-bonus')
        loss = self.read_phase('loss', 'kill')
        self.check(loss.get('loss') and any(v['text'].startswith('-' + str(loss['loss'])) for v in loss['tags']), 'int-loss')
        gain = self.read_phase('gain', 'arrive')
        self.check(gain.get('gain') and any(v['text'].startswith('+' + str(gain['gain']) + ' ') for v in gain['tags']), 'int-gain')
        self.shot('intelligence')
        self.finish_case()
        sample = self.start_case(device, 'phantomAssassin', 'dagger', [0, 3])
        self.check(sample.get('dagger') and len(sample['tags']) == 1 and sample['tags'][0]['text'] == sample['dagger'] and
                   [sample['tags'][0]['x'], sample['tags'][0]['y']] == sample['target'], 'dagger-target')
        self.check(not any(v['text'] == '991!' for v in self.read_phase('fog', 'hidden')['tags']), 'fog')
        self.check(sum(v['text'] == '991!' for v in self.read_phase('visible', 'shown')['tags']) == 1, 'revealed')
        self.check(not self.read_phase('blind', 'blindSource', 1)['tags'], 'hidden-source')
        self.read_phase('restore', 'restore')
        self.finish_case()

    def exercise(self, device):
        self.mobile = device != 'pc'
        self.browser('set', 'viewport', *DEVICES[device])
        self.browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + ','.join(map(str, DEVICES[device])) + '"')
        self.hits(device, 'juggernaut', 'attack', [2])
        self.hits(device, 'skeletonKing', 'attack', [2, 2, 2, 2])
        self.hits(device, 'phantomAssassin', 'attack', [3, 3, 3])
        self.hits(device, 'sniper', 'ranged', [])
        self.hits(device, 'juggernaut', 'miss', [2])
        self.extras(device)


parser = argparse.ArgumentParser()
parser.add_argument('--before', action='store_true')
parser.add_argument('--devices', choices=DEVICES, nargs='+', default=['pc', 'phone-landscape'])
args = parser.parse_args()
page = CriticalBrowser(args.before)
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
