import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import traceback

sys.dont_write_bytecode = True
from registered_hero_browser import HeroBrowser

root = Path(__file__).resolve().parents[3]
temp = root / '.local/dota/tmp/feedback-64/interface'


def button(state, key):
    return next((row for row in state['commands'] if row['id'] == key), None)


class InterfaceBrowser(HeroBrowser):
    def __init__(self):
        super().__init__('feedback-64/interface', 'phantomAssassin', 'Ewar', '')
        self.out.mkdir(parents=True, exist_ok=True)
        temp.mkdir(parents=True, exist_ok=True)
        self.runtime = Path(tempfile.mkdtemp(dir=temp, prefix='session-'))
        self.report['failures'] = []

    def start(self):
        for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
            (self.runtime / name).mkdir(exist_ok=True)
        self.env = dict(os.environ, HOME=str(self.runtime / 'home'), TMPDIR=str(self.runtime / 'tmp'), XDG_CACHE_HOME=str(self.runtime / 'cache'), XDG_CONFIG_HOME=str(self.runtime / 'config'), AGENT_BROWSER_HOME=str(self.runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(self.out))
        self.session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'dotainterface'], cwd=self.runtime, env=self.env, text=True).strip()
        with (self.runtime / 'host.log').open('w') as log:
            self.host = subprocess.Popen(['node', str(root / 'games/dota/tests/unit_pick_host.mjs'), '--interface'], cwd=self.runtime, env=self.env, text=True, stdout=subprocess.PIPE, stderr=log)
            build = json.loads(self.host.stdout.readline())
        self.origin = build['origin']
        assert self.origin.startswith('http://127.0.0.1:')
        self.report['build'] = build
        self.browser('set', 'viewport', 1280, 960)
        self.browser('open', self.origin)
        self.browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
        self.endpoint = self.browser('get', 'cdp-url')
        self.report['snapshot'] = self.browser('snapshot', '-i')
        self.save()

    def check(self, name, ok):
        self.row['checks'][name] = bool(ok)
        if not ok:
            self.report['failures'].append(self.row['device'] + '-' + name)
        self.save()

    def sample(self, name):
        state = self.probe('interfaceState')
        self.row['samples'][name] = state
        return state

    def armed(self, name, before, command):
        item = button(before, command)
        self.tap(item['point'])
        state = self.sample(name)
        cancel = button(state, 'cancel')
        self.check(name + '-location', cancel and cancel['point'] == item['point'] and cancel['area'] == item['area'] and cancel['slot'] == item['slot'])
        self.check(name + '-only', len([v for v in state['commands'] if v['cancel']]) == 1 and cancel and cancel['top'] and cancel['cancel'])
        ult = button(state, 'cast-3')
        self.check(name + '-ultimate', command == 'cast-3' or (ult and ult['top'] and not ult['cancel']))
        self.check(name + '-pending', state['ops'] == before['ops'] and state['mana'] == before['mana'] and state['items'] == before['items'])
        return state

    def skills(self):
        before = self.probe('interfaceSkills', 'phantomAssassin')
        first = self.armed('dagger', before, 'cast-0')
        self.shot('dagger')
        self.tap(before['self'])
        invalid = self.sample('invalid')
        self.check('invalid-pending', invalid['ops'] == before['ops'] and invalid['intent'] == 'cast' and button(invalid, 'cancel') == button(first, 'cancel'))
        second = self.armed('blink', before, 'cast-1')
        self.tap(button(second, 'cancel')['point'])
        back = self.sample('cancelled')
        self.check('button-cancel', before['commands'] == back['commands'] and back['intent'] is None and back['ops'] == before['ops'])
        for slot in [0, 5]:
            row = self.armed('item-' + str(slot), before, 'item-' + str(slot))
            if slot == 5:
                self.shot('item')
            if slot == 0 and not self.mobile:
                self.browser('press', 'Escape')
            else:
                self.tap(button(row, 'cancel')['point'])
            done = self.sample('restore-item-' + str(slot))
            self.check('restore-slot-' + str(slot), before['commands'] == done['commands'] and done['ops'] == before['ops'])
        self.armed('confirm', before, 'cast-0')
        self.tap(before['enemy'])
        done = self.sample('after')
        self.check('trusted-action', done['pointer']['trusted'] and done['pointer']['kind'] == ('touch' if self.mobile else 'mouse'))
        self.check('one-dagger', done['ops'] == 1 and done['last']['type'] == 'cast' and done['last']['arg'] == 0 and done['intent'] is None and not button(done, 'cancel'))
        if self.mobile:
            return
        for key, slot in [('sniper', 0), ('sven', 0), ('pudge', 0), ('lina', 1)]:
            before = self.probe('interfaceSkills', key)
            command = 'cast-' + str(slot)
            if key == 'sven':
                self.browser('press', 't')
                row = self.sample(key)
                self.check('hotkey-location', button(row, 'cancel') and button(row, 'cancel')['point'] == button(before, command)['point'])
            else:
                row = self.armed(key, before, command)
            if button(row, 'cancel'):
                self.tap(button(row, 'cancel')['point'])
            self.check(key + '-restore', self.sample(key + '-back')['commands'] == before['commands'])

    def shop(self, side, bank, zoom):
        key = 'shop-' + str(side) + '-' + str(bank)
        pose = self.probe('interfaceShop', side, bank, zoom)
        self.row['samples'][key + '-pose'] = pose
        expected = ['u', 'u-1'][bank]
        self.check(key + '-bodies', pose['id'] == expected and pose['shapes'] and all(v['field'] and v['hit'] == expected for v in pose['points']))
        if not pose['id']:
            return
        if self.mobile:
            self.tap(pose['walk'])
        else:
            self.browser('mouse', 'move', *pose['walk'])
            self.browser('mouse', 'down', 'right')
            self.browser('mouse', 'up', 'right')
        walked = self.probe('interfaceWalk')
        self.row['samples'][key + '-walk'] = walked
        self.check(key + '-walk', walked['position'] != pose['hero'] and walked['op']['type'] == 'move' and walked['team'] == side)
        self.check(key + '-in-range', walked['pawnable'])
        if not self.mobile:
            self.check(key + '-hero', self.sample(key + '-hero')['selected'] == 'sven')
            x, y = pose['center']
            self.browser('mouse', 'move', x - 14, y - 14)
            self.browser('mouse', 'down', 'left')
            self.browser('mouse', 'move', x + 14, y + 14)
            self.check(key + '-rectangle', self.sample(key + '-rectangle')['box'])
            self.browser('mouse', 'up', 'left')
            boxed = self.sample(key + '-box')
            self.check(key + '-box', not boxed['box'] and boxed['shop'] == expected)
            self.tap(walked['self'])
            self.check(key + '-reset', self.sample(key + '-reset')['selected'] == 'sven')
        self.tap(pose['center'])
        state = self.sample(key + '-selected')
        self.check(key + '-click', state['shop'] == expected and state['team'] == side and state['pointer']['trusted'])
        if not self.mobile:
            self.check(key + '-hover', 'Leragas' in state['tip'])
        self.shot(key)
        offer = button(state, 'buy-I049')
        self.check(key + '-stock', len(state['commands']) == 12 and offer and not offer['disabled'])
        if not offer:
            return
        self.tap(offer['point'])
        bought = self.sample(key + '-bought')
        self.check(key + '-buy', bought['items'][0] == 'I049' and bought['last']['target'] == [20002, 20025][bank] and bought['last']['bytes'] == 16 and bought['gold'] == state['gold'] - 2400)
        self.tap(button(bought, 'item-0')['point'])
        sold = self.sample(key + '-sold')
        self.check(key + '-sell', sold['items'][0] is None and sold['gold'] == bought['gold'] + 1200 and sold['last']['type'] == 'sell')

    def exercise(self, label, width, height):
        self.mobile = label != 'pc'
        self.row = {'device': label, 'viewport': [width, height], 'screenshots': {}, 'samples': {}, 'checks': {}}
        self.report['cases'].append(self.row)
        self.browser('set', 'viewport', width, height)
        self.browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 9000)
        self.skills()
        for side in [0, 1]:
            for bank in [0, 1]:
                self.shop(side, bank, 1650 if self.mobile else [1350, 1900][side])


page = InterfaceBrowser()
try:
    page.start()
    for stage in [('pc', 1280, 960), ('phone', 844, 390), ('pad', 768, 1024)]:
        page.exercise(*stage)
    page.report['passed'] = not page.report['failures']
except Exception:
    page.report['error'] = traceback.format_exc()
    try:
        page.browser('screenshot', page.out / 'failure.png')
    except Exception:
        page.report['diagnostics'] = traceback.format_exc()
finally:
    page.stop()
    page.save()
print(json.dumps({key: page.report.get(key) for key in ['passed', 'error', 'failures']}))
raise SystemExit(0 if page.report['passed'] else 1)
