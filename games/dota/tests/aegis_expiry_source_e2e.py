import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/aegis-expiry'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Supplied English 6.83d Aegis expiration, native pre-settlement damage order and regeneration', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive
    import re

    class LocalArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            shared = root / '.local/dota/cache/mpq'
            cached, metadata = shared / (prefix + '.bin'), shared / (prefix + '.json')
            if cached.is_file() and metadata.is_file():
                data, record = cached.read_bytes(), json.loads(metadata.read_bytes())
                if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256']:
                    self.evidence[prefix] = record['evidence_id']
                    return data
            return super().read_range(offset, length)

    source = LocalArchive(root / '.local/dota/provided/DotA v6.83d.w3x', out / 'archive-workspace')
    assert source.sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    script = source.read(r'scripts\war3map.j')
    script_hash = hashlib.sha256(script).hexdigest()
    assert script_hash == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    text = script.decode('latin1').replace('\r\n', '\n').replace('\r', '\n')
    report['source'] = {'path': str(source.path.relative_to(root)), 'mapSha256': source.sha256, 'scriptSha256': script_hash, 'reaRanges': source.evidence}
    names = ['BGO', 'BEO', 'B9O', 'ES1', 'B3O', 'B2O', 'S0I', 'FL1', 'NGO', 'NEO', 'NCO']
    code = {name: re.search(r'(?m)^function ' + name + r' [\s\S]*?^endfunction$', text)[0] for name in names}
    report['jass'] = code
    assert 'integer FK0=300\n' in text and 'set FJ0=GetRandomInt(480,660)' in code['BGO']
    assert 'call TriggerRegisterTimerEvent(t,1,true)\ncall TriggerAddCondition(t,Condition(function BEO))' in code['BGO']
    assert code['BEO'].count('call B9O()') == 2
    assert 'if GetTriggerEvalCount(t)==FJ0 or R90 then' in code['BEO']
    assert code['BEO'].index('call B9O()') < code['BEO'].index('set N0=CreateUnitAtLoc')
    assert 'elseif GetTriggerEvalCount(t)==FK0 then\ncall B9O()' in code['BEO']
    assert re.search(r'set FT0\[GO0\]=1227899224\nset FR0\[GO0\]=1227899223\n(?:set [^\n]+\n){5}set VL0=GO0', text)
    assert 'call UnitAddItem(N0,CreateItem(FR0[VL0],0,0))' in code['BEO']
    report['cases'].append('BGO and BEO remove held I0AW 300 seconds after the kill and before respawn')
    search = code['ES1']
    assert 'set MLI=0\nloop\nexitwhen MLI>5' in search and 'return UnitItemInSlot(SWI,MLI)' in search
    held = code['B9O']
    assert 'local integer i=1' in held and 'exitwhen i>5' in held and 'set i=i+1' in held
    assert re.findall(r'set SFI=K1\[GetPlayerId\((\w+)\[i\]\)\]', held) == ['BO', 'CO']
    assert held.count('if SFI!=null and ES1(SFI,FR0[VL0])!=null then') == 2
    assert held.count('call DisableTrigger(LY0)\ncall FL1("AegisOff",GetPlayerId(GetOwningPlayer(SFI)))\ncall RemoveItem(ES1(SFI,FR0[VL0]))\ncall B3O(SFI)\ncall EnableTrigger(LY0)') == 2
    assert 'EnumItemsInRect' not in held and 'call SyncStoredInteger' in code['FL1']
    report['cases'].append('B9O checks one inventory slot per hero across both forces, never the ground')
    assert 'call TriggerRegisterTimerEvent(t,1.0,true)\ncall TriggerAddCondition(t,Condition(function B2O))\ncall TriggerRegisterUnitEvent(t,P7I,EVENT_UNIT_DAMAGED)' in code['B3O']
    assert 'TriggerEvaluate' not in code['B3O'] and 'EVENT_UNIT_DEATH' not in code['B3O']
    action = code['B2O']
    assert 'if GetTriggerEventId()!=EVENT_UNIT_DAMAGED then\nset NPI=NPI+1\ncall SaveInteger(LY,(S5I),(34),(NPI))\nendif' in action
    assert 'if NPI>4 or(GetTriggerEventId()==EVENT_UNIT_DAMAGED and GetEventDamage()>0)then\ncall FlushChildHashtable(LY,(S5I))\ncall S0I(t)\nendif\ncall SetUnitState' in action
    assert 'call DisableTrigger(t)' in code['S0I']
    for key in ['LIFE', 'MANA']:
        expected = 'call SetUnitState(P7I,UNIT_STATE_' + key + ',GetUnitState(P7I,UNIT_STATE_' + key + ')+0.2*GetUnitState(P7I,UNIT_STATE_MAX_' + key + '))'
        assert action.count(expected) == 1 and action.index(expected) > action.rindex('endif')
    assert not re.search(r'AddSpecialEffect|CreateSound|StartSound|PlaySound|CreateTextTag', ''.join(code[name] for name in ['B9O', 'B3O', 'B2O', 'FL1']))
    report['cases'].append('B3O and B2O schedule five pulses, damage pulses do not advance that count and only positive damage cancels')
    assert 'call TriggerRegisterTimerEvent(t,5,false)\ncall TriggerAddCondition(t,Condition(function NEO))' in code['NGO']
    assert 'call NCO(SFI)' in code['NEO'] and code['NCO'].count('UNIT_STATE_MAX_') == 2
    report['cases'].append('Distinct NGO, NEO and NCO path fully restores after consumption on death')
    native = root / '.local/dota/validation/native-life-precision'
    proof = (native / 'result.json').read_bytes()
    assert hashlib.sha256(proof).hexdigest() == '90cfc25cf4085999fa46bee5e37a5bbd7b154fe53230ee48bb7365e7a2c0d98a'
    original = json.loads(proof)
    assert original['passed'] and original['mapSha256'] == source.sha256 and original['jassSha256'] == script_hash
    record = json.loads((native / 'damage-settlement-stack-provenance.json').read_bytes())
    assert record['subject']['digest']['sha256'] == original['engineSha256'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
    assert record['evidence_id'] == 'ev_c72a3649c47e83c8d5dbb2da6342d9e7c50e00afcc9bbc0524f22b89dcd24bfe'
    assembly = record['normalized_result']['stdout']
    assert assembly.index('0x6f2a45eb      call  fcn.6f29b730') < assembly.index('0x6f2a4686      mov   ecx, dword [esp+0x14]') < assembly.index('0x6f2a46a8      call  edx')
    report['native'] = {'sha256': original['engineSha256'], 'reaEvidence': record['evidence_id'], 'callSequence': ['0x6f2a45eb', '0x6f2a4686', '0x6f2a46a8']}
    report['cases'].append('Warcraft III 1.26 sends damage events before subtracting from current life')
    data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
    rule = data['roshan']['aegis']
    assert rule['itemId'] == int(1227899223).to_bytes(4, 'big').decode('ascii')
    assert data['itemCatalog'][rule['itemId']]['groundId'] == 'I0AX'
    assert rule['expireAfterDeathMs'] == 300000 and rule['expiresAgainOnRespawn'] and rule['reviveMs'] == 5000
    assert rule['expiryRegeneration'] == {'periodMs': 1000, 'ticks': 5, 'maxHpBasisPointsPerTick': 2000, 'maxManaBasisPointsPerTick': 2000, 'damageInterruptAlsoAppliesOneTick': True}
    report['rule'] = rule
    report['cases'].append('Deployed item, timers and per-tick basis points agree with the supplied map')
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases'])}))
