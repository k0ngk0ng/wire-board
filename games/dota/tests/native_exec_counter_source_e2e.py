import hashlib
import json
import os
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/native-clock/exec-proof'
cache = root / '.local/dota/cache'
out.mkdir(parents=True, exist_ok=True)
cache.mkdir(parents=True, exist_ok=True)
engine = root / '.local/dota/source/Game.dll'
engine_sha = '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
report = {'passed': False, 'scope': 'REA static original trigger execution counter initial value and before-action dispatch, separate from explicit evaluation', 'nativeRuntimeObserved': False, 'engineSha256': engine_sha}
try:
    assert hashlib.sha256(engine.read_bytes()).hexdigest() == engine_sha
    env = dict(os.environ, TMPDIR=str(out), XDG_CACHE_HOME=str(cache))
    command = 'e scr.color=0;pd 6 @ 0x6f3d57f9;pd 7 @ 0x6f3c1d00;pd 19 @ 0x6f4482a0;pd 43 @ 0x6f4464c0'
    raw = subprocess.check_output(['rea', 'execute-rizin-command', str(engine), command, '--format', 'json'], cwd=root, env=env)
    evidence = json.loads(raw)
    result = evidence['normalized_result']
    assert result['completion_status'] == 'complete' and result['exit_code'] == 0
    assert not result['output_truncated'] and result['artifact_changed'] is False
    assert result['artifact_sha256_after'] == engine_sha
    text = result['stdout']
    assert 'str.GetTriggerExecCount' in text and 'mov   ecx, 0x6f3c1d00' in text
    assert 'mov   eax, dword [eax+0x5c]' in text
    assert text.index('call  0x6f4480f0') < text.index('add   dword [esi+0x5c], 0x01') < text.index('call  0x6f4481a0')
    assert text.index('xor   ecx, ecx') < text.index('mov   dword [esi+0x5c], ecx')
    (out / 'evidence.json').write_bytes(raw)
    report.update(passed=True, evidenceId=evidence['evidence_id'], initial=0, counterOffset=92, incrementBeforeAction=True)
finally:
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
