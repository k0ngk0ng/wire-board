import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from combat_data import build_data

out = root / '.local/dota/validation/uphill'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Original probability, weapon fields and text configuration; native timing calibration pending'}
try:
    data = build_data()
    rules = data['attackRules']
    assert rules['highGroundMissBasisPoints'] == 2500 and rules['rollScale'] == 10000
    assert rules['text']['color'] == [255, 255, 0, 0]
    assert rules['text']['lifetimeMs'] == 3000 and rules['text']['fadeStartMs'] == 1000
    assert rules['text']['heightThousandths'] == 24
    assert rules['text']['label'] and rules['text']['source'] == r'UI\FrameDef\GlobalStrings.fdf'
    assert data['heroes']['sven']['weaponType'] == 'normal'
    assert data['heroes']['sniper']['weaponType'] == 'missile'
    assert data['creeps']['sentinel']['ranged']['weaponType'] == 'missile'
    assert data['creeps']['sentinel']['melee']['weaponType'] == 'normal'
    assert 'ground' in data['heroes']['sniper']['targetTypes']
    report.update(passed=True, rules=rules, weapons={key: value['weaponType'] for key, value in data['heroes'].items()}, source=data['source']['members'])
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': True, 'chanceBasisPoints': rules['highGroundMissBasisPoints']}))
