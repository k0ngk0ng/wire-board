import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/roshan-combat'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Supplied English 6.83d Roshan combat source, animations, ability fields and timings', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore
    from combat_data import CombatData
    from extract import slk
    import re
    from economy_data import EconomyData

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

    class LocalStore(AssetStore):
        def __init__(self):
            self.root = root
            paths = [root / '.local/dota/provided/DotA v6.83d.w3x', *(root / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
            self.archives = [LocalArchive(path, out / 'archive-workspace') for path in paths if path.is_file()]
            self.sources = {}

    combat = CombatData(LocalStore())
    source = combat.store.archives[0]
    assert source.sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    script = combat.read(r'scripts\war3map.j')
    assert hashlib.sha256(script).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    report['map'] = {'path': str(source.path.relative_to(root)), 'sha256': source.sha256, 'reaRangeEvidence': source.evidence}
    unit = combat.tables['UnitAbilities']['n00L']
    fields = combat.tables['AbilityData']
    assert unit['abilList'].split(',') == ['A0K2', 'ANss', 'A0PW', 'A14B', 'ACtc', 'A1YM', 'Aeth']
    assert fields['A14B']['code'] == 'AHbh' and fields['A14B']['BuffID1'] == 'BPSE'
    assert [fields['A14B'][key] for key in ('DataA1', 'DataC1', 'HeroDur1', 'Dur1', 'targs1')] == ['15', '50', '1.65', '1.65', 'ground']
    assert fields['ANss']['BuffID1'] == 'BNss' and fields['ANss']['Cool1'] == '15'
    assert fields['ACtc']['levels'] == '15' and fields['A142']['levels'] == '20'
    for n in range(1, 16):
        level = lambda key: fields['ACtc'][key + str(n)]
        assert [float(level(key)) for key in ('Area', 'DataA', 'DataC', 'DataD', 'Cool', 'Dur', 'HeroDur')] == [350, 50 + 20 * n, 0.5, 0.5, 6, 4, 2]
        assert level('BuffID') == 'BCtc' and level('targs') == 'ground,neutral' and 'Cost' + str(n) not in fields['ACtc']
    base_aura = slk(combat.read(r'Units\AbilityData.slk'))['A142']
    assert 'DataA9' not in fields['A142'] and float(base_aura['DataA4']) == 4.5
    for n in range(1, 21):
        assert float(fields['A142'].get('DataA' + str(n), base_aura['DataA4'])) == n / 2
        assert fields['A142']['targs' + str(n)] == 'self' and fields['A142']['BuffID' + str(n)] == 'B0A9'
    report['cases'].append('n00L native roster, AHbh Bash, ANss, all 15 ACtc and 20 A142 ranks')
    raw = {name: combat.function(name) for name in ['IU2', 'B4O', 'B5O', 'B8O', 'BEO', 'NQO']}
    assert 'call TriggerRegisterTimerEvent(FL0,300,true)' in raw['IU2']
    assert 'call TriggerAddCondition(FL0,Condition(function B8O))' in combat.function('main')
    assert 'call UnitAddAbility(N0,1093743666)' in raw['NQO']
    assert 'set FY0=GetTriggerEvalCount(GetTriggeringTrigger())' in raw['B8O'] and 'GetUnitState(N0,UNIT_STATE_LIFE)>1' in raw['B8O']
    for name in ['B8O', 'BEO']:
        assert 'call SetPlayerTechResearched(GetOwningPlayer(N0),1378889798,FY0)' in raw[name]
        assert 'call SetUnitAbilityLevel(N0,1093743666,FY0+1)' in raw[name]
    assert 'call B5O(N0)' in raw['BEO'] and 'TriggerRegisterTimerEvent(t,10,true)' in raw['B5O']
    assert '1+R2I((TimerGetElapsed(M))/240)' in raw['B4O'] and 'call SetUnitAbilityLevel(u,1094939747,SUI)' in raw['B4O']
    report['cases'].append('IU2 starts FL0 at first wave, B8O/BEO absolute growth and B4O map elapsed rank polls')
    report['timers'] = {name: [line for line in body.splitlines() if re.search('FL0|FY0|SUI|B5O|TriggerRegisterTimerEvent\\(t,10', line)] for name, body in raw.items()}
    engine = (root / '.local/dota/source/Game.dll').read_bytes()
    report['engineSha256'] = hashlib.sha256(engine).hexdigest()
    assert report['engineSha256'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
    instructions = {
        0x157000: 'b8ec288e6fc3',
        0x157020: 'b863744341c3',
        0x8f7060: '5070156f',
        0x8f709c: '0070156f',
        0x8f7140: '605e156f105e156f',
        0x155e46: '6a00538bcee8b065ffff',
        0x155e6a: '6a0150e88e65ffff',
        0x85bf90: 'ba90010000b9504eab6f',
        0x14c4b8: 'd905504eab6fded9dfe0f6c4417509837c2448027c2deb1b8b4c24488b4424382bc883f9037c1c8b54243c2bd0395424287d106a018bcee8',
        0x8f7468: 'c006166fb008166f80f8186f90aa186fd06c176f',
        0x18f880: 'b800800000c3',
        0x18f960: 'b81d010d00c3',
        0x16081d: '83ca4052508b068b902c0400008bceffd250538d4c2424e8a74e0f008b07',
        0x16084f: '8bcfffd08bcfe806',
    }
    assert engine[0x8e28ec:].startswith(b'CAbilityCreepThunderClap\x00')
    for offset, value in instructions.items():
        assert engine[offset:offset + len(value) // 2].hex() == value, hex(offset)
    report['staticEngine'] = {hex(0x6f000000 + offset): value for offset, value in instructions.items()}
    report['engineEvidence'] = {}
    for path in sorted(out.glob('clap-*.json')):
        record = json.loads(path.read_bytes())
        assert record['subject']['digest']['sha256'] == report['engineSha256']
        assert not record['normalized_result']['artifact_changed'] and not record['normalized_result']['output_truncated']
        report['engineEvidence'][path.name] = record['evidence_id']
    report['cases'].append('CAbilityCreepThunderClap, AI entry flags, count branches, sonic mask, flags, damage dispatch before debuff')
    rule = EconomyData(combat).build()['roshan']
    combat_rules = rule['combat']
    bash, shield, slam = (combat_rules[key] for key in ['bash', 'shield', 'slam'])
    assert bash['id'] == 'A14B' and bash['buff']['id'] == 'BPSE' and bash['nativeFields']['code'] == 'AHbh'
    assert bash['nativeProducer']['channel'] == 3 and bash['nativeProducer']['staticConsumerVerified']
    assert bash['nativeProducer']['packet'] == {'attackTypeIndex': 0, 'damageTypeIndex': 17, 'damageMask': 131072, 'nativeDamageFlags': 0}
    assert bash['levels'] == [{'rank': 1, 'chanceBasisPoints': 1500, 'nativeDamageHundredths': 5000, 'nativeDamageBits': 1112014848, 'heroStunMs': 1650, 'unitStunMs': 1650}]
    assert shield['id'] == 'ANss' and shield['buff'] == 'BNss' and shield['cooldownMs'] == 15000
    assert slam['id'] == 'ACtc' and slam['buff']['id'] == 'BCtc' and slam['targetTypes'] == ['ground', 'neutral']
    assert (slam['castPointMs'], slam['castBackswingMs'], slam['animation'], slam['animationMs']) == (470, 560, 'spell slam', 1034)
    assert slam['ai']['normalCount'] == 3 and slam['ai']['lowLifeCount'] == 2 and slam['ai']['lowLifeExclusive'] == 400
    assert not slam['ai']['nativeRuntimeObserved']
    assert slam['packet'] == {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_SONIC', 'nativeDamageFlags': 64, 'attack': False, 'ranged': False}
    assert len(slam['levels']) == 15
    for n, rank in enumerate(slam['levels'], start=1):
        assert rank == {'rank': n, 'damageHundredths': 5000 + 2000 * n, 'aoe': 350, 'cooldownMs': 6000, 'heroDurationMs': 2000, 'unitDurationMs': 4000, 'moveBasisPoints': 5000, 'attackBasisPoints': 5000}
    assert combat_rules['aura'] == {'id': 'A142', 'buff': 'B0A9'}
    assert rule['growth']['clock'] == 'firstWave' and rule['growth']['slamClock'] == 'mapElapsedIncludingPregame'
    assert [rule['growth'][key] for key in ['periodMs', 'maxLevel', 'auraMaxRank', 'hpPerLevel', 'damagePerLevel', 'auraArmorHundredthsPerRank', 'slamMaxRank', 'slamPeriodMs']] == [300000, 20, 20, 600, 12, 50, 15, 240000]
    report['cases'].append('Independent economy extraction matches source data, AI profile and native packet')
    from jakiro_data import resource_closure
    roots = []
    for art, model, attachment, sequence, duration in [
        (shield['effect'], 'spellshieldcaster', 'origin', 'stand', 1000),
        (slam['effect'], 'thunderclapcaster', 'origin', 'stand', 1300),
        (slam['buff'], 'stasistotemtarget', 'overhead', 'birth', 434),
        (bash['buff'], 'thunderclaptarget', 'overhead', 'birth', 434),
    ]:
        assert art['model'].endswith('\\' + model + '.mdx')
        assert (art['attachment'], art['sequence'], art['modelDurationMs']) == (attachment, sequence, duration)
        roots.append(art['model'])
    models, sounds = resource_closure(combat, roots)
    assert not models['missingFiles'] and len(models['models']) == 4
    assert sorted(sounds) == ['AHTC', 'ANSS']
    for sound in sounds.values():
        assert sound['paths'] and not sound['missingFiles'] and 'WANT3D' in sound['nativeFields']['Flags']
    report['assets'] = {'effects': models, 'sounds': sounds}
    report['cases'].append('Original MDX animation durations, origins, overhead attachments, 3D ANSS and AHTC model audio')
    report['sources'] = {k: v for k, v in combat.members.items() if k in [r'Units\UnitWeapons.slk', r'Units\AbilityData.slk', r'Units\ItemAbilityFunc.txt', r'Units\NeutralAbilityFunc.txt', r'Units\CommonAbilityFunc.txt', r'Units\UpgradeData.slk', r'scripts\war3map.j', 'war3map.w3a']}
    (out / 'data.json').write_text(json.dumps(rule, indent=2) + '\n')
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases']}))
