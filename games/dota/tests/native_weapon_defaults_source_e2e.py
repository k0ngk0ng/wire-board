import ast
import copy
import hashlib
import json
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/native-weapon-defaults-reader'
OUT.mkdir(parents=True, exist_ok=True)
NATIVE = ROOT / '.local/dota/validation/native-weapon-defaults'
MAP_SHA = '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
DLL_SHA = '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
JASS_SHA = '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
PROOF_SHA = '48208b918c31adc29cd2d6d7a6c702f1c559703b12a45b4390cd2a2d1511ce91'
SOURCE_SHA = '647fa5b8436974f5697e781246bf030c94261c51e4cf219edc4fdd97ca3325d4'
STUDY_SHA = 'e36e16b954328906819b33ba2559cab2bb67182927240f7f90936a6666a18146'
RANGED = {'missile', 'msplash', 'mbounce', 'mline', 'aline', 'artillery'}
report = {'passed': False, 'scope': 'Real CombatData/AssetStore source extraction and isolated raw-profile fixtures for ordinary weapon missile-speed default only', 'nativeRuntimeObserved': False, 'releaseReady': False, 'networkRequests': 0, 'newREAProducerCalls': 0, 'cases': [], 'kitAudit': [], 'fixtures': [], 'pending': ['Native UC01 flight timing, collision, homing and hit ordering', 'Complete downstream native lifecycle of an explicitly configured zero speed', 'Native empty, placeholder, negative and other profile values; ability scalar defaults are outside this contract']}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def case(name, action):
    try:
        action()
        report['cases'].append({'name': name, 'passed': True})
    except Exception as error:
        report['cases'].append({'name': name, 'passed': False, 'error': type(error).__name__ + ': ' + str(error)})


