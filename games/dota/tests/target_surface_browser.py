import argparse
import json
import traceback
from unit_pick_browser import PickBrowser, ROOT


class SurfaceBrowser(PickBrowser):
    host_options = ('--surface',)

    def measure(self, label, point):
        state = self.point(point)
        self.shot(label)
        visual = self.probe('surfaceProbe')
        self.row['samples'][label] = {'point': point, 'state': state, 'visual': visual}
        self.check(visual['active'] and visual['fog'] and visual['fullChanges'] > 0, label + '-fog-pass')
        self.check(self.models[visual['texture']]['sha256'] == self.report['texture'], label + '-texture')
        for kind in ['area', 'range']:
            surface = visual[kind]
            all_pixels = surface['areas']['all']
            offscreen = label == 'fog' and kind == 'range'
            self.check(all_pixels['expected'] == surface['changed'] == 0 if offscreen else all_pixels['expected'] > 0, label + '-' + kind + '-pixels')
            self.check(surface['outside'] * 100 <= all_pixels['expected'], label + '-' + kind + '-outside')
            for part, counts in surface['areas'].items():
                self.check(counts['missing'] * 100 <= counts['expected'] * 5, label + '-' + kind + '-' + part)
        return visual

    def run(self):
        assets = ROOT / '.local/dota/assets'
        self.models = json.loads((assets / 'manifest.json').read_bytes())['assets']
        texture = json.loads((assets / 'scene.json').read_bytes())['targetAreaTexture']
        self.report['texture'] = self.models[texture]['sha256']
        layout = self.setup('surface', 1280, 960, 1650)
        target = layout['targets']['sniper']
        self.browser('press', 't')
        at_sniper = self.measure('high-edge', target['point'])
        self.check(at_sniper['mode'] == 'enemy' and at_sniper['area']['green'] > at_sniper['area']['red'], 'enemy-green')
        self.check(at_sniper['area']['areas']['higher']['expected'] > 0, 'original-upper-edge')
        ally = self.measure('invalid', layout['targets']['sentinel-melee']['point'])
        self.check(ally['mode'] == 'invalid' and ally['area']['red'] > ally['area']['green'], 'ally-red')
        for label, x, y, zoom in [('flat', 1280, 256, 1650), ('ramp', -512, -64, 1220), ('crest', -384, -64, 1730)]:
            point = self.probe('surfaceView', x, y, zoom)
            result = self.measure(label, point)
            areas = result['area']['areas']
            if label == 'flat':
                self.check(areas['floor']['expected'] == areas['all']['expected'], 'flat-ground')
            elif label == 'ramp':
                self.check(min(areas['higher']['expected'], areas['lower']['expected']) > 0, 'both-sides-of-ramp')
        point = self.probe('pickLayout')['targets']['sniper']['point']
        self.point(point)
        for label in ['invisible', 'fog']:
            if label == 'fog':
                self.probe('pickVisibility', 'visible', point)
            removed = self.probe('pickVisibility', label, point)
            self.row[label] = removed
            self.check(not removed['rendered'] and not removed['visible'] and removed['hit'] is None and not removed['tip'], label + '-hidden')
            self.measure(label, point)
            self.tap(point)
            after = self.read(point)
            self.check(after['operations'] == removed['operations'] and after['targeting']['intent'] == 'cast', label + '-no-leak')
        self.browser('press', 'Escape')
        done = self.read(point)
        self.check(not done['targeting']['area'] and not done['targeting']['range'], 'cancel')
        self.shot('cancel')
        self.complete()
        self.report['passed'] = not self.report['failures']


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--label', choices=['red', 'check', 'final'], default='final')
    page = SurfaceBrowser('surface-' + parser.parse_args().label)
    try:
        page.start()
        page.run()
    except Exception:
        page.report['error'] = traceback.format_exc()
        if page.session:
            page.browser('screenshot', page.out / 'failure.png')
    finally:
        page.stop()
        page.save()
    print(json.dumps({k: page.report.get(k) for k in ['passed', 'error', 'failures']}))
    raise SystemExit(0 if page.report['passed'] else 1)


if __name__ == '__main__':
    main()
