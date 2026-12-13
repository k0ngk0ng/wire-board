import hashlib
from copy import deepcopy
import json
import os
from pathlib import Path
import struct
import sys
from unittest.mock import patch

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/sven-combat/source'
for key in ('HOME', 'TMPDIR', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME'):
    directory = out / 'tmp' / key
    directory.mkdir(parents=True, exist_ok=True)
    os.environ[key] = str(directory)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore, normalize
from combat_data import CombatData, sound_events
from extract import model_dependencies, slk, string_sections


def digest(content):
    return hashlib.sha256(content).hexdigest()


def encoded(value):
    return json.dumps(value, separators=(',', ':'), sort_keys=True).encode()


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
    workspace = out / 'tmp/archive'
    workspace.mkdir(parents=True, exist_ok=True)
    assets = AssetStore.__new__(AssetStore)
    assets.root = root
    assets.sources = {}
    paths = [base / 'provided/DotA v6.83d.w3x', *(base / 'source' / name for name in ('War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'))]
    assets.archives = [SourceArchive(path, workspace) for path in paths]
    assert assets.archives[0].sha256 == data['source']['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    combat = CombatData(assets)
    combat.resources.update(data['resources'])
    return combat, data, digest(raw)


roar = r'abilities\spells\nightelf\battleroar\roarcaster.mdx'
voodoo = r'abilities\spells\orc\voodoo\voodooauratarget.mdx'
slash = r'abilities\spells\other\cleave\cleavedamagetarget.mdx'
audio = r'abilities\spells\nightelf\battleroar\battleroar.wav'
buff_path = r'Units\AbilityBuffData.slk'
engine_sha = '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
books = ['A1F6', 'A1F7', 'A1F3', 'A1F5']
armor = ['A2MF', 'A2MH', 'A2MG', 'A2MI']
ancient = 'n004 n01G n01C n018 e00K e00I e00L e01J'.split()
excluded = 'n027 u014 u015 u016 u01D u01E u01F u017 u019 u018 u01A u01B u01C'.split()
fields = {'A2IS': ['aoe', 'durationMs', 'moveSpeedBasisPoints', 'armorBonus', 'book', 'armorAbility'],
          'A01K': ['aoe', 'damageBasisPoints']}


def check_origin(combat):
    inputs = {
        r'scripts\war3map.j': '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347',
        r'Units\AbilityData.slk': '78177bba2a5d9ec8cce9a626287ba14d79daf99af0a5af312de1fa6c093cf1ef',
        'war3map.w3a': '7795e7e64ea51a1bac05fceeff61a1584dedc089ab309194f7795b99ddf75a1e',
        buff_path: 'a0205e5d05a9a2774390f1e554a8a16de0e641af9cc5446f96eeeca298fc2c32',
        r'Units\UnitAbilities.slk': 'ed1e90cebe02020e33dd1797bdffe9fbfb08735c16dd2c3656957e9c72a4c3d2',
        r'Units\NightElfAbilityFunc.txt': '8dfbc98ef9776f4eeb974805f8cbddb925b40e974af4678d129c5bc1323eaa7d',
        r'Units\NightElfAbilityStrings.txt': '3d28a5970908b5439cd2fa6a279bf6e4cdeca7110465cc9a7c458d153d723143',
        r'Units\NeutralAbilityFunc.txt': 'aa6948f096fb9bf68528ec893aa93778ca6ed86b7289dd61cb4338d27bf19e25',
        r'Units\NeutralAbilityStrings.txt': '201a9f759f238fe19cdecd824822c4063cee2f16be064fda9f6c473e78bf7ae7',
        roar: 'bff6bee689917f4392c350ba50fd1b3517e0a656f1e5d7441d3a80768965687d',
        voodoo: '23d8215f5358332fe66f2130ad9eb9a6ab47c1d2c9188b3de1e9917fcb3ff653',
        slash: '9608f2a4f7b580c0c8a0cc6d7646ffab98bec69ba60daa6359692c4118f738d4',
        audio: '5be51827871ae4f549390cffade654f98b61302e70c31aeafa0fe4ca1ac8d42f',
    }
    archives = {roar: 'war3.mpq', audio: 'war3.mpq', voodoo: 'War3x.mpq', slash: 'War3x.mpq'}
    for path, checksum in inputs.items():
        assert digest(combat.read(path)) == checksum, path
        assert combat.members[path]['archive'] == archives.get(path, 'DotA v6.83d.w3x')
    for hero in ('H001', 'H0CQ'):
        assert combat.tables['UnitAbilities'][hero]['heroAbilList'] == 'Aamk,A190,A01K,A2IS,A1WH'
    for ident, race in [('A2IS', 'NightElf'), ('A01K', 'Neutral'), ('B0BV', 'Neutral')]:
        for suffix, table in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
            assert string_sections(combat.read('Units\\' + race + 'Ability' + suffix + '.txt'))[ident] == table[ident]
    for key, code in [('Slo1', 'Aasl'), ('Idef', 'AIde'), ('nca1', 'ANca')]:
        metadata = combat.tables['AbilityMetaData'][key]
        assert metadata['field'] == 'Data' and metadata['data'] == '1' and code in metadata['useSpecific'].split(',')
    return {path: combat.members[path] for path in inputs}


def check_engine():
    body = (base / 'source/Game.dll').read_bytes()
    assert digest(body) == engine_sha

    def pointer(offset):
        return struct.unpack_from('<I', body, offset)[0] - 0x6f000000

    table = 0x89ea74
    descriptor = pointer(pointer(table - 4) + 12)
    assert body[descriptor + 8:].startswith(b'.?AVCAbilityCleavingAttack@@\x00')
    assert [pointer(table + offset) for offset in (0x1c, 0x124, 0x154)] == [0x1995f0, 0x1b1440, 0x1b7310]
    assert body[0x1995f1:0x1995f5][::-1] == b'ANca'
    assert body[pointer(0xa6f278):][:5] == b'Area\0' and body[pointer(0xa6f294):][:6] == b'DataA\0'
    branches = {0x1b147f: 0x26d590, 0x1b7362: 0x02e900, 0x1b738e: 0x10e370, 0x1b73a6: 0x4743a0,
                0x1b73c8: 0x6ef000, 0x1b73dc: 0x6ef000, 0x1b7412: 0x02e9e0, 0x1b742b: 0x6eee20,
                0x1b7468: 0x2c31d0, 0x1b1503: 0x053040, 0x476c86: 0x6ef000, 0x476c9a: 0x6eee20,
                0x3c41cd: 0x3e7c70, 0x47ec17: 0x6ef3b0}
    for call, target in branches.items():
        assert body[call] == 0xe8 and call + 5 + struct.unpack_from('<i', body, call + 1)[0] == target
    assert body[0x1b14f5:0x1b14fa] == bytes.fromhex('394e047506')
    assert body[0x1b7417:0x1b741a] == bytes.fromhex('8b5510') and body[0x1b73f1:0x1b73f4] == bytes.fromhex('8b5520')
    assert body[0x1b7457:0x1b7459] == bytes.fromhex('6a20')
    assert struct.unpack_from('<i', body, 0x476c65)[0] == -5 * (1 << 23)
    assert struct.unpack_from('<I', body, 0x84dca6)[0] == 0x3a83126f
    assert body[0x84de80:0x84de8a] == bytes.fromhex('ba01000000b9f4e4aa6f')
    assert body[0x47ec28:0x47ec2d] == bytes.fromhex('f6c4057b1a')
    return {'sha256': engine_sha, 'vtable': hex(table), 'calls': {hex(key): hex(value) for key, value in branches.items()}}


def check_warcry(combat, data):
    ability = data['abilities']['A2IS']
    rules = ability['warcry']
    assert rules['schema'] == 1 and rules['ability'] == 'A2IS' and rules['nativeRuntimeObserved'] is False
    assert rules['radius'] == 925 and '900 AoE' in ability['description']
    assert rules['excludedAbility'] == 'A04R' and rules['allowedAncientTypes'] == ancient and rules['excludedUnitTypes'] == excluded
    assert rules['durationMs'] == 8000 and rules['retryMs'] == 1000
    assert r'Units\NightElfAbilityFunc.txt' in ability['source'] and r'Units\NightElfAbilityStrings.txt' in ability['source']
    assert rules['moveAbility'] == 'A1F4' and rules['buff'] == data['unitBuffs']['timers']['warcry'] == 'B0BV'
    assert rules['buffCode'] == slk(combat.read(buff_path))['B0BV']['code'] == 'BNdh'
    assert data['unitBuffs']['rows']['B0BV'][:2] == [ability['icon'], 'Warcry']
    assert ability['kind'] == 'active' and ability['hotkey'] == 'W' and ability['order'] == 'fanofknives'
    assert len(ability['levels']) == 4
    rows = combat.tables['AbilityData']
    assert rows['A1F4']['targs1'] == 'self' and rows['A1F4']['BuffID1'] == 'B0BV' and 'DataA1' not in rows['A1FE']
    for index, level in enumerate(ability['levels']):
        assert level['rank'] == index + 1 and level['mana'] == 25 and level['cooldownMs'] == [32000, 26000, 20000, 14000][index]
        assert level['book'] == books[index] and level['armorAbility'] == armor[index]
        assert rows[level['book']]['DataA1'].split(',') == ['A1FE', 'A1F4', level['armorAbility']]
        assert (level['durationMs'], level['aoe'], level['moveSpeedBasisPoints']) == (8000, 925, 1200)
        assert level['armorBonus'] == int(rows[level['armorAbility']]['DataA1']) == [4, 8, 12, 16][index]
    keys = 'SU1 SM3 SL3 SK3 CK1 CI1 IC1 BJ1 AX1 IA1 AW1 AZ1'.split()
    assert set(['WF1', *keys]) <= set(combat.functions)
    seen = {key: combat.function(key) for key in keys}
    assert 'GroupEnumUnitsInRange(g,GetUnitX(P7I),GetUnitY(P7I),925,Condition(function CK1))' in seen['SL3']
    assert 'call AX1(GetEnumUnit(),E1I,1,8,1110458966)' in seen['SK3']
    assert 'TriggerRegisterUnitEvent(t,P8I,EVENT_UNIT_DEATH)' in seen['AX1']
    assert seen['AZ1'].count('LoadInteger(LY,(S5I),(59))') == 2
    return seen


def check_cleave(combat, data):
    ability = data['abilities']['A01K']
    rules = ability['cleave']
    assert rules['schema'] == 1 and rules['ability'] == 'A01K' and rules['code'] == 'ANca' and rules['nativeRuntimeObserved'] is False
    assert rules['targets'] == ['ground', 'enemy', 'neutral'] and rules['radius'] == rules['forwardOffset'] == 300
    assert rules['minimumCollision'] == 1 and rules['boundaryToleranceMillionths'] == 1000 and rules['positionScale'] == 32
    assert rules['damageType'] == 'DAMAGE_TYPE_ENHANCED' and rules['damageTypeMask'] == 32
    assert r'Units\NeutralAbilityFunc.txt' in ability['source'] and r'Units\NeutralAbilityStrings.txt' in ability['source']
    assert ability['kind'] == 'passive' and ability['hotkey'] == 'C' and not ability['order']
    assert '1093677387' not in combat.jass and 'A01K' not in combat.jass
    assert len(ability['levels']) == 4
    for index, level in enumerate(ability['levels']):
        suffix = str(index + 1)
        assert level['rank'] == index + 1 and level['mana'] == level['cooldownMs'] == 0
        assert level['aoe'] == int(ability['nativeFields']['Area' + suffix]) == 300
        assert level['damageBasisPoints'] == [2000, 3500, 5000, 6500][index]
        assert ability['nativeFields']['targs' + suffix].split(',') == rules['targets']


def check_art(combat, data):
    warcry = data['abilities']['A2IS']['warcry']
    caster = warcry['effect']
    buff = warcry['buffEffect']
    cleave = data['abilities']['A01K']['cleave']['effect']
    assert caster['model'] == roar and caster['attachment'] == 'overhead' and caster['soundKey'] == 'model:ABTR'
    assert caster['soundEvent'] == 'ABTR' and caster['soundAtMs'] == 0
    assert data['sounds'][caster['soundKey']] == [audio] and data['modelSounds']['ABTR']['models'].count(roar) == 1
    assert buff['model'] == voodoo and buff['attachment'] == 'overhead' and buff['attachments'] == ['overhead', 'chest', 'head']
    assert cleave['model'] == slash and cleave['attachment'] == 'chest'
    assert 'soundEvent' not in cleave and 'soundEvent' not in buff
    models = {}
    for path, entries in [(roar, [(caster, 'Birth', 1000, 1867)]), (slash, [(cleave, 'Birth', 2333, 2833)]),
                          (voodoo, [(buff['sequences'][key.lower()], key, start, end)
                                    for key, start, end in [('Birth', 2600, 3100), ('Stand', 4333, 8133), ('Death', 8467, 9100)]])]:
        body = combat.read(path)
        assert struct.unpack_from('<4sI', body, 396) == (b'SEQS', len(entries) * 132)
        for index, (sequence, name, begin, end) in enumerate(entries):
            assert sequence['sequence'] == name and sequence['sequenceIndex'] == index
            assert (sequence['beginMs'], sequence['endMs'], sequence['durationMs']) == (begin, end, end - begin)
            assert sequence['nonLooping'] is (name != 'Stand')
            assert struct.unpack_from('<II4xI', body, 484 + index * 132) == (begin, end, int(name != 'Stand'))
        assert sound_events(body) == ({'ABTR'} if path == roar else set())
        if path == roar:
            assert struct.unpack_from('<4sIiI', body, 9420) == (b'KEVT', 1, -1, 1000)
        dependencies = [normalize(name) for name in model_dependencies(body)]
        assert set([path, *dependencies]) <= combat.resources
        assert all(combat.read(name).startswith(b'BLP1') for name in dependencies)
        models[path] = dependencies
    return models


def selected(data):
    return {ident: data['abilities'][ident] for ident in fields}


def negative_cases(combat, data, attach):
    rejected = []
    rows = combat.tables['AbilityData']

    def reject(name, context):
        with context:
            before = deepcopy(selected(data))
            resources = combat.resources.copy()
            try:
                attach(combat, data)
            except ValueError as error:
                rejected.append({'case': name, 'error': str(error)})
            else:
                raise AssertionError('Invalid input accepted: ' + name)
            assert selected(data) == before and resources == combat.resources

    function = combat.function
    for key, old, new in [
        ('WF1', 'ExecuteFunc("SU1")', 'ExecuteFunc("SU2")'), ('SU1', 'SPELL_EFFECT', 'SPELL_CAST'),
        ('SM3', '1093814611', '1093814610'), ('SL3', '1093748278', '1093748279'),
        ('SL3', 'GetUnitX(P7I)', 'GetUnitX(I01)'), ('SL3', '925', '900'), ('SL3', 'overhead', 'origin'),
        ('SK3', 'if BJ1', 'if CI1'), ('SK3', '1,8,1110458966', '1,9,1110458966'),
        ('SK3', 'E1I,false', 'E1I,true'), ('CK1', '1093678162', '1093678163'),
        ('CK1', 'UNIT_TYPE_STRUCTURE', 'UNIT_TYPE_HERO'), ('CK1', 'or CI1', 'and CI1'),
        ('IC1', 'UNIT_TYPE_DEAD', 'UNIT_TYPE_ALIVE'), ('CI1', '1848651828', '1848652103'),
        ('BJ1', '1848652343', '1848652344'), ('AX1', 'EVENT_UNIT_DEATH', 'EVENT_UNIT_ATTACKED'),
        ('AX1', 'M5I,false', 'M5I,true'), ('IA1', 'true', 'false'), ('AW1', 't,1,true', 't,2,true'),
        ('AZ1', '(59)', '(60)'),
    ]:
        body = function(key)
        damaged = body.replace(old, new)
        assert damaged != body
        reject(key + ' ' + old, patch.object(combat, 'function', lambda name: damaged if key == name else function(name)))

    for key, field, value in [
        ('A2IS', 'levels', '5'), ('A2IS', 'Cool4', '15'), ('A1F6', 'DataA1', 'A1FE,A1F4,A2MH'),
        ('A1F7', 'levels', '2'), ('A1FE', 'DataA1', '1'), ('A1F4', 'targs1', 'friend'),
        ('A1F4', 'DataA1', '0.11'), ('A1F4', 'BuffID1', 'B0HO'), ('A2MG', 'DataA1', '11'),
        ('A01K', 'code', 'AOac'), ('A01K', 'Area3', '299'), ('A01K', 'DataA4', '0.6'),
        ('A01K', 'targs2', 'ground,enemy'), ('A01K', 'targs1', 'air,enemy,neutral'),
    ]:
        reject(key + ' ' + field, patch.dict(rows[key], {field: value}))

    for key, field, value in [
        ('A01K', 'Specialart', 'wrong.mdl'), ('A01K', 'Specialattach', 'origin'),
        ('B0BV', 'Targetattach1', 'head'), ('B0BV', 'Targetattachcount', '2'),
        ('B0BV', 'Buffart', 'unknown.blp'), ('B0BV', 'Targetart', 'wrong.mdl'),
    ]:
        reject(key + ' ' + field, patch.dict(combat.ability_func[key], {field: value}))

    read = combat.read
    for name, model, offset, replacement in [
        ('caster header', roar, 0, b'mdlx'), ('wrong event', roar, 9328, b'SNDXAHER'),
        ('sound time', roar, 9432, struct.pack('<I', 1001)), ('cleave loop', slash, 496, bytes(4)),
        ('buff start', voodoo, 484, struct.pack('<I', 3200)), ('buff loop', voodoo, 628, struct.pack('<I', 1)),
        ('buff death', voodoo, 668, b'Other'), ('buff bounds', voodoo, 400, struct.pack('<I', 10000)),
    ]:
        raw = read(model)
        damaged = raw[:offset] + replacement + raw[offset + len(replacement):]
        assert damaged != raw
        reject(name, patch.object(combat, 'read', lambda path: damaged if normalize(path) == model else read(path)))
    reject('missing sound', patch.dict(data['modelSounds']['ABTR'], {'available': False}))
    reject('wrong sound', patch.dict(data['sounds'], {'model:ABTR': []}))
    reject('unprepared dependency', patch.object(combat, 'resources', combat.resources - {r'textures\deathscream.blp'}))
    read_bytes = Path.read_bytes
    reject('engine mismatch', patch.object(Path, 'read_bytes', lambda path: b'wrong' if path.name == 'Game.dll' else read_bytes(path)))
    return rejected


def main():
    combat, data, checksum = load_sources()
    sources = check_origin(combat)
    native = check_engine()
    from sven_combat import attach_sven_combat
    resources = combat.resources.copy()
    before = deepcopy(selected(data))
    others = digest(encoded({key: value for key, value in data['abilities'].items() if key not in before}))
    registered = 'warcry' in before['A2IS']
    assert registered == ('cleave' in before['A01K'])
    for ident, ability in selected(data).items():
        for level in ability['levels']:
            for key in fields[ident]:
                level.pop(key, None)
    attach_sven_combat(combat, data)
    result = deepcopy(selected(data))
    if registered:
        assert result == before
    for ident, ability in result.items():
        for key in ('name', 'hotkey', 'effects', 'order', 'kind', 'icon', 'researchIcon', 'button', 'researchButton', 'description', 'nativeFields'):
            assert ability[key] == before[ident][key]
        for index, level in enumerate(ability['levels']):
            assert all(level[key] == value for key, value in before[ident]['levels'][index].items())
    scripts = check_warcry(combat, data)
    check_cleave(combat, data)
    dependencies = check_art(combat, data)
    attach_sven_combat(combat, data)
    assert result == selected(data) and combat.resources == resources
    for ident, ability in selected(data).items():
        for level in ability['levels']:
            level.update(dict.fromkeys(fields[ident], -1))
    rejected = negative_cases(combat, data, attach_sven_combat)
    attach_sven_combat(combat, data)
    assert result == selected(data) and combat.resources == resources
    assert others == digest(encoded({key: value for key, value in data['abilities'].items() if key not in before}))
    save('data.json', result)
    report = {'status': 'pass', 'registered': registered, 'mapSha256': combat.store.archives[0].sha256,
              'combatSha256': checksum, 'configSha256': digest(encoded(result)), 'sources': sources,
              'functions': combat.functions, 'scripts': scripts, 'engine': native, 'resourcesAdded': 0,
              'dependencies': dependencies, 'rejected': rejected, 'nativeRuntimeObserved': False}
    save('result.json', report)
    print(json.dumps({'status': report['status'], 'registered': registered, 'rejected': len(rejected),
                      'configSha256': report['configSha256'], 'report': str((out / 'result.json').relative_to(root))}))


if __name__ == '__main__':
    main()
