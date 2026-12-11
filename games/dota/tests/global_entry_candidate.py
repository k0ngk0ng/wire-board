import hashlib
import json
from pathlib import Path
from runpy import run_path

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/combat-framework/global-entry/candidate'
out.mkdir(parents=True, exist_ok=True)
context = run_path(str(root / 'games/dota/tests/global_entry_source_e2e.py'))
combat = context['combat']
data = combat.build()
from global_entry_data import build_global_entry, attach_global_entry_profiles
attach_global_entry_profiles(data, build_global_entry(combat))
payload = json.dumps(data, ensure_ascii=False, sort_keys=True, indent=2).encode() + b'\n'
(out / 'combat.json').write_bytes(payload)
sources = [*sorted((root / 'games/dota/build').rglob('*.py')), *sorted((root / 'games/dota/shared').rglob('*.mjs'))]
provenance = {'scope': 'Complete original-source combat candidate with all build Python and shared runtime JavaScript digests; no main asset extraction, renderer, Go, deployment or native runtime acceptance', 'mapSha256': combat.store.archives[0].sha256, 'jassSha256': hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest(), 'combatSha256': hashlib.sha256(payload).hexdigest(), 'heroCount': len(data['heroes']), 'sourceFiles': {str(path.relative_to(root)): hashlib.sha256(path.read_bytes()).hexdigest() for path in sources}, 'globalEntry': data['globalEntry'], 'nativeRuntimeObserved': False}
(out / 'provenance.json').write_text(json.dumps(provenance, ensure_ascii=False, sort_keys=True, indent=2) + '\n')
print(json.dumps({'combatSha256': provenance['combatSha256'], 'heroCount': provenance['heroCount'], 'output': str(out / 'combat.json')}))
