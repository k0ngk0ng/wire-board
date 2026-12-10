import json
import os
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
output = root / '.local/dota/validation/native-clock/proof'
output.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData
from luna_data import build_luna

engine_sha = '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
environment = dict(os.environ, TMPDIR=str(output), XDG_CACHE_HOME=str(root / '.local/dota/cache'))
report = {'passed': False, 'scope': 'Static native instruction proof for the pinned Warcraft 1.26 Game.dll; no in-game execution', 'engineSha256': engine_sha, 'runtimeObserved': False, 'evidence': {}}


def inspect(name, command):
    raw = subprocess.check_output(['rea', 'execute-rizin-command', str(root / '.local/dota/source/Game.dll'), 'e scr.color=0;' + command, '--format', 'json'], cwd=root, env=environment)
    evidence = json.loads(raw)
    result = evidence['normalized_result']
    assert result['completion_status'] == 'complete' and result['exit_code'] == 0
    assert not result['output_truncated'] and result['artifact_changed'] is False
    assert result['artifact_sha256_after'] == engine_sha
    (output / (name + '.json')).write_bytes(raw)
    report['evidence'][name] = evidence['evidence_id']
    return result['stdout']


try:
    getter = inspect('getter', 'pd 7 @ 0x6f3c1ce0')
    assert 'mov   eax, dword [eax+0x58]' in getter
    explicit = inspect('explicit', 'pd 22 @ 0x6f448320;pd 72 @ 0x6f4480f0;pd 67 @ 0x6f447ba0')
    assert 'call  0x6f4480f0' in explicit and 'call  0x6f447ba0' in explicit
    assert 'add   dword [esi+0x58]' not in explicit and 'inc   dword [esi+0x58]' not in explicit
    event = inspect('event', 'pd 14 @ 0x6f4482a0')
    assert event.index('add   dword [esi+0x58], 0x01') < event.index('call  0x6f4480f0')
    constructor = inspect('constructor', 'pd 43 @ 0x6f4464c0;pxw 32 @ 0x6f950c94;pd 2 @ 0x6f443d80;pd 2 @ 0x6f443d50')
    assert constructor.index('xor   ecx, ecx') < constructor.index('mov   dword [esi+0x58], ecx')
    assert 'mov   dword [esi], 0x6f950c94' in constructor
    assert '0x6f443d80' in constructor and constructor.count('mov   eax, 0x2b747267') == 2
    profile = build_luna(CombatData(AssetStore(root)))['abilities']['A054']['evaluationCounterProfile']
    assert profile['initial'] == 0 and profile['incrementBeforeCondition'] is True
    assert profile['incrementOnExplicitEvaluation'] is False
    assert profile['initializationPending'] is False and profile['engineSha256'] == engine_sha
    assert profile['observed'] is False and profile['staticVerified'] is True
    report.update(passed=True, profile=profile)
finally:
    (output / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
