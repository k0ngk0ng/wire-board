import hashlib
import json
import os
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
base = root / '.local/dota'
out = base / 'validation/pugna'
out.mkdir(parents=True, exist_ok=True)
for key, folder in [('TMPDIR', 'runtime-tmp'), ('XDG_CONFIG_HOME', 'runtime-config'), ('XDG_CACHE_HOME', 'runtime-cache')]:
    target = out / folder
    target.mkdir(parents=True, exist_ok=True)
    os.environ[key] = str(target)

from archive import Archive, AssetStore
from combat_data import CombatData


class ValidationArchive(Archive):
    def read_range(self, offset, length):
        prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
        cache = base / 'cache/mpq'
        binary = cache / (prefix + '.bin')
        record = cache / (prefix + '.json')
        if binary.is_file() and record.is_file():
            payload = binary.read_bytes()
            metadata = json.loads(record.read_bytes())
            if len(payload) == length and hashlib.sha256(payload).hexdigest() == metadata['sha256'] and metadata.get('evidence_id'):
                self.evidence[prefix] = metadata['evidence_id']
                return payload
        return super().read_range(offset, length)


def source():
    reader = out / 'reader'
    (reader / '.local/dota/cache/mpq').mkdir(parents=True, exist_ok=True)
    supplied = base / 'provided/DotA v6.83d.w3x'
    original = supplied if supplied.is_file() else base / 'research/DotA v6.83d.w3x'
    archives = [original, *(base / 'source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
    store = AssetStore.__new__(AssetStore)
    store.archives = [ValidationArchive(path, reader) for path in archives]
    store.sources = {}
    store.root = root
    assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    return CombatData(store)


def verify(report):
    from pugna_data import build_pugna
    from hero_data import build_hero
    combat = source()
    kit = build_pugna(combat)
    report.update({'map': str(combat.store.archives[0].path.relative_to(root)), 'mapSha256': combat.store.archives[0].sha256})
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert kit['heroSpec'] == {'id': 'H00H', 'key': 'pugna', 'tavern': 'n01D', 'button': [3, 1], 'abilities': ['A0MT', 'A2TD', 'A09D', 'A0CC']}
    hero = build_hero(combat, kit['heroSpec'])
    assert hero['name'] == 'Oblivion' and hero['properName'] == 'Pugna'
    assert hero['attributesLevel1'] == {'STR': 17, 'AGI': 16, 'INT': 26} and hero['attributeGainHundredths'] == {'STR': 120, 'AGI': 100, 'INT': 400}
    assert hero['moveSpeed'] == 320 and hero['range'] == 600 and hero['castPointMs'] == 200 and hero['portrait'] != hero['model']
    abilities = kit['abilities']
    selected = [abilities[ident] for ident in hero['abilities']]
    assert [ability['hotkey'] for ability in selected] == ['B', 'C', 'W', 'D']
    assert [ability['target'] for ability in selected] == ['point', 'unit', 'none', 'unit']
    blast, banish, ward, drain = selected
    assert [rank['mana'] for rank in blast['levels']] == [85, 105, 125, 145]
    assert [rank['damageHundredths'] for rank in blast['levels']] == [10000, 17500, 25000, 32500]
    assert all(rank['aoe'] == 400 and rank['castRange'] == 400 and rank['cooldownMs'] == 5500 and rank['castTimeMs'] == 500 and rank['shards'] == 8 and rank['buildingBasisPoints'] == 5000 for rank in blast['levels'])
    assert blast['effect']['model'] == r'units\nightelf\wisp\wispexplode.mdx'
    report['cases'].append('H00H-balance-tavern-visible-command-order-and-native-AHbz')
    assert set(banish['exceptions']) == {'n0FJ', 'n0FI', 'n0F6', 'n0FH'}
    assert banish['ownerCheck'] == 'target-owner' and banish['primaryAbility'] == 'A2ZK' and banish['alternateAbility'] == 'A0CE'
    assert banish['buff']['id'] == 'B01N' and banish['damageBasisPoints'] == 14000
    assert banish['alliedRefundMillionths'] == 107000 and banish['hostileCorrectionMillionths'] == 71000
    assert [rank['durationMs'] for rank in banish['levels']] == [2000, 2500, 3000, 3500]
    assert [rank['cooldownMs'] for rank in banish['levels']] == [12000, 10000, 8000, 6000]
    assert all(rank['mana'] == 60 and rank['castRange'] == 700 and rank['moveSlowBasisPoints'] == 2500 and rank['alternateSlowBasisPoints'] == 5000 for rank in banish['levels'])
    report['cases'].append('AW5-restrictions-AV5-owner-branches-ethereal-AH5-coefficients')
    assert [rank['unit'] for rank in ward['levels']] == ['o00M', 'o00L', 'o00O', 'o00N']
    assert [rank['heroFlareBasisPoints'] for rank in ward['levels']] == [10000, 12500, 15000, 17500]
    assert [rank['manaRegenHundredths'] for rank in ward['levels']] == [-150, -300, -450, -600]
    assert all(rank['unitFlareBasisPoints'] == 30000 and rank['durationMs'] == 30000 and rank['radius'] == 1600 and rank['mana'] == 80 and rank['cooldownMs'] == 35000 for rank in ward['levels'])
    assert ward['fixedHitPoints'] == {'hero': 100, 'unit': 25}
    for rank in ward['levels']:
        definition = kit['summonedUnits'][rank['unit']]
        assert definition['hp'] == 4 and definition['targetTypes'] == ['ward'] and definition['armor'] == 10000
        assert definition['nativeSequences']['birth']['durationMs'] == 1034
        assert definition['nativeSequences']['death']['durationMs'] == 2000
        assert definition['selectionScale'] == '0.75'
        assert definition['moveSpeed'] == 0 and definition['attackMax'] == 0 and definition['bountyMin'] == rank['rank'] * 20
        assert {'A08T', 'A0CF'} <= set(definition['nativeAbilityIds'])
    assert ward['lightning']['type'] == 'MFPB' and ward['missile']['speed'] == 1000
    report['cases'].append('AC5-four-ward-forms-AG5-A08T-A0CF-AF5-fixed-life')
    assert drain['scepter']['ability'] == 'A02Z' and drain['scepter']['itemIds'] and drain['scepter']['replacementFields']['DataC1'] == 'A0CC,A02Z'
    assert drain['lightning']['type'] == 'DRAL' and drain['casterBuff']['id'] == 'Bdcl' and drain['targetBuff']['id'] == 'Bdtl'
    for upgraded, definition in [(False, drain), (True, drain['scepter'])]:
        assert [level['mana'] for level in definition['levels']] == [125, 175, 225]
        assert [level['damageHundredths'] for level in definition['levels']] == ([4500, 6000, 7500] if upgraded else [3000, 4000, 5000])
        for rank in definition['levels']:
            assert rank['periodMs'] == 250 and rank['durationMs'] == 10000
            assert rank['castRange'] == (1000 if upgraded else 950) and rank['breakRange'] == (1150 if upgraded else 1100)
            assert rank['cooldownMs'] == (0 if upgraded else 22000)
    report['cases'].append('AJ5-AY5-AX5-hero-only-mana-overflow-AHdr-base-Scepter')
    required = {'AW5', 'AV5', 'AH5', 'AZ5', 'AC5', 'AG5', 'AF5', 'AE5', 'AD5', 'AJ5', 'AY5', 'AX5', 'P6I', 'P25', 'QGI', 'QFI', 'QEI', 'RKI', 'ED1', 'EF1', 'EH1', 'main'}
    assert required <= set(combat.functions)
    assert all(combat.store.contains(path) for path in kit['resources'])
    assert kit['resourceClosure']['models'] and set(kit['explicitSounds']) >= {'pugnaBanish', 'pugnaBanishLoop', 'pugnaManaFlare', 'pugnaLifeDrain', 'pugnaBlast'}
    assert not kit['nativeRuntimeObserved'] and kit['pendingNativeChecks']
    (out / 'data.json').write_text(json.dumps({**kit, 'hero': hero}, indent=2) + '\n')
    (out / 'source-functions.j').write_text('\n\n'.join(combat.function(name) for name in sorted(combat.functions)) + '\n')
    report.update(passed=True, functions=combat.functions, members=combat.members, resources=kit['resources'], archiveEvidence={a.path.name:a.evidence for a in combat.store.archives})


if __name__ == '__main__':
    result = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
    try:
        verify(result)
    finally:
        (out / 'source.json').write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps({'passed': result['passed'], 'cases': result['cases'], 'resources': len(result.get('resources', []))}))
