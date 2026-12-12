import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import traceback

sys.dont_write_bytecode = True
from registered_hero_browser import HeroBrowser

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/inventory-gesture'
OUT.mkdir(parents=True, exist_ok=True)


class InventoryBrowser(HeroBrowser):
    touch_process = None

    def __init__(self, label):
        super().__init__('inventory-gesture', 'sven', 'H001', '')
        self.out = OUT / label
        self.out.mkdir(exist_ok=True, parents=True)
        self.runtime = Path(tempfile.mkdtemp(dir=self.out, prefix='session-'))

    def start(self):
        for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
            (self.runtime / name).mkdir(exist_ok=True)
        self.env = dict(os.environ, HOME=str(self.runtime / 'home'), TMPDIR=str(self.runtime / 'tmp'), XDG_CACHE_HOME=str(self.runtime / 'cache'), XDG_CONFIG_HOME=str(self.runtime / 'config'), AGENT_BROWSER_HOME=str(self.runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(self.out))
        self.session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'bagmove'], cwd=self.runtime, env=self.env, text=True).strip()
        with (self.out / 'host.log').open('w') as log:
            self.host = subprocess.Popen(['node', str(ROOT / 'games/dota/tests/inventory_gesture_host.mjs')], cwd=self.runtime, env=self.env, text=True, stdout=subprocess.PIPE, stderr=log)
            setup = json.loads(self.host.stdout.readline())
        self.origin = setup['origin']
        assert self.origin.startswith('http://127.0.0.1:')
        self.report['build'] = setup

        self.report['failures'] = []
        self.browser('set', 'viewport', 1280, 960)
        self.browser('open', self.origin)
        self.browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
        assert not self.evaluate('document.querySelector("main").dataset.dotaError')
        self.endpoint = self.browser('get', 'cdp-url')
        self.report['snapshot'] = self.browser('snapshot', '-i')
        self.save()

    def check(self, condition, label):
        self.row['checks'][label] = bool(condition)
        if not condition:
            self.report['failures'].append(self.row['device'] + '-' + label)
        self.save()

    def touch(self, kind, *point):
        if self.touch_process is None:
            program = ROOT / 'games/dota/tests/inventory_gesture_touch.mjs'
            self.touch_process = subprocess.Popen(['node', str(program), self.endpoint, self.origin], cwd=self.runtime, env=self.env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
            assert self.touch_process.stdout.readline().strip() == 'ready'
        worker = self.touch_process
        worker.stdin.write(json.dumps([kind, *point]) + '\n')
        worker.stdin.flush()
        assert worker.stdout.readline().strip() == 'done'

    def tap(self, point, right=False):
        if self.mobile:
            self.touch('touchStart', *point)
            self.touch('touchEnd')
        else:
            self.browser('mouse', 'move', *point)
            button = 'right' if right else 'left'
            self.browser('mouse', 'down', button)
            self.browser('mouse', 'up', button)

    def stop(self):
        if self.touch_process:
            self.touch_process.stdin.close()
            self.touch_process.wait(timeout=10)
        super().stop()

    def snapshot(self, label, shot=True):
        data = self.probe('gestureState')
        self.row['states'][label] = data
        if shot:
            self.shot(label)
        self.save()
        return data

    def slot(self, state, slot):
        return next(item['center'] for item in state['slots'] if item['slot'] == slot)

    def layout(self, label, data):
        for item in data['slots']:
            slot = item['slot']
            rect = [4130 + slot % 2 * 320, 3905 + slot // 2 * 305, 250, 250]
            self.check(item['quarter'] == rect and item['hit'], label + '-layout-' + str(slot))
            if item['id']:
                icon = item['icon']
                self.check(icon and icon['channels'] == 0 and icon['pixels'] > 0 and icon['path'] == self.items[item['id']]['icon'], label + '-icon-' + str(slot))

    def follow(self, label, data, point):
        icon = data['icon']
        if not icon:
            self.check(False, label + '-missing')
            return
        left, top, width, height = data['layout']
        scale = width / 1600
        x = max(left + 28 * scale, min(left + width - 28 * scale, point[0] + 36 * scale))
        y = max(top + 28 * scale, min(top + height - 28 * scale, point[1] + 36 * scale))
        self.check([round(v) for v in icon['center']] == [round(x), round(y)], label + '-follow')
        self.check([round(v / scale) for v in icon['dimensions']] == [56, 56], label + '-size')
        self.check(icon['pointerEvents'] == 'none' and icon['visibility'] == 'visible' and icon['opacity'] == '1', label + '-style')

    def lift(self, label, slot, hold=False, subject='owner'):
        base = self.probe('gestureState')
        point = self.slot(base, slot)
        unit = base[subject]
        entry = unit['inventory'][slot]
        if self.mobile:
            self.touch('touchStart', *point)
            time.sleep(.55)
        else:
            self.tap(point, right=True)
            width, height = self.row['viewport']
            point = [width // 2, height // 2]
            self.browser('mouse', 'move', *point)
        held = self.snapshot(label, label in ['held', 'swapping', 'cooldown-lift', 'dropping', 'delivering', 'selling'])
        info = held['targeting'].get('carried')
        expected = {'unit': unit['id'], 'slot': slot, 'itemId': entry['id']}
        self.check(held['targeting']['intent'] == 'inventory' and info == expected, label + '-carried')
        self.check(len(held['slots']) == 6 and all(item['hit'] for item in held['slots']), label + '-slots')
        if self.mobile and label == 'held':
            income = self.probe('gestureIncome')
            self.row['income'] = income
            self.check(income['gold'] > income['initial'] and income['retained'] and income['elapsed'] < 450 and income['intent'] is None, 'held-across-gold')
            unit = dict(unit, gold=income['gold'])
        self.check(held[subject] == unit and held['operations'] == base['operations'], label + '-no-early-order')
        self.check(held['camera'] == base['camera'], label + '-no-pan')
        icon = held['icon']
        self.check(held['shown'] and icon and icon['channels'] == 0 and icon['pixels'] > 0 and icon['raster'] == icon['original'] and icon['id'] == entry['id'], label + '-original')
        if info:
            self.follow(label, held, point)
            if label == 'held':
                self.layout(label, held)
            if self.mobile:
                self.check(held['firstVisible'] is not None and held['firstVisible'] >= 450, label + '-threshold')
        if self.mobile and (not hold or not info):
            self.touch('touchEnd')
            released = self.probe('gestureState')
            self.check(released['targeting'].get('carried') == expected and released['operations'] == base['operations'], label + '-retained')
        return held

    def release(self, point, slide=False):
        if self.mobile and slide:
            self.touch('touchMove', *point)
            self.touch('touchEnd')
        else:
            self.tap(point)

    def cleared(self, label, state):
        self.check(not state['shown'] and state['targeting'].get('carried') is None and state['targeting']['intent'] is None, label + '-clear')
        self.check(all(slot['id'] for slot in state['slots']), label + '-empty-buttons')

    def order(self, label, held, state, code, destination=0, target=None, ground=None):
        name = {32: 'unitSwapItem', 33: 'unitDropItem', 34: 'unitGiveItem', 35: 'unitSellItem'}[code]
        source = held['targeting']['carried']
        assert source, (label, held['targeting'])
        arg = (self.ids.index(source['itemId']) + 1) * 64 + source['slot'] * 8 + destination
        sent = state['last']
        self.check(state['operations'] == held['operations'] + 1 and sent['type'] == name and sent.get('unit') == source['unit'] and sent['arg'] == arg, label + '-operation')
        wire = self.probe('gestureWire')
        packet = bytes(wire['bytes'])
        self.check(len(packet) == sent['bytes'] == (16 if code == 32 else 20) and packet[0] == code and int.from_bytes(packet[2:4], 'little') == arg, label + '-packet')
        if target is not None:
            self.check(sent.get('target') == target, label + '-target')
        if ground is not None:
            self.check([sent['x'], sent['y']] == [ground['x'], ground['y']], label + '-coordinates')
        self.cleared(label, state)

    def cancel(self, held, key):
        label = 'cancel-' + key
        if key == 'right':
            self.tap(self.row['neutral'], right=True)
        else:
            self.browser('press', 'Escape')
        done = self.snapshot(label, False)
        self.cleared(label, done)
        self.check(done['owner'] == held['owner'] and done['operations'] == held['operations'], label + '-unchanged')

    def swap(self, label, held, destination, slide=False, subject='owner'):
        source = held['targeting']['carried']['slot']
        expected = held[subject]['inventory'].copy()
        expected[source], expected[destination] = expected[destination], expected[source]
        point = self.slot(held, destination)
        if self.mobile and slide:
            self.touch('touchMove', *point)
            follow = self.snapshot(label + '-motion')
            self.follow(label, follow, point)
            self.check(follow['operations'] == held['operations'], label + '-until-release')
            self.touch('touchEnd')
        else:
            self.tap(point)
        state = self.snapshot(label)
        self.order(label, held, state, 32, destination)
        self.check(state[subject]['inventory'] == expected and state[subject]['itemCooldowns'] == held[subject]['itemCooldowns'], label + '-retained')
        self.layout(label, state)
        return state

    def use(self, label, state, slot):
        self.tap(self.slot(state, slot))
        active = self.snapshot(label)
        sent = active['last']
        self.check(active['operations'] == state['operations'] + 1 and sent['type'] == 'use' and sent['arg'] == slot, label + '-short-use')
        self.cleared(label, active)
        return active

    def cooldown(self, label, slot):
        self.browser('wait', '--fn', 'window.dota.inspectCooldown("item",' + str(slot) + ').maskPixels > 0', '--timeout', 5000)
        sample = self.probe('gestureCooldown', slot)
        self.row['cooldowns'][label] = sample
        self.check(sample['item'] == 'I08O' and sample['slot'] == slot and sample['group'] == self.items['I08O']['cooldownGroup'], label + '-cooldown-slot')
        self.check(sample['known'] and sample['painted'] and sample['maskPixels'] > 0 and sample['remainingMs'] > 0 and sample['durationMs'] == self.items['I08O']['active']['cooldownMs'] and not sample['errors'], label + '-mask')
        return sample

    def wait_for(self, role):
        result = self.probe('gestureWait', role)
        self.row['waits'][role] = result
        self.check(result['done'], role + '-arrived')
        return self.snapshot('after-' + role)

    def replay(self, role):
        sample = self.probe('replayGesture')
        self.row['replays'][role] = sample
        self.check(sample['wire'] and sample['checkpoint'] == sample['restored'] and sample['live'] == sample['replay'], role + '-replay')

    def travel(self):
        held = self.lift('dropping', 1, hold=True)
        origin = held['owner']
        entry = origin['inventory'][1]
        ground = self.probe('gestureGround', -1600, 960)
        self.release(ground['point'], slide=True)
        start = self.snapshot('walk-to-drop', False)
        self.order('drop', held, start, 33, ground=ground)
        self.check(start['owner']['inventory'][1] == entry and start['owner']['order'] == 'unitDropItem', 'walk-first')
        dropped = self.wait_for('drop')
        found = [row for row in dropped['drops'] if row['itemId'] == entry['id']]
        assert len(found) == 1, found
        drop = found[0]
        self.check(drop['x'] == ground['x'] * 256 and drop['y'] == ground['y'] * 256 and drop['charges'] == entry['charges'] and dropped['owner']['inventory'][1] is None, 'ground-entry')
        home = self.probe('gestureGround', -1000, 960)
        self.tap(home['point'], right=True)
        away = self.wait_for('walk')
        self.check(away['owner']['x'] - drop['x'] > 380 * 256, 'walked-away')
        self.tap(self.probe('gesturePoint', drop['id']), right=True)
        pickup = self.snapshot('walk-to-pickup', False)
        self.check(pickup['last']['type'] == 'pickup' and pickup['last']['target'] == drop['id'] and pickup['owner']['order'] == 'pickup' and drop in pickup['drops'], 'pickup-target')
        recovered = self.wait_for('pickup')
        self.check(drop not in recovered['drops'] and recovered['owner']['inventory'].count(entry) == 1 and recovered['owner']['x'] < pickup['owner']['x'], 'pickup-once')
        self.use('hire', recovered, 4)
        hired = self.wait_for('courier')
        self.check(hired['owner']['inventory'][4] is None and hired['courier'] and hired['courier']['inventory'] == [None] * 6, 'real-courier')
        self.replay('world')

    def deliver(self):
        courier = self.probe('gestureTransfer', 'courier')
        self.row['courier'] = courier
        held = self.lift('delivering', 3)
        item = held['owner']['inventory'][3]
        self.tap(courier['point'])
        start = self.snapshot('give-order', False)
        self.order('handoff', held, start, 34, target=courier['id'])
        finish = self.wait_for('handoff')
        self.check(finish['owner']['inventory'][3] is None and finish['courier']['inventory'][0] == item and item['charges'] == 1, 'delivery-charges')
        self.tap(self.probe('gesturePoint', courier['id']))
        selected = self.snapshot('courier')
        self.check(selected['selection'] == courier['id'], 'courier-selected')
        carried = self.lift('cargo', 0, subject='courier')
        swapped = self.swap('cargo-moved', carried, 5, subject='courier')
        self.check(swapped['owner']['inventory'] == finish['owner']['inventory'], 'courier-only')
        self.tap(self.probe('gesturePoint', finish['owner']['id']))
        self.replay('handoff')

    def sell(self):
        shop = self.probe('gestureTransfer', 'shop')
        held = self.lift('selling', 5)
        self.tap(shop['point'])
        start = self.snapshot('sell-order', False)
        self.order('sale', held, start, 35, target=shop['id'])
        sold = self.wait_for('sell')
        self.check(not sold['owner']['inventory'][5] and sold['owner']['gold'] > held['owner']['gold'], 'sale-gold')
        self.replay('sale')

    def exercise(self):
        held = self.lift('held', 0)
        if not held['targeting'].get('carried'):
            return
        if not self.mobile:
            self.browser('mouse', 'move', *self.row['neutral'])
            self.follow('motion', self.snapshot('motion'), self.row['neutral'])
            self.cancel(held, 'escape')
            self.cancel(self.lift('lift-again', 0), 'right')
            held = self.lift('empty-lift', 0)
        self.swap('empty', held, 5)
        swapped = self.swap('exchange', self.lift('swapping', 5, hold=True), 1, slide=True)
        self.use('active', swapped, 2)
        before = self.cooldown('before', 2)
        locked = self.lift('cooldown-lift', 2)
        self.tap(self.probe('gestureGround', -1340, 960)['point'])
        refused = self.snapshot('cooldown-drop-blocked', False)
        self.check(refused['owner'] == locked['owner'] and refused['operations'] == locked['operations'] and refused['drops'] == locked['drops'] and refused['targeting']['carried'] == locked['targeting']['carried'], 'cooldown-drop-rejected')
        moved = self.swap('cooldown-moved', locked, 0)
        after = self.cooldown('after', 0)
        self.check(before['beginMs'] == after['beginMs'] and before['untilMs'] == after['untilMs'] and self.probe('gestureCooldown', 2)['maskPixels'] == 0, 'deadline')
        self.tap(self.slot(moved, 0))
        blocked = self.snapshot('cooldown-blocked', False)
        self.check(blocked['operations'] == moved['operations'], 'cooldown-reuse')
        self.travel()
        self.deliver()
        self.sell()

    def case(self, device, width, height, mobile):
        self.mobile = mobile
        self.row = {'device': device, 'viewport': [width, height], 'screenshots': {}, 'states': {}, 'checks': {}, 'cooldowns': {}, 'waits': {}, 'replays': {}, 'neutral': [width // 2 - 73, height // 2 - 51]}
        self.report['cases'].append(self.row)
        self.browser('set', 'viewport', width, height)
        self.browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 8000)
        self.tap(self.probe('reset', 'sven')['tavern'])
        self.button('pick-sven')
        assert self.probe('arrange')['hero'] == 'sven'
        self.probe('gestureSetup')
        initial = self.snapshot('initial')
        self.check(len(initial['slots']) == 5 and initial['targeting']['intent'] is None, 'initial-slots')
        self.layout('initial', initial)
        try:
            self.exercise()
        finally:
            self.row['events'] = self.probe('gestureInputs')
            self.row['routes'] = self.probe('gestureRoutes')
            self.row['trace'] = self.probe('trace')
            trace = self.row['trace']
            self.check(not any(e['kind'] == 'error' or (e['kind'] == 'contextmenu' and not e.get('prevented')) for e in self.row['events']), 'events')
            self.check(trace['pointers'] and all(e['trusted'] and e['kind'] == ('touch' if mobile else 'mouse') for e in trace['pointers']), 'trusted-input')
            self.check(not trace['errors'] and trace['lateAssetRequests'] == 0 and all(op['bytes'] <= 20 for op in trace['operations']), 'transport')
            self.save()

    def run(self):
        combat = ROOT / '.local/dota/assets/combat.json'
        self.items = json.loads(combat.read_bytes())['itemCatalog']
        self.ids = sorted(self.items)
        for profile in [('pc', 1280, 960, False), ('wide', 1440, 810, False), ('phone', 844, 390, True), ('pad', 768, 1024, True)]:
            self.case(*profile)
        self.report['passed'] = not self.report['failures']


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--label', choices=['red', 'check', 'final'], default='final')
    page = InventoryBrowser(parser.parse_args().label)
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
    print(json.dumps({key: page.report.get(key) for key in ['passed', 'error', 'failures']}))
    raise SystemExit(0 if page.report['passed'] else 1)


if __name__ == '__main__':
    main()
