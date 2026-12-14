import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/feedback-64/items'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Supplied English 6.83d attack passives, listeners and original effect closure', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore, normalize
    from combat_data import CombatData
    from extract import model_dependencies
    from economy_data import EconomyData
    from attack_items import build_attack_items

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
            self.archives = [LocalArchive(path, root / '.local/dota/tmp/feedback-64/items/archive-workspace') for path in paths if path.is_file()]
            self.sources = {}

    combat = CombatData(LocalStore())
    source = combat.store.archives[0]
    assert source.sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    script = combat.read(r'scripts\war3map.j')
    assert hashlib.sha256(script).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    report['map'] = {'path': str(source.path.relative_to(root)), 'sha256': source.sha256, 'reaRangeEvidence': source.evidence}
    economy = EconomyData(combat)
    economy.registration()
    catalog = economy.catalog
    resources = set(combat.resources)
    actions = build_attack_items(combat, catalog)
    item = catalog['I099']
    assert not item['usable'] and item['aliases'] == ['VG0'] and 'I099' not in actions
    assert item['effects'] == {'damage': 65, 'hpRegenHundredths': 600, 'manaRegenBasisPoints': 15000}
    assert item['passives'] == [{'type': 'cleave', 'abilityId': 'ACce', 'damageBasisPoints': 3500, 'radius': 250}]
    assert item['nativeAbilities']['ACce']['code'] == 'ANca' and item['nativeAbilities']['ACce']['targs1'] == 'ground,enemy,neutral'
    assert combat.ability_func['ACce']['Specialart'] == combat.ability_func['A01K']['Specialart']
    cleave = item['attack']['effect']
    assert cleave['model'] == r'abilities\spells\other\cleave\cleavedamagetarget.mdx' and cleave['attachment'] == 'chest'
    assert cleave['nativeSequences']['birth'] == {'beginMs': 2333, 'endMs': 2833, 'durationMs': 500}
    assert hashlib.sha256(combat.read(cleave['model'])).hexdigest() == '9608f2a4f7b580c0c8a0cc6d7646ffab98bec69ba60daa6359692c4118f738d4'
    report['cases'].append('VG0 I099 ACce 35 percent 250 ground enemy neutral and chest Birth')
    chain = catalog['I08P']['attack']['chain']
    assert chain['abilityId'] == 'A0FK' and chain['orb'] == 'A0FJ'
    assert chain['chanceBasisPoints'] == 2500 and chain['damageHundredths'] == 12000 and chain['cooldownMs'] == 2700
    assert chain['targets'] == 4 and chain['radius'] == 900 and chain['impact'] == actions['I0BE']['chain']['impact']
    report['cases'].append('Maelstrom A0FJ A0FK four distinct lightning targets')
    for ident in ['I08K', 'I0OX']:
        bash = catalog[ident]['attack']
        assert bash['abilityId'] == 'A175' and bash['buff'] == 'BPSE'
        assert [bash[k] for k in ['rollMax', 'melee', 'ranged', 'cooldownMs', 'durationMs']] == [100, 25, 10, 2000, 1400]
        assert bash['excluded'] == ['A0JJ', 'A081', 'A0G5', 'A09E']
    javelin = catalog['I055']['attack']
    assert javelin['chanceBasisPoints'] == 2000 and javelin['damageHundredths'] == 4000 and javelin['excludedType'] == 'n00L'
    report['cases'].append('A02 ZZO A174 A175 and Javelin Z3O P6I mode 2')
    for ident, buff, move, speed, duration in [('I0M9', 'B0DM', 1200, 0, 4000), ('I0ME', 'B0DM', 400, 0, 4000),
                                               ('I0AE', 'Bfro', 4500, 3500, 5000), ('I0AF', 'Bfro', 4500, 3500, 3000)]:
        orb = catalog[ident]['attack']
        assert [orb[k] for k in ['buff', 'moveBasisPoints', 'attackBasisPoints', 'durationMs']] == [buff, move, speed, duration]
        assert orb['damageHundredths'] == (300 if buff == 'B0DM' else 0)
    orb = catalog['I097']['attack']
    assert [orb[k] for k in ['buff', 'armorHundredths', 'durationMs']] == ['BIcb', -700, 15000]
    assert orb['effect']['attachment'] == 'weapon' and orb['impact']['attachment'] == 'chest' and len(orb['effects']) == 3
    assert orb['missile'].endswith('orbcorruptionmissile.mdx')
    report['cases'].append('ERO melee/ranged Aven poison and frost, AIcb armor missile weapon and impact')
    for ident, buff, rate, duration, chance in [('I095', 'B08N', 3200, 5010, 1600), ('I08H', 'B02I', 2000, 4010, 1500)]:
        maim = catalog[ident]['attack']['maim']
        assert [maim[k] for k in ['buff', 'movement', 'attack', 'durationMs', 'chanceBasisPoints']] == [buff, rate, rate, duration, chance]
        assert maim['lockMs'] == 200 and maim['windowMs'] == 2500
    heart = catalog['I0A9']['attack']
    assert [heart[k] for k in ['meleeMs', 'rangedMs', 'percentBasisPoints', 'disabled', 'periodMs']] == [4000, 6000, 200, 'I0KL', 330]
    report['cases'].append('A02 ZAO and ZHO listeners, HJO HWO Heart periods')
    for ident, entries in [('I063', {'B023': ('AIau', 'hpRegen', 300)}),
                           ('I0BG', {'B075': ('A0KA', 'lifestealBasisPoints', 1600), 'B07O': ('A0Q0', 'damageBasisPoints', 1500),
                                     'BHab': ('A0KC', 'manaRegen', 80), 'BHad': ('A0KN', 'armorHundredths', 500)}),
                           ('I0BJ', {'B07Q': ('A0Q4', 'attackBasisPoints', 2000), 'B0GP': ('A0Q1', 'armorHundredths', 500),
                                     'B03E': ('A0Q2', 'armorHundredths', -500)})]:
        item = catalog[ident]
        attack = item['attack']
        assert not item['usable'] and ident not in actions and not item['unresolvedAbilities']
        assert set(attack['auras']) == set(entries)
        for buff, (code, field, value) in entries.items():
            aura = attack['auras'][buff]
            assert aura['ability'] == code and aura['buff'] == buff and aura[field] == value
            assert aura['radius'] == (750 if ident == 'I063' else 900)
            assert aura['structures'] == (buff in ['B0GP', 'B03E']) and aura['enemy'] == (buff == 'B03E')
    assert catalog['I0BG']['attack']['lifesteal']['model'].endswith('vampiricauratarget.mdx')
    assert catalog['I0BJ']['attack']['ownerArt'][0]['model'].endswith('swiftnessaura.mdx')
    report['cases'].append('Headdress, Offering and Cuirass native auras, receiver filters and owner art')
    patch = {key: {'attack': value['attack'], 'unresolvedAbilities': value['unresolvedAbilities']} for key, value in catalog.items() if 'attack' in value}
    pending = {path for value in patch.values() for path in value['attack'].get('effects', [])}
    assert pending and pending <= combat.resources
    members = {}
    while pending:
        path = pending.pop()
        body = combat.read(path)
        members[path] = combat.members[path]
        if path.endswith('.mdx'):
            for dep in model_dependencies(body):
                key = normalize(dep)
                assert combat.store.contains(key)
                if key not in members:
                    pending.add(key)
    (out / 'data.json').write_text(json.dumps(patch, indent=2) + '\n')
    report.update(passed=True, resources=members, functions=combat.functions, items=sorted(patch))
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources'])}))
