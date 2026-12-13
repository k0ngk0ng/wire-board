from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/sven-bolt/source'
out.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData


def digest(content):
    return hashlib.sha256(content).hexdigest()


def save(name, item):
    (out / name).write_text(json.dumps(item, ensure_ascii=False, indent=2) + '\n')


class SourceArchive(Archive):
    def read_range(self, offset, length):
        key = f'{self.sha256}-{offset}-{length}'
        cache = base / 'cache/mpq'
        blob, info = cache / (key + '.bin'), cache / (key + '.json')
        if blob.is_file() and info.is_file():
            raw, record = blob.read_bytes(), json.loads(info.read_bytes())
            if len(raw) == length and record.get('evidence_id') and record['sha256'] == digest(raw):
                self.evidence[key] = record['evidence_id']
                return raw
        return super().read_range(offset, length)


def load(work):
    if len(sys.argv) > 2:
        raise ValueError('Expected at most one local combat.json path')
    file = (Path(sys.argv[1]) if len(sys.argv) > 1 else base / 'assets/combat.json').resolve()
    if not file.is_relative_to(base.resolve()):
        raise ValueError('Combat data outside .local/dota')
    raw = file.read_bytes()
    data = json.loads(raw)
    store = AssetStore.__new__(AssetStore)
    store.root = root
    store.sources = {}
    files = [base / 'provided/DotA v6.83d.w3x', *(base / 'source' / name for name in ('War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'))]
    store.archives = [SourceArchive(path, work) for path in files]
    assert store.archives[0].sha256 == data['source']['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert store.archives[1].sha256 == 'e57bc7ae2c39458bbdbb404b36f02c365151597bfb2de4a935d292767a8b7526'
    combat = CombatData(store)
    assert digest(combat.read(r'scripts\war3map.j')) == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    return combat, data, digest(raw)


cast = r'abilities\weapons\bolt\boltimpact.mdx'
hammer = r'abilities\spells\human\stormbolt\stormboltmissile.mdx'


def models(combat, data):
    sources = {}
    for key, expected, events in [
        (cast, 'd02a9d3051893ad284958217f6e5c1c849d9a182960d64e3640c59468af230fd', {'AOLB': 33}),
        (hammer, '06bf531f7907bed58613b09ad04ff2e84400fcac2322c37f8e8994f2caadfb84', {'AHSL': 0, 'AHTB': 2000}),
    ]:
        raw = combat.read(key)
        assert digest(raw) == data['source']['members'][key]['sha256'] == expected
        assert key in data['resources'] and combat.members[key]['archive'] == 'war3.mpq'
        for event, frame in events.items():
            record = data['modelSounds'][event]
            assert record['available'] and key in record['models'] and record['key'] == 'model:' + event
            assert data['sounds'][record['key']][0] in data['resources']
            offset = raw.index(('SNDX' + event).encode()) - 4
            assert struct.unpack_from('<4sIiI', raw, offset + struct.unpack_from('<I', raw, offset)[0]) == (b'KEVT', 1, -1, frame)
        sources[key] = {'sha256': expected, 'sounds': events}
    return sources


def check(ability):
    p = ability['stormBolt']
    assert p['excludedMarker'] == 'A04R'
    assert p['allowedAncientTypes'] == 'n004 n01G n01C n018 e00K e00I e00L e01J'.split()
    assert p['targetTypes'] == 'air ground debris enemy neutral organic'.split()
    assert p['stunTargets'] == 'air debris enemies friend ground neutral organic'.split()
    assert p['blockBuffs'] == ['B0BI', 'BNss', 'B0EV']
    assert p['dodgeAbilities'] == 'A063 A03O A0B8 A1WE Aibk A2FV A0ME'.split()
    assert (p['dodgeKey'], p['dodgeMs'], p['periodMs'], p['impactSteps']) == (4422, 200, 35, 2)
    assert p['damageProfile'] == {'origin': 'script', 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}
    assert (p['impactCount'], p['impactAttachment']) == (2, 'origin')
    assert p['castEffect'] == {'model': cast, 'attachment': 'weapon', 'sequence': 'Stand', 'durationMs': 800}
    assert ability['stunBuff'] == 'BPSE' and ability['order'] == 'acidbomb'
    assert ability['flight'] == {'dummy': 'h07Q', 'height': 65, 'scale': 2}
    assert ability['projectile'] == hammer and ability['projectileSpeed'] == 1000
    assert ability['effects'].count(hammer) == 1
    assert len(ability['levels']) == 4
    for level, damage in zip(ability['levels'], [100, 175, 250, 325]):
        assert (level['aoe'], level['damage'], level['stunMs'], level['damageType']) == (280, damage, 2000, 'magic')
        assert (level['mana'], level['cooldownMs'], level['castRange']) == (140, 13000, 600)
        assert ability['nativeFields']['Area' + str(level['rank'])] == '255'


def negative(combat, attach, original):
    rejected = []
    raw = combat.function

    def reject(label, change):
        candidate = deepcopy(original)
        with change:
            try:
                attach(combat, candidate)
            except ValueError:
                assert candidate == original, label
                rejected.append(label)
                return
            raise AssertionError('Accepted invalid input ' + label)

    for name, old, new in [
        ('WF1', '"SQ1"', '"SS1"'), ('SQ1', 'SPELL_CAST', 'SPELL_ENDCAST'), ('TI3', 'weapon', 'origin'),
        ('TI3', 'call T03()', 'call SQ1()'), ('T03', '1747990353', '1747990354'),
        ('T03', '0.035,true', '0.034,true'), ('T03', 'NNI(GetSpellTargetUnit())==false', 'false'),
        ('NNI', '1110459734', '1110459735'), ('SU3', '1000*0.035', '1001*0.035'),
        ('SU3', '<=IH1', '<IH1'), ('SU3', 'set ZXO=false', 'set ZXO=true'),
        ('SU3', '4422', '4421'), ('SU3', 'call NXI(PCI)', ''), ('main', 'Condition(function B11)', 'Condition(function B12)'),
        ('B11', '1093678643', '1093678644'), ('B11', '4422,0.2', '4422,0.21'),
        ('SCI', '((S7I)),(1)', '((S7I)),(2)'), ('SBI', ',(2))', ',(1))'),
        ('SQ3', '280,Condition', '255,Condition'), ('SQ3', 'call GroupAddUnit(g,P8I)', ''),
        ('SQ3', 'P8I,"origin"', 'P8I,"chest"'), ('CA1', '1093678162', '1093678163'),
        ('CA1', 'UNIT_TYPE_STRUCTURE', 'UNIT_TYPE_HERO'), ('CI1', '1697657162', '1697657163'),
        ('IC1', 'UNIT_TYPE_DEAD', 'UNIT_TYPE_ALIVE'), ('SP3', 'E2I*75+25', 'E2I*76+25'),
        ('SP3', 'GetEnumUnit(),2)', 'GetEnumUnit(),1)'), ('DD1', '1093687350', '1093687351'),
        ('DD1', 'thunderbolt', 'attack'), ('DB1', 'return 12', 'return 11'),
        ('P6I', 'DAMAGE_TYPE_FIRE', 'DAMAGE_TYPE_MAGIC'), ('P6I', 'PAI,true,true', 'PAI,false,true'),
    ]:
        body = raw(name)
        changed = body.replace(old, new, 1)
        assert body != changed, (name, old)
        reject(name + ' ' + old, patch.object(combat, 'function', lambda key: changed if key == name else raw(key)))
    for table, key, field, value in [
        ('AbilityData', 'A190', 'targs2', 'ground'), ('AbilityData', 'A190', 'Area4', '280'),
        ('AbilityData', 'A0X6', 'targs12', 'ground,air'), ('AbilityData', 'A0X6', 'DataA12', '12'),
        ('AbilityData', 'A0X6', 'HeroDur12', '1.9'), ('AbilityData', 'A0X6', 'BuffID4', 'BSTN'),
        ('UnitUI', 'h07Q', 'file', 'none'), ('UnitUI', 'h07Q', 'modelScale', '3'),
        ('UnitData', 'h07Q', 'moveHeight', '0'),
    ]:
        reject(key + ' ' + field, patch.dict(combat.tables[table][key], {field: value}))
    return rejected


def main():
    with TemporaryDirectory(dir=out) as work:
        for key in ('HOME', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME'):
            os.environ[key] = work
        combat, data, sha = load(work)
        graphics = models(combat, data)
        initial = {'abilities': {'A190': combat.ability('A190')}, 'statuses': combat.stun_status()}
        assert initial['statuses']['BPSE'] == data['statuses']['BPSE']
        from sven_bolt import attach_sven_bolt
        current = deepcopy(initial)
        attach_sven_bolt(combat, current)
        candidate = current['abilities']['A190']
        check(candidate)
        registered = 'stormBolt' in data['abilities']['A190']
        if registered:
            assert candidate == data['abilities']['A190']
        previous = {'abilities': {'A190': deepcopy(data['abilities']['A190'])}, 'statuses': initial['statuses']}
        for rank in previous['abilities']['A190']['levels']:
            rank.update({'damage': -1, 'stunMs': -1, 'aoe': -1, 'damageType': 'wrong'})
        previous['abilities']['A190']['projectileSpeed'] = -1
        attach_sven_bolt(combat, previous)
        assert previous == current
        attach_sven_bolt(combat, previous)
        assert previous == current
        assert not combat.resources.difference(data['resources'])
        assert all(name in combat.functions for name in candidate['scriptFunctions'])
        functions = deepcopy(combat.functions)
        rejected = negative(combat, attach_sven_bolt, deepcopy(initial))
        report = {'passed': True, 'registered': registered, 'combatSha256': sha, 'nativeRuntimeObserved': False,
                  'mapSha256': combat.store.archives[0].sha256, 'functions': functions, 'models': graphics,
                  'evidence': {key: value for store in combat.store.archives for key, value in store.evidence.items()},
                  'rejected': rejected, 'addedResources': 0, 'profile': candidate['stormBolt'], 'levels': candidate['levels']}
        save('data.json', candidate)
        save('result.json', report)
        print(json.dumps({'passed': True, 'registered': registered, 'rejected': len(rejected), 'report': str((out / 'result.json').relative_to(root))}))


if __name__ == '__main__':
    main()
