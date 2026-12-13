import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import traceback

sys.dont_write_bytecode = True
from registered_hero_browser import HeroBrowser, DEVICES, ROOT
from unit_pick_browser import PickBrowser


class PortalMinimapBrowser(PickBrowser):
    host_options = ('--portal',)
    session_prefix = 'dotatpmini'

    def __init__(self, label):
        HeroBrowser.__init__(self, 'tp-62/minimap', 'sven', 'H001', '')
        self.out = ROOT / '.local/dota/validation/tp-62/minimap' / label
        self.out.mkdir(parents=True, exist_ok=True)
        self.runtime = Path(tempfile.mkdtemp(dir=self.out, prefix='session-'))

    def wait(self, expression):
        self.browser('wait', '--fn', expression, '--timeout', 8000)

    def observe(self, name, frames=0):
        state = self.probe('portalObserve', frames)
        state.update(self.evaluate('''(()=>{
          const {camera,input,selection}=window.dota.inspect(),el=document.querySelector(".dota-minimap");
          return {camera:camera.target.map(v=>Math.round(v*256)),selection:selection?.units,locked:camera.locked,
            pointers:input.pointers,captured:el.hasPointerCapture(window.lastPointer??1),virtual:input.virtual};
        })()'''))
        self.row['frames'][name] = state
        return state

    def map_point(self, x, y):
        return self.evaluate('''(()=>{
          const r=document.querySelector(".dota-minimap").getBoundingClientRect();
          const x=Math.round(r.left+('''+str(x)+'''+8192)*r.width/16384),y=Math.round(r.top+(8192-('''+str(y)+'''))*r.height/16384);
          return [x,y];
        })()''')

    def expected(self):
        return self.evaluate('''(()=>{
          const r=document.querySelector(".dota-minimap").getBoundingClientRect();
          let [x,y]=window.lastPosition;
          if(document.pointerLockElement){
            const c=document.querySelector(".dota-world").getBoundingClientRect(),{input,layout}=window.dota.inspect();
            x=c.left+input.virtual.x*c.width/layout.logical[0];
            y=c.top+input.virtual.y*c.height/layout.logical[1];
          }
          return [Math.round((-8192+(x-r.left)*16384/r.width)*256),Math.round((8192-(y-r.top)*16384/r.height)*256)];
        })()''')

    def setup_portal(self):
        self.tap(self.probe('reset', 'sven')['tavern'])
        self.button('pick-sven')
        scene = self.probe('portalArrange', 2)
        self.row['scene'] = scene
        return scene

    def arm(self, scene, label):
        if self.locked:
            self.browser('press', 'Numpad7')
        else:
            self.tap(scene['slot']['center'])
        state = self.observe(label)
        self.check(state['mode'] == 'item' and state['locked'] == self.locked, label)
        return state

    def mouse(self, point, button):
        self.browser('mouse', 'move', *point)
        self.browser('mouse', 'down', button)
        self.browser('mouse', 'up', button)

    def locate(self, label, point, armed):
        self.browser('mouse', 'move', *point)
        self.browser('mouse', 'down', 'right')
        try:
            down = self.observe(label+'-down')
            expected = self.expected()
            self.row['expected'][label] = expected
            self.check(down['camera'] == expected, label+'-immediate')
            self.check(down['mode'] == 'item', label+'-aim')
            self.check(down['pointer']['trusted'] and down['pointer']['kind'] == 'mouse' and not down['captured'] and not down['pointers'], label+'-press')
            self.browser('mouse', 'move', point[0]+20, point[1]+20)
            if label == 'far':
                self.browser('mouse', 'move', *self.ground)
        finally:
            self.browser('mouse', 'up', 'right')
        self.browser('mouse', 'move', *self.map_point(-3600, 2100))
        after = self.observe(label+'-released')
        self.check(after['camera'] == expected and after['mode'] == 'item' and not after['captured'] and not after['pointers'], label+'-release')
        self.check(all(after[k] == down[k] == armed[k] for k in ['hero', 'selection', 'mana', 'ops', 'item', 'frame']), label+'-no-spend')
        return after['mode'] == 'item' and after['camera'] == expected

    def confirm(self, scene, label, where):
        self.tap(where)
        cast = self.observe(label+'-cast')
        self.check(cast['mode'] is None and cast['op']['type'] == 'usePoint' and cast['op']['arg'] == 0 and cast['op']['bytes'] == 20 and cast['ops'] == 2, label+'-order')
        self.check(cast.get('channel') == 'A1R5' and cast.get('at') == cast['frame'] + 60 and cast['mana'] == scene['mana'] - 7500 and
                   cast['item']['charges'] == 1 and cast['hero'] == scene['hero'], label+'-channel')
        self.shot(label+'-channel')
        end = self.observe(label+'-end', 60)
        self.check(end['hero'] != scene['hero'] and not end.get('channel') and not end['captured'] and not end['pointers'] and end['ops'] == 2, label+'-land')
        self.row.setdefault('traces', []).append(self.probe('trace'))

    def desktop(self, scene):
        if self.locked:
            self.button('pointer-lock')
            self.wait('document.pointerLockElement!==null')
        armed = self.arm(scene, 'armed')
        self.mouse(self.ground, 'right')
        cancelled = self.observe('cancel-ground')
        self.check(cancelled['mode'] is None and cancelled['ops'] == armed['ops'] and cancelled['camera'] == armed['camera'], 'ground-cancel')
        self.browser('press', 'a')
        attack = self.observe('attack')
        self.mouse(self.far, 'right')
        cancel = self.observe('cancel-attack')
        self.check(attack['mode'] == 'attack' and cancel['mode'] is None and cancel['ops'] == armed['ops'] and cancel['camera'] == armed['camera'], 'attack-cancel')
        armed = self.arm(scene, 'rearmed')
        success = self.locate('far', self.far, armed)
        self.shot('aim-far')
        if success:
            success = self.locate('tower', self.tower, armed)
        if success:
            destination = self.evaluate('window.dota.inspectTerrain(-1190,-1740).screen.map(Math.round)')
            self.browser('mouse', 'move', *destination)
            self.shot('aim-tower')
            self.confirm(scene, 'terrain', destination)
        if self.locked:
            self.browser('press', 'Escape')
            self.wait('document.pointerLockElement===null')
        scene = self.setup_portal()
        if self.locked:
            self.button('pointer-lock')
            self.wait('document.pointerLockElement!==null')
        self.arm(scene, 'map-armed')
        self.confirm(scene, 'map', self.tower)
        self.mouse(self.far, 'right')
        mini = self.observe('normal-map')
        self.mouse(self.ground, 'right')
        ground = self.observe('normal-ground')
        self.check(mini['ops'] == 3 and mini['op']['type'] == 'move' and mini['camera'] == ground['camera'], 'normal-map-move')
        self.check(ground['ops'] == 4 and ground['op']['type'] == 'move', 'normal-ground-move')
        if self.locked:
            self.browser('press', 'Escape')
            self.wait('document.pointerLockElement===null')

    def touch(self, scene):
        for event in ['touchCancel', 'touchEnd']:
            a, b = [dict(x=x, y=y, id=1) for x, y in [self.far, self.tower]]
            gesture = [{'type':'touchStart', 'points':[a]}, {'type':'touchMove', 'points':[b]}, {'type':event, 'points':[]}]
            subprocess.run(['node', str(ROOT/'games/dota/tests/touch_input.mjs'), self.endpoint, self.origin+'/', 'gesture', json.dumps(gesture)],
                           cwd=self.runtime, env=self.env, check=True, timeout=25)
            row = self.observe(event)
            self.check(row['ops'] == 1 and row['camera'][0] < 0 and row['camera'][1] < 0 and not row['pointers'] and not row['captured'], event)
        self.arm(scene, 'armed')
        self.confirm(scene, 'map', self.tower)

    def exercise(self, name, size, locked=False):
        self.mobile = name.startswith(('phone', 'pad'))
        self.locked = locked
        self.row = {'device': name, 'viewport': size, 'screenshots': {}, 'frames': {}, 'checks': {}, 'expected': {}}
        self.report['cases'].append(self.row)
        self.browser('set', 'viewport', *size)
        self.wait('window.dota.inspectLayout().viewport.join(",")==="'+','.join(map(str,size))+'"')
        if locked:
            self.button('fullscreen')
            self.wait('!!document.fullscreenElement && window.dota.inspectLayout().logical[0]>1600')
        self.ground = [size[0]//2, size[1]//3]
        self.far = self.map_point(3420, 3190)
        self.tower = self.map_point(-1190, -1740)
        scene = self.setup_portal()
        if self.mobile:
            self.touch(scene)
        else:
            self.desktop(scene)
        trace = self.probe('trace')
        self.row['trace'] = trace
        self.check(not trace['errors'] and not trace['lateAssetRequests'] and all(v['trusted'] and v['kind']==('touch' if self.mobile else 'mouse') for v in trace['pointers']), 'native')
        self.row['passed'] = all(self.row['checks'].values())
        if self.evaluate('!!document.fullscreenElement'):
            self.browser('press', 'Escape')
            self.wait('!document.fullscreenElement')
        self.save()


parser = argparse.ArgumentParser()
parser.add_argument('--label', choices=['red', 'check', 'final'], default='final')
args = parser.parse_args()
page = PortalMinimapBrowser(args.label)
try:
    page.start()
    page.evaluate('document.addEventListener("pointerdown",e=>{window.lastPointer=e.pointerId;window.lastPosition=[e.clientX,e.clientY]},true);0')
    page.exercise('pc', DEVICES['pc'])
    page.exercise('locked', [1600,900], True)
    for name in ['phone-landscape','phone-portrait','pad-landscape','pad-portrait']:
        page.exercise(name, DEVICES[name])
    page.report['passed'] = not page.report['failures']
except Exception:
    page.report['error'] = traceback.format_exc()
    page.shot('failure')
finally:
    page.stop()
    page.save()
print(json.dumps({key:page.report.get(key) for key in ['passed','failures','error']}))
assert page.report['passed']
