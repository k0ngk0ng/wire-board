import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import traceback

from registered_hero_browser import DEVICES, HeroBrowser

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/roshan-visual'
assets = root / '.local/dota/assets'
tests = root / 'games/dota/tests'
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
parser.add_argument('--cases', nargs='+', choices=['slam','shield','bash'],default=['slam','shield','bash'])
args = parser.parse_args()


def find(view, role, target=None, kind=None):
    return [v for v in view['visible'] if v['role']==role and (target is None or v['target']==target) and (kind is None or v['kind']==kind)]


def event(state, kind):
    events = [v for v in state['events'] if v['kind']==kind]
    assert len(events)==1,(state['frame'],events)
    return events[0]


def check_view(view):
    assert view['original']['checksum']==view['restored']['checksum']==view['enemy']['checksum']
    hidden = view['hidden']
    assert not hidden['canSee'] and hidden['fog']!=2
    assert not hidden['visible'] and not hidden['particles'] and not view['leak']['pixels'],(hidden,view['leak'])
    assert view['view']['canSee'] and view['view']['fog']==2


class VisualBrowser(HeroBrowser):
    def start(self, first):
        for folder in ['profile','home','config','cache','tmp','s']:
            (self.runtime/folder).mkdir(parents=True,exist_ok=True)
        self.env = dict(os.environ,HOME=str(self.runtime/'home'),TMPDIR=str(self.runtime/'tmp'),XDG_CONFIG_HOME=str(self.runtime/'config'),XDG_CACHE_HOME=str(self.runtime/'cache'),AGENT_BROWSER_SOCKET_DIR='s',AGENT_BROWSER_SCREENSHOT_DIR=str(self.out),AGENT_BROWSER_NO_VERSION_CHECK='1',AGENT_BROWSER_HOME=str(self.runtime/'home'))
        self.session = subprocess.check_output(['agent-browser','session','id','--scope','worktree','--prefix','roshanart'],cwd=self.runtime,env=self.env,text=True).strip()
        command = ['node',str(tests/'roshan_visual_host.mjs')]
        with (self.out/'host.log').open('w') as log:
            self.host = subprocess.Popen(command,cwd=self.runtime,env=self.env,stdout=subprocess.PIPE,stderr=log,text=True)
            source = json.loads(self.host.stdout.readline())
        self.origin = source.pop('origin')
        self.report['source'] = source
        assert self.origin.startswith('http://127.0.0.1:') and source['combatSha256']==self.digest
        self.models = source['models']
        self.browser('set','viewport',*DEVICES[first])
        self.browser('open',self.origin)
        self.ready()

    def ready(self):
        self.browser('wait','[data-dota-ready="true"],[data-dota-error="true"]','--timeout',120000)
        assert not self.evaluate('document.querySelector("main").dataset.dotaError'),self.evaluate('document.querySelector(".dota-loading").textContent')
        self.endpoint = self.browser('get','cdp-url')

    def call(self,name,*values):
        return self.evaluate('window.roshanVisual.'+name+'('+','.join(map(json.dumps,values))+')')

    def record(self,stem):
        trace = self.call('trace')
        self.row['traces'].append(trace)
        for label in trace['images']:
            body = base64.b64decode(self.call('capture',label).split(',')[1])
            filename = stem+'-'+label+'.jpg'
            (self.out/filename).write_bytes(body)
            self.row['images'][filename] = hashlib.sha256(body).hexdigest()
        assert not trace['errors'] and not trace['unresolved'] and trace['lateAssetRequests']==0,trace
        net = trace['network']
        assert not net['recoveries'] and net['pending']==0 and net['frame']==net['confirmedFrame']
        assert net['maxPayloadBytes']<=20

    def measure(self, sample, role, target, point=None):
        assert sample['pixels']>=4 and sample['maximum']>12 and len(sample['models'])==1,sample
        model = sample['models'][0]
        assert model['model']==self.models[role] and model['target']==target
        assert model['sequence'].lower()=='stand' if role!='body' else model['sequence'].lower()=='spell slam'
        if point:
            assert point in model['attachment'].lower() and model['point']==point,model
        assert all(isinstance(value,(int,float)) for value in model['position'])

    def check_slam(self,attack,slowed):
        unit = attack['start']['boss']['id']
        owner = attack['start']['hero']['id']
        begin = attack['start']['boss']['animation']
        assert begin['sequence']=='spell slam' and begin['until']-begin['begin']==21
        assert not find(attack['windup'],'slam') and not find(attack['windup'],'slow')
        self.measure(attack['body'],'body',unit)
        assert attack['body']['models'][0]['scale']==2
        poses = attack['poses']
        assert len({json.dumps(p['joints']) for p in poses if p['sequence'].lower()=='spell slam'})>=2,poses
        impact = event(attack['hit'],'roshanSlam')
        assert impact['source']==unit and impact['frame']==begin['begin']+10 and impact['rank']==1
        assert sorted(v['target'] for v in impact['hits'])==sorted([owner,*attack['start']['companions']])
        assert attack['start']['hero']['hp']-attack['hit']['hero']['hp']==5250
        self.measure(attack['clap'],'slam',unit,'origin')
        self.measure(attack['ring'],'slam',unit,'origin')
        check_view(attack['early'])
        for view in (attack['birth'],attack['early']['view']):
            assert view['clapParticles']==110 and view['clapOriginGap']<4,view
        assert len([v for v in attack['birth']['descriptors'] if v['sequence']=='birth'])==3
        assert slowed['current']['checksum']==attack['middle']['checksum']
        assert len(find(slowed['resumed'],'slam'))==1 and len(find(slowed['resumed'],'slow'))==3
        assert slowed['stand']['frame']==impact['frame']+9
        for target,sample in zip([owner,*attack['start']['companions']],slowed['targets'],strict=True):
            self.measure(sample,'slow',target,'overhead')
        self.measure(slowed['owner'],'slow',owner,'overhead')
        check_view(slowed['switchResult'])
        assert not slowed['fallen']['boss'].get('animation')
        assert not find(slowed['exhausted'],'slam') and len(find(slowed['last'],'slow',owner,'attachment'))==1
        assert slowed['expiry']['frame']==impact['frame']+40 and not slowed['expiry']['hero'].get('slow')
        assert not find(slowed['normal'],'slow',owner,'attachment')
        assert len(find(slowed['normal'],'slow',owner,'burst'))==1
        assert find(slowed['normal'],'slow',owner,'burst')[0]['sequence'].lower()=='death'
        assert slowed['death']['pixels']>=4 and len(slowed['death']['models'])==1
        assert len(find(slowed['normal'],'slow',kind='attachment'))==1
        assert not find(slowed['later'],'slow',kind='attachment')
        check_view(slowed['fading'])

    def check_shield(self,values):
        first = values['impact']
        unit = first['boss']['id']
        block = event(first,'spellBlock')
        assert block['source']==first['hero']['id'] and block['target']==unit and block['buff']=='BNss'
        assert not first['boss']['shield']
        self.measure(values['sample'],'shield',unit,'origin')
        assert event(values['hit'],'impact')['target']==unit
        assert values['hit']['boss']['hp']==first['boss']['maxHp'] and values['hit']['boss']['stunUntil']==0
        assert values['after']['frame']==block['frame']+20 and not values['after']['boss']['shield']
        assert len(find(values['last'],'shield'))==1 and not find(values['expired'],'shield')

    def check_bash(self,values):
        first = values['impact']
        hit = event(first,'bashImpact')
        assert hit['source']==first['boss']['id'] and hit['target']==first['hero']['id'] and hit['stunBuff']=='BPSE'
        assert hit['ability']=='A14B' and hit['amount']==3750
        assert first['hero']['stunUntil']==hit['frame']+33
        for name in ('sample','restored'):
            self.measure(values[name],'bash',hit['target'],'overhead')
        assert len(find(values['latest'],'bash'))==1 and not find(values['expired'],'bash')
        assert values['end']['frame']==first['hero']['stunUntil']
        check_view(values['switchResult'])

    def run(self,device,scenario):
        self.mobile = device!='pc'
        self.row = {'scenario':scenario,'device':device,'passed':False,'images':{},'traces':[]}
        self.report['cases'].append(self.row)
        stem = device+'-'+scenario
        try:
            self.tap(self.call('reset'))
            self.button('pick-sven')
            self.browser('wait','--fn','window.dota.inspect().match.hero?.key==="sven"')
            if scenario=='shield':
                self.button('skills')
                self.button('learn-0')
                self.browser('wait','--fn','window.dota.inspect().match.hero.skills[0]===1')
            placement = self.call('arrange',scenario)
            self.row['placement'] = placement
            assert not placement['fog']['canSee'] and not placement['fog']['visible']
            assert placement['visible']['canSee'] and len(find(placement['visible'],'body'))==1
            if scenario=='shield':
                self.command('cast-0','T')
                intent = 'cast'
            else:
                self.command('attack','A')
                intent = 'attack'
            self.browser('wait','--fn','window.dota.inspect().targeting.intent==='+json.dumps(intent),'--timeout',5000)
            self.tap(placement['point'])
            self.browser('wait','--fn','window.dota.inspect().network.messages.some(op=>op.type==='+json.dumps(intent)+')&&window.dota.inspect().network.pending===0','--timeout',5000)
            values = self.call(scenario)
            self.row['combat'] = values
            if scenario=='slam':
                if device=='pc':
                    self.record(stem)
                    self.browser('reload')
                    self.ready()
                    self.row['pageReload'] = True
                self.row['slow'] = self.call('slow')
            self.record(stem)
            trace = self.row['traces'][0]
            assert any(p['trusted'] and p['type']==('touch' if self.mobile else 'mouse') for p in trace['pointers'])
            if not self.mobile:
                assert any(p['trusted'] and p['key']==('t' if scenario=='shield' else 'a') for p in trace['keys'])
            commands = (values.get('start') or values['impact'])['operations']
            assert [op['type'] for op in commands if op['actor']==0]==(['pick','learn','cast'] if scenario=='shield' else ['pick','attack'])
            assert commands[-1]['target']==placement['prepared']['boss']['id'] and all(op['bytes']<=20 for op in commands)
            if scenario=='slam':
                self.check_slam(values,self.row['slow'])
            elif scenario=='shield':
                self.check_shield(values)
            else:
                self.check_bash(values)
            self.row['passed'] = True
        except Exception:
            self.row['error'] = traceback.format_exc()
            self.row['diagnostics'] = self.call('trace')
            self.browser('screenshot',self.out/(stem+'-failure.png'))
        self.save()
        print(json.dumps({k:self.row.get(k) for k in ('device','scenario','passed','error')}),flush=True)


digest = hashlib.sha256((assets/'combat.json').read_bytes()).hexdigest()
runner = VisualBrowser('roshan-visual','sven','H001',digest)
runner.report.update(scope='Local WebSocket match, accepted operations, prepared pit positions and companion units, fixed authoritative clock, real animation, browser fog framebuffer comparison. Emulated touch.')
try:
    runner.start(args.devices[0])
    for device in args.devices:
        width,height = DEVICES[device]
        runner.browser('set','viewport',width,height)
        runner.browser('wait','--fn',f'window.dota.inspectLayout().viewport.join(",")==="{width},{height}"')
        for name in args.cases:
            runner.run(device,name)
    runner.report['passed'] = all(case['passed'] for case in runner.report['cases'])
except Exception:
    runner.report['error'] = traceback.format_exc()
finally:
    runner.stop()
    runner.save()
print(json.dumps({'passed':runner.report['passed'],'error':runner.report.get('error')}))
raise SystemExit(0 if runner.report['passed'] else 1)
