import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import traceback

sys.dont_write_bytecode = True
from registered_hero_browser import DEVICES, HeroBrowser

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/camera-61'
OUT.mkdir(parents=True, exist_ok=True)
SCREENS = {'pc': DEVICES['pc'], 'wide': (1600, 900), 'cinema': (1680, 720), 'superwide': (2560, 720), **{key: value for key, value in DEVICES.items() if key != 'pc'}}


def read_json(path):
    return json.loads(path.read_bytes())


class CameraBrowser(HeroBrowser):
    def __init__(self, label):
        info = read_json(OUT / 'source.json')
        assert info['passed']
        super().__init__('camera-61', 'sven', 'H001', info['mapSha256'])
        self.out = OUT / label
        self.out.mkdir(exist_ok=True)
        self.runtime = Path(tempfile.mkdtemp(dir=OUT, prefix='session-'))
        self.report.update({'source': info, 'issues': [], 'samples': 0, 'pixels': 0, 'openPixels': 0, 'failedViews': 0, 'offMapEdges': 0, 'internalEdges': 0})

    def start(self, first):
        for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
            (self.runtime / name).mkdir(exist_ok=True)
        self.env = dict(os.environ, HOME=str(self.runtime / 'home'), TMPDIR=str(self.runtime / 'tmp'), XDG_CACHE_HOME=str(self.runtime / 'cache'), XDG_CONFIG_HOME=str(self.runtime / 'config'), AGENT_BROWSER_HOME=str(self.runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(self.out))
        self.session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'camera'], cwd=self.runtime, env=self.env, text=True).strip()
        with (self.out / 'host.log').open('w') as log:
            self.host = subprocess.Popen(['node', str(ROOT / 'games/dota/tests/camera_bounds_host.mjs')], cwd=self.runtime, env=self.env, text=True, stdout=subprocess.PIPE, stderr=log)
            setup = json.loads(self.host.stdout.readline())
        self.origin = setup['origin']
        assert self.origin.startswith('http://127.0.0.1:')
        scene = ROOT / '.local/dota/assets/scene.w3x'
        assert hashlib.sha256(scene.read_bytes()).hexdigest() == self.report['source']['sceneSha256']
        self.report['build'] = setup
        self.browser('set', 'viewport', *SCREENS[first])
        self.browser('open', self.origin)
        self.browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
        assert not self.evaluate('document.querySelector("main").dataset.dotaError'), self.evaluate('document.querySelector(".dota-loading").textContent')
        self.endpoint = self.browser('get', 'cdp-url')
        self.wait('!!window.dota&&!!window.cameraBoundsProbe')

    def wait(self, expression):
        self.browser('wait', '--fn', expression, '--timeout', 10000)

    def camera(self, name, *args):
        return self.evaluate('window.cameraBoundsProbe.' + name + '(' + ','.join(map(json.dumps, args)) + ')')

    def control(self, command):
        if not self.mobile:
            self.button(command)
            return
        probe = ROOT / 'games/dota/tests/camera_bounds_touch.mjs'
        point = subprocess.check_output(['node', str(probe), self.endpoint, self.origin+'/', command], cwd=self.runtime, env=self.env, text=True, timeout=25)
        self.row.setdefault('touchControls', []).append(json.loads(point))

    def sweep(self, distance, extra=False):
        batch = self.camera('sweep', distance, extra)
        samples = batch.pop('records')
        failures = []
        bounds = self.report['source']['bounds']
        batch.update(distance=distance, samples=len(samples), extra=extra, failures=0)
        for sample in samples:
            self.report['samples'] += 1
            self.report['pixels'] += batch['width'] * batch['height']
            self.report['openPixels'] += sample['empty']
            self.report['offMapEdges'] += sample['uncovered']
            if sample['closest'] and not sample['uncovered']:
                self.report['internalEdges'] += 1
            view = sample['camera']
            x, y = view['center']
            u, v = sample['spot']
            errors = []
            wanted = [min(bounds[i+2], max(bounds[i], value)) for i, value in enumerate(sample['point'])]
            if [round(x*256), round(y*256)] != [round(v*256) for v in wanted]:
                errors.append('native-bounds')
            if round(view['axis'] * 256) != self.row['layout']['logical'][0] * 128:
                errors.append('off-axis')
            if not sample['clipped'] or not sample['area']:
                errors.append('minimap')
            if sample['uncovered'] or max(sample['edges']) > 0 or sample.get('display', sample)['empty']:
                errors.append('exposed-edge')
            if sample['critical'] and not (8 <= u <= self.row['layout']['logical'][0] - 8 and 55 <= v <= 895):
                errors.append('unreachable')
            if sample['critical'] and sample['pick'] != sample['id'].removeprefix('well'):
                errors.append('target-pick')
            if sample['shift'] > 0.02:
                errors.append('unstable')
            if view['distance'] != distance or view['fov'] != 50 or view['zoom'] != 1 or round(view['aspect'] * 1200) != self.row['layout']['logical'][0]:
                errors.append('projection')
            if view['groundError'] > 0.1:
                errors.append('ray')
            if round(view['angle']*1000) != 56000:
                errors.append('default-pitch')
            if sample['id'] == 'middle' and ([x, y] != [0, 0] or abs(view['angle'] - 56) > 0.001):
                errors.append('interior')
            if errors:
                failures.append(dict(sample, errors=errors))
        if failures:
            batch['failures'] = len(failures)
            self.report['failedViews'] += len(failures)
            self.report['issues'].append({'device': self.row['device'], 'distance': distance, 'errors': failures[:12]})
        batch['displayRechecks'] = [item['display'] for item in samples if 'display' in item]
        batch['exterior'] = sum(item['external'] for item in samples)
        batch['openPixels'] = sum(item['empty'] for item in samples)
        archive = self.out / (self.row['device'] + '-' + str(distance) + ('-edge' if extra else '') + '.json')
        archive.write_text(json.dumps(samples, separators=(',', ':')) + '\n')
        batch['file'] = archive.name
        self.row['batches'].append(batch)

    def minimap(self):
        rect = self.evaluate('(()=>{const r=document.querySelector(".dota-minimap").getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()')
        first = [round(rect[i]+rect[i+2]*0.22) for i in [0, 1]]
        second = [round(rect[i]+rect[i+2]*0.71) for i in [0, 1]]
        beyond = [round(rect[0]+rect[2]*1.2), first[1]]
        results = self.row['minimap'] = []

        def target():
            return [round(v) for v in self.camera('info')['center']]

        def check(label, ok, *state):
            result = {'case': label, 'passed': bool(ok), 'state': state}
            results.append(result)
            if not ok:
                self.report['issues'].append({'device': self.row['device'], **result})

        if self.mobile:
            for phase in ['touchEnd', 'touchCancel']:
                start, finish = [dict(x=x, y=y, id=1) for x, y in [first, second]]
                gesture = [{'type': 'touchStart', 'points': [start]}, {'type': 'touchMove', 'points': [finish]}, {'type': phase, 'points': []}]
                subprocess.run(['node', str(ROOT / 'games/dota/tests/touch_input.mjs'), self.endpoint, self.origin+'/', 'gesture', json.dumps(gesture)], cwd=self.runtime, env=self.env, check=True, timeout=25)
                moved = target()
                self.browser('mouse', 'move', *first)
                check(phase, moved[0] > 0 > moved[1] and moved == target(), moved)
                self.tap(first)
                moved = target()
                check(phase+'-retap', moved[0] < 0 < moved[1], moved)
            return

        def move(point):
            self.browser('mouse', 'move', *point)

        self.evaluate('window.cameraPointer=0;document.addEventListener("pointerdown",e=>window.cameraPointer=e.pointerId,true);0')
        self.tap(first)
        initial = target()
        move(second)
        check('tap-and-hover', initial == target() and initial[0] < 0 < initial[1], initial)
        for label, event in [
            ('retained', ''),
            ('exit', ''),
            ('blur', 'window.dispatchEvent(new Event("blur"))'),
            ('cancel', 'el.dispatchEvent(new PointerEvent("pointercancel",{pointerId:id,pointerType:"mouse",bubbles:true}))'),
            ('no-button', 'el.dispatchEvent(new PointerEvent("pointermove",{pointerId:id,pointerType:"mouse",buttons:0,bubbles:true,clientX:x,clientY:y}))'),
            ('other-pointer-lost', 'el.dispatchEvent(new PointerEvent("lostpointercapture",{pointerId:id+10,pointerType:"touch",bubbles:true}))'),
            ('escape', ''),
        ]:
            if label == 'escape' and self.evaluate('!!document.fullscreenElement'):
                continue
            move(first)
            self.browser('mouse', 'down', 'left')
            before = target()
            if label == 'exit':
                move(beyond)
            if label == 'escape':
                self.browser('press', 'Escape')
            if event:
                self.evaluate('(()=>{const el=document.querySelector(".dota-minimap"),id=window.cameraPointer,[x,y]='+json.dumps(second)+';'+event+';return true})()')
            move(second)
            after = target()
            held = self.evaluate('document.querySelector(".dota-minimap").hasPointerCapture(window.cameraPointer)')
            self.browser('mouse', 'up', 'left')
            move(first)
            active = label in ['retained', 'other-pointer-lost']
            check(label, held == active and (after[0] > 0 > after[1] if active else after == before) and after == target(), before, after, held)
        self.button('pointer-lock')
        self.wait('document.pointerLockElement!==null')
        move(first)
        self.browser('mouse', 'down', 'left')
        before = target()
        move(second)
        after = target()
        self.browser('mouse', 'up', 'left')
        move(first)
        check('locked-drag-release', before[0] < 0 < before[1] and after[0] > 0 > after[1] and target() == after, before, after, target())
        self.browser('press', 'Escape')
        self.wait('document.pointerLockElement===null')
        self.shot('minimap-release')
        outside = self.camera('outsideClick')
        move(outside['client'])
        self.browser('mouse', 'down', 'right')
        self.browser('mouse', 'up', 'right')
        check('outside-clear', outside['rgba'] == [0, 0, 0, 255], outside['rgba'])
        check('outside-no-command', outside['raw'][0] < -8192 and outside['outside'] and len(self.probe('trace')['operations']) == 1, outside)

    def run_view(self, device, extended):
        width, height = SCREENS[device]
        self.mobile = device not in ['pc', 'wide', 'cinema', 'superwide']
        self.row = {'passed': False, 'device': device, 'viewport': [width, height], 'batches': [], 'screenshots': {}}
        self.report['cases'].append(self.row)
        self.browser('set', 'viewport', width, height)
        self.wait('window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"')
        layout = self.evaluate('window.dota.inspectLayout()')
        self.row['layout'] = layout
        logical = 1600
        if self.out.name.startswith('widescreen'):
            logical = max(1600, 2 * ((width * 600 + height-1)//height))
            if not self.evaluate('!!document.fullscreenElement'):
                self.button('fullscreen')
            self.wait('window.dota.inspectLayout().logical[0]===' + str(logical))
            layout = self.evaluate('window.dota.inspectLayout()')
            self.row['layout'] = layout
        assert layout['logical'] == [logical, 1200]
        assert abs(layout['cameraAspectMillionths'] * 1200 - logical * 1000000) <= 600
        chosen = self.probe('reset', 'sven')
        self.shot('tavern')
        self.tap(chosen['tavern'])
        self.button('pick-sven')
        self.wait('window.dota.inspect().match.phase==="playing"')
        for distance in [700, 1650, 3000]:
            self.sweep(distance)
        if extended:
            for distance in [700, 1100, 1650, 2100, 2450, 2700, 3000]:
                self.sweep(distance, True)
        for place, distance in [('CT0', 1650), ('CT0', 3000), ('D00', 3000), ('northwest', 1650), ('southeast', 3000)]:
            location = self.camera('frame', place, distance)
            self.shot(place + '-' + str(distance))
            if place == 'CT0' and location['pick'] and location['pick']['type'] == 'ncop':
                self.tap(location['point'])
                self.browser('wait', '[data-command="fortify"]', '--timeout', 6000)
        if device == 'pc':
            for place in ['southwest', 'southeast', 'northwest', 'northeast']:
                self.camera('frame', place, 700)
                self.shot(place + '-near')
        move = self.camera('zoomAndPan')
        self.row['motion'] = move
        if move['minimum'] != 700 or move['maximum'] != 3000 or move['delta'] > 3 or move['inward']['center'] == move['second']['center']:
            self.report['issues'].append({'device': device, 'anchor': move})
        self.control('camera-reset')
        self.wait('window.dota.inspect().camera.distance===1650')
        self.control('zoom-in')
        self.wait('window.dota.inspect().camera.distance<1650')
        self.camera('frame', 'middle', 1650)
        if self.mobile:
            x, y = width // 2, height // 2
            gesture = [
                {'type':'touchStart', 'points':[{'id':1, 'x':x-32, 'y':y}, {'id':2, 'x':x+32, 'y':y}]},
                {'type':'touchMove', 'points':[{'id':1, 'x':x-52, 'y':y}, {'id':2, 'x':x+52, 'y':y}]},
                {'type':'touchMove', 'points':[{'id':1, 'x':x-72, 'y':y}, {'id':2, 'x':x+72, 'y':y}]},
                {'type':'touchEnd', 'points':[]},
            ]
            subprocess.run(['node', str(ROOT / 'games/dota/tests/touch_input.mjs'), self.endpoint, self.origin+'/', 'gesture', json.dumps(gesture)], cwd=self.runtime, env=self.env, check=True, timeout=25)
        else:
            self.browser('mouse', 'move', width // 2, height // 2)
            self.browser('mouse', 'wheel', -120)
        self.wait('window.dota.inspect().camera.distance<1650')
        self.row['zoom'] = self.camera('info')
        minimap = self.evaluate('(()=>{const r=document.querySelector(".dota-minimap").getBoundingClientRect();return [Math.round(r.left+2),Math.round(r.bottom-2)]})()')
        self.tap(minimap)
        self.wait('window.dota.inspect().camera.target[0]<-5000&&window.dota.inspect().camera.target[1]<-5000')
        self.shot('minimap')
        if device in ['pc', 'wide'] or self.mobile:
            self.minimap()
        trace = self.probe('trace')
        self.row['trace'] = trace
        assert [entry['type'] for entry in trace['operations']] == ['pick'], trace
        assert not trace['errors'] and not trace['lateAssetRequests']
        assert trace['pointers'] and all(p['trusted'] and p['kind'] == ('touch' if self.mobile else 'mouse') for p in trace['pointers'])
        self.row['passed'] = all(not batch['failures'] for batch in self.row['batches'])
        self.save()
        print(json.dumps({'device': device, 'passed': self.row['passed'], 'failedViews': self.report['failedViews']}), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--devices', nargs='+', choices=SCREENS, default=[name for name in SCREENS if name not in ['cinema', 'superwide']])
    parser.add_argument('--label', choices=['red', 'check', 'final', 'widescreen', 'widescreen-red'], default='final')
    parser.add_argument('--quick', action='store_true')
    args = parser.parse_args()
    page = CameraBrowser(args.label)
    try:
        page.start(args.devices[0])
        for i, device in enumerate(args.devices):
            page.run_view(device, i == 0 and not args.quick)
        page.report['passed'] = not page.report['issues']
    except Exception:
        page.report['error'] = traceback.format_exc()
        if page.report['cases']:
            try:
                page.row['trace'] = page.probe('trace')
                page.row['failureCamera'] = page.camera('info')
                page.row['failureButtons'] = page.evaluate('Array.from(document.querySelectorAll(".dota-view-controls button"),node=>[node.dataset.command,node.getBoundingClientRect().toJSON()])')
                page.shot('failure')
            except Exception:
                page.row['diagnosticError'] = traceback.format_exc()
    finally:
        page.stop()
        page.save()
    print(json.dumps({key: page.report.get(key) for key in ['passed', 'failedViews', 'samples', 'error']}))
    raise SystemExit(0 if page.report['passed'] else 1)


if __name__ == '__main__':
    main()
