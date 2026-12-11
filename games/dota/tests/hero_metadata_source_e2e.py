import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/hero-metadata'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Full runtime combat build retains only required original hero sequence metadata', 'nativeRuntimeObserved': False}
try:
    from combat_data import build_data
    data = build_data()
    appearance = data['heroKits']['juggernaut']['appearance']
    assert set(appearance) == {'sequences'}
    sequences = appearance['sequences']
    assert any(value['name'] == 'Attack' and value['durationMs'] > 0 for value in sequences)
    assert any(value['name'] == 'Attack Walk Stand Spin' and value['durationMs'] == 266 for value in sequences)
    assert all(isinstance(value['durationMs'], int) for value in sequences)
    report.update(passed=True, heroes=len(data['heroes']), sequences=len(sequences), fields=list(appearance))
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
