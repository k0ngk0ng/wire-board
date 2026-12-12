import json
import os
import secrets
import sys
from pathlib import Path
import shutil
import subprocess
import time

root=Path(__file__).resolve().parents[3]
out=root/'.local/dota/validation/match'
live=len(sys.argv)>1
prefix='live-' if live else ''
work=out/(prefix+'soak')
sockets=root/'.local/dota/tmp'
for path in (out,work/'profile',work/'config',work/'tmp',sockets):
    path.mkdir(parents=True,exist_ok=True)
env=dict(os.environ,TMPDIR=str(work/'tmp'),XDG_CONFIG_HOME=str(work/'config'),AGENT_BROWSER_SOCKET_DIR=str(sockets),AGENT_BROWSER_NO_VERSION_CHECK='1')
session='dslive' if live else 'dsoak'
def browser(*args):
    run=subprocess.run(['agent-browser','--session',session,'--profile',str(work/'profile'),*map(str,args)],cwd=root,env=env,text=True,capture_output=True)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()
def ev(script):
    return json.loads(browser('eval',script,'--json'))['data']['result']

host=None
if live:
    origin=sys.argv[1].rstrip('/')
else:
    host=subprocess.Popen(['node','games/dota/tests/fast_match_host.mjs'],cwd=root,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    origin=host.stdout.readline().strip()
room='verify-'+secrets.token_hex(6)
pilot=None
report={'passed':False,'url':origin,'clockMultiplier':1 if live else 24,'samples':[]}
try:
    browser('set','viewport',1280,720)
    browser('open',origin+'/?watch=1&practice='+room)
    browser('wait','[data-dota-ready="true"]','--timeout',60000)
    assert ev('window.dota.inspect().network.actor')==-1
    report['observedOpening']=ev('(()=>{const s=window.dota.inspect().match;return {frame:s.frame,stockAt:s.stockAt,waveAt:s.waveAt,wave:s.wave}})()')
    assert report['observedOpening']['waveAt']==1200 and report['observedOpening']['wave']==0,report['observedOpening']
    started=time.monotonic()
    pilot=subprocess.Popen(['node','games/dota/tests/match_driver.mjs',origin,room,'live' if live else 'accelerated'],cwd=root,text=True,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    assert pilot.stdout.readline().strip()=='READY'
    pilot.stdin.write('start\n')
    pilot.stdin.flush()
    while time.monotonic()-started<(5500 if live else 310):
        sample=ev('(()=>{const s=window.dota.inspect();return {phase:s.match.phase,round:s.match.round,winner:s.match.winner,wave:s.match.wave,hero:s.match.hero,frame:s.network.frame,checkpoints:s.network.checkpoints,recoveries:s.network.recoveries??[],confirmedFrame:s.network.confirmedFrame,maxPayload:s.network.maxPayloadBytes,errors:s.errors,late:s.lateAssetRequests,draw:s.performance.drawCalls,objects:s.match.entities}})()')
        report['samples'].append(sample)
        assert not sample['errors'] and sample['late']==0 and sample['maxPayload']<=20,sample
        assert not any(row['reason'] in ('hash-mismatch','conflicting-hash','replay-input','invalid-operation') for row in sample['recoveries']),sample
        if sample['phase']=='ended':
            break
        if pilot.poll() is not None and pilot.returncode:
            raise RuntimeError(pilot.stderr.read())
        time.sleep(10 if live else 2)
    else:
        raise AssertionError('Timed out waiting for natural settlement')
    assert pilot.wait(timeout=10)==0,pilot.stderr.read()
    wire=json.loads((out/(prefix+'wire-victory.json')).read_text())
    assert sample['winner']==wire['winner'] and sample['wave']==wire['waves']
    assert 300<=wire['pickFrame']<wire['firstWave']==1200
    assert wire['settledAt']==wire['buildings'][-1]['frame']
    assert wire['waves']==1+(wire['settledAt']-wire['firstWave'])//600
    browser('wait','--fn','window.dota.inspect().network.confirmedFrame==='+str(wire['settledAt']),'--timeout',5000)
    assert ev('!document.querySelector(".dota-result").hidden')
    browser('screenshot',out/(prefix+'victory.png'))
    report['settlement']=ev('(()=>{const s=window.dota.inspect();return {frame:s.network.frame,confirmed:s.network.confirmedFrame,winner:s.match.winner}})()')
    assert report['settlement']=={'frame':wire['settledAt'],'confirmed':wire['settledAt'],'winner':wire['winner']}
    browser('click','[data-command="restart"]')
    browser('wait','--fn','window.dota.inspect().match.phase === "picking" && window.dota.inspect().match.round === 2')
    assert ev('window.dota.inspect().network.actor')==0
    report['restartWaveAt']=ev('window.dota.inspect().match.waveAt')
    assert report['restartWaveAt']==wire['settledAt']+2+1200
    report.update(checkpoints=sample['checkpoints'],recoveries=sample['recoveries'],maxPayload=sample['maxPayload'])
    report.update(passed=True,wallSeconds=round(time.monotonic()-started,2),restart=True,naturalGameSeconds=wire['gameSeconds'])
finally:
    (out/(prefix+'soak.json')).write_text(json.dumps(report,indent=2)+'\n')
    subprocess.run(['agent-browser','--session',session,'close'],cwd=root,env=env,capture_output=True)
    shutil.rmtree(work/'profile',ignore_errors=True)
    for process in [pilot,host]:
        if process is not None and process.poll() is None:
            process.terminate()
            process.wait(timeout=10)
print(json.dumps({k:v for k,v in report.items() if k!='samples'}))
