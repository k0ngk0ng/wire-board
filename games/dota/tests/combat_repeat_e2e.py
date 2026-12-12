from pathlib import Path
import hashlib
import json
import os
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/combat-repeat'
out.mkdir(parents=True,exist_ok=True)
reports = []
for seed in ['42','73']:
    env = dict(os.environ, PYTHONHASHSEED=seed, PYTHONDONTWRITEBYTECODE='1', TMPDIR=str(out))
    subprocess.run([sys.executable, '-B', '-c', 'from combat_data import build_data, write_combat; from pathlib import Path; import sys; write_combat(Path(sys.argv[1]),build_data())', str(out / (seed+'.json'))], cwd=root / 'games/dota/build', env=env, check=True)
    raw = (out / (seed+'.json')).read_bytes()
    reports.append({'seed':seed,'sha256':hashlib.sha256(raw).hexdigest(),'bytes':len(raw)})
left = json.loads((out / '42.json').read_bytes())
right = json.loads((out / '73.json').read_bytes())
result = {'builds':reports,'sameValues':left==right,'sameMembers':list(left['source']['members'])==list(right['source']['members']),'sameHeroes':list(left['heroes'])==list(right['heroes']),'passed':reports[0]['sha256']==reports[1]['sha256']}
(out / 'result.json').write_text(json.dumps(result,indent=2)+'\n')
print(result)
assert result['passed']
