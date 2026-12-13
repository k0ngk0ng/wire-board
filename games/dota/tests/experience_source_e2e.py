import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/nearby-rewards/source'
for name in ('HOME', 'TMPDIR', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'archive'):
    folder = out / 'tmp' / name
    folder.mkdir(parents=True, exist_ok=True)
    if name != 'archive':
        os.environ[name] = str(folder)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData


def digest(contents):
    return hashlib.sha256(contents).hexdigest()


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def save(name, value):
    (out / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


class SourceArchive(Archive):
    def read_range(self, offset, length):
        prefix = f'{self.sha256}-{offset}-{length}'
        cache = base / 'cache/mpq'
        payload, metadata = cache / (prefix + '.bin'), cache / (prefix + '.json')
        if payload.is_file() and metadata.is_file():
            body, record = payload.read_bytes(), json.loads(metadata.read_bytes())
            if len(body) == length and record.get('evidence_id') and digest(body) == record['sha256']:
                self.evidence[prefix] = record['evidence_id']
                return body
        return super().read_range(offset, length)


def load_sources():
    if len(sys.argv) > 2:
        raise ValueError('Expected at most one combat.json path')
    path = (Path(sys.argv[1]) if len(sys.argv) == 2 else base / 'assets/combat.json').resolve()
    if not path.is_relative_to(base.resolve()):
        raise ValueError('Candidate must be inside .local/dota')
    raw = path.read_bytes()
    data = json.loads(raw)
    original = base / 'provided/DotA v6.83d.w3x'
    archives = [original, *(base / 'source' / name for name in ('War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'))]
    store = AssetStore.__new__(AssetStore)
    store.root = root
    store.sources = {}
    store.archives = [SourceArchive(path, out / 'tmp/archive') for path in archives]
    assert store.archives[0].sha256 == data['source']['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    combat = CombatData(store)
    for member, checksum in {
        r'scripts\war3map.j': '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347',
        r'Units\UnitBalance.slk': 'a7802ca9d607d1a68eeeaa4f2a23e9b87267778a42c63f06c5cfd9af01eb05cf',
        r'Units\UnitAbilities.slk': 'ed1e90cebe02020e33dd1797bdffe9fbfb08735c16dd2c3656957e9c72a4c3d2',
        'war3mapMisc.txt': '75d1a959a5ca1469df1531eb3837f1b5abc61f2fb031bcc4d61d7a3068a55ab8',
    }.items():
        assert combat.members[member]['archive'] == original.name
        assert combat.members[member]['sha256'] == checksum
        assert data['source']['members'][member] == combat.members[member]
    return combat, data, digest(raw)


def native_level(combat):
    assert not combat.store.archives[0].contains('war3map.w3u')
    engine = base / 'source/Game.dll'
    checksum = digest(engine.read_bytes())
    assert checksum == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
    sites = [(0x6f3d6389, 4), (0x6f3c6f30, 35), (0x6f29dca0, 51), (0x6f29bb80, 17),
             (0x6f263b45, 6), (0x6f2a71d5, 5), (0x6f25fce0, 6), (0x6f25f640, 68),
             (0x6f25bbd0, 16), (0x6f25bc50, 10), (0x6f4c8790, 25)]
    command = 'e scr.color=0;e asm.sub.var=false;' + ';'.join(f'pd {count} @ {site:#x}' for site, count in sites)
    record = json.loads(subprocess.check_output(['rea', 'execute-rizin-command', str(engine), command, '--format', 'json']))
    observed = record['normalized_result']
    assert observed['completion_status'] == 'complete' and observed['exit_code'] == 0
    assert not observed['artifact_changed'] and not observed['output_truncated'] and observed['artifact_sha256_after'] == checksum
    assembly = observed['stdout']
    for address, fragment in [('6f3d638e', 'GetUnitLevel'), ('6f3d6393', '0x6f3c6f30'), ('6f3c6f8a', '0x6f29dca0'),
                              ('6f29dca8', '0x6f29bb80'), ('6f29bb9e', '[eax+0x68]'), ('6f29dcfa', 'MaxUnitLevel'),
                              ('6f29dd0d', '0x6f29dd15'), ('6f29dd11', 'xor   eax, eax'), ('6f29dd19', 'mov   ebx, eax'),
                              ('6f263b45', 'str.level'), ('6f263b4a', '[esi+0x1a0]'), ('6f2a71d5', '0x6f25fce0'),
                              ('6f2a71df', '[ebp+0x68]'), ('6f25fce4', '[ecx+0x1a0]'), ('6f25fcec', '0x6f25f640'),
                              ('6f25f6db', '0x6f4c8790'), ('6f4c87a6', '0x6f4c87c0'), ('6f4c87c0', 'xor   eax, eax')]:
        assert any(address in line and fragment in line for line in assembly.splitlines()), address
    save('native-level.json', record)
    return {'sha256': checksum, 'evidenceId': record['evidence_id'], 'missingLevel': 0, 'minLevel': 0, 'maxLevel': 25}


def levels(config, data):
    assert config['heroByLevel'] == [0, 100, 120, 160, 220] + list(range(300, 2301, 100))
    assert config['unitByLevel'] == [14, 25, 41, 62, 88, 119, 155, 196, 242, 293, 349, 410, 476, 547, 623, 704, 790, 881, 977, 1078, 1184, 1295, 1411, 1532, 1658, 1789]
    assert data['rules']['heroExperienceThresholds'] == [200, 500, 900, 1400, 2000, 2600, 3200, 4400, 5400, 6000, 8200, 9000, 10400, 11900, 13500, 15200, 17000, 18900, 20900, 23000, 25200, 27500, 29900, 32400]
    assert config['overrides'] == {
        'nstl': 62, 'nsth': 119, 'n026': 88, 'ndtw': 119, 'efon': 30,
        'n004': 300, 'n018': 300, 'n01C': 300, 'n01G': 300,
        'o00T': 20, 'o00U': 25, 'o00V': 30, 'o00W': 35,
        'n00H': 200, 'n00G': 300, 'n00K': 400, 'n00J': 200, 'n00A': 300, 'n006': 400, 'n0F5': 0,
    }
    assert config['summonedBasisPoints'] == 5000
    assert [config['unitByType'][k] * config['summonedBasisPoints'] // 10000 for k in ('o00T', 'o00U', 'o00V', 'o00W')] == [10, 12, 15, 17]
    assert config['unitByType']['n00L'] == 1789
    assert all(config['unitByType'][k] == 14 for k in ('edob', 'ubon', 'o004', 'oeye', 'n009'))
    assert all(config['unitByType'][k] == 25 for k in ('e00R', 'u001', 'u002', 'e00V', 'e00W'))
    assert all(config['unitByType'][k] == 88 for k in ('ebal', 'umtw', 'e026', 'u00R'))
    assert [config['unitByType'][k] for k in ('esen', 'ugho', 'edry', 'unec')] == [62, 62, 41, 41]


def units(combat, data, config):
    balance, abilities = combat.tables['UnitBalance'], combat.tables['UnitAbilities']
    table = config['unitByType']
    direct = re.findall(r'\bCreate(?:Unit(?:AtLoc)?|NUnitsAtLoc(?:FacingLocBJ)?)\([^,\n]*,\(?(\d{10})\)?,', combat.jass)
    groups = {
        'heroes': {value['id'] for value in data['heroes'].values()},
        'forms': {'H00J', 'H00M', 'N0MM', 'H00Y', 'E02G', 'N0EI', 'N0EM', 'u01U', 'u01V', 'u01W'},
        'scene': {row['type'] for row in combat.scene['units']},
        'registered': set(data['factionRewards']['bountyByType']),
        'neutral': set(data['neutralCamps']['units']),
        'summons': set(data['summonedUnits']) - {'globalEntry'},
        'script': {int(code).to_bytes(4, 'big').decode('ascii') for code in direct},
        'overrides': set(config['overrides']),
        'ancientExceptions': set(config['ancientExceptions']),
        'itemForms': {'n0NM', 'n0NN', 'n0NO', 'n0NP'},
    }
    for group, ids in groups.items():
        assert ids and ids.issubset(table), (group, sorted(ids - set(table)))
    assert len(groups['heroes']) == 112 and not groups['heroes'] & groups['overrides']
    assert len(groups['neutral']) == 36 and len(groups['scene']) == 55
    assert set(table) < set(balance)
    assert not {'globalEntry', 'h011', 'h099', 'h0EH', 'o01Q', 'N00M'} & set(table)
    assert all(type(value) is int and value >= 0 for value in table.values())
    for key, value in table.items():
        level = max(0, min(int(balance[key].get('level', 0)), 25))
        expected = (5 * level * level + 17 * level + 28) // 2
        assert value == config['overrides'].get(key, expected), (key, level, value, expected)
    for field, marker in [('summonedTypes', 'summoned'), ('ancientTypes', 'ancient')]:
        assert config[field] == sorted(k for k in table if marker in balance[k]['type'].lower().split(','))
    for field, marker in [('locustTypes', 'Aloc'), ('bonusBlockedTypes', 'A04R')]:
        assert config[field] == sorted(k for k in table if marker in abilities[k].get('abilList', '').split(','))
    assert config['structureTypes'] == sorted(k for k in table if balance[k].get('isbldg') == '1')
    assert config['heroTypes'] == sorted(k for k in table if k[0].isupper())
    assert set(config['summonedTypes']) & groups['overrides'] == {'o00T', 'o00U', 'o00V', 'o00W'}
    assert not set(config['summonedTypes']) & {'H00J', 'H00M', 'N0MM', 'o004', 'n004', 'efon', 'n00H', 'n00J'}
    assert config['timedLifeBuffs'] == ['BEfn', 'BTLD', 'BTLF']
    timed = set(config['timedLifeTypes'])
    assert timed.issubset(table) and not timed & {'H00J', 'H00M', 'N0MM', 'n004', 'n018', 'n01C', 'n01G', 'n00L'}
    assert {'o004', 'oeye', 'efon', 'n00J', 'n00A', 'n006', 'n00H', 'n00G', 'n00K', 'n01Q', 'n0NX', 'n0NV', 'n0NW', 'n0NT', 'n01M', 'n0NS', 'n0NU'} <= timed
    assert {'n027', 'n0FJ', 'n0FI', 'n0F6', 'n0FH', 'h0CV', 'h0CX', 'h0CW'} <= timed
    assert not timed & {'u01K', 'u01H', 'u01J', 'u01L'}
    assert [table[k] * config['summonedBasisPoints'] // 10000 for k in ('efon', 'n00H', 'n00G', 'n00K')] == [15, 100, 150, 200]
    assert {'n00L', 'n004', 'n018', 'n01C', 'n01G', 'E02G'}.issubset(config['ancientTypes'])
    assert {'H07G', 'H00M', 'H00Y', 'e00E', 'o00D'}.issubset(config['locustTypes'])
    return {'groups': {key: len(ids) for key, ids in groups.items()},
            'missingLevel': sorted(k for k in table if 'level' not in balance[k]),
            'negativeLevel': {k: balance[k]['level'] for k in table if int(balance[k].get('level', 1)) < 0},
            'staticSummons': config['summonedTypes'], 'types': len(table)}


def distribution(config):
    assert config['schema'] == 1 and config['nativeRuntimeObserved'] is False
    assert config['radius'] == 1325 and config['distantRadius'] == 1300 and config['distantDeadType'] == 'H00K'
    assert config['neutralPlayer'] == 12
    assert config['excludedTypes'] == ['N00M', 'H07G', 'H00Y', 'H0B8']
    assert config['bonusExcludedTypes'] == ['H00J', 'N0MM']
    assert config['ancientExceptions'] == ['n004', 'n01G', 'n01C', 'n018', 'e00K', 'e00I', 'e00L', 'e01J']
    assert config['locustAbility'] == 'Aloc' and config['bonusBlockedAbility'] == 'A04R'
    assert config['radiusInclusive'] and config['distantRadiusExclusive'] and config['easySame']
    assert config['slots'] == [1, 2, 3, 4, 5] and config['integerDivision']
    bonus = config['bonus']
    assert bonus['radius'] == 1325 and bonus['reliable'] and bonus['opponentOffset'] == 1 and bonus['goldCapBasisPoints'] == 10000
    assert bonus['xpPerLevel'] == [0, 20, 15, 10, 7, 5] and bonus['xpBasisPoints'] == [0, 2300, 2300, 2000, 1500, 1200]
    assert bonus['goldBase'] == [0, 40, 30, 20, 10, 10] and bonus['goldPerLevel'] == [0, 7, 6, 5, 4, 4]
    assert bonus['goldBasisPoints'] == [0, 500, 500, 500, 400, 300]
    assert set('main RUI SQI AXO AKO ALO ASO ANO ARO IDO D01 V51 O5O OEO O6O O7O O9O OAO OCO EB1 OPO O3O B81 CI1 IC1 QLI QNI AA1'.split()) <= set(config['sourceFunctions'])
    values = []
    for distance in (1299, 1300, 1301, 1324, 1325, 1326):
        amount = config['heroByLevel'][4]
        base = amount // 2 if distance <= config['radius'] else 0
        extra = bonus['xpPerLevel'][2] * 4 if distance <= bonus['radius'] else 0
        far = amount if distance > config['distantRadius'] else 0
        values.append(base + extra + far)
    assert values == [170, 170, 390, 390, 390, 220]
    assert not re.search(rb':-?\d+\.\d+|[,\[]-?\d+\.\d+', encoded(config))
    return values


def negative_cases(combat, data, build):
    rejected = []

    def check(name, obj, field, value):
        old = obj.pop(field)
        if value is not None:
            obj[field] = value
        try:
            build(combat, data)
        except ValueError as error:
            rejected.append({'case': name, 'error': str(error)})
        else:
            raise AssertionError('Unverified input accepted: ' + name)
        finally:
            obj[field] = old

    check('missing summon', combat.tables['UnitBalance'], 'o00U', None)
    check('missing form', combat.tables['UnitAbilities'], 'N0MM', None)
    check('wrong unit level', combat.tables['UnitBalance']['n00S'], 'level', '-2')
    check('neutral source', combat.misc, 'GlobalExperience', '1')
    check('native radius', combat.misc, 'HeroExpRange', '1300.0')
    check('thresholds', data['rules'], 'heroExperienceThresholds', data['rules']['heroExperienceThresholds'][:-1])
    for name, before, after in [
        ('registration', 'TriggerAddCondition(t,Condition(function ARO))', 'TriggerAddCondition(t,Condition(function O3O))'),
        ('level cap', 'R2I(2.5*25*25+8.5*25+14)', 'R2I(2.5*26*26+8.5*26+14)'),
        ('zero override missing', 'call AXO(1848657461,0)', ''),
        ('duplicate override', 'call AXO(1848657461,0)', 'call AXO(1853060204,0)'),
        ('override sentinel', 'if AMO==-1 then', 'if AMO<=0 then'),
        ('summon multiplier order', 'set AMO=R2I(AMO*0.5)', 'set AMO=R2I(AMO)*0.5'),
        ('missing treant lifetime', 'call UnitApplyTimedLife(HA3,1111844462,60)', ''),
        ('missing warrior lifetime', 'call UnitApplyTimedLife(Y9O,1112820806,40)', ''),
        ('killer faction', 'or(GetOwningPlayer((APO))==DO)', 'or(GetOwningPlayer((APO))==BO[0])'),
        ('recipient seat', 'set p=BO[5]\ncall GroupEnumUnitsOfPlayer(g,p,Condition(function ASO))', 'set p=BO[0]\ncall GroupEnumUnitsOfPlayer(g,p,Condition(function ASO))'),
        ('neutral ancient', 'or IsUnitType(ATO,UNIT_TYPE_ANCIENT)==true', 'or IsUnitType(ATO,UNIT_TYPE_ANCIENT)==false'),
        ('near boundary', 'QNI(FZ0,FV0,GetUnitX(P8I),GetUnitY(P8I))>1300+25', 'QNI(FZ0,FV0,GetUnitX(P8I),GetUnitY(P8I))>=1300+25'),
        ('base division', 'set FH0=AMO/NPI', 'set FH0=AMO/(NPI+1)'),
        ('far boundary', 'QLI(IEO,IFO)>1300', 'QLI(IEO,IFO)>=1300'),
        ('distant recipient', 'call IDO(K1[GetPlayerId(GetOwningPlayer(UX1))],AD1)', 'call IDO(UX1,AD1)'),
        ('bonus filter', 'GetUnitAbilityLevel(GetFilterUnit(),1093678162)==0', 'GetUnitAbilityLevel(GetFilterUnit(),1093678162)>0'),
        ('bonus count', 'set FD0=FD0+1', 'set FD0=FD0+2'),
        ('count gap', 'elseif FC0==5 then\nset OFO=', 'elseif FC0==6 then\nset OFO='),
        ('team experience', 'set OYO=O7O(OZO)+1', 'set OYO=O7O(OZO)'),
        ('wealth owner', 'GetItemPlayer(BA1)==p', 'GetItemPlayer(BA1)!=p'),
        ('wealth cap', 'RMinBJ(OMO/ONO-1,1)', 'RMinBJ(OMO/ONO,1)'),
        ('EM branch', 'if R0 then\nendif\nset F90=R2I(OFO)', 'if R0 then\nset OFO=OFO*1.5\nendif\nset F90=R2I(OFO)'),
        ('reliable gold', 'EL0[GetPlayerId(GetOwningPlayer(GetEnumUnit()))]+F80', 'EL0[GetPlayerId(GetOwningPlayer(GetEnumUnit()))]+F90'),
    ]:
        assert before in combat.jass, name
        check(name, vars(combat), 'jass', combat.jass.replace(before, after))
    return rejected


def main():
    result = {'passed': False, 'nativeRuntimeObserved': False}
    try:
        combat, data, input_digest = load_sources()
        result.update({'inputSha256': input_digest, 'mapSha256': data['source']['mapSha256']})
        result['nativeLevel'] = native_level(combat)
        from experience_data import build_experience, unit_experience_table
        initial = digest(encoded(data))
        config = build_experience(combat, data)
        assert config['unitByLevel'] == unit_experience_table(combat.function('SQI'), combat.misc)
        levels(config, data)
        result.update(units(combat, data, config))
        result['distanceExamples'] = distribution(config)
        if 'experience' in data:
            assert data['experience'] == config
        result['rejected'] = negative_cases(combat, data, build_experience)
        assert config == build_experience(combat, data)
        assert digest(encoded(data)) == initial
        result.update({'configSha256': digest(encoded(config)), 'configBytes': len(encoded(config)),
                       'functions': {k: combat.functions[k] for k in config['sourceFunctions']},
                       'members': combat.members, 'evidence': combat.store.archives[0].evidence})
        save('data.json', config)
        result['passed'] = True
    except Exception as error:
        result['error'] = type(error).__name__ + ': ' + str(error)
        raise
    finally:
        save('result.json', result)
    print(json.dumps({key: result[key] for key in ('passed', 'types', 'groups', 'configBytes', 'configSha256')}))


if __name__ == '__main__':
    main()
