import argparse
import json
import os
from pathlib import Path
import statistics
import subprocess
import sys
import tempfile
import traceback

sys.dont_write_bytecode = True
from registered_hero_browser import HeroBrowser

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/edge-pan'
OUT.mkdir(parents=True, exist_ok=True)


class EdgeBrowser(HeroBrowser):
    def __init__(self, label):
        super().__init__('edge-pan', 'sven', 'H001', '')
        self.out = OUT / label
        self.out.mkdir(exist_ok=True)
        self.runtime = Path(tempfile.mkdtemp(dir=OUT, prefix='session-'))
        self.report.update({'failures': [], 'speedPerAxis': 3000, 'inputToFrame': 'trusted mouse event timestamp to actual WebGL world draw submission', 'physicalTouchObserved': False})
        self.embedded = False

    def start(self):
        for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
            (self.runtime / name).mkdir(exist_ok=True)
        self.env = dict(os.environ, HOME=str(self.runtime / 'home'), TMPDIR=str(self.runtime / 'tmp'), XDG_CACHE_HOME=str(self.runtime / 'cache'), XDG_CONFIG_HOME=str(self.runtime / 'config'), AGENT_BROWSER_HOME=str(self.runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(self.out))
        self.session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'edgepan'], cwd=self.runtime, env=self.env, text=True).strip()
        with (self.out / 'host.log').open('w') as log:
            self.host = subprocess.Popen(['node', str(ROOT / 'games/dota/tests/edge_pan_host.mjs')], cwd=self.runtime, env=self.env, text=True, stdout=subprocess.PIPE, stderr=log)
            setup = json.loads(self.host.stdout.readline())
        self.origin = setup['origin']
        assert self.origin.startswith('http://127.0.0.1:')
        self.report['build'] = setup
        self.browser('set', 'viewport', 1280, 720)
        self.load(False)

    def load(self, embedded):
        self.embedded = embedded
        self.prefix = 'window.frames[0]' if embedded else 'window'
        self.browser('open', self.origin+('/room' if embedded else '/'))
        self.wait('!!'+self.prefix+'?.edgePan?.ready()&&!!'+self.prefix+'.dota', 110000)
        self.endpoint = self.browser('get', 'cdp-url')

    def wait(self, source, timeout=10000):
        self.browser('wait', '--fn', source, '--timeout', timeout)

    def edge(self, name, *values):
        return self.evaluate(self.prefix+'.edgePan.'+name+'('+','.join(map(json.dumps, values))+')')

    def move(self, x, y):
        self.browser('mouse', 'move', int(x), int(y))

    def check(self, condition, label):
        if not condition:
            self.report['failures'].append(label)

    def sample(self, label, target, direction, zoom=1650, frames=12, center=True, origin=None):
        if center:
            w, h = self.edge('state')['layout']['viewport']
            self.move(w//2, h//2)
        before = self.edge('begin', zoom, origin or [0, 0])
        if target is not None:
            self.move(*target)
        observed = self.edge('finish', frames)
        measured = [entry for entry in observed['rows'] if entry['events'] or target is None][1:]
        assert measured, label
        elapsed = sum(entry['elapsed'] for entry in measured)
        rates = [round(sum(entry[k] for entry in measured)*1000/elapsed, 3) for k in ['dx', 'dy']]
        intervals = [b['time']-a['time'] for a, b in zip(measured, measured[1:])]
        row = {'case': label, 'position': target, 'start': before, 'rate': rates, 'expected': [3000*x for x in direction],
               'meanIntervalMs': statistics.mean(intervals), 'maxIntervalMs': max(intervals), 'revisions': sum(entry['changed'] for entry in measured),
               'latencyMs': observed['renders'][0]['inputToRender'] if observed['renders'] else None}
        self.report['cases'].append(row)
        (self.out / (label+'.json')).write_text(json.dumps(observed, indent=2)+'\n')
        self.check(all(abs(a-b) < 0.5 for a, b in zip(rates, row['expected'])), label+' speed')
        self.check(all(event['trusted'] for event in observed['events']), label+' trusted')
        if not any(direction):
            self.check(row['revisions'] == 0, label+' idle')
        else:
            self.check(row['revisions'] == len(measured), label+' continuity')
            self.check(row['latencyMs'] is not None and row['latencyMs'] < 120, label+' latency')
        self.save()
        return observed

    def run(self):
        self.sample('idle', None, [0, 0])
        self.sample('window-frame', [161, 345], [-1, 0])
        self.sample('window-margin', [2, 345], [0, 0], zoom=0, center=False)
        self.sample('hud-seam', [640, 505], [0, 0])
        self.mobile = False
        self.button('fullscreen')
        self.wait('document.fullscreenElement!==null')
        self.wait('window.edgePan.state().fullscreen')
        self.browser('screenshot', self.out / 'fullscreen.png')
        self.sample('fullscreen-left', [1, 360], [-1, 0])
        self.sample('fullscreen-right', [1279, 360], [1, 0])
        self.report['cadence'] = self.edge('cadence')
        self.check(all(abs(row['target'][0]-3000)<0.1 and abs(row['target'][1])<0.1 for row in self.report['cadence']), 'frame rate invariance')
        self.sample('exit', [640, 360], [0, 0], zoom=0, center=False)
        self.sample('top', [640, 0], [0, 1])
        self.sample('bottom', [640, 719], [0, -1])
        self.sample('corner', [1279, 0], [1, 1])
        self.sample('zoomed-in', [1, 360], [-1, 0], zoom=700)
        self.sample('zoomed-out', [1279, 360], [1, 0], zoom=3000)
        self.sample('map-limit', [1279, 360], [0, 0], origin=[8192, 0])
        self.move(640, 360)
        self.browser('mouse', 'down', 'left')
        self.sample('selection', [1279, 360], [0, 0], center=False)
        self.browser('mouse', 'up', 'left')
        self.move(640, 360)
        self.button('pointer-lock')
        self.wait('document.pointerLockElement!==null')
        locked = self.sample('locked-right', [1279, 360], [1, 0], center=False)
        self.check(locked['state']['locked'] and locked['state']['virtual']['x'] >= 1584, 'locked pointer position')
        self.browser('screenshot', self.out / 'pointer-lock.png')
        self.browser('press', 'Escape')
        self.wait('!document.pointerLockElement')
        self.sample('unlocked', None, [0, 0], zoom=0, center=False)
        if self.edge('state')['fullscreen']:
            self.browser('press', 'Escape')
            self.wait('!document.fullscreenElement')
        self.browser('set', 'viewport', 1024, 768)
        self.wait('window.dota.inspectLayout().viewport[0]===1024')
        self.sample('resized', None, [0, 0], zoom=0, center=False)
        self.sample('four-three', [1023, 384], [1, 0])
        self.move(512, 384)
        self.edge('begin', 1650, [0, 0])
        self.mobile = True
        self.tap([1023, 384])
        touch = self.edge('finish', 12)
        self.report['touch'] = touch
        self.check(not any(row['changed'] for row in touch['rows']), 'touch')
        self.mobile = False
        self.browser('set', 'viewport', 1440, 900)
        self.load(True)
        for mode in ['page', 'native']:
            snapshot = self.edge('room', mode)
            self.check(not snapshot['fullscreen'] and snapshot['room'] == mode, 'platform '+mode)
            self.sample('platform-'+mode, [1439, 450], [1, 0])
        self.sample('platform-stop', [720, 450], [0, 0], zoom=0, center=False)
        self.browser('screenshot', self.out / 'platform-frame.png')
        self.report['passed'] = not self.report['failures']


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--label', choices=['red', 'check', 'final'], default='final')
    args = parser.parse_args()
    page = EdgeBrowser(args.label)
    try:
        page.start()
        page.run()
    except Exception:
        page.report['error'] = traceback.format_exc()
        try:
            page.report['failureState'] = page.edge('state')
            page.browser('screenshot', page.out / 'failure.png')
        except Exception:
            page.report['diagnosticError'] = traceback.format_exc()
    finally:
        page.stop()
        page.save()
    print(json.dumps({key:page.report.get(key) for key in ['passed', 'error', 'failures']}))
    raise SystemExit(0 if page.report['passed'] else 1)


if __name__ == '__main__':
    main()
