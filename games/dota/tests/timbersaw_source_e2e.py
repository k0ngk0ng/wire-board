import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/timbersaw'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Supplied English 6.83d E032 raw objects, hero functions, two Chakram commands and original effect resources', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore, normalize
    from combat_data import CombatData
    from extract import model_dependencies
    from timbersaw_data import build_timbersaw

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
    kit = build_timbersaw(combat)
    hero, spells = kit['resolvedHero'], kit['abilities']
    assert hero['id'] == 'E032' and hero['name'] == 'Goblin Shredder' and hero['properNames'].count('Rizzrak') == 5 and 'Oroku Saki' in hero['properNames']
    assert hero['tavern'] == 'n01P' and hero['button'] == [3, 1] and hero['abilities'] == ['A2FK', 'A2E3', 'A2E4', 'A2E5']
    assert hero['model'] == r'units\creeps\irongolem\irongolem.mdx' and hero['portrait'].endswith(r'\irongolem_portrait.mdx')
    assert hero['moveSpeed'] == 290 and hero['range'] == 128 and hero['attackPointMs'] == 360 and hero['attackProjectileSpeed'] == 0
    assert kit['appearance']['sequences']['walk']['durationMs'] == 1100
    assert all(kit['explicitSounds']['timbersaw' + k]['source']['label'].startswith('GoblinZeppelin') for k in ['Select', 'Move', 'Attack', 'Ready'])
    assert foreign not in kit['resources'] and kit['registrationOrder'] == ['PK1', 'PL1', 'PM1', 'PN1', 'PS1']
    original = [spells[key] for key in hero['abilities']]
    assert [a['researchHotkey'] for a in original] == ['D', 'T', 'E', 'C'] and spells['A2E4']['hotkey'] == ''
    assert [a['target'] for a in original] == ['none', 'point', 'passive', 'point']
    assert [(a['command'], a['abilityId'], a['rankSlot'], a['cooldownSlot'], a.get('fixedRank')) for a in hero['auxiliaryAbilities']] == [(5, 'A2FX', 3, 5, 1), (6, 'A2YO', 3, 6, None), (7, 'A2E6', 3, 7, 1)]
    assert hero['auxiliaryAbilities'][0]['immediateOrder']
    units = kit['summonedUnits']
    assert set(units) == {'u01P', 'u01Q', 'h0DS', 'e00E'}
    report['cases'].append('E032 point 57 five trigger groups, original hero, two launch and two independent recall commands')
    spin, chain, armor, disk = original
    assert [a['mana'] for a in spin['levels']] == [70, 80, 90, 100] and all(a['cooldownMs'] == 8000 for a in spin['levels'])
    assert [a['damageHundredths'] for a in spin['levels']] == [10000, 15000, 20000, 25000]
    assert spin['treeHalfWidth'] == 300 and spin['radius'] == 325 and spin['attributeUs'] == 7000000
    assert spin['reductionBasisPoints'] == 1500 and spin['subtract'] == 1
    assert len(spin['primary']) >= 112 and spin['primary']['H001'] == 'STR' and spin['primary']['Usyl'] == 'AGI' and spin['primary']['N02B'] == 'AGI'
    assert spin['effect']['model'] == r'war3mapimported\whirlingdeath_01.mdx' and spin['effect']['attachment'] == 'origin'
    assert spin['impact']['model'].endswith(r'\stampedemissiledeath.mdx') and spin['impact']['attachment'] == 'chest'
    assert spin['normalProfile']['p6iMode'] == 1 and spin['treeProfile']['p6iMode'] == 3
    report['cases'].append('O76, O66 and O56 living tree predicate, SEI classification and temporary native attribute deltas')
    assert [a['mana'] for a in chain['levels']] == [60, 70, 80, 90] and all(a['cooldownMs'] == 4000 for a in chain['levels'])
    assert [a['castRange'] for a in chain['levels']] == [800, 1000, 1200, 1400]
    assert [a['maximum'] for a in chain['levels']] == [16, 20, 24, 28]
    assert [a['damageHundredths'] for a in chain['levels']] == [10000, 14000, 18000, 22000]
    assert chain['head'] == 'u01P' and chain['link'] == 'u01Q' and chain['strokeUs'] == 500000 and chain['step'] == 50
    assert chain['treeHalfWidth'] == chain['cutHalfWidth'] == 90 and chain['radius'] == 250 and chain['excludedHook'] == 'A1RB'
    assert len(chain['interruptBuffs']) == 30 and chain['interruptIntegers'] == [4293, 4303]
    assert units['u01P']['model'] == r'war3mapimported\timberchainhead.mdx' and units['u01Q']['model'] == r'war3mapimported\timberchainelement_v1_02.mdx'
    assert chain['impact']['attachment'] == 'origin' and chain['damageProfile']['p6iMode'] == 3
    report['cases'].append('OF6, OE6, OD6, OB6 and OA6 original chain segments, square latch and interrupt gates')
    assert armor['counterKey'] == 728 and armor['durationUs'] == 16000000 and len(armor['books']) == 20
    assert [a['cap'] for a in armor['levels']] == [4, 8, 12, 16]
    assert armor['effect']['model'] == r'war3mapimported\reactivearmor.mdx' and armor['effect']['attachment'] == 'chest'
    for index, book in enumerate(armor['books'], 1):
        assert book['armorHundredths'] == index * 100 and book['regenHundredths'] == index * 100 and book['effectCount'] == min(index, 9)
    assert armor['books'][0]['book'] == 'A2DG' and armor['books'][15]['book'] == 'A2DK'
    report['cases'].append('OX6, OW6, OV6, OH6 and OZ6 original 20 JNI AIde and Arel containers')
    extra = spells['A2YO']
    assert disk['scepter']['book'] == 'A2YQ' and disk['scepter']['item'] == 'I0R0'
    assert 'I0IO' in disk['scepter']['itemIds'] and disk['scepter']['ability'] == extra['id']
    assert [a['hotkey'] for a in [disk, spells['A2FX'], extra, spells['A2E6']]] == ['C', 'C', 'F', 'F']
    assert disk['button'] == spells['A2FX']['button'] == [3, 2] and extra['button'] == spells['A2E6']['button'] == [2, 1]
    assert spells['A2FX']['description'] == spells['A2E6']['description'] == 'Return Chakram'
    for ability, key, blocked, recall in [(disk, 4348, 4349, 'A2FX'), (extra, 4349, 4348, 'A2E6')]:
        assert ability['periodUs'] == 20000 and ability['outStep'] == 18 and ability['backStep'] == 16 and ability['arrival'] == 40
        assert ability['returnId'] == recall and ability['unit'] == 'h0DS' and units['h0DS']['model'] == r'war3mapimported\chakram_02.mdx'
        assert ability['markerKey'] == key and ability['blockedKey'] == blocked and ability['markerUs'] == 490000
        assert ability['disarm'] == 'Abun' and ability['disarmKey'] == 790 and ability['lockKey'] == 704
        assert ability['nativeCode'] == int.from_bytes(ability['id'].encode('ascii'), 'big')
        assert ability['travelRadius'] == ability['stayRadius'] == 225 and ability['withdrawDistance'] == 2000
        assert ability['cutHalfWidth'] == 175 and ability['pulseSteps'] == 25 and ability['damageProfile']['p6iMode'] == 3
        assert [a['mana'] for a in ability['levels']] == [100, 150, 200] and all(a['cooldownMs'] == 8000 and a['castRange'] == 1200 for a in ability['levels'])
        assert [a['travelHundredths'] for a in ability['levels']] == [10000, 14000, 18000]
        assert [a['pulseHundredths'] for a in ability['levels']] == [2500, 3750, 5000]
        assert [a['drainHundredths'] for a in ability['levels']] == [1000, 1200, 1500]
    slow = disk['slow']
    assert slow['proxy'] == 'e00E' and slow['ability'] == 'A2DV' and slow['buff']['id'] == 'B0G0'
    assert slow['min'] == 1 and slow['max'] == 20 and slow['step'] == 5 and slow['durationMs'] == 500
    assert slow['values'] == [i * 500 for i in range(1, 21)]
    report['cases'].append('OM6 and AI6 dual Chakrams, 490 ms exclusion, JASS integer drain, slow bank and counted disarm')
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
