import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
from combat_data import build_data

out = root / '.local/dota/validation/stun'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Original 6.83d JASS and object data; static evidence'}
try:
    data = build_data()
    status = data['statuses']['BPSE']
    assert status['ability'] == 'A0X6' and status['abilityLevel'] == 12
    assert status['durationMs'] == status['heroDurationMs'] == 2000
    assert status['attachment'] == 'overhead'
    assert status['model'] == r'abilities\spells\human\thunderclap\thunderclaptarget.mdx'
    assert status['icon'] == r'replaceabletextures\commandbuttons\btnstun.blp'
    assert status['model'] in data['resources'] and status['icon'] in data['resources']
    assert set(status['sourceFunctions']) == {'SP3', 'DD1', 'DB1'}
    assert all(name in data['source']['functions'] for name in status['sourceFunctions'])
    storm = data['abilities']['A190']
    assert storm['stunBuff'] == 'BPSE'
    assert [r['stunMs'] for r in storm['levels']] == [2000] * 4
    assert [r['aoe'] for r in storm['levels']] == [280] * 4
    assert [r['damage'] for r in storm['levels']] == [100, 175, 250, 325]
    scripts = json.loads((root / '.local/dota/research/hero-scripts.json').read_bytes())
    assert 'call DD1(EOI,GetEnumUnit(),2)' in scripts['functions']['SP3']['text']
    assert 'elseif DC1>=2 then\nreturn 12' in scripts['functions']['DB1']['text']
    for name in status['sourceFunctions']:
        assert data['source']['functions'][name]['sha256'] == scripts['functions'][name]['sha256']
    report.update(passed=True, status=status, storm=storm['levels'], members=data['source']['members'])
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': True, 'durationMs': status['durationMs'], 'model': status['model']}))
