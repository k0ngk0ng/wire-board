import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/life-phase/clamp-proof'
cache = root / '.local/dota/cache'
out.mkdir(parents=True, exist_ok=True)
cache.mkdir(parents=True, exist_ok=True)
engine = root / '.local/dota/source/Game.dll'
engine_sha = '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
report = {'passed': False, 'scope': 'REA static SetUnitState LIFE upper bound equals the native maximum-life getter', 'nativeRuntimeObserved': False, 'engineSha256': engine_sha}
try:
    from archive import AssetStore
    store = AssetStore(root)
    declarations = store.read(r'Scripts\common.j')
    assert re.search(rb'UNIT_STATE_LIFE\s*=\s*ConvertUnitState\(0\)', declarations)
    assert re.search(rb'UNIT_STATE_MAX_LIFE\s*=\s*ConvertUnitState\(1\)', declarations)
    assert hashlib.sha256(engine.read_bytes()).hexdigest() == engine_sha
    command = 'e scr.color=0;pd 4 @ 0x6f3d611d;pd 17 @ 0x6f3c5ea0;af @ 0x6f27af20;pdf @ 0x6f27af20;pxw 4 @ 0x6f931a58;af @ 0x6f28b1f0;pdf @ 0x6f28b1f0;af @ 0x6f477350;pdf @ 0x6f477350;af @ 0x6f4a92b0;pdf @ 0x6f4a92b0;pxw 4 @ 0x6f931a64;af @ 0x6f28b080;pdf @ 0x6f28b080;af @ 0x6f4773e0;pdf @ 0x6f4773e0'
    raw = subprocess.check_output(['rea', 'execute-rizin-command', str(engine), command, '--format', 'json'], cwd=root, env=dict(os.environ, TMPDIR=str(out), XDG_CACHE_HOME=str(cache)))
    evidence = json.loads(raw)
    result = evidence['normalized_result']
    assert result['completion_status'] == 'complete' and result['exit_code'] == 0
    assert not result['output_truncated'] and result['artifact_changed'] is False
    assert result['artifact_sha256_after'] == engine_sha
    text = result['stdout']
    assert 'str.SetUnitState' in text and '0x6f3c5ea0' in text
    assert 'call  0x6f27af20' in text and '[edx+0x124]' in text
    assert '0x6f931a58  0x6f28b1f0' in text and '0x6f931a64  0x6f28b080' in text
    assert 'lea   ecx, dword [esi+0x98]' in text and 'add   ecx, 0x98' in text
    assert 'call  fcn.6f477350' in text and 'call  fcn.6f4a92b0' in text
    assert 'lea   edx, dword [esi+0x80]' in text and 'add   edx, 0x04' in text
    assert 'test  ah, 0x41' in text and 'test  ah, 0x05' in text
    assert 'mov   ecx, dword [eax+0x84]' in text
    (out / 'evidence.json').write_bytes(raw)
    report.update(passed=True, evidenceId=evidence['evidence_id'], declarationsSha256=hashlib.sha256(declarations).hexdigest(), lifePropertyOffset=152, internalMaximumOffset=132, maximumLifeClampStaticVerified=True)
finally:
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
