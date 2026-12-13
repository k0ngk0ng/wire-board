import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import traceback

sys.dont_write_bytecode = True
from registered_hero_browser import ASSETS, DEVICES, HeroBrowser

BLUE = r'units\demon\felgaurdblue\felgaurdblue.mdx'
RED = r'units\demon\felgaurd\felgaurd.mdx'
MODEL = r'war3mapimported\battlecrycaster.mdx'
ICON = r'replaceabletextures\commandbuttons\btnsvengs.blp'
SOUND = r'abilities\spells\nightelf\battleroar\battleroar.wav'
ASSET_HASHES = {
    BLUE: '16a277b2e2ad98cd76192bd6181b5823141e3a9a123458689aea134c76e1c733',
    BLUE.replace('.mdx', '_portrait.mdx'): '3d78661fc032acc99375bf8380065f6c226b9e29b29db013672cf93109688d01',
    RED: '119dd5ab7ec8d574b1fb424e9dd033d5b6a727730c55ab5fad4042c7e77566a2',
    RED.replace('.mdx', '_portrait.mdx'): 'a8d7c0b14108390d365af1ec272b1cf0474a11538f8491cbeeaaed409f9e3d71',
    MODEL: 'cc11eb4d4e615c2db85f244fa7f377c66845c6ed7e6b7cfd690b939c7955a019',
    ICON: '016289e7c7b9b766d490a8b5d79f1a635d5870f3ba66b5bc9f9b768a4dfc111f',
    SOUND: '5be51827871ae4f549390cffade654f98b61302e70c31aeafa0fe4ca1ac8d42f'
}


def at_fixed(origin):
    return [math.floor(origin[key] * 256 + 0.5) for key in ['x', 'y', 'z']]


def rendered(sample):
    return sample and sample['roots'] == 1 and sample['pixels'] >= 4 and sample['maximum'] > 12


