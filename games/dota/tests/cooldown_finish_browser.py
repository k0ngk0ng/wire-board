import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import traceback

from registered_hero_browser import HeroBrowser, DEVICES

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/cooldown-finish'
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
parser.add_argument('--snapshot', action='store_true')
args = parser.parse_args()
assets = out / 'assets' if args.snapshot else root / '.local/dota/assets'
cases = ['ability','item','owned','fortify','buyback','stock','interrupted','refresher','skip']


def verify(result):
    assert result['model'] == r'ui\feedback\cooldown\ui-cooldown-indicator.mdx'
    assert result['shared'] and not result['unresolved']
    assert all(row['bytes'] <= 20 for row in result['packets'])
    case = result['key']
    samples = {s['name']:s for s in result['samples']}
    assert all(not s['errors'] for s in result['samples'])
    if case != 'interrupted':
        timeline = ['start','quarter','middle','restored']
        if case != 'refresher':
            timeline.append('threeQuarters')
        if case not in ('refresher','skip'):
            timeline.extend(['last','lastOffset'])
        active = [samples[key] for key in timeline]
        assert all(row['phase']=='stand' and row['sequence']=='Stand' and 4 not in row['visibleGeosets'] for row in active)
        assert all(row['maskPixels']>0 and row['painted'] and not row['hidden'] for row in active[:4])
        assert all(a['progressPermille'] <= b['progressPermille'] < 1000 for a,b in zip(active,active[1:]))
        assert samples['restored']['pixelChecksum']==samples['middle']['pixelChecksum']
        assert len({row['pixelChecksum'] for row in active[:3]})==3
        if 'last' in samples:
            assert samples['last']['remainingMs']==50
            assert samples['lastOffset']['maskPixels'] <= samples['start']['maskPixels']//40
            if case!='item':
                assert samples['last']['disabled']
        if case=='stock':
            assert samples['start']['count'] > 1 and samples['start']['active']==samples['start']['count']
        if case=='item':
            assert all(row['charge']=='1' and row['sibling']==['stand',row['maskPixels'],row['remainingMs']] for row in active)
        if case=='ability':
            assert samples['recast']['phase']=='stand' and samples['recast']['painted'] and samples['recast']['progressPermille']==0
        if case not in ('buyback','refresher','item'):
            assert not samples['ready']['disabled']
    index = result['samples'].index(samples['ready']) if case!='interrupted' else 0
    ready = [s for s in result['samples'][index:] if s['name']!='recast']
    assert all(s['remainingMs']==0 and s['phase']=='idle' and not s['visibleGeosets'] and s['sequence'] is None for s in ready), [(s['name'],s['phase'],s['pixels']) for s in ready]
    assert all(not s['painted'] and s['pixels']==0 and s['completionPixels']==0 for s in ready)
    assert len({s['gpuPaints'] for s in ready})==1
    if case=='refresher':
        assert all(s['active']==1 and s['sibling'][0]=='stand' and s['alpha']>0 and not s['hidden'] for s in ready)
    else:
        assert all(s['active']==0 and s['alpha']==0 and s['hidden'] for s in ready)
    if case=='item':
        assert all(s['charge']=='1' and s['sibling']==['idle',0,0] for s in ready)


class CooldownBrowser(HeroBrowser):
    def start(self, first):
        for name in ['profile','tmp','config','cache','home','s']:
            (self.runtime / name).mkdir(parents=True,exist_ok=True)
        self.env = dict(os.environ, HOME=str(self.runtime / 'home'), TMPDIR=str(self.runtime / 'tmp'), XDG_CACHE_HOME=str(self.runtime / 'cache'), XDG_CONFIG_HOME=str(self.runtime / 'config'), AGENT_BROWSER_HOME=str(self.runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(self.out))
        self.session = subprocess.check_output(['agent-browser','session','id','--scope','worktree','--prefix','finishcd'],cwd=self.runtime,env=self.env,text=True).strip()
        command = ['node',str(root / 'games/dota/tests/cooldown_host.mjs'),'--finish']
        if args.snapshot:
            command.append('--snapshot')
        with (self.out / 'host.log').open('w') as log:
            self.host = subprocess.Popen(command,cwd=self.runtime,env=self.env,text=True,stdout=subprocess.PIPE,stderr=log)
            origin = self.host.stdout.readline().strip()
        assert origin.startswith('http://127.0.0.1:')
        self.browser('set','viewport',*DEVICES[first])
        self.browser('open',origin)
        try:
            self.browser('wait','--fn','Boolean(document.querySelector("main").dataset.ready||document.querySelector("main").dataset.failed)','--timeout',10000)
        except RuntimeError:
            self.report['diagnostics'] = {'errors':self.browser('errors'),'console':self.browser('console'),'dataset':self.evaluate('document.querySelector("main").dataset')}
            raise
        error = self.evaluate('document.querySelector("main").dataset.failed')
        assert not error,error

    def run_case(self, scenario, device):
        row = {'device':device,'scenario':scenario,'passed':False}
        self.report['cases'].append(row)
        try:
            row.update(self.evaluate('window.cooldownFinish('+json.dumps(scenario)+')'))
            assert row['viewport']==list(DEVICES[device])
            for sample in row['samples']:
                if 'png' in sample:
                    image = base64.b64decode(sample.pop('png').split(',')[1])
                    file = device+'-'+scenario+'-'+sample['name']+'.png'
                    (self.out/file).write_bytes(image)
                    sample['file'] = file
                    sample['sha256'] = hashlib.sha256(image).hexdigest()
            verify(row)
            row['passed'] = True
        except Exception:
            row['error'] = traceback.format_exc()
        print(json.dumps({k:row.get(k) for k in ('device','scenario','passed','error')}),flush=True)
        self.save()


digest = hashlib.sha256((assets/'combat.json').read_bytes()).hexdigest()
runner = CooldownBrowser('cooldown-finish','sven','H001',digest)
runner.report.update(scope='Original WebGL cooldown models and production HUD. Deterministic accepted commands, accelerated deadlines, JSON restore and multiple screen sizes.',combatSha256=digest)
try:
    runner.start(args.devices[0])
    for device in args.devices:
        runner.browser('set','viewport',*DEVICES[device])
        for name in cases:
            runner.run_case(name,device)
    runner.report['passed'] = all(case['passed'] for case in runner.report['cases'])
except Exception:
    runner.report['error'] = traceback.format_exc()
finally:
    runner.stop()
    runner.save()
print(json.dumps({'passed':runner.report['passed'],'error':runner.report.get('error')}))
raise SystemExit(0 if runner.report['passed'] else 1)
