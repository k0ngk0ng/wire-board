import argparse
import json
import hashlib
import re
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
OUT = ROOT / '.local/dota/validation/unit-panel'
OUT.mkdir(parents=True, exist_ok=True)


class PanelBrowser(HeroBrowser):

    def __init__(self, label):
        super().__init__('unit-panel', 'sven', 'H001', '')
        self.out = OUT / 'browser' / label
        self.out.mkdir(exist_ok=True, parents=True)
        self.runtime = Path(tempfile.mkdtemp(dir=self.out, prefix='p'))

    def start(self):
        for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
            (self.runtime / name).mkdir(exist_ok=True)
        self.env = dict(os.environ, HOME=str(self.runtime / 'home'), TMPDIR=str(self.runtime / 'tmp'), XDG_CACHE_HOME=str(self.runtime / 'cache'), XDG_CONFIG_HOME=str(self.runtime / 'config'), AGENT_BROWSER_HOME=str(self.runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(self.out))
        self.session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'upanel'], cwd=self.runtime, env=self.env, text=True).strip()
        with (self.out / 'host.log').open('w') as log:
            self.host = subprocess.Popen(['node', str(ROOT / 'games/dota/tests/unit_panel_host.mjs')], cwd=self.runtime, env=self.env, text=True, stdout=subprocess.PIPE, stderr=log)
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

    def sample(self, label, capture=True):
        sample = self.probe('panelState')
        self.row['states'][label] = sample
        if capture:
            self.shot(label)
        if label in self.report['build']['evidence']:
            image = self.row['screenshots'][label]['file']
            comparison = self.probe('panelCompare', label, image, sample['layout'])
            self.row['comparisons'][label] = comparison
            for kind, entry in comparison['zones'].items():
                rect = sample['quick'] if kind == 'hero' else self.icon(sample, kind).get('rect')
                original = entry['logical'] if kind in ('hero', 'faction-gold') else [814.875, 1064.875, 64, 64] if kind == 'primary' else [626.75, 1098.875 if kind == 'armor' and label in ('tower','sven') else 1036.375, 64, 64]
                self.check(self.aligned(rect, original, 6 if kind == 'hero' else 2), label + '-' + kind + '-anchor')
                self.check(entry['correlation'] >= 4000, label + '-' + kind + '-screen-pixels')
        self.save()
        return sample

    def aligned(self, rect, reference, tolerance=2):
        return bool(rect and max(abs(round(x * 8) - round(y * 8)) for x, y in zip(rect, reference)) <= tolerance * 8)

    def original(self):
        names = {
            'sven': '8edbdb4facc60458789b6b627219d3d09f425afb85d584adbcb2e99880d26dac',
            'tavern': '9dad068e99f86d105107dde4112039d97542b775f9136158ad69a899bf55826a',
            'tower': '69470d373ead14a5636e4a1945cbc4d7f26c612a110ed7ee66d47cb7d3f73a3d',
            'barracks': 'ebe3b8327a82f78c193f2e31edd03632568c57217c20622d0bbb91e9175ec789',
        }
        assert names == {k: v['sha256'] for k, v in self.report['build']['evidence'].items()}
        path = OUT / 'source/InfoPanelStrings.fdf'
        self.labels = {'DAMAGE': '攻击力：', 'STRENGTH': '力量：', 'AGILITY': '敏捷度：', 'INTELLECT': '智力：', 'STATUS': '状态：'}
        self.report['fdfSha256'] = '6dc41dd490bbc8ab0b39ede454701d439471c771e152b0bf00a0f1de757ab264'
        self.report['fdfObserved'] = path.is_file()
        if path.is_file():
            raw = path.read_bytes()
            assert hashlib.sha256(raw).hexdigest() == self.report['fdfSha256']
            captions = dict(re.findall(r'^\s*([A-Z_0-9]+)\s+"([^"]+)"', raw.decode('utf-8-sig'), re.M))
            assert all(captions['COLON_' + key] == value for key, value in self.labels.items())
            assert captions['INVULNERABLE'].lower() == '|cffff0000无敌的|r'
        native = OUT / 'layout/source'
        self.report['layoutFiles'] = {}
        for name, digest in [('GlobalStrings.fdf','8f15e34c8b05a915daa4c3f55c5e00b5eaae6f5a792992a88056ab09bd9552d7'), ('SimpleInfoPanel.fdf','91cacc789f1c1833dcc2bb39bcadbb45168745e9e40d3a2475c566b976b4403e')]:
            if (native / name).is_file():
                body = (native / name).read_bytes()
                assert hashlib.sha256(body).hexdigest() == digest
                if name == 'GlobalStrings.fdf':
                    assert re.search(r'COLON_ARMOR\s+"护甲："', body.decode('utf-8-sig'))
                    assert re.search(r'INFOPANEL_LEVEL_CLASS\s+"等级 %u %s"', body.decode('utf-8-sig'))
                self.report['layoutFiles'][name] = digest
        self.assets = json.loads((ROOT / '.local/dota/assets/manifest.json').read_bytes())['assets']
        self.combat = json.loads((ROOT / '.local/dota/assets/combat.json').read_bytes())

    def icon(self, sample, kind):
        return next((icon for icon in sample['icons'] if icon['kind'] == kind), {})

    def art(self, label, sample, kind, suffix):
        image = self.icon(sample, kind)
        path = image.get('path', '').lower()
        self.check(bool(path and path in self.assets and path.endswith(suffix)), label + '-' + kind + '-file')
        self.check(image.get('pixels', 0) > 0 and image.get('different') == 0, label + '-' + kind + '-rgba')
        if path in self.assets:
            image['sha256'] = self.assets[path]['sha256']

    def text(self, sample, field):
        return sample['fields'].get(field, {}).get('text', '').strip()

    def numbers(self, sample, field):
        return [int(n) for n in re.findall(r'\d+', self.text(sample, field))]

    def bar(self, label, sample, key, current, maximum):
        bar = sample['fields'].get(key, {})
        expected = bool(bar.get('max') and bar.get('value') and maximum > 0)
        if expected:
            now = int(bar['value'])
            total = int(bar['max'])
            expected = total > 0 and abs(now * maximum - total * current) * 100 <= total * maximum
        self.check(expected, label + '-' + key + '-ratio')
        self.check(bool(bar.get('image')), label + '-' + key + '-bitmap')
        return (bar.get('image') or {}).get('checksum')

    def hero(self, label, sample, key):
        unit = sample['unit']
        model = self.combat['heroes'][key]
        self.check(unit and unit['key'] == key and sample['name'] == model['properName'], label + '-identity')
        if not unit:
            return
        self.check({'attack', 'armor', 'str', 'agi', 'int', 'experience', 'status'} <= set(sample['fields']), label + '-fields')
        self.check(all(value in sample['details'] for value in self.labels.values()), label + '-captions')
        self.check(str(unit['level']) in sample['details'] and model['name'] in sample['details'], label + '-level-class')
        for field in ['str', 'agi', 'int']:
            self.check(self.numbers(sample, field) == [unit[field]], label + '-' + field)
        self.check(self.numbers(sample, 'attack') == [unit['min'], unit['max']], label + '-attack')
        self.check(self.numbers(sample, 'armor') == [(unit['armor100'] + 50) // 100], label + '-armor')
        self.art(label, sample, 'primary', 'infocard-heroattributes-' + model['primary'].lower() + '.blp')
        self.art(label, sample, 'armor', 'infocard-armor-hero.blp')
        self.art(label, sample, 'attack', 'infocard-neutral-attack-hero.blp')
        self.check(sample['quick'] and sample['nameRect'], label + '-quick-name')
        self.check(list(map(int, re.findall(r'\d+', sample['health']))) == [(unit['hp'] + 99) // 100, (unit['maxHp'] + 99) // 100], label + '-health')
        self.check(list(map(int, re.findall(r'\d+', sample['mana']))) == [unit['mana'] // 100, unit['maxMana'] // 100], label + '-mana')

    def building(self, label, sample):
        tower = label == 'tower'
        self.check('无敌的' in self.text(sample, 'armor') and sample['fields'].get('armor', {}).get('color') == 'rgb(255, 0, 0)', label + '-invulnerable')
        self.check('护甲' in sample['details'] and self.labels['STATUS'] in sample['details'], label + '-fdf')
        self.check(not any(key in sample['fields'] for key in ['experience', 'str', 'agi', 'int']) and not self.icon(sample, 'primary'), label + '-no-attributes')
        self.check(bool(self.icon(sample, 'attack')) == tower, label + '-attack-present')
        self.art(label, sample, 'armor', 'infocard-neutral-armor-fortified.blp')
        if tower:
            self.art(label, sample, 'attack', 'attack-siege.blp')
            self.check(self.numbers(sample, 'attack') == [100, 120], 'tower-native-attack')
        else:
            self.check(not self.text(sample, 'attack'), label + '-no-false-attack')

    def click_target(self, kind):
        target = self.probe('panelTarget', kind)
        self.tap(target['point'])
        return target

    def focus(self):
        self.click_target('focus')
        return self.sample('focused', False)

    def hold_tip(self, kind):
        before = self.probe('panelTip', kind)
        point = before['point']
        self.check(before['hit'], kind + '-pointer-hit')
        events = {'before': before}
        self.row['hints'][kind] = events
        worker = None
        if self.mobile:
            program = ROOT / 'games/dota/tests/inventory_gesture_touch.mjs'
            worker = subprocess.Popen(['node', str(program), self.endpoint, self.origin], cwd=self.runtime, env=self.env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
            assert worker.stdout.readline().strip() == 'ready'
        try:
            if self.mobile:
                worker.stdin.write(json.dumps(['touchStart', *point]) + '\n')
                worker.stdin.flush()
                assert worker.stdout.readline().strip() == 'done'
                time.sleep(.5)
            else:
                self.browser('mouse', 'move', *point)
            held = self.probe('panelTip', kind)
            events['held'] = held
            self.shot(kind + '-held')
            if self.mobile:
                worker.stdin.write(json.dumps(['touchEnd']) + '\n')
                worker.stdin.flush()
                assert worker.stdout.readline().strip() == 'done'
            else:
                self.browser('mouse', 'move', self.row['viewport'][0] // 2, self.row['viewport'][1] // 2)
        finally:
            if worker:
                worker.stdin.close()
                worker.wait(timeout=10)
        released = self.probe('panelTip', kind)
        events['released'] = released
        self.shot(kind + '-released')
        self.check(held['rect'] and held['described'] and held['canvas'] and held['canvas']['pixels'] > 0, kind + '-visible')
        self.check(before['operations'] == held['operations'] and before['selection'] == held['selection'] == released['selection'], kind + '-held-selection')
        self.check(not released['rect'] and not released['described'], kind + '-released')
        if held['rect']:
            x, y, width, height = held['rect']
            self.check(x >= 0 and y >= 0 and x + width <= 1600 and y + height <= 1200, kind + '-bounded')
        if self.mobile:
            pair = released['pointers'][-2:]
            self.check([event['type'] for event in pair] == ['pointerdown', 'pointerup'] and all(event['trusted'] and event['device'] == 'touch' for event in pair) and pair[1]['at'] - pair[0]['at'] >= 450, kind + '-trusted-hold')
        if kind == 'status':
            buff = self.combat['unitBuffs']['timers']['warcry']
            icon, title, description = self.combat['unitBuffs']['rows'][buff]
            self.check(held['key'] == buff and held['heading'] == title and description in (held['body'] or ''), 'status-original-description')
            self.check(icon == self.icon(self.row['states']['warcry'], 'status').get('path'), 'status-original-icon')
            self.check(held['color'] == 'rgb(255, 0, 0)', 'status-title-color')
            self.check(released['operations'] == before['operations'] and not released['intent'], 'status-no-order')
        elif kind == 'observer':
            self.check(held['heading'] == 'Observer Wards' and 'Lasts 7 minutes.' in held['body'], 'observer-description')
            self.check('小键盘' not in held['body'] and '左键' not in held['body'] and '卖出' not in held['body'], 'observer-no-controls')
            self.check(released['operations'] == before['operations'] and not released['intent'], 'observer-no-order')
        else:
            spell = self.combat['commandTips']['abilities']['A2IS']
            plain = re.sub(r'\|c[0-9a-fA-F]{8}|\|r', '', spell['ubertip'][0]).split('|n')[0].strip()
            self.check('Warcry' in (held['heading'] or '') and plain in (held['body'] or ''), 'skill-original-description')
            self.check(released['operations'] == before['operations'] + int(self.mobile), 'skill-release-order')
        self.save()

    def state_changes(self, sven):
        self.probe('panelTarget', 'sven')
        self.check(self.aligned(sven['fields'].get('experience', {}).get('rect'), [626.875, 1000.875, 360, 31.25]), 'xp-position')
        for key, pos in [('attack', [700.75,1065.375]), ('armor',[700.75,1127.875]), ('str',[888.875,1057.375]), ('agi',[888.875,1099.375]), ('int',[888.875,1141.375])]:
            self.check(self.aligned(sven['fields'].get(key, {}).get('rect'), pos), 'sven-value-' + key)
        name = sven['nameRect']
        self.check(self.aligned([name[0] + name[2] / 2, name[1]], [806.875,971.875]), 'title-anchor')
        full = sven['owner']
        full_hp = self.bar('full', sven, 'quick-hp', full['hp'], full['maxHp'])
        full_mana = self.bar('full', sven, 'quick-mana', full['mana'], full['maxMana'])
        self.probe('panelEvent', 'wound')
        half = self.sample('half')
        wounded = half['owner']
        hp = self.bar('half', half, 'quick-hp', wounded['hp'], wounded['maxHp'])
        mana = self.bar('half', half, 'quick-mana', wounded['mana'], wounded['maxMana'])
        self.check(hp != full_hp and mana != full_mana, 'repaint-health-mana')
        initial = self.bar('initial', sven, 'experience', 0, 200)
        self.probe('panelEvent', 'xp', 100)
        middle = self.sample('xp-100')
        progress = self.bar('middle', middle, 'experience', 100, 200)
        self.probe('panelEvent', 'xp', 100)
        level = self.sample('xp-200')
        reset = self.bar('level', level, 'experience', 0, 300)
        self.check(progress != initial and progress != reset and level['unit']['level'] == 2, 'xp-advance')
        self.hero('level', level, 'sven')
        self.probe('panelEvent', 'xp', 75)
        partial = self.sample('xp-275', False)
        self.bar('next', partial, 'experience', 75, 300)
        target = self.probe('panelTarget', 'item')
        if self.mobile:
            self.tap(target['point'])
        else:
            self.browser('mouse', 'move', *target['point'])
            self.browser('mouse', 'down', 'right')
            self.browser('mouse', 'up', 'right')
        self.probe('panelEvent', 'step', 2)
        equipped = self.sample('equipped')
        self.check(equipped['last']['type'] == 'pickup' and equipped['last']['target'] == target['id'] and 'I045' in equipped['unit']['items'], 'original-item')
        self.check(equipped['unit']['min'] == level['unit']['min'] + 9 and self.numbers(equipped, 'attack') == [62,64,9] and '+' in self.text(equipped, 'attack'), 'damage-update')
        self.button('skills')
        self.button('learn-2')
        self.button('back')
        self.hold_tip('skill')
        if not self.mobile:
            self.command('cast-2', self.combat['abilities']['A2IS']['hotkey'])
        self.probe('awaitEvent', 'cast', 2)
        active = self.sample('warcry')
        self.check(active['last']['type'] == 'cast' and active['last']['arg'] == 2 and active['unit']['armor100'] == equipped['unit']['armor100'] + 400, 'warcry-cast')
        self.check(self.text(active, 'armor') != self.text(equipped, 'armor'), 'armor-update')
        self.art('warcry', active, 'status', '.blp')
        self.check(self.aligned(self.icon(active,'status').get('rect'), [749,1158.625,30,30]), 'warcry-anchor')
        self.hold_tip('status')
        self.probe('panelEvent', 'step', active['unit']['warcry'] - active['frame'] - 1)
        ending = self.sample('warcry-last', False)
        self.check(bool(self.icon(ending, 'status')), 'warcry-end-minus-one')
        self.probe('panelEvent', 'step', 1)
        expired = self.sample('warcry-expired')
        self.check(not self.icon(expired, 'status') and self.text(expired, 'armor') == self.text(equipped, 'armor'), 'warcry-expired')
        return expired

    def selection(self, owner):
        creep = self.click_target('creep')
        unit = self.sample('creep')
        self.check(unit['selected']['battleId'] == creep['id'] and not self.icon(unit, 'primary') and 'experience' not in unit['fields'], 'creep-selection')
        self.check(all(self.icon(unit, key).get('pixels') for key in ['attack', 'armor']), 'creep-icons')
        target = self.click_target('sniper')
        enemy = self.sample('sniper')
        self.check(enemy['selected'] and enemy['selected']['battleId'] == target['id'], 'sniper-selected')
        self.hero('sniper', enemy, 'sniper')
        for key in ['quick-hp', 'quick-mana']:
            self.check(bool(enemy['fields'].get(key)) and enemy['fields'].get(key) == owner['fields'].get(key), key + '-retained')
        bag = enemy['bag']
        self.check(len(bag) == 1 and bag[0]['slot'] == '3' and bag[0]['charges'] == '2' and bag[0]['disabled'], 'enemy-inventory')
        if bag:
            self.check(bag[0]['pixels']['different'] == 0 and bag[0]['pixels']['pixels'] > 0, 'enemy-native-icon')
            self.check(not bag[0]['mask'] and bag[0]['filter'] == 'none', 'enemy-no-cooldown')
            self.hold_tip('observer')
            point = self.row['hints']['observer']['held']['point']
            self.tap(point)
            if not self.mobile:
                self.browser('mouse', 'down', 'right')
                self.browser('mouse', 'up', 'right')
                self.browser('press', 'Numpad5')
            viewed = self.sample('viewed', False)
            self.check(viewed['ops'] == enemy['ops'] and not viewed['intent'] and viewed['bag'] == bag, 'enemy-read-only')
        hidden = self.probe('panelEvent', 'hide')
        gone = self.sample('hidden')
        self.check(not hidden['visible'] and not hidden['rendered'] and gone['name'] != enemy['name'] and not gone['tip'], 'hidden-clear')
        self.check(not gone['bag'] and not gone['commandTip'], 'invisible-clears-bag')
        self.check(not any(k in gone['fields'] for k in ['str', 'agi', 'int', 'experience']), 'hidden-fields')
        self.click_target('sniper')
        shared = self.probe('panelEvent', 'shared')
        ally = self.sample('shared')
        self.check(shared['visible'] and shared['rendered'] and shared['selected'] == target['id'] and ally['name'] == enemy['name'], 'shared-sight')
        self.check(ally['bag'] and ally['bag'] == bag, 'shared-inventory')
        if not self.mobile and bag:
            self.browser('mouse', 'move', *self.row['hints']['observer']['held']['point'])
            self.check(self.probe('panelTip', 'observer')['rect'] is not None, 'visible-before-fog')
        fog = self.probe('panelEvent', 'fog')
        self.row['visibility'] = {'invisible': hidden, 'shared': shared, 'fog': fog}
        obscured = self.sample('fog')
        self.check(not fog['visible'] and not fog['rendered'] and obscured['name'] != enemy['name'] and not obscured['tip'], 'fog-clear')
        self.check(not obscured['bag'] and not obscured['commandTip'], 'fog-clears-bag')
        restored = self.focus()
        self.check(restored['bag'] == owner['bag'] and restored['bag'] and not restored['bag'][0]['disabled'], 'self-inventory-restored')
        self.check(restored['selected'] and restored['selected']['battleId'] == owner['owner']['id'], 'focus-sven')

    def blur(self):
        point = self.probe('panelTarget', 'sven')['point']
        self.browser('mouse', 'move', *point)
        before = self.sample('before-blur', False)
        self.browser('tab', 'new', '--label', 'unfocused', self.origin + '/focus')
        self.browser('wait', 'button')
        self.browser('tab', 'close', 'unfocused')
        after = self.sample('refocused')
        events = after['focus'][len(before['focus']):]
        self.check(any(event['trusted'] and event['type'] == 'blur' for event in events), 'actual-blur')
        self.check(before['tip'] and not after['tip'] and after['selected'] == before['selected'] and before['ops'] == after['ops'], 'blur-clears-hover')

    def trace(self, key):
        trace = self.probe('trace')
        self.row['traces'][key] = trace
        self.check(trace['pointers'] and all(event['trusted'] and event['kind'] == ('touch' if self.mobile else 'mouse') for event in trace['pointers']), key + '-trusted')
        self.check(not trace['errors'] and not trace['lateAssetRequests'], key + '-assets')

    def faction_panel(self, label, data, amount):
        field = 'faction-gold'
        if amount is None:
            self.check(field not in data['fields'] and not self.icon(data, field), label + '-private')
            self.check(all(team not in data['details'] for team in self.combat['topPanel']['board']['teams']), label + '-team-hidden')
            return
        self.art(label, data, field, self.combat['topPanel']['icons'][0]['path'])
        self.check(self.aligned(self.icon(data, field).get('rect'), [806.875, 1052.375, 28, 28], 1), label + '-coin')
        self.check(data['faction'] == [amount, 0] and self.text(data, field) == str(amount), label + '-balance')
        self.check(self.combat['topPanel']['board']['teams'][0] in data['details'], label + '-army')

    def faction(self):
        for key in ['tower', 'barracks']:
            self.faction_panel(key, self.row['states'][key], 0)
        for key in ['tavern', 'sven', 'maiden', 'sniper', 'hidden', 'fog']:
            self.faction_panel(key, self.row['states'][key], None)
        attacker = self.probe('panelFaction', 'army')
        self.tap(attacker['point'])
        before = self.sample('army-before')
        self.faction_panel('army-before', before, 0)
        army = self.probe('settleFaction', 'army')
        self.row['lastHits'] = {'army': army}
        earned = self.sample('army-earned')
        self.check(army['impact'] and army.get('death', {}).get('source') == attacker['id'] and army['death']['target'] == army['target'], 'army-kill')
        self.check(before['selected'] == earned['selected'] and earned['selected']['battleId'] == attacker['id'], 'army-live-selection')
        amount = (earned['faction'] or [0])[0]
        self.check(38 <= amount <= 48, 'army-melee-bounty')
        self.faction_panel('army-earned', earned, amount)
        self.click_target('tower')
        self.faction_panel('army-tower', self.sample('army-tower'), amount)
        enemy = self.probe('panelFaction', 'enemy')
        self.tap(enemy['point'])
        rival = self.sample('opponent-creep')
        self.check(rival['selected'] and rival['selected']['battleId'] == enemy['id'], 'opponent-selected')
        self.faction_panel('opponent-creep', rival, None)
        absence = self.probe('panelFaction', 'hide')
        hidden = self.sample('opponent-hidden')
        self.check(not absence['rendered'] and not absence['visible'] and not hidden['selected'], 'opponent-hidden-cleared')
        self.faction_panel('opponent-hidden', hidden, None)
        self.click_target('focus')
        target = self.probe('panelFaction', 'hero')
        player = self.sample('player-before', False)
        self.faction_panel('player-before', player, None)
        self.command('attack', 'a')
        self.tap(target['point'])
        hero = self.probe('settleFaction', 'hero')
        self.row['lastHits']['hero'] = hero
        after = self.sample('player-earned')
        self.check(after['last']['type'] == 'attack' and after['last']['target'] == target['id'] and hero.get('death', {}).get('source') == player['owner']['id'], 'player-kill')
        self.check(after['faction'] == earned['faction'] and after['lastHits'] == player['lastHits'] + 1, 'separate-wallet')
        for label, start, end, step, minimum, maximum in [('army',before,earned,army,0,0),('player',player,after,hero,38,48)]:
            pay = self.combat['rules']['passiveGold']
            ticks = pay['periodMs'] // 50
            wages = ((end['frame']-step['started'])//ticks - (start['frame']-step['started'])//ticks) * pay['normal']
            self.check(minimum <= end['playerGold'] - start['playerGold'] - wages <= maximum, label + '-wallet')
        self.faction_panel('player-earned', after, None)
        self.tap(self.probe('panelFaction', 'reselect')['point'])
        self.faction_panel('army-return', self.sample('army-return'), amount)
        self.trace('faction')

    def run(self):
        self.original()
        for device, width, height, mobile in [('pc', 1280, 960, False), ('phone', 844, 390, True), ('pad', 768, 1024, True)]:
            self.mobile = mobile
            self.row = {'device': device, 'viewport': [width, height], 'screenshots': {}, 'states': {}, 'checks': {}, 'traces': {}, 'comparisons': {}, 'hints': {}}
            self.report['cases'].append(self.row)
            self.browser('set', 'viewport', width, height)
            self.browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 8000)
            tavern = self.probe('reset', 'sven')
            for key in ['tower', 'barracks']:
                target = self.click_target(key)
                sample = self.sample(key)
                self.check(sample['selected']['battleId'] == target['id'] and target['protected'], key + '-id')
                self.building(key, sample)
            tavern = self.probe('reset', 'sven')
            self.tap(tavern['tavern'])
            shop = self.sample('tavern')
            self.building('tavern', shop)
            self.check(not shop['quick'] and shop['name'] == 'Strength (Sentinel - 1)', 'tavern-title')
            self.button('pick-sven')
            sven = self.sample('sven')
            self.hero('sven', sven, 'sven')
            u = sven['unit']
            self.check([u[k] for k in ['min','max','str','agi','int','hp','mana']] == [60, 62, 23, 21, 14, 58700, 18200], 'base-sven')
            self.check(self.numbers(sven, 'armor') == [5], 'base-armor')
            expired = self.state_changes(sven)
            self.selection(expired)
            if not self.mobile:
                self.blur()
            self.trace('sven')
            maiden = self.probe('reset', 'crystalMaiden')
            self.tap(maiden['tavern'])
            self.button('pick-crystalMaiden')
            self.hero('maiden', self.sample('maiden'), 'crystalMaiden')
            self.trace('maiden')
            self.faction()
        self.report['passed'] = not self.report['failures']


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--label', choices=['red', 'check', 'inventory-red', 'final', 'faction-red', 'faction'], default='final')
    page = PanelBrowser(parser.parse_args().label)
    try:
        page.start()
        page.run()
    except Exception:
        page.report['error'] = traceback.format_exc()
        if page.session and page.report.get('cases'):
            page.browser('screenshot', page.out / 'failure.png')
    finally:
        page.stop()
        page.save()
    print(json.dumps({key: page.report.get(key) for key in ['passed', 'error', 'failures']}))
    raise SystemExit(0 if page.report['passed'] else 1)


if __name__ == '__main__':
    main()
