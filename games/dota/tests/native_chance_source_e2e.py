import json
import os
from pathlib import Path
import re
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/native-chance'
for path in [out, out / 'tmp', root / '.local/dota/cache']:
    path.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(root / '.local/dota/cache'))
engine_sha = '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
report = {'passed': False, 'scope': 'REA static native AEev uniform23bit and separate CriticalStrike coefficient table', 'nativeRuntimeObserved': False, 'engineSha256': engine_sha, 'evidence': {}, 'cases': []}


def inspect(name, command):
    raw = subprocess.check_output(['rea', 'execute-rizin-command', str(root / '.local/dota/source/Game.dll'), 'e scr.color=0;' + command, '--format', 'json'], cwd=root, env=env)
    evidence = json.loads(raw)
    result = evidence['normalized_result']
    assert result['completion_status'] == 'complete' and result['exit_code'] == 0
    assert not result['output_truncated'] and result['artifact_changed'] is False
    assert result['artifact_sha256_after'] == engine_sha
    (out / (name + '.json')).write_bytes(raw)
    report['evidence'][name] = evidence['evidence_id']
    return result['stdout']


try:
    evade = inspect('evasion', 'af @ 0x6f08bd20;pdf @ 0x6f08bd20;af @ 0x6f02e9e0;pdf @ 0x6f02e9e0')
    assert 'CAbilityEvasion::EvadeAttack' in evade
    assert 'call  fcn.6f02e9e0' in evade or 'call  0x6f02e9e0' in evade
    assert 'mov   edx, 0x02' in evade and 'test  ah, 0x41' in evade
    assert 'jnp   0x6f08bd2c' in evade and 'mov   ecx, dword [eax+edi*1+0x20]' in evade
    assert '[esi+0x84]' not in evade
    report['cases'].append('ae-ev-direct-data-probability-channel2-strict-comparison-no-failure-counter')
    draw = inspect('uniform', 'af @ 0x6f2853d0;pdf @ 0x6f2853d0;af @ 0x6f4b1390;pdf @ 0x6f4b1390;pd 3 @ 0x6f84de80;pd 3 @ 0x6f84dc40')
    assert '[eax+edi*8+0x04]' in draw and 'and   eax, 0x7fffff' in draw
    assert 'or    eax, 0x3f800000' in draw and 'call  fcn.6f011390' in draw
    assert 'mov   edx, 0x01' in draw and 'mov   ecx, 0x6faae4f4' in draw
    assert 'or    edx, 0xffffffff' in draw and 'mov   ecx, 0x6faae464' in draw
    report['cases'].append('native23bit-mantissa-shared-channel-and-runtime-constant-constructors')
    critical = inspect('critical-table', 'af @ 0x6f1d21f0;pdf @ 0x6f1d21f0;pd 2 @ 0x6f84dd70;pd 2 @ 0x6f84ddf0')
    values = [0] + [int(value, 16) for value in re.findall(r'mov   edx, (0x[0-9a-f]+)\s*(?:;[^\n]*)?\n[^\n]*lea   ecx, dword \[var_[^\]]+\]\n[^\n]*call  0x6f6ef350\n[^\n]*mov   edx, eax\n[^\n]*mov   ecx, 0x6fab3', critical)]
    assert values == [0, 38, 147, 320, 547, 819, 1126, 1461, 1815, 2184, 2562, 2953, 3333, 3781, 4203, 4607, 5000, 5799, 6666, 7706, 10000], values
    assert 'mov   dword [0x6faae4b0], 0x3e4ccccd' in critical
    assert 'mov   dword [0x6faae4d0], 0x3f000000' in critical
    report['criticalCoefficientNumerators'] = values
    report['cases'].append('separate-original21entry-critical-prd-coefficient-table-and-nearest-five-percent-index')
    roll = inspect('critical-roll', 'af @ 0x6f1b2ec0;pdf @ 0x6f1b2ec0;af @ 0x6f01fd60;pdf @ 0x6f01fd60;pd 8 @ 0x6f1a3440')
    assert 'mov   edx, 0x03' in roll and 'call  0x6f1a3470' in roll
    assert 'mov   dword [esi+0x84], 0x01' in roll and 'add   dword [esi+0x84], 0x01' in roll
    assert 'test  ah, 0x01' in roll and 'jnz   0x6f01fd79' in roll
    report['cases'].append('native-critical-ability-counter-initial-one-failure-increment-success-reset-channel3-inclusive-equality')
    sys.path.insert(0, str(root / 'games/dota/build'))
    from archive import AssetStore
    from combat_data import CombatData
    from phantom_assassin_data import build_phantom_assassin
    profile = build_phantom_assassin(CombatData(AssetStore(root)))['abilities']['A03P']['evasionRandom']
    assert profile['staticVerified'] and not profile['nativeObserved']
    assert profile['drawScale'] == 8388608 and profile['engineSha256'] == engine_sha
    assert profile['comparison'] == 'strict-less-than' and profile['scope'] == 'game-channel-2'
    report['profile'] = profile
    report['passed'] = True
finally:
    (out / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
