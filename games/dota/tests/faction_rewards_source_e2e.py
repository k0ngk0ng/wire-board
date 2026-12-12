from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/faction-rewards/source'
for name in ['HOME', 'TMPDIR', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME']:
    folder = out / 'tmp' / name
    folder.mkdir(parents=True, exist_ok=True)
    os.environ[name] = str(folder)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore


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


def digest(contents):
    return hashlib.sha256(contents).hexdigest()


def save(name, data):
    (out / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')


def encoded(value):
    return json.dumps(value, separators=(',', ':'), sort_keys=True).encode()


def load_sources():
    from combat_data import CombatData
    original = base / 'provided/DotA v6.83d.w3x'
    archives = [original, *(base / 'source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
    store = AssetStore.__new__(AssetStore)
    store.root = root
    store.sources = {}
    store.archives = [SourceArchive(path, out / 'tmp/archive') for path in archives]
    assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert digest(store.read(r'scripts\war3map.j')) == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    combat = CombatData(store)
    assert combat.members[r'Units\UnitBalance.slk']['archive'] == original.name
    candidate = Path(sys.argv[1]).resolve() if len(sys.argv) == 2 else (base / 'assets/combat.json').resolve()
    assert candidate.is_relative_to(base.resolve())
    raw = candidate.read_bytes()
    data = json.loads(raw)
    assert data['source']['mapSha256'] == store.archives[0].sha256
    return combat, data, digest(raw)


def structures(combat, data, config):
    scene = {u['id']: u for u in combat.scene['units'] if u['team'] in (0, 6)}
    assert Counter(u['team'] for u in scene.values()) == {0: 34, 6: 34}
    assert config['structureTypes'] == {handle: u['type'] for handle, u in scene.items()}
    roster = {u['id']: u for u in data['structures'] + data['fountains']}
    assert len(roster) == 68 and set(roster) == set(scene)
    tiers = [
        ['I70', 'I80', 'I90', 'BU0', 'C00', 'CI0'],
        ['IA0', 'IB0', 'IC0', 'C10', 'CO0', 'C20'],
        ['ID0', 'IE0', 'IF0', 'C30', 'C40', 'C50'],
        ['IG0', 'IH0', 'C60', 'C70'],
    ]
    barracks = {
        'melee': ['IZ0', 'IV0', 'IW0', 'C80', 'C90', 'CA0'],
        'ranged': ['IX0', 'IY0', 'IJ0', 'CB0', 'CC0', 'CD0'],
    }
    for tier, handles in enumerate(tiers, 1):
        for handle in handles:
            u = roster[handle]
            assert u['role'] == 'tower' and u['tier'] == tier
            assert config['bountyByType'][u['type']] == {'base': 148, 'count': 2, 'sides': 51}
    for kind, handles in barracks.items():
        for handle in handles:
            u = roster[handle]
            assert u['role'] == kind + 'Barracks'
            assert config['bountyByType'][u['type']] == {'base': 99, 'count': 1, 'sides': 51}
    for handle, row in roster.items():
        assert row['type'] == scene[handle]['type']
        assert row['team'] == {0: 'sentinel', 6: 'scourge'}[scene[handle]['team']]
        if row.get('role', 'fountain') in ['ancient', 'fountain']:
            assert config['bountyByType'][row['type']] == {'base': 0, 'count': 0, 'sides': 0}
    return {'tiers': tiers, 'barracks': barracks, 'countByRole': dict(Counter(u.get('role', 'fountain') for u in roster.values()))}


def rewards(combat, data, config):
    balance = combat.tables['UnitBalance']
    profiles = config['bountyByType']
    groups = {
        'structures': set(config['structureTypes'].values()),
        'heroes': {row['id'] for row in data['heroes'].values()},
        'creeps': {row['id'] for units in data['creeps'].values() for row in units.values()},
        'super': {row['id'] for units in data['rules']['creepGrowth']['superUnits'].values() for row in units.values()},
        'neutrals': set(data['neutralCamps']['units']),
        'roshan': {data['roshan']['unit']['id']},
        'summons': {k for k in data['summonedUnits'] if k != 'globalEntry'},
        'bear': {row['id'] for row in data['abilities']['A0A5']['bears']},
    }
    for group, identifiers in groups.items():
        assert identifiers and identifiers.issubset(profiles), (group, identifiers - set(profiles))
    assert len(groups['heroes']) == 112 and len(groups['creeps']) == len(groups['super']) == 6
    assert len(groups['neutrals']) == 36 and len(groups['bear']) == 4 and len(groups['summons']) >= 213
    assert 'globalEntry' not in profiles
    assert profiles['n00L'] == {'base': 145, 'count': 5, 'sides': 51}
    for ident in groups['heroes']:
        assert profiles[ident] == {'base': 0, 'count': 0, 'sides': 0}
    for ident in groups['creeps'] | groups['super']:
        expected = (37, 11) if ident in ('esen', 'ugho') else (42, 11) if ident in ('edry', 'unec') else (65, 15) if ident in ('ebal', 'umtw', 'e026', 'u00R') else (17, 9)
        assert profiles[ident] == {'base': expected[0], 'count': 1, 'sides': expected[1]}
    for ident, profile in profiles.items():
        row = balance[ident]
        assert profile == {'base': int(row.get('bountyplus', 0)), 'count': int(row.get('bountydice', 0)), 'sides': int(row.get('bountysides', 0))}
        assert all(type(value) is int and value >= 0 for value in profile.values())
    return {name: len(ids) for name, ids in groups.items()}


def payout(config):
    team = config['teamGold']
    assert team['tower'] == [0, 160, 200, 240, 280] and team['towerDeny'] == [0, 80, 100, 120, 140]
    assert team['barracks'] == {'melee': 175, 'ranged': 100}
    assert team['slots'] == [1, 2, 3, 4, 5]
    assert team['includesDead'] and not team['requiresActivePlayer'] and team['easySame'] and team['reliable']
    assert not team['barracksDenyReduced'] and team['oppositeOfVictim']
    assert config['armyPlayers'] == [0, 6] and config['observerArmyPlayers'] == [13, 14]
    assert config['bountyEnabledPlayers'] == list(range(12))
    assert config['departedPlayer'] == {'intervalMs': 2000, 'thresholdExclusive': 20, 'activeUsersOnly': True, 'integerDivision': True, 'switchGuard': True}
    assert config['nativeRuntimeObserved'] is False


def negative_cases(combat, data, build):
    rejected = []

    def check(name, record, field, replacement):
        previous = record[field]
        if replacement is None:
            del record[field]
        else:
            record[field] = replacement
        try:
            build(combat, data)
        except ValueError:
            rejected.append(name)
        else:
            raise AssertionError('Unverified input accepted: ' + name)
        finally:
            record[field] = previous

    indexed = {row['id']: row for row in data['structures']}
    check('fourth tier', indexed['IH0'], 'tier', 3)
    check('barracks role', indexed['C80'], 'role', 'rangedBarracks')
    check('army owner', indexed['I70'], 'team', 'scourge')
    check('missing fountain', data, 'fountains', data['fountains'][1:])
    check('missing summon', combat.tables['UnitBalance'], 'o004', None)
    check('missing neutral', combat.tables['UnitBalance'], 'n00S', None)
    check('invalid die', combat.tables['UnitBalance']['e00R'], 'bountysides', '0')
    check('EM upgrade changes', combat.tables['UpgradeData']['R004'], 'effect1', 'other')
    for name, original, replacement in [
        ('inactive check', 'if ROI>0 then\nset EL0[GetPlayerId(MDI)]', 'if ROI>0 and T3I(MDI) then\nset EL0[GetPlayerId(MDI)]'),
        ('wrong seat', 'call R1I(BO[5],R4I)', 'call R1I(BO[0],R4I)'),
        ('omitted tower', 'if GetDyingUnit()==IG0 or GetDyingUnit()==IH0 then', 'if GetDyingUnit()==IG0 then'),
        ('swapped barracks', 'TriggerAddAction(VG,function T0O)', 'TriggerAddAction(VG,function T4O)'),
        ('bounty disabled', 'SetPlayerState(CO[0],PLAYER_STATE_GIVES_BOUNTY,1)', 'SetPlayerState(CO[0],PLAYER_STATE_GIVES_BOUNTY,0)'),
    ]:
        assert original in combat.jass
        check(name, vars(combat), 'jass', combat.jass.replace(original, replacement))
    return rejected


def main():
    result = {'passed': False, 'nativeRuntimeObserved': False}
    try:
        from faction_rewards import build_faction_rewards
        combat, data, source_digest = load_sources()
        before = digest(encoded(data))
        config = build_faction_rewards(combat, data)
        assert config['schema'] == 1
        assert config == build_faction_rewards(combat, data)
        assert digest(encoded(data)) == before
        payout(config)
        result['structures'] = structures(combat, data, config)
        result['classes'] = rewards(combat, data, config)
        result['rejected'] = negative_cases(combat, data, build_faction_rewards)
        assert config == build_faction_rewards(combat, data)
        assert digest(encoded(data)) == before
        result.update({'mapSha256': data['source']['mapSha256'], 'inputSha256': source_digest, 'types': len(config['bountyByType']),
                       'configSha256': digest(encoded(config)), 'configBytes': len(encoded(config)),
                       'functions': {k: combat.functions[k] for k in config['sourceFunctions']},
                       'members': combat.members, 'evidence': combat.store.archives[0].evidence})
        save('data.json', config)
        result['passed'] = True
    except Exception as error:
        result['error'] = type(error).__name__ + ': ' + str(error)
        raise
    finally:
        save('result.json', result)
    print(json.dumps({key: result[key] for key in ['passed', 'types', 'classes', 'configBytes', 'configSha256']}))


if __name__ == '__main__':
    main()
