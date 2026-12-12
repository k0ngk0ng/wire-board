import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/clockwerk'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Supplied English 6.83d H00T raw objects, hero functions, Hookshot and Power Cog units and original effect resources', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore, normalize
    from combat_data import CombatData
    from extract import model_dependencies
    from clockwerk_data import build_clockwerk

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
    kit = build_clockwerk(combat)
    hero, spells = kit['resolvedHero'], kit['abilities']
    assert hero['id'] == 'H00T' and hero['properName'] == 'Rattletrap' and hero['tavern'] == 'n01P' and hero['button'] == [0, 0]
    assert hero['abilities'] == ['A0Z4', 'A0Z5', 'A0Z6', 'A0Z8'] and kit['registrationOrder'] == ['TC1', 'TD1', 'TE1', 'TF1']
    assert hero['model'] == hero['portrait'] == r'units\creeps\herotinkerrobot\herotinkerrobot.mdx'
    assert hero['moveSpeed'] == 315 and hero['range'] == 128 and hero['attackPointMs'] == 330 and hero['castPointMs'] == 300
    assert kit['appearance']['sequences']['stand walk portrait']['durationMs'] == 667
    assert all(kit['explicitSounds']['clockwerk' + k]['source']['label'].startswith('GoblinZeppelin') for k in ['Select', 'Move', 'Attack', 'Ready'])
    assert foreign not in kit['resources']
    original = [spells[key] for key in hero['abilities']]
    assert [a['researchHotkey'] for a in original] == ['E', 'C', 'R', 'T']
    assert [a['target'] for a in original] == ['none', 'none', 'point', 'point']
    assert [a['nativeFields']['code'] for a in original] == ['ANcl', 'ANcl', 'AHbz', 'ANcl']
    units = kit['summonedUnits']
    assert set(units) == {'u00S', 'u00W', 'u00U', 'u00V', 'h03Y', 'e00E'}
    report['cases'].append('H00T point 45 and TC1/TD1/TE1/TF1 original hero, slot ordering and unit types')
    battery, cogs, flare, hook = original
    assert [level['cooldownMs'] for level in battery['levels']] == [32000, 28000, 24000, 20000]
    assert all(level['mana'] == 75 and level['stunMs'] == 100 for level in battery['levels'])
    assert [level['damageHundredths'] for level in battery['levels']] == [2000, 4000, 6000, 8000]
    assert battery['periodUs'] == 700000 and battery['explicitFirst'] and battery['lastEvaluation'] == 15 and battery['radius'] == 300
    assert battery['effect']['model'].endswith(r'\flaktarget.mdx') and battery['effect']['attachment'] == 'origin'
    assert battery['bolt']['ability'] == 'A0Z7' and battery['bolt']['proxy'] == 'e00E' and battery['bolt']['buff']['id'] == 'B095'
    assert battery['projectile']['model'].endswith(r'\gyrocopterimpact.mdx') and battery['projectile']['speed'] == 1000
    assert battery['projectile']['homing'] and battery['excludedMarker'] == 'A04R'
    report['cases'].append('D03, CU3 and CQ3 immediate plus 15 timed visible-target native bolts')
    assert [level['mana'] for level in cogs['levels']] == [50, 60, 70, 80] and all(level['cooldownMs'] == 15000 for level in cogs['levels'])
    assert [level['hp'] for level in cogs['levels']] == [2, 2, 2, 3]
    assert [level['durationUs'] for level in cogs['levels']] == [5000000, 6000000, 7000000, 8000000]
    assert [level['shockHundredths'] for level in cogs['levels']] == [8000, 12000, 16000, 20000]
    assert cogs['placementUs'] == 100000 and cogs['periodUs'] == 10000
    assert cogs['halfWidth'] == 125 and cogs['trapHalfWidth'] == 235 and cogs['outerHalfWidth'] == 325
    assert cogs['offsets'] == [[125, 0], [125, 125], [0, 125], [-125, 125], [-125, 0], [-125, -125], [0, -125], [125, -125]]
    assert cogs['unit'] == 'u00S' and cogs['deathUnit'] == 'u00W' and cogs['spentColor'] == [25, 25, 25, 175]
    assert cogs['block'] == {'ability': 'A0ZA', 'minimum': 100, 'reduction': 1000000}
    assert cogs['footprint']['pathing']['rows'] == [[10] * 4] * 4 and cogs['footprint']['pathing']['cellWorld'] == 32
    assert cogs['footprint']['pathing']['texture'].lower() == r'pathtextures\4x4simplesolid.tga'
    assert units['u00S']['model'] == units['u00W']['model'] == r'buildings\other\powergenerator\powergenerator.mdx'
    assert units['u00S']['targetTypes'] == ['structure'] and units['u00S']['nativeSequences']['birth']['durationMs'] == 36567
    assert cogs['spentKey'] == 156 and cogs['shockKey'] == 4260 and cogs['fixedKey'] == 4261
    assert cogs['step'] == 12 and cogs['moves'] == 21 and cogs['pushPeriodUs'] == 40000 and cogs['clearRadius'] == 150 and cogs['finishRadius'] == 100
    assert cogs['effect']['model'].endswith(r'\manaflareboltimpact.mdx') and cogs['effect']['attachment'] == 'chest'
    assert not cogs['deathBurnCalled'] and cogs['visionDelayUs'] == 100000 and cogs['visionMs'] == 200 and cogs['visionRadius'] == 500
    report['cases'].append('CC3, C23, BX3, CI3, BF3, BQ3, BR3, C73 and C33 pathing, shock and cleanup')
    assert all(level['castRange'] == 99999 and level['mana'] == 50 and level['aoe'] == 575 for level in flare['levels'])
    assert [level['cooldownMs'] for level in flare['levels']] == [20000, 18000, 16000, 14000]
    assert [level['damageHundredths'] for level in flare['levels']] == [8000, 12000, 16000, 20000]
    assert flare['unit'] == 'h03Y' and units['h03Y']['defaultFlyHeightFixed'] == 200 * 256
    assert flare['periodUs'] == 25000 and flare['step'] == 30 and flare['arrival'] == 35 and flare['margin'] == 50
    assert flare['radius'] == flare['visionRadius'] == 600 and flare['visionMs'] == 10000 and len(flare['excludedTypes']) == 21
    assert flare['offsets'] == [[0, 0], [200, 200], [200, -200], [-200, 200], [-200, -200]]
    assert flare['effect']['model'].endswith(r'\flyingmachineimpact.mdx')
    report['cases'].append('BC3, B93 and B83 travel, original live-rank impact, RYI exceptions and five effects')
    assert all(level['mana'] == 150 for level in hook['levels'])
    assert [level['castRange'] for level in hook['levels']] == [2000, 2500, 3000]
    assert [level['cooldownMs'] for level in hook['levels']] == [70000, 55000, 40000]
    assert [level['maximum'] for level in hook['levels']] == [40, 50, 60]
    assert [level['stunMs'] for level in hook['levels']] == [1000, 1500, 2000]
    assert [level['damageHundredths'] for level in hook['levels']] == [10000, 20000, 30000]
    assert hook['followThroughMs'] == 400 and hook['strokeUs'] == 500000 and hook['step'] == 50
    assert hook['firstRadius'] == 100 and hook['radius'] == 125 and hook['collideRadius'] == 200 and hook['lastRadius'] == 225
    assert hook['head'] == 'u00U' and hook['link'] == 'u00V' and hook['excludedHook'] == 'A1RB' and hook['clearRadius'] == 100
    assert units['u00U']['model'].endswith(r'\wyvernspearmissile.mdx') and units['u00V']['model'].endswith(r'\wardenmissile.mdx')
    assert hook['bolt']['ability'] == 'A0Z9' and hook['bolt']['proxy'] == 'e00E' and hook['bolt']['buff']['id'] == 'BPSE'
    assert hook['scepter']['book'] == 'A1B9' and hook['scepter']['replacement'] == 'A1CW' and hook['scepter']['ability'] == 'A1CV'
    assert 'I0IU' in hook['scepter']['itemIds'] and 'I0IO' in hook['scepter']['itemIds']
    assert all(level['cooldownMs'] == 12000 for level in spells['A1CV']['levels'])
    report['cases'].append('CS3, CJ3, CZ3, C21, CD1, A0Z9 and A1CV range, collisions, timing and Scepter')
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