try:
    from archive import AssetStore
    from combat_data import CombatData, HEROES
    from extract import slk, string_sections
    from hero_data import build_hero

    combat = CombatData(AssetStore(ROOT))
    source = json.loads((NATIVE / 'source-verification.json').read_bytes())
    proof = json.loads((NATIVE / 'verification.json').read_bytes())
    original_profiles = copy.deepcopy(combat.func)
    original_weapons = copy.deepcopy(combat.tables['UnitWeapons'])
    original_abilities = copy.deepcopy(combat.ability_func)
    report['binding'] = {'mapSha256': combat.store.archives[0].sha256, 'gameDllSha256': sha((ROOT / '.local/dota/source/Game.dll').read_bytes()), 'jassSha256': sha(combat.read(r'scripts\war3map.j')), 'testSha256': sha(Path(__file__).read_bytes()), 'scenariosSha256': sha(Path(__file__).with_name('native_weapon_defaults_scenarios.md').read_bytes()), 'readerSha256': sha((ROOT / 'games/dota/build/combat_data.py').read_bytes()), 'heroBuilderSha256': sha((ROOT / 'games/dota/build/hero_data.py').read_bytes())}

    def native_proof():
        assert report['binding']['mapSha256'] == MAP_SHA
        assert report['binding']['gameDllSha256'] == DLL_SHA
        assert report['binding']['jassSha256'] == JASS_SHA
        assert sha((NATIVE / 'verification.json').read_bytes()) == PROOF_SHA
        assert sha((NATIVE / 'source-verification.json').read_bytes()) == SOURCE_SHA
        assert sha((ROOT / 'games/dota/research/native-weapon-defaults.md').read_bytes()) == STUDY_SHA
        assert proof['sourceSha256'] == SOURCE_SHA and proof['gameDllSha256'] == DLL_SHA and proof['mapSha256'] == MAP_SHA
        assert proof['nativeRuntimeObserved'] is False and len(proof['evidence']) == 15
        assert all(value == 'pass' for value in proof['checks'].values())
        for name, record in proof['evidence'].items():
            assert Path(name).name == name
            assert sha((NATIVE / name).read_bytes()) == record['sha256'], name
        report['existingNativeProof'] = {'studySha256': STUDY_SHA, 'sourceSha256': SOURCE_SHA, 'verificationSha256': PROOF_SHA, 'checks': proof['checks'], 'evidence': proof['evidence'], 'getter': '0x6f32d1d0', 'defaultAddress': '0x6fab593c', 'initializer': '0x6f85ca20', 'defaultInteger': 1500, 'ordinaryAttackVirtualSlot': '0x2c8', 'nativeRuntimeObserved': False}

    case('sealed-existing-native-proof-fifteen-evidence-identities-no-new-producer', native_proof)

    def source_metadata():
        sections = []
        for race in ['Human', 'Orc', 'Undead', 'NightElf', 'Neutral', 'Campaign']:
            path = 'Units\\' + race + 'UnitFunc.txt'
            raw = combat.read(path)
            expected = source['files'][path]
            assert sha(raw) == expected['sha256'] and len(raw) == expected['bytes']
            assert combat.members[path]['archive'] == expected['archive']
            parsed = string_sections(raw)
            assert not any(key.lower() in ('default', 'defaults', 'misc') for key in parsed)
            if 'UC01' in parsed:
                assert len(re.findall(r'(?m)^\[UC01\]\r?$', raw.decode('latin1'))) == 1
                assert parsed['UC01'] == expected['queenParsed']
                sections.append(path)
        assert sections == [r'Units\UndeadUnitFunc.txt']
        assert 'Missilespeed' not in combat.func['UC01']
        assert combat.func['UC01']['Missileart'] == r'war3mapImported\KnifeMissile.mdl'
        for path in [r'Units\UnitWeapons.slk', r'Units\UnitUI.slk', r'Units\UnitMetaData.slk']:
            raw = combat.read(path)
            expected = source['files'][path]
            assert sha(raw) == expected['sha256'] and len(raw) == expected['bytes']
            assert combat.members[path]['archive'] == expected['archive']
        metadata = slk(combat.read(r'Units\UnitMetaData.slk'))
        for ident, index in [('ua1z', '0'), ('ua2z', '1')]:
            row = metadata[ident]
            assert row == source['files'][r'Units\UnitMetaData.slk']['missileMetadata'][ident]
            assert (row['field'], row['slk'], row['index'], row['type'], row['canBeEmpty']) == ('Missilespeed', 'Profile', index, 'int', '0')
        for path, expected in source['objectMaps'].items():
            assert combat.store.contains(path) == expected['present']
            if expected['present']:
                raw = combat.read(path)
                assert sha(raw) == expected['sha256'] and len(raw) == expected['bytes']
                assert b'UC01' not in raw
        report['originalMetadata'] = {'profileFiles': {name: {key: row[key] for key in ('sha256', 'bytes', 'archive')} for name, row in source['files'].items()}, 'missileSpeedRows': {ident: metadata[ident] for ident in ('ua1z', 'ua2z')}, 'queenProfile': dict(combat.func['UC01']), 'queenWeapons': dict(combat.tables['UnitWeapons']['UC01']), 'unitObjectMapPresent': combat.store.contains('war3map.w3u'), 'editorMetadataAloneProvesDefault': False}

    case('real-six-profile-overlays-unit-metadata-indices-and-original-object-map-coverage', source_metadata)

    def kit_audit():
        for kit in sorted((ROOT / 'games/dota/shared/hero-kits').glob('*.mjs')):
            if kit.stem == 'registry':
                continue
            path = ROOT / 'games/dota/build' / (kit.stem.replace('-', '_') + '_data.py')
            specifications = []
            if path.exists():
                for node in ast.walk(ast.parse(path.read_text())):
                    if isinstance(node, ast.Dict):
                        fields = {key.value: value for key, value in zip(node.keys, node.values) if isinstance(key, ast.Constant) and isinstance(key.value, str)}
                        if all(key in fields and isinstance(fields[key], ast.Constant) and isinstance(fields[key].value, str) for key in ('id', 'key')):
                            specifications.append({key: fields[key].value for key in ('id', 'key')})
            elif kit.stem in HEROES:
                specifications.append({'id': HEROES[kit.stem], 'key': kit.stem})
            assert len(specifications) == 1, str(kit) + ': unmapped or ambiguous hero specification'
            specification = specifications[0]
            unit = combat.unit(specification['id'])
            profile = combat.func[specification['id']]
            report['kitAudit'].append({**specification, 'kit': str(kit.relative_to(ROOT)), 'kitSha256': sha(kit.read_bytes()), 'builder': str(path.relative_to(ROOT)) if path.exists() else 'games/dota/build/combat_data.py', 'weaponIndex': unit['weaponIndex'], 'weaponType': unit['weaponType'], 'missileSpeedFieldPresent': 'Missilespeed' in profile, 'rawMissileSpeed': profile.get('Missilespeed'), 'attackProjectileSpeed': unit['attackProjectileSpeed'], 'nativeAttackProjectileSpeed': unit['nativeAttackProjectileSpeed'], 'projectile': unit['projectile']})
        omitted = [row for row in report['kitAudit'] if not row['missileSpeedFieldPresent']]
        failures = [row['id'] for row in omitted if row['nativeAttackProjectileSpeed'] != 1500 or row['attackProjectileSpeed'] != (1500 if row['weaponType'] in RANGED else 0)]
        assert not failures, 'Omitted profile speed is not resolved through the common reader: ' + ','.join(failures)

    case('dynamic-every-current-hero-kit-unit-common-reader-audit', kit_audit)

    def queen_unit():
        unit = combat.unit('UC01')
        assert unit['weaponType'] == 'missile' and unit['weaponIndex'] == 1 and unit['range'] == 550
        assert unit['projectile'] == r'war3mapimported\knifemissile.mdx'
        assert unit['attackProjectileSpeed'] == unit['nativeAttackProjectileSpeed'] == 1500, str((unit['attackProjectileSpeed'], unit['nativeAttackProjectileSpeed']))
        assert 'Missilespeed' not in combat.func['UC01']

    case('real-UC01-unit-absent-field-native-default1500-original-knife-missile', queen_unit)

    def queen_hero():
        hero = build_hero(combat, {'key': 'queenOfPain', 'id': 'UC01', 'abilities': ['A0Q7', 'A0ME', 'A04A', 'A306'], 'tavern': 'n01D', 'button': [1, 2]})
        assert hero['properNames'] == ['Akasha'] and hero['key'] == 'queenOfPain'
        assert hero['attackProjectileSpeed'] == hero['nativeAttackProjectileSpeed'] == 1500, str((hero['attackProjectileSpeed'], hero['nativeAttackProjectileSpeed']))

    case('real-common-build-hero-inherits-UC01-default1500', queen_hero)

    def melee_gating():
        unit = combat.unit('Opgh')
        assert 'Missilespeed' not in combat.func['Opgh'] and unit['weaponType'] == 'normal'
        assert unit['attackProjectileSpeed'] == 0 and unit['projectile'] is None
        assert unit['nativeAttackProjectileSpeed'] == 1500, str(unit['nativeAttackProjectileSpeed'])

    case('missing-melee-profile-native-getter-default-keeps-gameplay-projectile-disabled', melee_gating)

    def variant(present, value, weapon):
        profile, weapons = combat.func['UC01'], combat.tables['UnitWeapons']['UC01']
        combat.func['UC01'] = dict(profile)
        combat.tables['UnitWeapons']['UC01'] = {**weapons, 'weapsOn': str(weapon)}
        if present:
            combat.func['UC01']['Missilespeed'] = value
        else:
            combat.func['UC01'].pop('Missilespeed', None)
        try:
            unit = combat.unit('UC01')
            report['fixtures'].append({'baseUnit': 'UC01', 'fieldPresent': present, 'rawValue': value if present else None, 'weapon': weapon, 'readerWeapon': unit['weaponIndex'], 'attackProjectileSpeed': unit['attackProjectileSpeed'], 'nativeAttackProjectileSpeed': unit['nativeAttackProjectileSpeed']})
            return unit
        finally:
            combat.func['UC01'] = profile
            combat.tables['UnitWeapons']['UC01'] = weapons

    def explicit_zero():
        assert combat.func['Ofar']['Missilespeed'] == '0'
        tide = combat.unit('Ofar')
        assert tide['nativeAttackProjectileSpeed'] == tide['attackProjectileSpeed'] == 0
        for value in ['0', 0]:
            for weapon in [1, 2]:
                unit = variant(True, value, weapon)
                assert unit['weaponIndex'] == weapon
                assert unit['attackProjectileSpeed'] == unit['nativeAttackProjectileSpeed'] == 0

    case('original-Ofar-and-real-reader-string-numeric-zero-preserved-for-both-weapons', explicit_zero)

    def declared_speeds():
        for ident, expected in [('Usyl', 3000), ('Hvwd', 1500), ('Nbrn', 1250), ('EC77', 1200), ('EC57', 900), ('E002', 2000), ('Oshd', 900)]:
            assert combat.func[ident]['Missilespeed'] == str(expected)
            unit = combat.unit(ident)
            assert unit['attackProjectileSpeed'] == unit['nativeAttackProjectileSpeed'] == expected, ident

    case('seven-original-declared-ranged-hero-speeds-unchanged', declared_speeds)

    def array_selection():
        for value, weapon, expected in [('900,1200', 1, 900), ('900,1200', 2, 1200), ('900', 2, 900), ('0,1500', 1, 0), ('0,1500', 2, 1500), ('1500,0', 2, 0)]:
            unit = variant(True, value, weapon)
            assert unit['weaponIndex'] == weapon
            assert unit['attackProjectileSpeed'] == unit['nativeAttackProjectileSpeed'] == expected
        for expected in [1499, 1500, 1501]:
            for weapon in [1, 2]:
                unit = variant(True, str(expected), weapon)
                assert unit['attackProjectileSpeed'] == unit['nativeAttackProjectileSpeed'] == expected

    case('real-reader-two-array-elements-last-element-clamp-zero-and-adjacent-integers', array_selection)

    def absent_both_weapons():
        observed = [variant(False, None, weapon) for weapon in [1, 2]]
        assert [unit['weaponIndex'] for unit in observed] == [1, 2]
        assert all(unit['attackProjectileSpeed'] == unit['nativeAttackProjectileSpeed'] == 1500 for unit in observed), str([(unit['attackProjectileSpeed'], unit['nativeAttackProjectileSpeed']) for unit in observed])

    case('real-reader-absent-field-native1500-for-each-original-weapon-index', absent_both_weapons)

    def pure_sources():
        assert combat.func == original_profiles
        assert combat.tables['UnitWeapons'] == original_weapons
        assert combat.ability_func == original_abilities
        assert combat.ability_func['A0Q7']['Missilespeed'] == '1200'
        assert 'Missilespeed' not in combat.func['UC01']

    case('raw-unit-and-ability-sources-unchanged-separate-A0Q7-scalar1200', pure_sources)
    report['passed'] = all(row['passed'] for row in report['cases'])
except Exception as error:
    report['fatal'] = type(error).__name__ + ': ' + str(error)
finally:
    report['summary'] = {'groups': len(report['cases']), 'passedGroups': sum(row['passed'] for row in report['cases']), 'failedGroups': sum(not row['passed'] for row in report['cases']), 'heroKits': len(report['kitAudit']), 'missingFields': sum(not row['missileSpeedFieldPresent'] for row in report['kitAudit']), 'missingProjectileFields': sum(not row['missileSpeedFieldPresent'] and row['weaponType'] in RANGED for row in report['kitAudit']), 'fixtures': len(report['fixtures'])}
    (OUT / 'source.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({key: report[key] for key in ('passed', 'summary', 'cases')}, ensure_ascii=False))
raise SystemExit(0 if report['passed'] else 1)
