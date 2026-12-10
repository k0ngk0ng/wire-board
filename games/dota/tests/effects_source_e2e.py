import json
from pathlib import Path
root=Path(__file__).resolve().parents[3]
base=root/'.local/dota/assets'
c=json.loads((base/'combat.json').read_bytes())
m=json.loads((base/'manifest.json').read_bytes())
s=c['heroes']['sniper']
assert s['weaponVisual']['launchZ']==60 and s['weaponVisual']['arcBasisPoints']==0 and s['attackProjectileSpeed']==3000
assert s['projectile'].endswith('rifleimpact.mdx') and not c['heroes']['sven']['projectile']
hammer=c['abilities']['A190']['flight']
assert hammer['scale']==2 and hammer['height']==65
volley=c['abilities']['A2ZO']['artillery']
assert volley['count']==10 and volley['speed']==1400 and volley['launchZ']==782 and len(volley['impacts'])==9
assert volley['model'] in m['assets'] and c['targetPointConfirm'] in m['assets']
out=root/'.local/dota/validation/effects'
out.mkdir(parents=True,exist_ok=True)
(out/'source.json').write_text(json.dumps({'passed':True,'rifle':s['weaponVisual'],'hammer':hammer,'shrapnel':volley},indent=2)+'\n')
