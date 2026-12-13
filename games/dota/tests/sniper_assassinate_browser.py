import argparse
import json
import sys
import tempfile
import traceback
from pathlib import Path

sys.dont_write_bytecode = True
from registered_hero_browser import HeroBrowser, DEVICES, ROOT
from unit_pick_browser import PickBrowser


class SniperBrowser(PickBrowser):
    session_prefix = 'dotasnipe'
    host_options = ('--assassinate',)

    def __init__(self, before):
        HeroBrowser.__init__(self, 'sniper-63/assassinate', 'sniper', 'Usyl', '')
        if before:
            self.out = self.out.parent / 'before-browser'
        self.out.mkdir(parents=True, exist_ok=True)
        self.runtime = Path(tempfile.mkdtemp(dir=self.out, prefix='session-'))

    def view(self, label, actor=0, steps=0, restore=False):
        data = self.probe('assassinationView', actor, steps, restore)
        self.row[label] = data
        return data

    def visible(self, phase):
        sample = phase.get('marker') or {}
        return phase['markerCount'] == 1 and sample.get('pixels', 0) >= 4 and sample.get('maximum', 0) > 12

    def exercise(self, name):
        width, height = DEVICES[name]
        self.mobile = name != 'pc'
        self.row = {'device': name, 'viewport': [width, height], 'checks': {}, 'screenshots': {}}
        self.report['cases'].append(self.row)
        self.browser('set', 'viewport', width, height)
        self.browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"')
        self.tap(self.probe('reset', 'sniper')['tavern'])
        self.button('pick-sniper')
        arena = self.probe('assassinationArena')
        self.row['initial'] = arena
        self.button('skills')
        self.button('learn-3')
        self.command('cast-3', 't')
        self.tap(arena['point'])
        aimed = self.view('aimed')
        self.check(aimed.get('windup') == aimed['frame'] + 40 and self.visible(aimed), 'original-aim')
        self.check(aimed['delta'] is not None and aimed['delta'] <= 1 and aimed['sequence'] == 'Stand', 'overhead')
        self.shot('aim')
        self.command('stop', 's')
        cancelled = self.view('cancelled')
        self.check(cancelled['markerCount'] == 0 and not cancelled['until'] and cancelled['mana'] == arena['mana'], 'cancelled')
        self.command('cast-3', 't')
        self.tap(cancelled['point'])
        locked = self.view('locked', steps=5)
        enemy = self.view('enemy', 1)
        self.tap(enemy['point'])
        enemy = self.view('selected', 1)
        self.check(enemy['markerCount'] == 0, 'enemy-no-reticle')
        self.check(enemy['status'] == {'title': 'Assassinate', 'body': 'This unit is about to be assassinated.'}, 'enemy-warning')
        self.shot('warning')
        observer = self.view('observer', -1)
        restored = self.view('restored', restore=True)
        self.check(self.visible(observer) and self.visible(restored) and locked['hash'] == observer['hash'] == restored['hash'], 'observer-and-rejoin')
        launch = self.view('launch', steps=35)
        self.check(launch['mana'] == arena['mana'] - 17500 and launch['until'] == launch['frame'] + 400, 'release-cost')
        mid = self.view('mid', steps=3)
        self.check(self.visible(mid) and bool(mid['projectile']) and mid['projectile']['pixels'] > 0, 'flight-during-backswing')
        self.shot('flight')
        hit = self.view('hit', actor=1, steps='conceal')
        self.check(not hit['shooterVisible'] and hit['bursts'] == ['Death'], 'enemy-visible-impact')
        self.check(hit['damage'] == 1 and arena['hp'] - hit['hp'] == 26625 and hit['stun'] == hit['frame'] + 1, 'damage-stun')
        ended = self.view('ended', actor=1, steps=5)
        self.check(ended['markerCount'] == 0 and ended.get('spellEnd') == ended['frame'], 'cleanup')
        trace = self.probe('trace')
        self.row['trace'] = trace
        self.check(not trace['errors'] and not trace['lateAssetRequests'] and all(p['trusted'] for p in trace['pointers']), 'real-input')
        self.check([o['type'] for o in trace['operations']] == ['pick', 'learn', 'cast', 'stop', 'cast'] and max(o['bytes'] for o in trace['operations']) <= 16, 'operation-only')
        self.view('owner', restore=True)
        self.tap(self.probe('reset', 'sniper')['tavern'])
        self.button('pick-sniper')
        passive = self.probe('passiveArena')
        self.button('skills')
        self.button('learn-1')
        self.button('learn-2')
        self.command('attack', 'a')
        ready = self.probe('preparePassiveHit')
        self.check(passive['range'] == 550 and ready['range'] == 650 and ready['skills'] == [0, 1, 1, 0], 'passives-learned')
        self.tap(ready['target'])
        windup = self.probe('readPassiveHit', 0)
        self.check(windup.get('watch') == 1 and not windup['icon'], 'headshot-watches-before-hit')
        landing = self.probe('readPassiveHit', 'land')
        if self.mobile:
            recipient = self.view('passiveRecipient', actor=1)
            self.check(recipient['origin'] == recipient['hash'] and recipient['frame'] == landing['frame'], 'victim-rejoin')
            self.tap(recipient['point'])
        else:
            self.tap(landing['point'])
        active = self.probe('readPassiveHit', 0)
        self.check(active['speed'] == 100 and not active['stunned'] and active['icon'] and active['hp'] < windup['hp'], 'headshot-slow')
        self.shot('headshot')
        last = self.probe('readPassiveHit', 10)
        cleared = self.probe('readPassiveHit', 1)
        self.check(last['icon'] and not cleared['icon'] and cleared['speed'] == windup['speed'], 'headshot-expiry')
        passive_trace = self.probe('trace')
        self.row['passives'] = {'ready': ready, 'windup': windup, 'active': active, 'last': last, 'cleared': cleared, 'trace': passive_trace}
        self.check([o['type'] for o in passive_trace['operations']] == ['pick', 'learn', 'learn', 'attack'] and not passive_trace['lateAssetRequests'] and not passive_trace['errors'], 'passive-input')
        self.save()


parser = argparse.ArgumentParser()
parser.add_argument('--before', action='store_true')
parser.add_argument('--devices', choices=DEVICES, nargs='+', default=list(DEVICES))
args = parser.parse_args()
page = SniperBrowser(args.before)
try:
    page.start()
    for device in args.devices:
        page.exercise(device)
    page.report['passed'] = not page.report['failures']
except Exception:
    page.report['error'] = traceback.format_exc()
    if page.report['cases']:
        page.shot('failure')
finally:
    page.stop()
    page.save()
print(json.dumps({key: page.report.get(key) for key in ['passed', 'failures', 'error']}))
assert page.report['passed']