class StrengthBrowser(HeroBrowser):
    scenarios = ('plain', 'scepter', 'scepter-expiry', 'enemy', 'hidden')

    def __init__(self, label, directory='sven-strength'):
        super().__init__(directory, 'sven', 'H001', '')
        self.combat_case = directory == 'sven-combat'
        self.out = self.out / label
        self.out.mkdir(parents=True, exist_ok=True)
        self.runtime = Path(tempfile.mkdtemp(dir=self.out, prefix='run-'))
        self.report.update(failures=[], scope='Local Three.js, game audio bridge, controlled fifty millisecond rule frames and Chromium touch emulation.')

    def start(self, first):
        for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
            (self.runtime / name).mkdir(exist_ok=True)
        self.env = dict(os.environ, HOME=str(self.runtime / 'home'), TMPDIR=str(self.runtime / 'tmp'),
                        XDG_CACHE_HOME=str(self.runtime / 'cache'), XDG_CONFIG_HOME=str(self.runtime / 'config'),
                        AGENT_BROWSER_HOME=str(self.runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s',
                        AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(self.out))
        self.session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'svencombat' if self.combat_case else 'svenstrength'],
                                               cwd=self.runtime, env=self.env, text=True).strip()
        with (self.runtime / 'host.log').open('w') as log:
            self.host = subprocess.Popen(['node', str(Path(__file__).with_name('sven_strength_host.mjs').resolve()), *(['--combat'] if self.combat_case else [])],
                                         cwd=self.runtime, env=self.env, text=True, stdout=subprocess.PIPE, stderr=log)
            build = json.loads(self.host.stdout.readline())
        self.report['build'] = build
        self.origin = build['origin']
        assert self.origin.startswith('http://127.0.0.1:')
        for name in ['combat.json', 'manifest.json']:
            assert hashlib.sha256((ASSETS / name).read_bytes()).hexdigest() == build['hashes']['/' + name]
        manifest = json.loads((ASSETS / 'manifest.json').read_bytes())['assets']
        self.report['assets'] = {name: manifest.get(name) for name in ASSET_HASHES}
        for name, digest in ASSET_HASHES.items():
            assert digest == manifest[name]['sha256'] == hashlib.sha256((ASSETS / manifest[name]['file']).read_bytes()).hexdigest()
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

    def panel(self, view, actor, attack, bonus, buff, label):
        panel = view['panel']
        self.check(panel.get('selection') == view['players'][actor]['id'] and panel.get('value') == '-'.join(map(str, attack))
                   and view['players'][actor]['attack'] == attack, label + '-attack')
        self.check((panel.get('bonus'), panel['color']) == (('+' + str(bonus), 'rgb(0, 255, 0)') if bonus else (None, None)), label + '-bonus')
        base = [40, 58] if actor == 2 else self.white
        white = ' - '.join(map(str, base))
        self.check(panel.get('base') == white and panel.get('text', '').startswith(white), label + '-white')
        icons = [s for s in panel['status'] if s['buff'] in ['B009', 'B0HO', 'B0HE']]
        self.check([s['buff'] for s in icons] == ([buff] if buff else []) and all(s['path'] == ICON and s['different'] == 0
                   and s['pixels'] > 0 for s in icons), label + '-status')

    def appearance(self, view, model, label, selected=True):
        self.check(view['visible'] and view['rendered'] and view.get('body') == model and
                   view.get('id') == ('H001' if model == BLUE else 'H0CQ'), label + '-body')
        if selected:
            self.check(view.get('portrait') == model.replace('.mdx', '_portrait.mdx'), label + '-portrait')

    def audio(self, effects, count, label):
        sounds, nodes, played = effects['sounds'], effects['nodes'], effects['played']
        self.check(len(sounds) == len(nodes) == len(played) == count and all(
            e['key'] == 'model:ABTR' and e['atMs'] == 0 and e['sequence'] == 0 and
            node['token'] == e['token'] and node['at'] == 0 and node['position'] == at_fixed(e['origin']) and
            clip['spatial'] and clip['path'] == SOUND and at_fixed(clip['source']) == node['position'] and
            clip['identity'] == e['token'] + ':0:ABTR:0' for e, node, clip in zip(sounds, nodes, played)), label + '-sound')
        self.check(not effects['errors'] and effects['unlocked'] and effects['prepared'] > 0 and not effects['events'], label + '-platform')

    def cast(self, arena, remote, hidden, scepter):
        actor, source = arena['actor'], arena['source']
        if remote:
            self.record('remote', 'strengthRemote', hidden)
        else:
            self.command('skills', 'o')
            self.command('learn-3', 'r')
            self.button('back')
            self.browser('wait', '[data-command="cast-3"]:not([disabled])', '--timeout', 7000)
            self.command('cast-3', 'r')
        result = self.record('timeline', 'strengthCast')
        points, frame = result['points'], result['cast']['frame']
        start = points['0']['players'][actor]
        self.check(start['points'] == 5 and start['ultimate'] == 1 and start['level'] == 6 and
                   start['cooldown'] == frame + 1600 and start['maxMana'] - start['mana'] == 10000, 'cast-cost')
        if not remote:
            mask = result.get('mask') or {}
            self.check(mask.get('until') == frame + 1600 and mask.get('pixels', 0) > 0, 'cooldown-mask')
        self.flat = 9 if self.row['case'] == 'scepter-expiry' else 0
        self.white = [83, 85] if scepter else [73, 75]
        self.base = [value + self.flat for value in self.white]
        self.bonus = (84 if scepter else 74) + self.flat
        self.boost = [value + self.bonus for value in self.white]
        if self.flat:
            self.check(arena['initial']['players'][actor].get('weapon') == 'I045', 'fixed-damage-item')
            self.panel(arena['initial'], actor, self.base, self.flat, None, 'fixed-base')
        self.buff = 'B0HO' if scepter else 'B009'
        self.check(arena['initial']['players'][actor]['attack'] == self.base, 'base')
        for offset in (0, 5, 6, 7):
            view, label = points[str(offset)], 'frame-' + str(offset)
            self.check(view['frame'] == frame + offset and view['players'][actor]['attack'] == (self.boost if offset == 7 else self.base),
                       label + '-damage')
            if hidden:
                self.check(not view['visible'] and not view['rendered'], label + '-hidden')
            else:
                self.appearance(view, BLUE if offset < 6 else RED, label)
            count = int(offset == 7 and not hidden)
            self.check(view['effects']['models'] == len(view['effects']['items']) == count, label + '-instances')
        visible, painted = result['visible'], result['painted']
        effects = visible['effects']
        self.audio(painted['effects'], int(not hidden), 'cast')
        if hidden:
            self.check(not result.get('bodyPixels') and not result.get('sample') and not effects['models'], 'hidden')
            return
        self.panel(painted, actor, self.boost, self.bonus, self.buff, 'caster')
        self.check(painted['portraitFrames'] > visible['portraitFrames'] and painted['elapsed'] != visible['elapsed'], 'portrait-moves')
        self.check(rendered(result['bodyPixels']), 'body-pixels')
        self.check(rendered(result.get('sample')), 'effect-pixels')
        items = effects['items']
        self.check(len(items) == 1 and all(item['phase'] == 'godsStrength' and item['point'] == 'overhead' and
                   item['source'] == item['target'] == source and item['path'] == MODEL and item['oneShot'] and
                   item['nonLooping'] and item['sequence'].lower() == 'birth' and item['interval'] == [1000, 1867] and
                   item['tracks'] == [{'name': 'SNDXABTR', 'offsets': [0]}] for item in items), 'original-effect')
        self.check(len(items) == 1 and all(item['anchor'] and item['anchor']['position'] == item['position'] and
                   item['anchor']['name'] == item['attachment'] and abs(item['anchor']['pivot'][2] - 166.157) < .01 and
                   item['anchor']['scale'] == item['scale'] for item in items), 'overhead')
        self.check(painted['players'][1 - actor]['attack'] == arena['initial']['players'][1 - actor]['attack'], 'enemy-unaffected')

    def ally_panel(self, view, active, label):
        self.panel(view, 2, [65, 83] if active else [40, 58], 25 if active else 0, 'B0HE' if active else None, label)

    def allies(self, scepter):
        ally = self.record('ally', 'strengthAlly')
        self.tap(ally)
        radius = self.record('radius', 'strengthRadius')
        for name, view in radius['ranges'].items():
            active = scepter and int(name) in [17, 47, 48, 87, 126, 137, 167]
            if name in ('47', '48', '87'):
                caster, ally = view['players'][0], view['players'][2]
                self.check(ally['x'] - caster['x'] == (923 if name == '47' else 924)*256 and ally['y'] == caster['y'], 'radius-' + name)
            self.check(view['frame'] == self.row['timeline']['cast']['frame'] + int(name), 'scan-' + name)
            self.ally_panel(view, active, 'ally-' + name)
            self.check(view['players'][0]['attack'] == self.boost, 'caster-' + name)
        if scepter:
            self.shot('ally')
        self.tap(radius['point'])
        state = self.record('caster', 'strengthView')
        self.panel(state, 0, self.boost, self.bonus, self.buff, 'reselect')
        data = self.record('checkpoint', 'strengthRestore')
        proof, after = data['proof'], data['after']
        self.check(proof['before'] == proof['restored'] and proof['expected'] == proof['actual'] and
                   proof['originalSha256'] == proof['restoredSha256'] and proof['visibleBefore'] == proof['visibleRestored'], 'checkpoint')
        self.appearance(after, RED, 'restored')
        self.panel(after, 0, self.boost, self.bonus, self.buff, 'restored')
        self.check(after['players'][2]['attack'] == ([65, 83] if scepter else [40, 58]) and
                   all(after['players'][0].get(field) == state['players'][0].get(field)
                       for field in ['ultimate', 'points', 'item', 'level', 'cooldown']), 'restored-state')
        self.check(not after['effects']['models'] and data['before']['effects']['nodes'] == after['effects']['nodes'] and
                   data['before']['effects']['played'] == after['effects']['played'], 'no-replay')

    def end(self, name, scepter):
        frame = self.row['timeline']['cast']['frame']
        if name == 'scepter':
            death = self.record('death', 'strengthDeath')
            self.check(death.get('event', {}).get('target') == self.row['arena']['source'] and
                       death.get('path') == death.get('corpse') == RED and death.get('sequence', '').lower().startswith('death')
                       and rendered(death['sample']), 'death-model')
            self.check(frame + 167 < death['after']['frame'] < frame + 207 and death['after']['players'][0]['attack'] == self.base, 'death-self')
            self.check(death['after']['players'][2]['attack'] == [65, 83], 'death-aura')
            until = 247
            self.shot('death')
        else:
            expiry = self.record('expiry', 'strengthExpiry')
            self.check(expiry['last']['frame'] == frame + 499 and expiry['end']['frame'] == frame + 500, 'expiry')
            self.appearance(expiry['last'], RED, 'last')
            self.appearance(expiry['end'], BLUE, 'end')
            self.panel(expiry['last'], 0, self.boost, self.bonus, self.buff, 'last')
            self.panel(expiry['end'], 0, self.base, self.flat, None, 'end')
            self.shot(name + '-expired')
            until = 567
        if scepter:
            self.tap(self.record('allyAgain', 'strengthAlly'))
            self.ally_panel(self.record('remaining', 'strengthView'), True, 'remaining')
            for offset in (until - 1, until):
                view = self.record('remaining' + str(offset), 'strengthAt', offset)
                self.check(view['frame'] == frame + offset, 'remaining-frame-' + str(offset))
                self.ally_panel(view, offset < until, 'remaining-' + str(offset))
                self.shot(name + '-aura-' + str(offset))

    def scenario(self, device, name):
        self.mobile = device != 'pc'
        self.row = {'device': device, 'case': name, 'viewport': DEVICES[device], 'checks': {}, 'screenshots': {}, 'passed': False}
        self.report['cases'].append(self.row)
        try:
            remote, hidden, scepter = name in ['enemy', 'hidden'], name == 'hidden', name.startswith('scepter')
            hero = 'sniper' if remote else 'sven'
            draft = self.record('draft', 'rewardDraft', hero)
            self.tap(draft['tavern'])
            self.button('pick-' + hero)
            arena = self.record('arena', 'strengthArena', name)
            self.check(arena['identity'].endswith(self.report['build']['hashes']['/combat.json']) and
                       arena.get('clip') == [{'key': ASSET_HASHES[SOUND], 'path': SOUND, 'ready': True}], 'original-audio')
            if remote and not hidden:
                if self.mobile:
                    self.tap(arena['allyPoint'])
                self.tap(arena['point'])
            self.cast(arena, remote, hidden, scepter)
            self.shot(name)
            if remote:
                view = self.record('fog', 'strengthFog', not hidden)
                if hidden:
                    self.appearance(view, RED, 'revealed', False)
                    self.audio(view['effects'], 0, 'revealed')
                else:
                    self.check(not view['visible'] and not view['rendered'], 'lost')
                self.check(not view['effects']['models'] and not view['effects']['items'], 'no-effect')
            else:
                if name != 'scepter-expiry':
                    self.allies(scepter)
                self.end(name, scepter)
            trace = self.record('trace', 'trace')
            ops = trace['operations']
            self.check([op['type'] for op in ops] == (['pick'] if remote else ['pick', 'learn', 'cast']) and
                       all(0 < op['bytes'] <= 20 and op['actor'] == 0 for op in ops), 'orders')
            self.check(trace['pointers'] and all(p['trusted'] and p['kind'] == ('touch' if self.mobile else 'mouse')
                                                for p in trace['pointers']), 'trusted-pointer')
            if not self.mobile and not remote:
                self.check([k['key'] for k in trace['keys'] if k['trusted']] == ['o', 'r', 'r'], 'trusted-keys')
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
            for name in self.scenarios:
                self.scenario(device, name)
        self.report['passed'] = all(row['passed'] for row in self.report['cases'])
        self.report['checks'] = sum(len(row['checks']) for row in self.report['cases'])
        self.report['screenshots'] = sum(len(row['screenshots']) for row in self.report['cases'])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--label', choices=['red', 'native-red', 'check', 'final'], default='final')
    parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
    args = parser.parse_args()
    page = StrengthBrowser(args.label)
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
