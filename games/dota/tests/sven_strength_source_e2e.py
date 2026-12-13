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
out = base / 'validation/sven-strength/source'
for key in ('HOME', 'TMPDIR', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME'):
    directory = out / 'tmp' / key
    directory.mkdir(parents=True, exist_ok=True)
    os.environ[key] = str(directory)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore, normalize
from combat_data import CombatData, sound_events
from extract import model_dependencies, slk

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


model = r'war3mapimported\battlecrycaster.mdx'
audio = r'abilities\spells\nightelf\battleroar\battleroar.wav'
buff_path = r'Units\AbilityBuffData.slk'
derived = ('durationMs', 'damageBonusBasisPoints', 'scepterAuraRadius', 'scepterAllyDamageBonusBasisPoints')


def check_origin(combat):
    inputs = {
        r'scripts\war3map.j': '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347',
        r'Units\AbilityData.slk': '78177bba2a5d9ec8cce9a626287ba14d79daf99af0a5af312de1fa6c093cf1ef',
        buff_path: 'a0205e5d05a9a2774390f1e554a8a16de0e641af9cc5446f96eeeca298fc2c32',
        'war3map.w3a': '7795e7e64ea51a1bac05fceeff61a1584dedc089ab309194f7795b99ddf75a1e',
        model: 'cc11eb4d4e615c2db85f244fa7f377c66845c6ed7e6b7cfd690b939c7955a019',
        audio: '5be51827871ae4f549390cffade654f98b61302e70c31aeafa0fe4ca1ac8d42f',
    }
    for path, checksum in inputs.items():
        assert digest(combat.read(path)) == checksum, path
        assert combat.members[path]['archive'] == ('war3.mpq' if path == audio else 'DotA v6.83d.w3x')
    return {path: combat.members[path] for path in inputs}


def check_scripts(combat, data, config):
    assert config['schema'] == 1 and config['nativeRuntimeObserved'] is False
    assert config['ability'] == 'A1WH' and config['casterType'] == 'H001'
    assert config['transformType'] == 'H0CQ' and config['transformBuffId'] == 'B0DP'
    assert (config['transformMs'], config['delayMs'], config['durationMs']) == (300, 310, 25000)
    assert config['cleanup'] == ['A2Z7', 'A2Z9', 'A2Z8', 'A0WO', 'A31E', 'B009', 'B0DP', 'B0HN', 'B0HO']
    assert config['dispelAbilities'] == ['AIpg', 'A02V', 'ACpu', 'A18D', 'A1OU', 'AIcy', 'A1SA', 'A2T2']
    assert config['scepterItemId'] == 'I0R7'
    assert config['scepter'] == {'alias': 'L50', 'groundId': 'I0R6', 'slots': 6, 'upgradeBook': 'A2Z3',
                                'upgradeAbility': 'A2Z1', 'checkAtMs': 310}
    assert config['tooltipAlliedHeroes'] is True and 'allied heroes' in data['abilities']['A1WH']['description']
    assert data['itemCatalog']['I0R7']['aliases'] == ['L50']
    assert set('WF1 T01 SR3 ST3 SS3 IC1 IA1 E31 SN3 ES1 ED1 EF1 CHO'.split()) <= set(combat.functions)
    scripts = {name: combat.function(name) for name in ('T01', 'SR3', 'ST3', 'SS3', 'IC1', 'IA1', 'E31', 'SN3', 'ES1')}
    assert 'if GetSpellAbilityId()==1093752648 and GetUnitTypeId(GetTriggerUnit())==1211117617 then' in scripts['SR3']
    assert 'TriggerRegisterTimerEvent(t,25,false)\ncall TriggerRegisterTimerEvent(t,0.31,false)' in scripts['ST3']
    assert 'if(GetTriggerEventId()!=EVENT_PLAYER_UNIT_SPELL_EFFECT and NPI>1)then\nif IC1(SFI)==false then' in scripts['SS3']
    assert 'ES1(SWI,FR0[L50])!=null' in scripts['SN3'] and 'exitwhen MLI>5' in scripts['ES1']
    return scripts


def check_levels(combat, data, config):
    ability = data['abilities']['A1WH']
    assert ability['transform']['type'] == 'H0CQ' and ability['transform']['model'] == r'units\demon\felgaurd\felgaurd.mdx'
    assert len(config['levels']) == len(ability['levels']) == 3
    rows = combat.tables['AbilityData']
    buffs = slk(combat.read(buff_path))
    assert rows['A1WH']['levels'] == '3' and rows['A1WH']['DataA4'] == 'Eevi'
    assert buffs['B0DP']['code'] == 'BEme'
    targets = ['air', 'friend', 'ground', 'invulnerable', 'vulnerable']
    for index, level in enumerate(config['levels']):
        rank = index + 1
        public = ability['levels'][index]
        assert level['rank'] == public['rank'] == rank
        assert public['mana'] == [100, 150, 200][index] and public['cooldownMs'] == 80000
        bonus = [10000, 15000, 20000][index]
        assert tuple(public[key] for key in derived) == (25000, bonus, 900, bonus // 2)
        cases = {
            'normal': ('A0WO', rank, ['A0WM', 'A0WE', 'A0WN'][index], 'B009', 'Bcsd'),
            'scepter': (['A31V', 'A31U', 'A31W'][index], 1, ['A31R', 'A31S', 'A31T'][index], 'B0HO', 'BOae'),
            'ally': (['A2Z7', 'A2Z9', 'A2Z8'][index], 1, ['A2Z4', 'A2Z5', 'A2Z6'][index], 'B0HE', 'Bcsd'),
        }
        for kind, (book, number, ident, buff, code) in cases.items():
            aura = level[kind]
            assert aura['book'] == book and aura['bookLevel'] == number
            assert rows[book]['code'] == 'Aspb' and rows[book]['DataA' + str(number)] == aura['id'] == ident
            assert aura['buff'] == rows[ident]['BuffID1'] == buff and buffs[buff]['code'] == aura['buffCode'] == code
            assert aura['code'] == rows[ident]['code'] == 'AOac'
            assert aura['targets'] == (targets if kind == 'ally' else ['self'])
            assert aura['radius'] == (900 if kind == 'ally' else 0)
            assert aura['damageBonusBasisPoints'] == (bonus // 2 if kind == 'ally' else bonus)
            assert aura['dataB'] == aura['dataC'] == 1 and aura['melee'] is aura['ranged'] is True and aura['flatBonus'] is False
            assert normalize(combat.ability_func[buff]['Buffart']) == ability['icon']
            assert combat.ability_func[buff]['Targetart'] == ''
            if 'godStrength' in ability:
                assert data['unitBuffs']['rows'][buff][0] == ability['icon']


def check_effect(combat, data, config):
    effect = config['effect']
    assert effect['model'] == model and effect['attachment'] == 'overhead'
    assert effect['sequence'] == 'Birth' and effect['sequenceIndex'] == 0 and effect['nonLooping'] is True
    assert (effect['beginMs'], effect['endMs'], effect['durationMs']) == (1000, 1867, 867)
    assert effect['soundEvent'] == 'ABTR' and effect['soundKey'] == 'model:ABTR' and effect['soundAtMs'] == 0
    raw = combat.read(model)
    assert struct.unpack_from('<4sI5s', raw, 396) == (b'SEQS', 132, b'Birth')
    assert struct.unpack_from('<II4xI', raw, 484) == (1000, 1867, 1)
    assert struct.unpack_from('<4sII8s', raw, 9316) == (b'EVTS', 112, 96, b'SNDXABTR')
    assert struct.unpack_from('<4sIiI', raw, 9420) == (b'KEVT', 1, -1, 1000)
    assert sound_events(raw) == {'ABTR'}
    textures = [normalize(name) for name in model_dependencies(raw)]
    assert textures == [r'textures\genericglow2b.blp', r'textures\firering1a.blp', r'textures\crossedswordseffect.blp']
    assert {model, audio, *textures} <= set(data['resources'])
    assert all(combat.read(name).startswith(b'BLP1') for name in textures)
    record = data['modelSounds']['ABTR']
    assert record['available'] and record['models'].count(model) == 1
    assert data['sounds'][record['key']] == [audio]
    assert record['lookup']['SoundLabel'] == record['definition']['SoundName'] == 'BattleRoar'
    assert 'WANT3D' in record['definition']['Flags']
    assert [int(record['definition'][key]) for key in ('MinDistance', 'MaxDistance', 'DistanceCutoff')] == [600, 10000, 3000]
    return {'textures': textures, 'sound': record}


def negative_cases(combat, data, build):
    rejected = []
    ability = data['abilities']['A1WH']
    rows = combat.tables['AbilityData']

    def reject(name, context):
        with context:
            original = deepcopy(ability)
            resources = combat.resources.copy()
            try:
                build(combat, data)
            except ValueError as error:
                rejected.append({'case': name, 'error': str(error)})
            else:
                raise AssertionError('Invalid input accepted: ' + name)
            assert ability == original and resources == combat.resources

    function = combat.function
    for key, old, new in [
        ('WF1', 'ExecuteFunc("T01")', 'ExecuteFunc("T02")'),
        ('T01', 'SPELL_EFFECT', 'SPELL_CAST'), ('SR3', '1211117617', '1211122513'),
        ('ST3', '0.31,false', '0.3,false'), ('ST3', '25,false', '25,true'),
        ('ST3', '(5),(SUI)', '(6),(SUI)'), ('SS3', 'NPI=NPI+1', 'NPI=NPI+2'),
        ('SS3', 'NPI>1)then', 'NPI>0)then'), ('SS3', 'IC1(SFI)==false', 'IC1(SFI)==true'),
        ('SS3', '1110460494', '1110460495'), ('SS3', 'overhead', 'origin'),
        ('SS3', '1093874006,false', '1093874006,true'), ('IA1', 'true', 'false'),
        ('SN3', 'FR0[L50]', 'FT0[L50]'), ('ES1', 'MLI>5', 'MLI>4'),
        ('EF1', '1211122513', '1211122512'), ('CHO', '1227903543', '1227903544'),
    ]:
        body = function(key)
        damaged = body.replace(old, new)
        assert damaged != body
        reject(key + ' ' + old, patch.object(combat, 'function', lambda name: damaged if key == name else function(name)))

    for key, field, value in [
        ('A1WH', 'levels', '4'), ('A1WH', 'UnitID2', 'E02U'), ('A1WH', 'HeroDur3', '24'),
        ('A1WH', 'Dur1', '0.31'), ('A2Z1', 'DataC1', 'A1WH,A1WS'),
        ('A0WO', 'DataA2', 'A0WM'), ('A31U', 'levels', '2'), ('A31R', 'code', 'AOae'),
        ('A0WN', 'DataA1', '1.8'), ('A2Z6', 'Area1', '899'), ('A2Z5', 'targs1', 'hero'),
        ('A2Z4', 'DataB1', '0'), ('A0WM', 'DataC1', '0'), ('A31S', 'DataD1', '1'),
        ('A31T', 'BuffID1', 'B009'),
    ]:
        reject(key + ' ' + field, patch.dict(rows[key], {field: value}))

    reject('wrong scepter item', patch.dict(data['itemCatalog']['I0R7'], {'groundId': 'I0R8'}))
    reject('wrong buff icon', patch.dict(combat.ability_func['B0HE'], {'Buffart': 'missing.blp'}))
    read = combat.read
    raw = read(model)
    for name, offset, replacement in [
        ('header', 0, b'mdlx'), ('loop', 496, bytes(4)), ('event', 9328, b'SNDXAHER'),
        ('clock', 9428, bytes(4)), ('sound timing', 9432, struct.pack('<I', 1001)),
    ]:
        damaged = raw[:offset] + replacement + raw[offset + len(replacement):]
        assert damaged != raw
        reject(name, patch.object(combat, 'read', lambda path: damaged if normalize(path) == model else read(path)))
    reject('missing audio', patch.dict(data['modelSounds']['ABTR'], {'available': False}))
    reject('wrong sound', patch.dict(data['sounds'], {'model:ABTR': []}))
    reject('unprepared asset', patch.object(combat, 'resources', combat.resources - {audio}))
    return rejected


def main():
    combat, data, checksum = load_sources()
    sources = check_origin(combat)
    from sven_strength import build_sven_strength
    ability = data['abilities']['A1WH']
    before = deepcopy(ability)
    resources = combat.resources.copy()
    for level in ability['levels']:
        for key in derived:
            level.pop(key, None)
    config = build_sven_strength(combat, data)
    assert ability == before
    if 'godStrength' in ability:
        assert config == ability['godStrength']
    scripts = check_scripts(combat, data, config)
    check_levels(combat, data, config)
    effect = check_effect(combat, data, config)
    assert build_sven_strength(combat, data) == config and ability == before and resources == combat.resources
    for level in ability['levels']:
        for key in derived:
            level[key] = -1
    rejected = negative_cases(combat, data, build_sven_strength)
    assert build_sven_strength(combat, data) == config and ability == before and resources == combat.resources
    save('data.json', config)
    report = {'status': 'pass', 'registered': 'godStrength' in ability, 'mapSha256': combat.store.archives[0].sha256,
              'combatSha256': checksum, 'configSha256': digest(encoded(config)), 'resourcesAdded': 0, 'sources': sources,
              'scripts': scripts, 'functions': combat.functions, 'levels': ability['levels'], 'effect': effect,
              'rejected': rejected, 'nativeRuntimeObserved': False}
    save('result.json', report)
    print(json.dumps({'status': 'pass', 'registered': report['registered'], 'configSha256': report['configSha256'],
                      'rejected': len(rejected), 'report': str((out / 'result.json').relative_to(root))}))


if __name__ == '__main__':
    main()
