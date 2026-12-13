import json
from pathlib import Path
import sys
import tempfile
import traceback

sys.dont_write_bytecode = True
from registered_hero_browser import HeroBrowser
from unit_pick_browser import PickBrowser

root = Path(__file__).resolve().parents[3]


class ShopBrowser(PickBrowser):
    host_options = ('--shops',)
    session_prefix = 'dotashops'

    def __init__(self):
        HeroBrowser.__init__(self, 'tp-62/selection', 'sven', 'H001', '')
        self.out.mkdir(exist_ok=True, parents=True)
        self.runtime = Path(tempfile.mkdtemp(dir=self.out, prefix='session-'))

    def state(self, label):
        self.row['observed'][label] = self.probe('shopRead')
        return self.row['observed'][label]

    def drag(self, first, second):
        self.browser('mouse', 'move', *first)
        self.browser('mouse', 'down', 'left')
        self.browser('mouse', 'move', *second)
        self.browser('mouse', 'up', 'left')

    def select(self, ident, label, gold=4000, zoom=1650):
        pose = self.probe('shopFocus', ident, zoom, gold)
        self.row['poses'][label] = pose
        self.check(pose['target']['field'] and pose['target']['hit'] == ident, label + '-center')
        if pose['points']:
            self.check(all(row['field'] and row['hit'] == ident for row in pose['points']), label + '-body')
        self.tap(pose['target']['point'])
        state = self.state(label)
        self.check(state['pointer']['trusted'] and state['pointer']['kind'] == ('touch' if self.mobile else 'mouse'), label + '-trusted')
        self.check(state['shop'] == ident, label + '-selected')
        self.check(all(slot['pixels'] and slot['filter'] == 'none' for slot in state['slots']), label + '-icons')
        return state

    def exercise(self, device, size):
        self.mobile = device != 'pc'
        self.row = {'device': device, 'viewport': size, 'screenshots': {}, 'observed': {}, 'poses': {}, 'checks': {}}
        self.report['cases'].append(self.row)
        self.browser('set', 'viewport', *size)
        self.browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + ','.join(map(str, size)) + '"', '--timeout', 10000)
        self.tap(self.probe('reset', 'sven')['tavern'])
        self.button('pick-sven')
        state = self.select('I00', 'sena', 149)
        self.shot('sena')
        if state['shop'] == 'I00':
            poor = next(slot for slot in state['slots'] if slot['action'] == 'buy-I04C')
            self.check(poor['disabled'] and poor['button'].startswith('1 / 1'), 'disabled-in-place')
            self.tap(poor['point'])
            self.check(self.state('after-disabled')['operations'] == state['operations'], 'disabled-no-input')
            self.button('buy-I04G')
            bought = self.state('purchase')
            self.check(bought['gold'] == 99 and bought['inventory'][0] == 'I04G', 'branch-dispatched')
        if not self.mobile:
            self.tap(self.probe('shopPoint', 'UQ'))
            self.check(self.state('dealer')['shop'] == 'UQ', 'adjacent-shop')
            x, y = self.probe('shopPoint', 'I00', 0, 86)
            self.drag([x + 13, y + 13], [x - 13, y - 13])
            boxed = self.state('box')
            self.check(boxed['shop'] == 'I00' and boxed['selection']['units'] == [], 'rectangle-upper-body')
            self.shot('boxed')
            x, y = self.probe('shopPoint', 'I00')
            hx, hy = self.row['poses']['sena']['hero']
            self.drag([min(x, hx)-12, min(y, hy)-12], [max(x, hx)+12, max(y, hy)+12])
            picked = self.state('mixed')
            self.check(picked['selection'] and picked['selection']['units'] == [1], 'hero-before-shop')
            self.select('I00', 'sena-zoomed', 4000, 1300)
            for zoom, offset, reverse in [(1650, 0, True), (1300, 50, False), (1900, -85, True)]:
                name = 'overlap-' + str(zoom)
                pose = self.probe('shopOverlap', zoom, offset)
                self.row['poses'][name] = pose
                x, y = pose['body']
                dx, dy = pose['shop']
                left, right = min(x, dx) - 8, max(x, dx) + 8
                top, bottom = min(y, dy) - 7, min(pose['feet'][1] - 5, max(y, dy) + 7)
                self.check(top < y < bottom < pose['feet'][1] and pose['spheres'] > 0, name + '-body-only')
                a, b = [left, top], [right, bottom]
                self.drag(b, a) if reverse else self.drag(a, b)
                selected = self.state(name)
                self.check(selected['selection'] and selected['selection']['units'] == [1] and selected['selection']['battleId'] == 1, name + '-primary')
                self.check(selected['operations'] == pose['ops'] and selected['shop'] is None, name + '-hero-first')
                if zoom == 1650:
                    self.shot('body-over-shop')
            pose = self.probe('shopOverlap', 1650, 0, True)
            x, y = pose['body']
            hx, hy = pose['other']
            self.drag([hx - 10, hy - 8], [hx + 10, hy + 8])
            self.check(self.state('companion')['selection']['units'] == [pose['summon']], 'summon-alone')
            self.browser('keydown', 'Shift')
            self.drag([x - 10, y - 8], [x + 10, y + 8])
            self.browser('keyup', 'Shift')
            group = self.state('group')
            self.check(group['selection'] and group['selection']['units'] == [1, pose['summon']] and group['selection']['battleId'] == 1, 'shift-append')
            self.drag([x - 8, y - 8], [hx + 8, hy + 8])
            self.check(self.state('full-box')['selection']['units'] == [1, pose['summon']], 'same-box')
            self.probe('shopOverlap', 1650, 1100)
        recipe = self.select('IO0', 'weapons', 1001)
        self.shot('weapons')
        cards = [slot for slot in recipe['slots'] if slot['action'] == 'recipe-h03C']
        self.check(len(recipe['slots']) == 12 and len(cards) == 1, 'all-recipes')
        if cards:
            if not self.mobile:
                self.browser('mouse', 'move', *cards[0]['point'])
                tip = self.state('recipe-tip').get('tip', '')
                self.check('Divine Rapier' in tip and '6200' in tip, 'recipe-tooltip')
                self.shot('recipe')
            self.tap(cards[0]['point'])
            self.check(recipe['operations'] == self.state('after-recipe')['operations'], 'no-free-rapier')
        if recipe['shop'] == 'IO0':
            self.button('buy-I083')
            bought = self.state('scroll')
            self.check(bought['gold'] == 1 and 'I083' in bought['inventory'], 'recipe-is-scroll')
        forbidden = self.select('BK0', 'enemy')
        self.check(all(slot['disabled'] for slot in forbidden['slots']), 'enemy-read-only')
        if forbidden['slots']:
            self.tap(forbidden['slots'][0]['point'])
            self.check(self.state('enemy-unchanged')['operations'] == forbidden['operations'], 'enemy-click')
        self.shot('enemy')
        self.save()


page = ShopBrowser()
try:
    page.start()
    for label, viewport in [('pc', [1280, 960]), ('phone', [844, 390]), ('pad', [768, 1024])]:
        page.exercise(label, viewport)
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
