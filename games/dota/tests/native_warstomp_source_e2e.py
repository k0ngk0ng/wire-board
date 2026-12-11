import hashlib
import json
import os
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/warlock/native/proof'
cache = root / '.local/dota/cache'
out.mkdir(parents=True, exist_ok=True)
cache.mkdir(parents=True, exist_ok=True)
engine = root / '.local/dota/source/Game.dll'
engine_sha = '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
report = {'passed': False, 'scope': 'Pinned Game.dll static Awar identity, distinct constructor/initialization, PRD table, counter and channel; installation and attack phase remain pending', 'nativeRuntimeObserved': False, 'engineSha256': engine_sha}
try:
    assert hashlib.sha256(engine.read_bytes()).hexdigest() == engine_sha
    env = dict(os.environ, TMPDIR=str(out), XDG_CACHE_HOME=str(cache))
    command = 'e scr.color=0;pd 32 @ 0x6f159800;pxw 4 @ 0x6f8eea60;pxw 4 @ 0x6f8eeac4;pxw 4 @ 0x6f8eeb68;pd 19 @ 0x6f186f80;pd 11 @ 0x6f163130;af @ 0x6f163160;pdf @ 0x6f163160;pd 38 @ 0x6f1710b3'
    raw = subprocess.check_output(['rea', 'execute-rizin-command', str(engine), command, '--format', 'json'], cwd=root, env=env)
    evidence = json.loads(raw)
    result = evidence['normalized_result']
    assert result['completion_status'] == 'complete' and result['exit_code'] == 0 and not result['output_truncated']
    assert result['artifact_changed'] is False and result['artifact_sha256_after'] == engine_sha
    text = result['stdout']
    assert 'str.CAbilityWarStomp' in text and 'mov   eax, 0x41776172' in text
    assert '0x6f159850' in text and '0x6f163130' in text and '0x6f170f90' in text
    constructor = text[text.index('0x6f186f80'):text.index('0x6f186fc9')]
    assert constructor.index('xor   eax, eax') < constructor.index('mov   dword [esi], 0x6f8eea44') < constructor.index('mov   dword [esi+0x88], eax')
    assert 'call  0x6f054860' in text and 'mov   dword [esi+0x88], 0x01' in text
    assert 'call  fcn.6f02e9e0' in text and 'call  fcn.6f1d21f0' in text and 'mov   esi, dword [esi+0x88]' in text
    assert 'call  fcn.6f6ef350' in text and 'call  fcn.6f6eee20' in text
    assert 'mov   edx, 0x28' in text and 'call  0x6f2853d0' in text
    assert text.index('fld   dword [eax]') < text.index('fld   dword [edi]') < text.index('test  ah, 0x01') < text.index('jnz   0x6f171119')
    assert 'mov   dword [esi+0x88], 0x01' in text and 'add   dword [esi+0x88], 0x01' in text
    (out / 'evidence.json').write_bytes(raw)
    report.update(passed=True, evidenceId=evidence['evidence_id'], constructorInitial=0, initializationCallbackCounter=1, counterOffset=136, randomChannel=40, comparison='inclusive-less-or-equal', coefficientTable='0x6f1d21f0', initializationLifecycleObserved=False, procAttackPhaseObserved=False)
finally:
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
