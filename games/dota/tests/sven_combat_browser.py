import argparse
import hashlib
import json
import traceback

from sven_strength_browser import ASSETS, DEVICES, StrengthBrowser, rendered

models = {
    r'abilities\spells\nightelf\battleroar\roarcaster.mdx': 'bff6bee689917f4392c350ba50fd1b3517e0a656f1e5d7441d3a80768965687d',
    r'abilities\spells\orc\voodoo\voodooauratarget.mdx': '23d8215f5358332fe66f2130ad9eb9a6ab47c1d2c9188b3de1e9917fcb3ff653',
    r'abilities\spells\other\cleave\cleavedamagetarget.mdx': '9608f2a4f7b580c0c8a0cc6d7646ffab98bec69ba60daa6359692c4118f738d4',
}


class CombatBrowser(StrengthBrowser):
    scenarios = ('cast', 'slash', 'miss', 'bolt', 'blocked')

    def start(self, first):
        super().start(first)
        assets = json.loads((ASSETS / 'manifest.json').read_bytes())['assets']
        for path, digest in models.items():
            assert digest == assets[path]['sha256'] == hashlib.sha256((ASSETS / assets[path]['file']).read_bytes()).hexdigest()
        self.report['sourceModels'] = models

    def effect(self, state, key, target, point, label, interval):
        items = [item for item in state['active'][key] if item.get('target') == target]
        self.check(len(items) == 1 and all(item['kind'] in ['effect', 'attachment'] and item['point'] == point and
                   item['position'] == item['anchor'] and item['interval'] == interval for item in items), label)

    def warcry(self, result, arena):
        first, before, shown = (result[key] for key in ('first', 'before', 'shown'))
        self.check(not before['active']['cast'] and not before['active']['aura'], 'windup')
        self.check(first['units'][0]['mana'] == arena['mana'] - 2500 and first['units'][0]['cd'][2] == first['frame'] + 640, 'cost')
        self.check(len(first['active']['cast']) == 1 and len(first['active']['aura']) == 2, 'count')
        self.effect(shown, 'cast', 1, 'overhead', 'caster-position', [1000, 1867])
        for ident in (1, 3):
            self.effect(shown, 'aura', ident, 'overhead', 'ally-position-' + str(ident), [2600, 3100])
        self.check(len(shown['sounds']) == 1 and shown['sounds'][0]['event'] == 'ABTR' and 'origin' in shown['sounds'][0], 'sound')
        self.check(rendered(result['sample'].get('cast')), 'caster-pixels')
        aura = result['sample'].get('aura') or {}
        self.check(aura.get('roots') == 2 and aura['pixels'] >= 4 and aura['maximum'] > 12, 'ally-pixels')
        self.shot('cast')
        self.tap(arena['friend'])
        phases = self.record('phases', 'combatPhases')
        for name in ('early', 'stand', 'restored', 'last'):
            state = phases[name]
            self.check(state['panel'].get('selection') == 3 and state.get('bonus') == '+4' and
                       any(r['buff'] == 'B0BV' and not r['different'] for r in state['panel']['status']), name + '-icon')
            self.check(state['units'][2]['armor'] == before['units'][2]['armor'] + 400 and
                       state['units'][2]['speed'] == round(before['units'][2]['speed'] * 112 / 100), name + '-stats')
            self.effect(state, 'aura', 3, 'overhead', name + '-sequence', [2600, 3100] if name == 'early' else [4333, 8133])
        proof = phases['proof']
        self.check(proof['expected'] == proof['actual'] and proof['before'] == proof['restored'] and
                   proof['originalSha256'] == proof['restoredSha256'] and not phases['restored']['active']['cast'], 'replay')
        self.check(phases['end']['units'][2]['armor'] == before['units'][2]['armor'] and not phases['end'].get('bonus'), 'expired')
        death = phases['end']['active']['aura']
        self.check(len(death) == 2 and all(item['interval'] == [8467, 9100] for item in death), 'death')
        self.check(not phases['finished']['active']['aura'], 'released')

    def scenario(self, device, name):
        self.mobile = device != 'pc'
        self.row = {'device': device, 'case': name, 'viewport': DEVICES[device], 'checks': {}, 'screenshots': {}, 'passed': False}
        self.report['cases'].append(self.row)
        try:
            draft = self.record('draft', 'rewardDraft', 'sven')
            self.tap(draft['tavern'])
            self.button('pick-sven')
            arena = self.record('arena', 'combatSetup', name)
            slot = 2 if name == 'cast' else 1 if name in ('slash', 'miss') else 0
            self.command('skills', 'o')
            self.command('learn-' + str(slot), 'tcw'[slot])
            self.button('back')
            self.browser('wait', '[data-command="cast-' + str(slot) + '"]', '--timeout', 7000)
            if slot == 1:
                self.command('attack', 'a')
            else:
                self.command('cast-' + str(slot), 'tcw'[slot])
            if slot != 2:
                self.tap(arena['point'])
            result = self.record('timeline', 'combatPerform', name)
            first = result['first']
            if slot == 2:
                self.warcry(result, arena)
            elif slot == 1:
                self.check(first['miss'] == (name == 'miss'), 'miss')
                self.check(len(first['active']['slash']) == (0 if first['miss'] else 1), 'secondary')
                self.check((first['secondary'] < result['before']['secondary']) == (name == 'slash'), 'splash')
                if name == 'slash':
                    self.effect(result['shown'], 'slash', arena['secondary'], 'chest', 'cleave-position', [2333, 2833])
                    self.check(rendered(result['sample'].get('slash')), 'cleave-pixels')
            else:
                self.effect(result['before'], 'bolt', 1, 'weapon', 'weapon', [0, 800])
                self.check(len(result['launch']['active']['hammer']) == 1, 'flight')
                self.check(len(first['active']['hammer']) == (0 if name == 'blocked' else 2), 'explosions')
                self.check(first['units'][1]['stun'] == (0 if name == 'blocked' else first['frame'] + 40), 'stun')
                self.check((first['units'][1]['hp'] < arena['hp']) == (name == 'bolt'), 'bolt-damage')
            if name != 'cast':
                self.shot(name)
            trace = self.record('trace', 'trace')
            self.check([op['type'] for op in trace['operations']] == ['pick', 'learn', 'attack' if slot == 1 else 'cast'] and
                       all(0 < op['bytes'] <= 20 for op in trace['operations']), 'operations')
            self.check(trace['pointers'] and all(p['trusted'] and p['kind'] == ('touch' if self.mobile else 'mouse')
                                                 for p in trace['pointers']), 'trusted')
            self.check(not trace['lateAssetRequests'] and not trace['errors'], 'client')
            self.row['passed'] = all(self.row['checks'].values())
        except Exception:
            self.row['error'] = traceback.format_exc()
            self.check(False, 'exception')
        self.save()
        print(device, name, [k for k, v in self.row['checks'].items() if not v], (self.row.get('error') or '')[-240:], flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--label', choices=['red', 'check', 'final'], default='final')
    parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
    args = parser.parse_args()
    page = CombatBrowser(args.label, 'sven-combat')
    try:
        page.run(args.devices)
    finally:
        page.stop()
        page.save()
    print(page.report.get('checks'), page.report['passed'])
    raise SystemExit(0 if page.report['passed'] else 1)


if __name__ == '__main__':
    main()
