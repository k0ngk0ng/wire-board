import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/arc-warden'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Supplied English 6.83d N0MK raw objects, hero functions, Tempest Double inventory and original effect resources', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore, normalize
    from combat_data import CombatData
    from extract import model_dependencies
    from arc_warden_data import build_arc_warden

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
    foreign = combat.resource(r'Units\Human\HeroPaladin\HeroPaladin.mdx')
    kit = build_arc_warden(combat)
    hero, spells = kit['resolvedHero'], kit['abilities']
    assert hero['id'] == 'N0MK' and hero['name'] == 'Arc Warden' and hero['properName'] == 'Zet'
    assert hero['tavern'] == 'n0LI' and hero['button'] == [0, 1] and hero['abilities'] == ['A2M1', 'A2LM', 'A2LL', 'A2M0']
    assert hero['model'] == hero['portrait'] == r'units\creeps\gnollwarden\gnollwarden.mdx'
    assert hero['primary'] == 'AGI' and hero['moveSpeed'] == 295 and hero['range'] == 625 and hero['attackPointMs'] == hero['castPointMs'] == 300
    assert hero['projectile'] == r'war3mapimported\gnollmissile.mdx' and hero['attackProjectileSpeed'] == 800
    assert kit['appearance']['sequences']['spell']['durationMs'] == 1833
    assert all(kit['explicitSounds']['arcWarden' + k]['source']['label'].startswith('Acolyte') for k in ['Select', 'Move', 'Attack', 'Ready'])
    assert foreign not in kit['resources'] and kit['registrationOrder'] == ['QI1', 'Q11', 'QO1', 'Q21', 'Q31']
    assert kit['unavailableSkill'] == 'A2B4' and 'A2B4' not in spells
    original = [spells[key] for key in hero['abilities']]
    assert [a['researchHotkey'] for a in original] == ['C', 'F', 'R', 'D']
    assert [a['target'] for a in original] == ['unit', 'point', 'point', 'none']
    units = kit['summonedUnits']
    assert set(units) == {'N0MM', 'h0EG', 'e00E'}
    report['cases'].append('N0MK point 110 original hero, JASS QI1 through Q31, actual skill bar and unused Blackjack trigger')
    flux, field, spark, double = original
    assert [a['castRange'] for a in flux['levels']] == [600, 700, 800, 900]
    assert all(a['mana'] == 75 and a['cooldownMs'] == 20000 for a in flux['levels'])
    assert [a['tickHundredths'] for a in flux['levels']] == [750, 1500, 2250, 3000]
    assert flux['periodUs'] == 50000 and flux['explicitFirst'] and flux['radius'] == 250 and flux['oldLimit'] == 120 and flux['pulseEvery'] == 10
    assert flux['effect']['model'] == r'war3mapimported\flux3.mdx' and flux['effect']['attachment'] == 'origin'
    assert [a['book'] for a in flux['debuffs']] == ['A2LW', 'A2LY']
    assert [a['ability'] for a in flux['debuffs']] == ['A2LU', 'A2LT'] and [a['buff']['id'] for a in flux['debuffs']] == ['B0G2', 'B0G3']
    assert all(a['moveBasisPoints'] == 5000 for a in flux['debuffs'])
    report['cases'].append('CT6, CS6 and CN6 two caster containers, live rank, isolation radius and explicit trigger')
    assert all(a['mana'] == 110 and a['castRange'] == 900 and a['cooldownMs'] == 50000 for a in field['levels'])
    assert [a['durationUs'] for a in field['levels']] == [3500000, 4000000, 4500000, 5000000]
    assert [a['speedBasisPoints'] for a in field['levels']] == [5000, 6000, 7000, 8000]
    assert [a['book'] for a in field['levels']] == ['A2M9', 'A2MA', 'A2LN', 'A2M8']
    assert field['heroRadius'] == 300 and field['buildingRadius'] == 419 and field['periodUs'] == 100000
    assert field['evasion'] == 'ACes' and field['evasionBasisPoints'] == 10000 and len(field['excludedTypes']) == 13
    assert len(field['removals']) == 8 and field['effect']['model'] == r'war3mapimported\magneticfield04.mdx'
    report['cases'].append('CL6, CK6, CJ6, CY6 and BJ1 separate hero and building scans, speed books and native ACes')
    assert all(a['mana'] == 50 and a['castRange'] == 2000 and a['cooldownMs'] == 4000 for a in spark['levels'])
    assert [a['damageHundredths'] for a in spark['levels']] == [15000, 20000, 25000, 30000]
    assert spark['unit'] == 'h0EG' and units['h0EG']['model'] == r'war3mapimported\sparkwraith2.mdx'
    assert spark['sequences'] == ['birth', 'stand', 'walk', 'death'] and units['h0EG']['defaultFlyHeightFixed'] == 100 * 256
    assert spark['armUs'] == 3000000 and spark['waitUs'] == 50000000 and spark['pollUs'] == spark['flightUs'] == 50000
    assert spark['radius'] == 400 and spark['step'] == 20 and spark['arrival'] == 30 and spark['opacity'] == 150
    report['cases'].append('CW6, CV6, CZ6, AU1, AQ1, CH6 and CG6 original wraith animations, chase and damage')
    clone = units[double['unit']]
    assert double['unit'] == 'N0MM' and clone['nativeAbilityIds'] == ['A2LZ', 'A2NG'] and clone['vertexColor'] == [75, 75, 75]
    assert clone['model'] == hero['model'] and clone['baseAttackTimeMs'] == hero['baseAttackTimeMs']
    assert [a['cooldownMs'] for a in double['levels']] == [65000, 60000, 55000]
    assert [a['remainingBasisPoints'] for a in double['levels']] == [7000, 8500, 10000]
    assert double['periodUs'] == 100000 and double['ticks'] == 200 and double['removeUs'] == 3000000 and double['expiryUsesXTwice']
    assert double['addToSelection'] is True
    assert double['dummy'] == 'e00E' and double['dummyMs'] == 10 and double['dummyBuff'] == 'BNsg'
    assert double['slots'] == 6 and double['placeholders'] == ['I02M', 'I0PC']
    assert double['excludedItems'] == ['I0AW', 'I0AJ', 'I05G', 'I05H', 'I0NG']
    assert double['nonDroppingItems'] == ['I0A1', 'I0LJ', 'I04D']
    assert double['copiedSkills'] == ['Aamk', 'A2LL', 'A2LM', 'A2M1', 'A2B4', 'A2M0'] and double['removed'] == 'A2M0'
    assert double['effect']['model'].endswith(r'\feralspirittarget.mdx') and double['effect']['attachment'] == 'chest'
    report['cases'].append('D06, CU6, CQ6 and CR6 exact clone level, item aliases, charge preservation, costs and timed removal')
    remaining = set(kit['resources'])
    members = {}
    while remaining:
        name = remaining.pop()
        content = combat.read(name)
        members[name] = combat.members[name]
        for dependency in model_dependencies(content):
            path = normalize(dependency)
            assert combat.store.contains(path), path
            if path not in members:
                remaining.add(path)
    assert members and set(kit['resources']) <= combat.resources and kit['pendingNativeChecks']
    assert kit['nativeRuntimeObserved'] is False
    report.update(passed=True, resources=members, functions=combat.functions, pendingNativeChecks=kit['pendingNativeChecks'])
    report['cases'].append('recursive-original-model-and-sound-resource-closure')
    (out / 'data.json').write_text(json.dumps(kit, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources'])}))
