import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import traceback

sys.dont_write_bytecode = True
from registered_hero_browser import ASSETS, DEVICES, HeroBrowser, ROOT

OUT = ROOT / '.local/dota/validation/level-up/browser'
MODEL = r'abilities\spells\other\levelup\levelupcaster.mdx'
SOUND = r'abilities\spells\other\levelup\levelupcaster.wav'
QUICK = r'ui\buttons\herolevel\herolevel.mdx'
OVERLAY = r'ui\widgets\console\human\commandbutton\human-button-lvls-overlay.blp'
MDX_HASH = '4e4f25308f691e7930b03453f92306765c86afb911ae63d9b0092bd692792400'
WAV_HASH = '3e615d0f1bb905e99d4d28148b456a587cefbabdf9880774cea340b4e5ddabe7'


def level_events(records):
    return [(row['source'], row['level'], row.get('eyeCandy', False)) for row in records if row['kind'] == 'level']


def at_fixed(origin):
    return [math.floor(origin[key] * 256 + 0.5) for key in ['x', 'y', 'z']]


def quick_anchors(view):
    if not all(view['rects']):
        return False
    button, effect, overlay, number = [[round(value * 4) for value in rect] for rect in view['rects']]
    x, y, width, height = number
    return (button == effect == [30, 210, 304, 304] and overlay == [209, 389, 125, 125] and
            abs(2 * x + width - 543) <= 1 and abs(2 * y + height - 913) <= 1 and
            view['fontQ4'] == 72 and view['color'] == 'rgb(255, 255, 255)')


