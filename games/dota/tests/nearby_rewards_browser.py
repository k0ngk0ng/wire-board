import argparse
import hashlib
from itertools import combinations
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import traceback

sys.dont_write_bytecode = True
from registered_hero_browser import ASSETS, DEVICES, HeroBrowser, ROOT

OUT = ROOT / '.local/dota/validation/nearby-rewards/browser'
STATS = {
    'sven': {1: (23, 21, 14, 60, 62, 494, 587, 182), 2: (25, 23, 15, 62, 64, 522, 625, 195)},
    'sniper': {6: (24, 35, 28, 50, 56, 390, 606, 364), 7: (26, 38, 30, 53, 59, 432, 644, 390)}
}
PROGRESS = {1: (0, 200), 2: (200, 300), 6: (2000, 600), 7: (2600, 600)}


def numbers(text):
    return [int(number) for number in re.findall(r'\d+', text or '')]


def wages(before, after):
    return (after['frame'] - after['started']) // 12 - (before['frame'] - before['started']) // 12


def position(unit):
    return round(unit['x'] * 256), round(unit['y'] * 256)


def readable(labels, expected):
    if sorted(label['text'] for label in labels) != expected:
        return False
    boxes = []
    for label in labels:
        x, y, width, height = [round(value * 4) for value in label['rect']]
        if label['color'] != 'rgb(255, 220, 0)' or not (0 <= x < x + width <= 6400 and 0 <= y < y + height <= 4800):
            return False
        boxes.append((x, y, x + width, y + height))
    return all(a[2] <= b[0] or b[2] <= a[0] or a[3] <= b[1] or b[3] <= a[1] for a, b in combinations(boxes, 2))


