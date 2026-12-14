import argparse
import json
import traceback

from sven_combat_browser import CombatBrowser, DEVICES, rendered


class AttackBrowser(CombatBrowser):
    scenarios = ('slash', 'miss', 'desolator', 'cuirass', 'vampiric')

    def scenario(self, device, name):
        self.mobile = device != 'pc'
        self.row = {'device': device, 'case': name, 'viewport': DEVICES[device], 'checks': {}, 'screenshots': {}, 'passed': False}
        self.report['cases'].append(self.row)
        try:
            draft = self.record('draft', 'rewardDraft', 'sven')
            self.tap(draft['tavern'])
            self.button('pick-sven')
            mode = 'miss' if name == 'miss' else 'slash'
            item = {'desolator': 'I097', 'cuirass': 'I0BJ', 'vampiric': 'I0BG'}.get(name, 'I099')
            arena = self.record('arena', 'combatSetup', mode, item)
            self.check(arena['skills'] == [0, 0, 0, 0] and arena['item'] == item, 'item-only')
            self.command('attack', 'a')
            self.tap(arena['point'])
            result = self.record('timeline', 'combatPerform', mode)
            first = result['first']
            hit = name == 'slash'
            self.check(not result['before']['active']['slash'] and first['miss'] == (name == 'miss'), 'start')
            self.check(len(first['active']['slash']) == int(hit), 'secondary')
            self.check((first['secondary'] < result['before']['secondary']) == hit, 'splash')
            if hit:
                self.effect(result['shown'], 'slash', arena['secondary'], 'chest', 'cleave-position', [2333, 2833])
                self.check(rendered(result['sample'].get('slash')), 'cleave-pixels')
                self.shot(name)
                proof = self.record('proof', 'replay', 1)
                self.check(proof['before'] == proof['restored'] and proof['expected'] == proof['actual'] and
                           proof['originalSha256'] == proof['restoredSha256'], 'checkpoint')
                self.probe('step', 5)
                self.check(not self.probe('combatState')['active']['slash'], 'expired')
            if name == 'desolator':
                self.check(first['units'][1]['armor'] == result['before']['units'][1]['armor'] - 700, 'armor')
                self.effect(result['shown'], 'corrosion', first['units'][1]['id'], 'chest', 'impact', [800, 1333])
                self.check(rendered(result['sample'].get('corrosion')), 'impact-pixels')
                self.check(rendered(result['sample'].get('orb')), 'weapon-pixels')
                self.shot(name)
            if name in ('cuirass', 'vampiric'):
                status = 'B0GP' if name == 'cuirass' else 'B075'
                self.check(any(icon['buff'] == status and icon['different'] == 0 for icon in result['shown']['panel']['status']), 'status-icon')
                self.check(rendered(result['sample'].get(name)), 'aura-pixels')
                self.check(any(row.get('point') == 'origin' and row['target'] == 1 for row in result['shown']['active'][name]), 'origin')
                if name == 'vampiric':
                    self.check(first['units'][0]['hp'] > result['before']['units'][0]['hp'], 'healed')
                self.shot(name)
            trace = self.record('trace', 'trace')
            self.check([op['type'] for op in trace['operations']] == ['pick', 'attack'] and
                       all(0 < op['bytes'] <= 20 for op in trace['operations']), 'operations')
            self.check(trace['pointers'] and all(p['trusted'] and p['kind'] == ('touch' if self.mobile else 'mouse')
                                                 for p in trace['pointers']), 'trusted')
            self.check(not trace['lateAssetRequests'] and not trace['errors'], 'client')
            self.row['passed'] = all(self.row['checks'].values())
        except Exception:
            self.row['error'] = traceback.format_exc()
            self.check(False, 'exception')
        self.save()
        print(device, name, [key for key, value in self.row['checks'].items() if not value], (self.row.get('error') or '')[-300:], flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--label', choices=['red', 'check', 'final'], default='final')
    parser.add_argument('--devices', nargs='+', choices=DEVICES, default=['pc', 'phone-landscape'])
    args = parser.parse_args()
    page = AttackBrowser(args.label, 'feedback-64/items')
    page.combat_case = True
    try:
        page.run(args.devices)
    finally:
        page.stop()
        page.save()
    print(json.dumps({'checks': page.report.get('checks'), 'passed': page.report['passed']}))
    raise SystemExit(0 if page.report['passed'] else 1)


if __name__ == '__main__':
    main()
