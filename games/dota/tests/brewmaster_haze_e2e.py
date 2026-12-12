import hashlib
import json
from pathlib import Path
import struct
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/brewmaster'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData


def float32(value):
    return struct.unpack('<f', struct.pack('<f', value))[0]


def encoded(value):
    return struct.unpack('<I', struct.pack('<f', value))[0]


report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    source = CombatData(AssetStore(ROOT))
    assert source.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    row = source.tables['AbilityData']['Acdh']
    assert row['code'] == 'ANdh' and row['levels'] == '4'
    proof = ROOT / '.local/dota/validation/riki/native/blind-contract.json'
    report['consumerSha256'] = hashlib.sha256(proof.read_bytes()).hexdigest()
    consumer = json.loads(proof.read_text())['consumer']
    assert consumer['epsilonFloat32Bits'] == '0x3a83126f'
    module = (ROOT / 'games/dota/shared/blind.mjs').as_uri()
    query = 'const {blindProfile}=await import(' + json.dumps(module) + ');console.log(JSON.stringify(blindProfile));'
    profile = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', query], cwd=ROOT))
    assert profile['drawScale'] == 8388608 and profile['additionalRandomDraws'] == 1
    for rank in range(1, 5):
        chance = float32(float(row['DataB' + str(rank)]))
        basis = round(chance * 10000)
        assert basis == 3500 + 1000 * rank
        lo, hi = 0, 8388608
        while lo < hi:
            mid = (lo + hi) // 2
            delta = chance - mid / 8388608
            if delta > 0 and encoded(delta) >= 0x3a83126f:
                lo = mid + 1
            else:
                hi = mid
        report['cases'].append({'rank': rank, 'probabilityBits': hex(encoded(chance)), 'basisPoints': basis, 'cutoff': lo, 'differenceBits': [hex(encoded(abs(chance - draw / 8388608))) for draw in [lo - 1, lo, lo + 1]]})
    assert [entry['cutoff'] for entry in report['cases']] == [3766485, 4605346, 5444207, 6283068]
    for entry in report['cases']:
        assert profile['missCutoffs'].get(str(entry['basisPoints'])) == entry['cutoff']
    assert profile['missCutoffs']['3000'] == 2508194 and profile['missCutoffs']['8000'] == 6702498
    report['passed'] = True
finally:
    (OUT / 'haze.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