class RewardBrowser(HeroBrowser):
    def __init__(self, label):
        super().__init__('nearby-rewards', 'sven', 'H001', '')
        self.out = OUT / label
        self.out.mkdir(parents=True, exist_ok=True)
        self.runtime = Path(tempfile.mkdtemp(dir=self.out, prefix='run-'))
        self.report.pop('hero')
        self.report.update(failures=[], scope='Local Three.js client with loopback operation packets, controlled 50 ms frames and emulated touch.')

    def start(self, first):
        for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
            (self.runtime / name).mkdir(exist_ok=True)
        self.env = dict(os.environ, HOME=str(self.runtime / 'home'), TMPDIR=str(self.runtime / 'tmp'),
                        XDG_CACHE_HOME=str(self.runtime / 'cache'), XDG_CONFIG_HOME=str(self.runtime / 'config'),
                        AGENT_BROWSER_HOME=str(self.runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s',
                        AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(self.out))
        self.session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'nearxp'],
                                               cwd=self.runtime, env=self.env, text=True).strip()
        with (self.runtime / 'host.log').open('w') as log:
            self.host = subprocess.Popen(['node', str(Path(__file__).with_name('nearby_rewards_host.mjs').resolve())],
                                         cwd=self.runtime, env=self.env, text=True, stdout=subprocess.PIPE, stderr=log)
            build = json.loads(self.host.stdout.readline())
        self.report['build'] = build
        self.origin = build['origin']
        assert self.origin.startswith('http://127.0.0.1:')
        for name in ['combat.json', 'manifest.json']:
            assert hashlib.sha256((ASSETS / name).read_bytes()).hexdigest() == build['hashes']['/' + name]
        self.combat = json.loads((ASSETS / 'combat.json').read_bytes())
        manifest = json.loads((ASSETS / 'manifest.json').read_bytes())
        self.model = self.combat['combatFeedback']['bounty']['effect']['model']
        assert self.model == r'ui\feedback\goldcredit\goldcredit.mdx'
        self.report.update(model=self.model, modelSha256=manifest['assets'][self.model]['sha256'])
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

    def hero_panel(self, stage, state, level, xp, points):
        owner = state['players'][0]
        hud = state['hud']
        unit = hud['unit'] or {}
        bar = hud['xp'] or {}
        fields = hud['values']
        key = owner['key']
        strength, agility, intellect, low, high, armor, hp, mana = STATS[key][level]
        base, maximum = PROGRESS[level]
        self.check(owner['level'] == level and owner['xp'] == xp and owner['points'] == points, stage + '-experience')
        self.check(hud['selection'] == owner['id'] and hud['name'] == owner['name'] and
                   '等级 ' + str(level) + ' ' + self.combat['heroes'][key]['name'] in hud['details'], stage + '-selection')
        self.check(hud['gold'] == str(owner['gold']) and hud['points'] == str(points), stage + '-resources')
        self.check(bar.get('value') == str(xp - base) and bar.get('max') == str(maximum) and
                   bar.get('pixels', 0) > 0, stage + '-experience-bar')
        self.check([unit.get(name) for name in ['str', 'agi', 'int', 'min', 'max', 'armor100']] ==
                   [strength, agility, intellect, low, high, armor], stage + '-attributes')
        self.check([numbers(fields.get(name)) for name in ['str', 'agi', 'int', 'attack', 'armor']] ==
                   [[strength], [agility], [intellect], [low, high], [(armor + 50) // 100]], stage + '-panel-attributes')
        self.check(unit.get('maxHp') == hp * 100 and numbers(hud['health']) == [hp, hp] and
                   unit.get('maxMana') == mana * 100 and numbers(hud['mana']) == [owner['mana'] // 100, mana], stage + '-vitals')

    def battle(self, role, distance):
        target = self.row['target']
        before = self.row['before']
        result = self.row['impact']
        after = result['after']
        owner, victim, ally = after['players']
        source = owner['id']
        events = result['events']
        spell = owner['key'] == 'sniper'
        command = 'cast' if spell else 'attack'
        windup = result['windup'] or {}
        self.check(windup.get('type') == command and windup.get('target') == target['id'] and
                   windup.get('at', 0) > result['start'] == before['frame'] + 1, 'windup')
        x, y = position(result)
        self.check(position(target) == (x, y) and position(before['players'][0]) == position(owner) == (x - distance * 256, y), 'distance')
        self.check(position(before['players'][2]) == position(ally) == (x + (-108 if spell else 1325) * 256, y), 'ally-distance')
        deaths = [e for e in events if e['kind'] == 'death']
        self.check(len(deaths) == 1 and deaths[0]['source'] == deaths[0]['creditHero'] == source and
                   deaths[0]['target'] == target['id'] and deaths[0]['frame'] == after['frame'] and result['hp'] == 0, 'death')
        hits = [e for e in events if e['kind'] in ('cast', 'impact', 'strike')]
        self.check([e['kind'] for e in hits] == (['cast', 'impact'] if spell else ['strike']) and
                   hits[0]['frame'] == windup.get('at') and hits[-1]['frame'] == after['frame'] and
                   all(e['source'] == source and e['target'] == target['id'] for e in hits), 'hit')
        if spell:
            launch = result['release']
            shot = launch.get('shot', {})
            frame = windup.get('at', 0)
            self.check(frame - result['start'] == 40 and shot.get('begin') == frame and shot.get('at') == after['frame'] and
                       after['frame'] - frame == (distance + 124) // 125 and launch.get('hp', 0) > 0, 'flight-timing')
            self.check(shot.get('ability') == 'A04P' and shot.get('amount') == 35500 and
                       any(item['path'] == self.combat['abilities']['A04P']['projectile'] for item in launch.get('flights', [])), 'flight-model')
            self.check(launch.get('manaBefore', 0) - launch.get('manaAfter', 0) == 17500, 'mana-cost')
            self.check(owner['cooldown'] == frame + 400 == launch.get('untilFrame') and launch.get('maskPixels', 0) > 0, 'cooldown')
        self.check(not any(e['kind'] in ('assist', 'rejected') for e in events) and ally['assists'] == 0, 'undamaged-assistant')
        self.check(owner['kills'] == victim['deaths'] == 1 and victim['hp'] == 0 and after['firstBlood'] and
                   after['factionKills'] == [1, 0] and after['factionGold'] == [0, 0], 'kill-accounting')
        self.check(owner['lastHits'] == {'hero': 0, 'melee': 1, 'ranged': 2}[role] and ally['lastHits'] == 0, 'last-hits')
        self.check(len(result['frames']) == after['frame'] - before['frame'] and all(a == b for a, b in result['frames'])
                   and result['restoredEvents'] == events, 'pre-impact-checkpoint')

    def awards(self, role, distance):
        before = self.row['before']
        result = self.row['impact']
        after = result['after']
        owner, victim, ally = after['players']
        hero = role == 'hero'
        tags = [event for event in result['events'] if event['kind'] == 'bountyGold']
        levels = sorted((event['source'], event['level']) for event in result['events'] if event['kind'] == 'level')
        spell = owner['key'] == 'sniper'
        near = distance <= 1325
        if hero:
            gain = (170 if near else 0) + (220 if distance > 1300 else 0)
            helper = 170 if near else 300
            rewards = [386 + (54 if near else 0), -120, 54 if near else 68]
            expected = [('heroKill', 0, 236), ('firstBlood', 0, 150), ('nearby', 2, rewards[2])]
            if near:
                expected.append(('nearby', 0, 54))
            level, xp, points = (6, 2450, 5) if spell else (1, 90, 1)
            self.check(levels == [(owner['id'], level + 1)] + ([] if near else [(ally['id'], 2)]), 'level-events')
            self.check('英雄升级' not in result['feedback'] and '可学习技能' not in result['feedback'] and
                       all(row.get('eyeCandy') for row in result['events'] if row['kind'] == 'level'), 'level-feedback')
        else:
            ident, total, minimum, xp = ('ugho', 62, 38, 260) if role == 'melee' else ('unec', 41, 43, 291)
            self.check(self.row['target']['type'] == ident and self.row['target']['experience'] == total and
                       self.row['target']['wave'] == 1, 'first-wave-data')
            gain = helper = total // 2
            level, points = 2, 2
            bounty = tags[0]['gold'] if tags else 0
            self.check(minimum <= bounty <= minimum + 10 and not levels, 'creep-bounty')
            rewards = [bounty, 0, 0]
            expected = [('', 0, bounty)]
        self.hero_panel('before', before, level, xp, points)
        self.hero_panel('after', after, level + int(hero), xp + gain, points + int(hero))
        self.check(before['hud']['xp']['checksum'] != after['hud']['xp']['checksum'], 'experience-repaint')
        self.check([end['xp'] - start['xp'] for start, end in zip(before['players'], after['players'])] == [gain, 0, helper], 'shared-experience')
        self.check(victim['xp'] == 900 and ally['xp'] == (helper if spell else {'hero': 1070, 'melee': 1101, 'ranged': 1121}[role]), 'other-heroes')
        self.check([end['gold'] - start['gold'] - wages(before, after) for start, end in zip(before['players'], after['players'])] == rewards, 'gold')
        self.check([end['reliable'] - start['reliable'] for start, end in zip(before['players'], after['players'])] ==
                   ([rewards[0], 0, rewards[2]] if hero else [0, 0, 0]), 'reliable-gold')
        self.check(sorted((e.get('reason', ''), e['audienceActor'], e['gold']) for e in tags) == sorted(expected), 'award-list')
        for index, event in enumerate(tags):
            player = after['players'][event['audienceActor']]
            overhead = event.get('reason') in ['nearby', 'firstBlood']
            origin = player if overhead else self.row['target']
            self.check(event['recipient'] == player['id'] and event['source'] == owner['id'] and event['observers'] is False and
                       event['frame'] == after['frame'] and event['text'] == '+' + str(event['gold']) and
                       event['target'] == event['textTarget'] == origin['id'] and position(event) == position(origin) and
                       event['effect']['model'] == self.model and event['effect']['attachment'] == ('overhead' if overhead else 'origin'),
                       'award-' + str(index))
        local_tags = sorted('+' + str(gold) for _, actor, gold in expected if actor == 0)
        graphics = result['graphics']
        self.check(sorted(tag['text'] for tag in after['feedback']) == local_tags and
                   all(not tag['hidden'] and tag['opacityThousandths'] == 1000 for tag in after['feedback']), 'recipient-only')
        self.check(readable(graphics['labels'], local_tags), 'visible-gold')
        self.check(readable(self.row['restore']['fadeStart'], local_tags), 'visible-gold-at-fade')
        self.check(readable(self.row['restore']['lastVisible'], local_tags), 'visible-gold-at-expiry')
        sample = graphics.get('sample', {})
        self.check(sample.get('roots') == len(local_tags) == len(graphics['effects']) and
                   sample.get('pixels', 0) >= 4 and sample.get('maximum', 0) > 12, 'gold-pixels')
        self.check(sum('overhead' in item.get('attachment', '').lower() and item.get('target') == owner['id']
                       for item in graphics['effects']) == len(local_tags) - 1, 'overhead-effects')

    def checkpoint(self):
        recovery = self.row['restore']
        proof = recovery['proof']
        earned, before, after = self.row['impact']['after'], recovery['before'], recovery['after']
        self.check(proof['before'] == proof['restored'] and proof['expected'] == proof['actual'] and
                   proof['originalSha256'] == proof['restoredSha256'] and len(proof['originalSha256']) == 6, 'restore')
        self.check(before['frame'] == earned['frame'] + 60 and after['frame'] == before['frame'] + 5 and
                   before['firstBlood'] and after['firstBlood'] and not recovery['repeated'], 'no-reissue')
        self.check(sorted(tag['text'] for tag in recovery['fading']) == sorted(tag['text'] for tag in earned['feedback']) and
                   all(tag['opacityThousandths'] == 50 for tag in recovery['fading']) and
                   not before['feedback'] and not after['feedback'], 'feedback-expiry')
        for stage, snapshot in [('expired', before), ('restored', after)]:
            self.check(all(a['gold'] + wages(earned, snapshot) == b['gold'] and
                           all(a[key] == b[key] for key in ['xp', 'level', 'points', 'reliable', 'kills', 'deaths', 'lastHits'])
                           for a, b in zip(earned['players'], snapshot['players'])), stage + '-ledger')
            self.check(snapshot['hud']['gold'] == str(snapshot['players'][0]['gold']) and
                       all(snapshot['hud'][name] == earned['hud'][name] for name in ['selection', 'name', 'xp', 'values', 'points']), stage + '-hud')

    def run_case(self, device, role, distance):
        self.mobile = device != 'pc'
        spell = distance != 108
        hero = 'sniper' if spell else 'sven'
        label = role + '-' + str(distance)
        self.row = {'device': device, 'case': label, 'viewport': DEVICES[device], 'passed': False, 'checks': {}, 'screenshots': {}}
        self.report['cases'].append(self.row)
        try:
            if role == 'hero':
                draft = self.probe('rewardDraft', hero)
                self.row['draft'] = draft
                self.check(draft['type'] == self.combat['heroes'][hero]['tavern'] and
                           draft['identity'].endswith(self.report['build']['hashes']['/combat.json']), 'tavern')
                self.tap(draft['tavern'])
                self.button('pick-' + hero)
            target = self.probe('rewardArena', role, distance)
            self.row['target'] = target
            if spell:
                self.button('skills')
                self.button('learn-3')
                self.button('back')
            self.row['before'] = self.probe('rewardState')
            if role == 'hero':
                self.shot(label + '-before')
            self.command('cast-3' if spell else 'attack', 't' if spell else 'a')
            self.check(self.evaluate('window.dota.inspect().targeting.intent') == ('cast' if spell else 'attack'), 'aim')
            self.tap(target['point'])
            self.row['impact'] = self.probe('rewardImpact', target['id'])
            self.shot(label + '-earned')
            self.row['restore'] = self.probe('rewardRestore')
            if role == 'hero':
                self.shot(label + '-restored')
            trace = self.probe('trace')
            self.row['trace'] = trace
            commands = ['pick', 'learn', 'cast'] if spell else ['pick'] + ['attack'] * {'hero': 1, 'melee': 2, 'ranged': 3}[role]
            ops = trace['operations']
            self.check([op['type'] for op in ops] == commands and ops[-1]['target'] == target['id'] and
                       all(op['actor'] == 0 and 0 < op['bytes'] <= 20 for op in ops), 'packets')
            if spell:
                self.check(ops[1]['arg'] == ops[2]['arg'] == 3 and self.row['before']['players'][0]['ultimate'] == 1, 'learn')
            self.check(trace['pointers'] and all(p['trusted'] and p['kind'] == ('touch' if self.mobile else 'mouse')
                                                for p in trace['pointers']), 'trusted-pointer')
            if not self.mobile:
                self.check(any(k['trusted'] and k['key'] == ('t' if spell else 'a') for k in trace['keys']), 'trusted-key')
            self.check(not trace['errors'] and not trace['lateAssetRequests'], 'client')
            self.battle(role, distance)
            self.awards(role, distance)
            self.checkpoint()
            self.row['passed'] = all(self.row['checks'].values())
        except Exception:
            self.row['error'] = traceback.format_exc()
            self.check(False, 'exception')
            self.row['trace'] = self.probe('trace')
            self.shot(label + '-failure')
        self.save()
        print(json.dumps({'device': device, 'case': label, 'failures': [name for name, ok in self.row['checks'].items() if not ok],
                          'error': self.row.get('error')}), flush=True)

    def run(self, devices):
        self.report['devices'] = devices
        self.start(devices[0])
        for device in devices:
            width, height = DEVICES[device]
            self.browser('set', 'viewport', width, height)
            self.browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 8000)
            for role in ['hero', 'melee', 'ranged']:
                self.run_case(device, role, 108)
            for distance in ([1299, 1300, 1301, 1324, 1325, 1326] if device == 'pc' else [1326]):
                self.run_case(device, 'hero', distance)
        self.report['passed'] = all(row['passed'] for row in self.report['cases'])
        self.report['checks'] = sum(len(row['checks']) for row in self.report['cases'])
        self.report['screenshots'] = sum(len(row['screenshots']) for row in self.report['cases'])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--label', choices=['red', 'check', 'overlap-red', 'final'], default='final')
    parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
    args = parser.parse_args()
    page = RewardBrowser(args.label)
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
