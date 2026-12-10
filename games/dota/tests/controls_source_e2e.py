import json
from pathlib import Path
root=Path(__file__).resolve().parents[3]
s=json.loads((root/'.local/dota/assets/scene.json').read_bytes())
m=json.loads((root/'.local/dota/assets/manifest.json').read_bytes())
assert s['commands']['CmdAttack']['button']==[3,0]
assert s['commands']['CmdPatrol']['button']==[0,1]
assert s['commands']['CmdHoldPos']['button']==[2,0]
assert len(s['cursors']['target']['frames'])>=1
assert s['cursors']['target']['hotspot']==[16,16]
assert s['cursors']['invalid']['frames']!=s['cursors']['normal']['frames']
assert len(s['shadows'])>20
assert all(x['texture']in m['assets'] for x in s['shadows'])
out=root/'.local/dota/validation/controls'
out.mkdir(parents=True,exist_ok=True)
(out/'source.json').write_text(json.dumps({'passed':True,'commands':s['commands'],'cursors':s['cursors'],'shadows':len(s['shadows'])},indent=2)+'\n')