class LevelBrowser(HeroBrowser):
    def __init__(self, label, directory=OUT):
        super().__init__('level-up', 'sven', 'H001', '')
        self.out = directory / label
        self.out.mkdir(parents=True, exist_ok=True)
        self.runtime = Path(tempfile.mkdtemp(dir=self.out, prefix='run-'))
        self.report.pop('hero')
        self.report.update(failures=[], scope='Local Three.js, game audio bridge, controlled fifty millisecond rule frames and Chromium touch emulation.')

    def start(self, first):
        for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
            (self.runtime / name).mkdir(exist_ok=True)
        self.env = dict(os.environ, HOME=str(self.runtime / 'home'), TMPDIR=str(self.runtime / 'tmp'),
                        XDG_CACHE_HOME=str(self.runtime / 'cache'), XDG_CONFIG_HOME=str(self.runtime / 'config'),
                        AGENT_BROWSER_HOME=str(self.runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s',
                        AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(self.out))
        self.session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'levelup'],
                                               cwd=self.runtime, env=self.env, text=True).strip()
        with (self.runtime / 'host.log').open('w') as log:
            self.host = subprocess.Popen(['node', str(Path(__file__).with_name('level_up_host.mjs').resolve())],
                                         cwd=self.runtime, env=self.env, text=True, stdout=subprocess.PIPE, stderr=log)
            build = json.loads(self.host.stdout.readline())
        self.report['build'] = build
        self.origin = build['origin']
        assert self.origin.startswith('http://127.0.0.1:')
        for name in ['combat.json', 'manifest.json']:
            assert hashlib.sha256((ASSETS / name).read_bytes()).hexdigest() == build['hashes']['/' + name]
        manifest = json.loads((ASSETS / 'manifest.json').read_bytes())['assets']
        self.report['assets'] = {name: manifest.get(name) for name in [MODEL, SOUND, QUICK, OVERLAY]}
        assert manifest[MODEL]['sha256'] == MDX_HASH and manifest[SOUND]['sha256'] == WAV_HASH
        self.browser('set', 'viewport', *DEVICES[first])
        self.browser('open', self.origin)
        self.browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
        assert not self.evaluate('document.querySelector("main").dataset.dotaError')
        self.endpoint = self.browser('get', 'cdp-url')
        self.report['snapshot'] = self.browser('snapshot', '-i')
        self.save()

    def check(self, condition, label):
        self.row['checks'][label] = bool(condition)
        if not condition:
            self.report['failures'].append(self.row['device'] + '-' + self.row['case'] + '-' + label)

    def record(self, key, method, *args):
        result = self.probe(method, *args)
        self.row[key] = result
        return result

    def level_panel(self, panel, level, xp, points, previous=None):
        player, hud = panel['players'][0], panel['hud']
        bar = hud['xp'] or {}
        start, end = {2: (200, 500), 4: (900, 1400), 8: (3200, 4400)}[level]
        self.check((player['level'], player['xp'], player['points']) == (level, xp, points), 'level-xp-points')
        self.check(hud['selection'] == player['id'] and hud['points'] == str(points) and
                   '等级 ' + str(level) + ' ' in hud['details'] and hud['name'] == player['name'], 'hero-panel')
        initial = previous or self.row['arena']['before']['hud']['xp']
        self.check(bar.get('value') == str(xp - start) and bar.get('max') == str(end - start) and
                   bar.get('pixels', 0) > 0 and bar['checksum'] != initial['checksum'], 'experience-bar')
        attrs = {2: [25, 23, 15], 4: [31, 27, 17], 8: [27, 41, 33]}[level]
        self.check([hud['unit'][key] for key in ['str', 'agi', 'int']] == attrs and
                   [hud['values'][key].strip() for key in ['str', 'agi', 'int']] == list(map(str, attrs)), 'attributes')

    def models(self, observation, actor, count, label):
        rows = observation['items']
        self.check(observation['models'] == len(rows) == count, label + '-instances')
        if count:
            self.check(len(rows) == count and all(item['model'] == MODEL and item['phase'] == 'levelUp' and
                       item['point'] == 'origin' and item['target'] == item['source'] == actor and
                       item['oneShot'] and item['nonLooping'] and item['sequence'].lower() == 'stand' and
                       item['interval'] == [0, 1867] and item['tracks'] == [{'name': 'SNDXAHER', 'offsets': [33]}]
                       for item in rows), label + '-native')
            self.check(len(rows) == count and all(item['anchor'] and item['anchor']['position'] == item['position'] and
                       item['anchor']['scale'] == item['scale'] and item['attachment'] == item['anchor']['attachment']
                       for item in rows), label + '-attached')
        self.check(not any(re.search('英雄升级|可学习技能', text) for text in observation['feedback']), label + '-no-tutorial')

    def sounds(self, observation, count, label):
        sounds = observation['modelSounds']
        nodes = observation['soundNodes']
        played = observation['played']
        self.check(len(sounds) == count == len({sound['token'] for sound in sounds}) and
                   all(sound['key'] == 'model:AHER' and sound['atMs'] == 33 and sound['sequence'] == 0 for sound in sounds),
                   label + '-sound-events')
        self.check(len(nodes) == len(sounds) == count and all(node['token'] == event['token'] and node['node'] == 13 and
                   node['pivot'] == [0, -180799, 760873] and node['at'] == 33 and
                   node['root'] != node['position'] == at_fixed(event['origin']) for node, event in zip(nodes, sounds)),
                   label + '-event-node')
        self.check(len(played) == count and all(clip['spatial'] and clip['pitchMilli'] == 1000 and clip['path'] == SOUND and
                   clip['identity'] == event['token'] + ':0:AHER:33' and at_fixed(clip['source']) == at_fixed(event['origin'])
                   for clip, event in zip(played, sounds)), label + '-spatial-audio')
        self.check(not observation['errors'] and observation['prepared'] > 0 and observation['unlocked'] and
                   all(event['kind'] != 'skillSound' for event in observation['events']), label + '-platform')

    def rendered(self, result, actor, count):
        self.models(result['initial'], actor, count, 'spawn')
        self.models(result['visible'], actor, count, 'render')
        self.sounds(result['visible'], count, 'render')
        sample = result.get('sample') or {}
        self.check(sample.get('roots') == count and sample.get('pixels', 0) >= 4 and sample.get('maximum', 0) > 12, 'gpu-pixels')
        rows = result['visible']['items']
        sounds = result['visible']['modelSounds']
        self.check(len(rows) == len(sounds) == count and all(item['soundToken'] == event['token']
                   for item, event in zip(rows, sounds)), 'sound-anchors')

    def quick(self, label, kind, points):
        result = self.record(label, 'levelQuick', kind)
        first, samples = result['first'], result['samples']
        shown = points > 0 and first['hp'] > 0
        self.check(first['points'] == points and all((row['display'] or {}).get('visible') is shown and
                   not row['display']['errors'] and all(bool(rect) == shown for rect in row['rects'][1:]) for row in samples),
                   label + '-visibility')
        if shown:
            self.check(quick_anchors(first), label + '-geometry')
            self.check(all(row['display'] and row['display']['model'] == QUICK and row['display']['sequence'].lower() == 'cast' and
                       row['count'] == str(points) and row['display']['count'] == points and row['display']['pixels'] > 0
                       for row in samples), label + '-cast')
            self.check(first['art'] and first['art']['different'] == 0 and first['art']['pixels'] > 0, label + '-overlay')
            self.check(any(row['pixels'] and 0 < row['pixels']['pixels'] < row['pixels']['width'] * row['pixels']['height']
                           for row in samples), label + '-transparent')
            if kind in ['loop', 'motion']:
                checksums = {row['pixels']['checksum'] for row in samples if row['pixels']}
                instances = {(row['display'] or {}).get('instance') for row in samples}
                self.check(len(checksums) > 1 and len(instances) == 1 and None not in instances, label + '-animation')
                if kind == 'loop':
                    times = [round(row['display']['animationMs']) for row in samples if row['display']]
                    self.check(len(times) > 2 and (times[-1] - times[0] >= 2000 or
                               any(b < a for a, b in zip(times, times[1:]))), label + '-loop')
        return first

    def recovery(self):
        restore = self.record('restore', 'levelRestore')
        proof = restore['proof']
        self.check(proof['before'] == proof['restored'] and proof['expected'] == proof['actual'] and
                   proof['originalSha256'] == proof['restoredSha256'] and len(proof['originalSha256']) == 6, 'checkpoint')
        before = self.row['impact']['panel']['players'][0]
        after = restore['panel']['players'][0]
        self.check(all(before[key] == after[key] for key in ['level', 'xp', 'points', 'ultimate']) and
                   restore['panel']['hud']['points'] == str(after['points']), 'restored-panel')
        state = restore['after']
        self.check(not state['models'] and not state['items'] and not state['events'] and not state['modelSounds'] and
                   state['played'] == restore['before']['played'], 'no-replay')

    def attack(self, double):
        if double:
            self.button('skills')
            self.button('learn-3')
            self.button('back')
        else:
            self.quick('initial', 'loop' if not self.mobile else 'motion', 1)
        self.command('cast-3' if double else 'attack', 't' if double else 'a')
        self.tap(self.row['arena']['point'])
        result = self.record('impact', 'levelImpact')
        self.shot(self.row['case'] + '-level')
        events = result['events']
        self.check(level_events(events) == ([(1, 7, True), (1, 8, True)] if double else [(1, 2, True)]), 'crossings')
        self.check({e['frame'] for e in events if e['kind'] in ('level', 'death')} == {result['panel']['frame']} and
                   [e['kind'] for e in events if e['kind'] in ('cast', 'strike', 'death', 'impact')] ==
                   (['cast', 'death', 'impact'] if double else ['strike', 'death']) and
                   result['order']['target'] == self.row['arena']['target'], 'actual-kill')
        self.rendered(result, 1, 2 if double else 1)
        self.models(result['repeated'], 1, 2 if double else 1, 'same-frame')
        self.sounds(result['repeated'], 2 if double else 1, 'same-frame')
        self.level_panel(result['panel'], *((8, 3800, 7) if double else (2, 200, 2)))
        self.recovery()
        self.shot(self.row['case'] + '-restored')
        if double:
            self.quick('earned', 'still', 7)
            return ['pick', 'learn', 'cast']
        focus = self.quick('earned', 'focus', 2)
        self.tap(focus['point'])
        selected = self.quick('focused', 'still', 2)
        self.check(focus['camera'] != selected['camera'] == selected['position'] and selected['selected'] == 1, 'focus-hero')
        self.button('skills')
        for slot in [0, 2]:
            self.button('learn-' + str(slot))
        spent = self.quick('spent', 'still', 0)
        self.check(spent['skills'] == [1, 0, 1, 0], 'learn-after-upgrade')
        self.shot('spent')
        return ['pick', 'attack', 'learn', 'learn']

    def timeline(self):
        result = self.record('timeline', 'levelTimeline')
        below = result['below']['xp']
        self.check(not result['below']['events'] and not result['below']['models'] and
                   below['value'] == '199' and below['max'] == '200', 'below-threshold')
        self.check(level_events(result['begin']['events']) == [(1, 2, False), (1, 3, False), (1, 4, True)], 'single-grant')
        for key, elapsed in [('begin', 0), ('early', 32), ('sound', 33), ('moved', 600), ('last', 1866), ('end', 1867), ('later', 2000)]:
            sample = result[key]
            self.models(sample, 1, int(elapsed < 1867), key)
            self.sounds(sample, int(elapsed >= 33), key)
            if elapsed < 1867:
                self.check([item['elapsed'] for item in sample['items']] == [elapsed], key + '-age')
        beginning, moving = result['begin']['items'], result['moved']['items']
        self.check(beginning and moving and beginning[0]['position'] != moving[0]['position'], 'follow-motion')
        before, after = result['below']['quick'], result['begin']['quick']
        self.check(before and after and before['instance'] == after['instance'] and
                   before['animationMs'] == after['animationMs'], 'quick-uninterrupted')
        self.level_panel(self.record('panel', 'rewardState'), 4, 900, 4, below)
        self.quick('multi', 'motion', 4)
        self.shot('multiple-levels')
        maximum = self.record('cap', 'levelMaximum')
        levels = [(1, n, n == 25) for n in range(5, 26)]
        self.check(level_events(maximum['before']['events'])[-21:] == levels and
                   maximum['before']['events'] == maximum['after']['events'] and maximum['before']['models'] == maximum['after']['models'] == 1
                   and maximum['panel']['players'][0]['xp'] == 32400, 'level-cap')
        return ['pick']

    def visibility(self):
        sight = self.record('sight', 'levelEnemy')
        self.shot('enemy-visible')
        self.rendered(sight, 2, 1)
        states = self.record('visibility', 'levelFog')
        for stage, visible in [('lost', False), ('hidden', False), ('restored', True)]:
            state = states[stage]
            self.check(state['visible'] == state['rendered'] == visible and not state['models'] and not state['items'], stage + '-vision')
            self.sounds(state, 1, stage)
        self.check(level_events(states['hidden']['events']) == [(2, 2, True), (2, 3, True)], 'hidden-enemy-level')
        dead = self.quick('dead', 'death', 1)
        self.check(not dead['hp'] and self.row['dead']['death']['target'] == 1, 'hero-death')
        self.shot('death')
        revived = self.record('revive', 'revivePixels')
        self.shot('revived')
        self.check(revived['hp'] > 0 and revived['at'] == [revived['frame']], 'revive-timer')
        self.check(revived['count'] == revived['again'] == 1 and revived['target'] == 1 and
                   revived['point'] == 'origin' and revived['model'] == r'abilities\spells\human\revivehuman\revivehuman.mdx', 'revive-model')
        self.check(revived.get('sample', {}).get('pixels', 0) >= 4 and revived['sample']['maximum'] > 12, 'revive-pixels')
        return ['pick']

    def scenario(self, device, name):
        self.mobile = device != 'pc'
        self.row = {'device': device, 'case': name, 'viewport': DEVICES[device], 'checks': {}, 'screenshots': {}, 'passed': False}
        self.report['cases'].append(self.row)
        try:
            double = name == 'double'
            draft = self.record('draft', 'rewardDraft' if double else 'reset', 'sniper' if double else 'sven')
            self.tap(draft['tavern'])
            self.button('pick-sniper' if double else 'pick-sven')
            arena = self.record('arena', 'levelArena', name)
            self.check(arena['identity'].endswith(self.report['build']['hashes']['/combat.json']) and
                       arena['clip'] == [{'key': WAV_HASH, 'path': SOUND, 'ready': True}], 'original-audio')
            commands = self.timeline() if name == 'timeline' else self.visibility() if name == 'visibility' else self.attack(double)
            trace = self.record('trace', 'trace')
            ops = trace['operations']
            self.check([op['type'] for op in ops] == commands and all(0 < op['bytes'] <= 20 and op['actor'] == 0 for op in ops), 'orders')
            self.check(trace['pointers'] and all(p['trusted'] and p['kind'] == ('touch' if self.mobile else 'mouse')
                                                for p in trace['pointers']), 'trusted-pointer')
            if not self.mobile and name in ['attack', 'double']:
                self.check(any(k['trusted'] and k['key'] == ('t' if double else 'a') for k in trace['keys']), 'trusted-key')
            self.check(not trace['errors'] and not trace['lateAssetRequests'], 'client')
            self.row['passed'] = all(self.row['checks'].values())
        except Exception:
            self.row['error'] = traceback.format_exc()
            self.check(False, 'exception')
            self.record('trace', 'trace')
            self.shot(name + '-failure')
        self.save()
        print(json.dumps({'device': device, 'case': name, 'failures': [k for k, ok in self.row['checks'].items() if not ok],
                          'error': self.row.get('error')}), flush=True)

    def run(self, devices):
        self.report['devices'] = devices
        self.start(devices[0])
        for device in devices:
            width, height = DEVICES[device]
            self.browser('set', 'viewport', width, height)
            self.browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 8000)
            for name in ['attack', 'double', 'timeline', 'visibility']:
                self.scenario(device, name)
        self.report['passed'] = all(row['passed'] for row in self.report['cases'])
        self.report['checks'] = sum(len(row['checks']) for row in self.report['cases'])
        self.report['screenshots'] = sum(len(row['screenshots']) for row in self.report['cases'])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--label', choices=['red', 'check', 'final'], default='final')
    parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
    args = parser.parse_args()
    page = LevelBrowser(args.label)
    try:
        page.run(args.devices)
    except Exception:
        page.report['error'] = traceback.format_exc()
        log = page.runtime / 'host.log'
        if log.exists():
            page.report['host'] = log.read_text()[-2048:]
    finally:
        page.stop()
        page.save()
    print(json.dumps({'passed': page.report['passed'], 'cases': len(page.report['cases']),
                      'failures': len(page.report['failures']), 'error': page.report.get('error')}))
    raise SystemExit(0 if page.report['passed'] else 1)


if __name__ == '__main__':
    main()
