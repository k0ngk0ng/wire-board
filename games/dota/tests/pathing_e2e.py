import hashlib
import json
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
subprocess.run([sys.executable, '-B', str(root / 'games/dota/build/pathing.py')], check=True)
assets = root / '.local/dota/assets'
manifest = json.loads((assets / 'manifest.json').read_bytes())
source = (assets / manifest['assets']['war3map.wpm']['file']).read_bytes()
combined = (assets / 'pathing.bin').read_bytes()
assert source[:16] == combined[:16]
assert len(source) == len(combined) == 262160
assert all((before | after) == after for before, after in zip(source[16:], combined[16:]))
def cell(data, x, y):
    return data[16 + ((y + 8192) // 32) * 512 + ((x + 8192) // 32)]
assert not cell(source, -3008, 256) & 2
assert cell(combined, -3008, 256) & 2
assert not cell(source, 512, 576) & 2
assert cell(combined, 512, 576) & 2
assert not cell(combined, -6864, -6784) & 2
proof = json.loads((root / '.local/dota/validation/assets/pathing-proof.json').read_bytes())
assert proof['source_wpm_sha256'] == hashlib.sha256(source).hexdigest()
assert proof['output_sha256'] == hashlib.sha256(combined).hexdigest()
assert proof['new_walk_blocked_cells'] > 1000
print(json.dumps({'passed': True, 'new_walk_blocked_cells': proof['new_walk_blocked_cells'], 'templates': len(proof['templates']), 'sha256': proof['output_sha256']}))
