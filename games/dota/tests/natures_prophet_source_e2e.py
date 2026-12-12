import hashlib
import json
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/natures-prophet'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Original English classic6.83d Emns Prophet four abilities, JASS and native object resources', 'nativeRuntimeObserved': False, 'completeHeroRuntime': False, 'releaseReady': False, 'cases': []}


def validation_asset_store(workspace, output):
    from archive import Archive, AssetStore
    reader_root = output / 'reader'
    private_cache = reader_root / '.local/dota/cache/mpq'
    private_cache.mkdir(parents=True, exist_ok=True)
    shared_cache = workspace / '.local/dota/cache/mpq'

    class ValidationArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            cached = private_cache / (prefix + '.bin')
            metadata = private_cache / (prefix + '.json')
            if not cached.is_file() or not metadata.is_file():
                try:
                    data = (shared_cache / cached.name).read_bytes()
                    record = json.loads((shared_cache / metadata.name).read_bytes())
                    if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256'] and record.get('evidence_id'):
                        cached.write_bytes(data)
                        metadata.write_text(json.dumps(record) + '\n')
                except (OSError, json.JSONDecodeError, KeyError):
                    pass
            return super().read_range(offset, length)

    source = workspace / '.local/dota/source'
    provided = workspace / '.local/dota/provided/DotA v6.83d.w3x'
    paths = [provided if provided.is_file() else workspace / '.local/dota/research/DotA v6.83d.w3x', *(source / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
    store = AssetStore.__new__(AssetStore)
    store.root = workspace
    store.archives = [ValidationArchive(path, reader_root) for path in paths if path.is_file()]
    store.sources = {}
    if not store.archives or store.archives[0].sha256 != '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495':
        raise ValueError('Classic Prophet original source map is absent or differs')
    return store


try:
    from combat_data import CombatData
    if '--inspect' in sys.argv:
        combat = CombatData(validation_asset_store(root, out))
        names = ['H23', 'H33', 'H43', 'H63', 'H73', 'H83', 'H93', 'HB3', 'HC3', 'HD3', 'HE3', 'HF3', 'XL1', 'XM1', 'XN1', 'XS1', 'ForceOfNature_Main', 'N1I', 'RJI', 'CA1', 'IC1', 'CI1', 'NNI', 'PJI', 'PZI', 'M7I', 'O71', 'O61', 'OA1', 'O81', 'QNI', 'EF1', 'RZ5', 'B11']
        names.extend(re.findall(r'(?m)^(?:constant )?function (Teleportation_\w+)', combat.jass))
        bodies = {name: combat.function(name) for name in dict.fromkeys(names)}
        (out / 'research-war3map.j').write_text(combat.jass)
        (out / 'research-functions.j').write_text('\n\n'.join(bodies.values()) + '\n')
        (out / 'research-source.json').write_text(json.dumps({'members': combat.members, 'functions': combat.functions}, indent=2) + '\n')
        from extract import string_sections
        for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
            for kind in ['Common', 'Item']:
                for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                    destination.setdefault(ident, row)
        from extract import slk, object_overrides, model_path
        from pathing import texture_mask
        rows = slk(combat.read(r'Units\DestructableData.slk'))
        object_overrides(combat.read('war3map.w3b'), rows, slk(combat.read(r'Units\DestructableMetaData.slk')), False)
        row = rows['B005']
        tree = {'nativeFields': row, 'model': combat.resource(model_path(row['file'] + ('0' if int(row['numVar']) > 1 else ''))), 'mask': texture_mask(combat.read(row['pathTex']))}
        ids = ['A21E', 'A01O', 'AEfn', 'A1W8', 'A1W9', 'A12G'] + [int(value).to_bytes(4, 'big').decode('ascii') for value in ['1093678936', '1093681484']]
        misc_sources = {name: combat.read(name).decode('latin1') for name in [r'Units\MiscData.txt', 'war3mapMisc.txt']}
        (out / 'research-misc.txt').write_text('\n'.join(misc_sources.values()))
        objects = {'abilities': {ident: {'nativeFields': combat.tables['AbilityData'][ident], 'nativeFunctions': combat.ability_func.get(ident), 'nativeStrings': combat.ability_strings.get(ident)} for ident in ids}, 'units': {ident: combat.unit(ident) for ident in ['Emns', 'efon', 'e00E']}, 'sproutTree': tree}
        (out / 'research-objects.json').write_text(json.dumps(objects, indent=2) + '\n')
        print(json.dumps({'functions': list(bodies), 'sha256': hashlib.sha256(combat.jass.encode('latin1')).hexdigest()}))
        raise SystemExit(0)
    from natures_prophet_data import build_natures_prophet
    combat = CombatData(validation_asset_store(root, out))
    data = build_natures_prophet(combat)
    assert data['heroSpec']['key'] == 'naturesProphet' and data['heroSpec']['id'] == 'Emns'
    assert data['heroSpec']['abilities'] == ['A21E', 'A01O', 'AEfn', 'A1W8'] and data['heroSpec']['button'] == [2, 1]
    assert data['appearance']['properNames'] == ['Furion']
    assert data['appearance']['definition']['model'] == r'units\nightelf\malfurion\malfurionnostag.mdx'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert [data['abilities'][ident]['target'] for ident in data['heroSpec']['abilities']] == ['unit-or-point', 'point', 'point', 'unit-or-point']
    report['cases'].append('original-Emns-Furion-four-slot-order-original-model-and-catalog-identity')
    sprout = data['abilities']['A21E']
    assert [rank['durationMs'] for rank in sprout['levels']] == [3000, 3750, 4500, 5250]
    assert [rank['mana'] for rank in sprout['levels']] == [100, 120, 140, 160]
    assert [rank['cooldownMs'] for rank in sprout['levels']] == [11000, 10000, 9000, 8000]
    assert all(rank['castRange'] == 600 for rank in sprout['levels'])
    assert sprout['ring'] == {'count': 8, 'radius': 150, 'firstOrdinal': 1, 'angleStepMilliDegrees': 45000}
    assert sprout['revealRadius'] == 1000 and sprout['recenterRadius'] == 150 and sprout['disableHelpBooleanKey'] == 139
    tree = sprout['tree']
    assert tree['id'] == 'B005' and tree['baseId'] == 'LTlt' and tree['hpHundredths'] == 5000 and tree['occlusionHeight'] == 230
    assert tree['model'] == r'doodads\terrain\lordaerontree\lordaerontree0.mdx'
    assert tree['pathing']['rows'] == [[10] * 4 for _ in range(4)] and tree['pathing']['cellWorld'] == 32
    assert tree['pathing']['texture'] == r'pathtextures\4x4default.tga'
    assert tree['replaceableTextures']['31'] == r'replaceabletextures\lordaerontree\lordaeronsummertree.blp'
    assert tree['scaleBasisPoints'] == 10000 and tree['variation'] == 0 and tree['removal'] == 'RemoveDestructable'
    assert sprout['spellBlockBuffs'] == ['B0BI', 'BNss', 'B0EV']
    assert data['explicitSounds']['prophetDisableHelp']['source']['label'] == 'InterfaceError'
    assert sprout['disableHelpError']['nativeText']['durationMs'] == 2000
    report['cases'].append('literal-H43-eight-original-B005-radius150-random-facing-45degree-ring-1000vision-three-through5250ms-real4x4pathing-and230LOS')
    teleport = data['abilities']['A01O']
    indicator = teleport['minimapIndicator']
    assert indicator['model'] == r'ui\minimap\minimap-ping.mdx'
    assert hashlib.sha256(combat.read(indicator['model'])).hexdigest() == 'a1e81000c81ed62a53f3fe733fb0a32413fd59245eb5d9cca7c225da11b17f4d'
    assert indicator['color'] == [255, 255, 255] and indicator['extraEffects'] is False
    assert [indicator['nativeSequences']['allyping ' + stage]['durationMs'] for stage in ['birth', 'stand', 'death']] == [833, 833, 333]
    assert indicator['textures'] == [r'ui\minimap\ping' + index + '.blp' for index in ['5', '2', '4', '6']]
    assert all(combat.read(path)[:4] == b'BLP1' for path in indicator['textures'])
    report['cases'].append('H83-ally-only-white-non-special-ping-original-UI-MinimapIndicator-MDX-and-four-BLPs')
    assert [rank['castTimeMs'] for rank in teleport['levels']] == [3000, 2500, 2000, 1500]
    assert [rank['cooldownMs'] for rank in teleport['levels']] == [50000, 40000, 30000, 20000]
    assert all(rank['mana'] == 50 and rank['minimumRange'] == 200 and rank['maximumRange'] == 99999 and rank['durationMs'] == 330 for rank in teleport['levels'])
    assert teleport['effectEvent'] == 'EVENT_PLAYER_UNIT_SPELL_CHANNEL' and teleport['requiresExplored']
    assert teleport['effect']['model'] == r'war3mapimported\furionteleporttarget.mdx' and teleport['allyPingMs'] == 3000
    assert teleport['simulationProfile']['wait'] == 'original-unit-cast-point-plus-native-Cast-before-effect-no-second-channel'
    report['cases'].append('XM1-channel-event-H83-both-original-Furion-effects-ally-ping-AEbl-original-Cast-and-costs-without-second-channel')
    force = data['abilities']['AEfn']
    assert set(force['nativeTargets']) == {'NTtc', 'NTtw', 'ATtr', 'B002', 'B003', 'B005'}
    assert all(entry['targetMask'] == 64 and entry['radiusFixed256'] == 0 for entry in force['nativeTargets'].values())
    report['cases'].append('six-original-tree-target-masks-and-database-radius-fields')
    assert [rank['maximumTreants'] for rank in force['levels']] == [2, 3, 4, 5]
    assert [rank['aoe'] for rank in force['levels']] == [150, 225, 300, 375]
    assert all(rank['mana'] == 160 and rank['cooldownMs'] == 37000 and rank['castRange'] == 750 and rank['durationMs'] == 60000 for rank in force['levels'])
    assert force['treant']['id'] == 'efon' and force['treant']['hp'] == 550 and force['treant']['attackMin'] == 21 and force['treant']['attackMax'] == 23
    assert force['treant']['nativeAbilityIds'] == ['A12G'] and force['treant']['vertexColor'] == [255, 255, 255]
    assert force['treant']['model'] == r'units\nightelf\ent\ent.mdx' and force['timedLifeBuff'] == 'BEfn'
    assert force['unusedScript']['registered'] is False and force['unusedScript']['initializer'] == 'XN1'
    assert force['unusedScript']['referencesToMain'] == 1 and force['unusedScript']['initializerEmpty']
    assert force['unusedScript']['vertexColor'] == [175, 255, 175, 175]
    report['cases'].append('active-native-AEfn-four-ranks-original-white-efon-not-unregistered-ForceOfNature_Main-HC3-green-old-script')
    wrath = data['abilities']['A1W8']
    assert [rank['damageHundredths'] for rank in wrath['levels']] == [14000, 18000, 22500]
    assert all(rank['maximumTargets'] == 16 and rank['damageGrowthBasisPoints'] == 700 and rank['jumpRadius'] == 99999 for rank in wrath['levels'])
    assert wrath['nativeAbility'] == 'A07X' and wrath['nativeCode'] == 'AOcl' and wrath['scriptSearchRadius'] == 9999
    assert wrath['scriptSearchOrigin'] == [0, 0] and wrath['requiresVisibleGroundCandidate']
    assert [rank['mana'] for rank in wrath['levels']] == [175, 225, 275] and [rank['cooldownMs'] for rank in wrath['levels']] == [90000, 75000, 60000]
    upgrade = wrath['scepter']
    assert upgrade['ability'] == 'A1W9' and upgrade['nativeAbility'] == 'A0AL'
    assert [rank['damageHundredths'] for rank in upgrade['levels']] == [15500, 21000, 27500]
    assert all(rank['maximumTargets'] == 18 and rank['damageGrowthBasisPoints'] == 700 for rank in upgrade['levels'])
    assert len(upgrade['itemIds']) >= 2 and wrath['projectile']['speed'] == 1500 and wrath['lightning']['type'] == 'MFPB'
    assert wrath['proxy']['id'] == 'e00E' and wrath['proxy']['sight'] == {'day': 0, 'night': 0}
    assert data['globalEntry']['unitTypes'] == ['e00E', 'e022'] and data['globalEntry']['actions'][-1] == {'kind': 'timedLife', 'durationMs': 20000, 'buff': 'BTLF'}
    report['cases'].append('HE3-visible-ground-nearest-9999origin-search-e00E-real-AOcl-A07X16-vsA0AL18-compounded7percent-and-global-entry')
    profile = data['abilities']['A07X'].get('nativeChainProfile')
    assert profile and profile['schema'] == 1 and profile['delayUs'] == 250000
    assert profile['dataCBits'] == 0xbd8f5c29 and profile['factorBits'] == 0x3f88f5c2
    assert profile['packet'] == {'attackType': 0, 'damageType': 10, 'damageMask': 1024, 'attack': False, 'ranged': True, 'weaponType': 0}
    assert isinstance(wrath['proxy']['nativeCastPointMs'], int)
    cast_point = wrath['proxy']['nativeCastPointProfile']
    assert wrath['proxy']['nativeCastPointMs'] == 0 and cast_point['selection'] == 'native-missing-real-cell-zero'
    assert cast_point['fieldOffset'] == '0x5fc' and cast_point['defaultBits'] == 0
    assert 'castpt' not in combat.tables['UnitWeapons']['e00E'] and 'castpt' not in {key.lower(): value for key, value in combat.func['e00E'].items()}
    cast_records = {
        'native-weapons/enable/read-field.json': ['0x6f264289      push  str.castpt', '0x6f26428e      lea   ecx, dword [esi+0x5fc]'],
        'natures-prophet/native/native-unit-cast-point-reader.json': ['0x6f260889      lea   eax, dword [ecx+0x5fc]', 'call  fcn.6f25f7a0'],
        'natures-prophet/native/native-unit-cast-point-missing-cell-getter.json': ['0x6f25f7cd      jz    0x6f25f7f3', '0x6f25f848      mov   edx, dword [esi]', 'call  fcn.6f4c9060'],
        'native-fidelity/real-cell-default.json': ['0x6f4c9003      jz    0x6f4c903e', '0x6f4c903e      mov   eax, 0x6faae470', '0x6f4c9049      mov   dword [eax], ecx'],
    }
    verified_cast_records = {}
    for relative, literals in cast_records.items():
        proof_path = root / '.local/dota/validation' / relative
        record = json.loads(proof_path.read_text())
        native = record['normalized_result']
        assert record['subject']['digest']['sha256'] == native['artifact_sha256_after'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
        assert native['completion_status'] == 'complete' and native['exit_code'] == 0 and not native['output_truncated'] and not native['artifact_changed']
        assert all(literal in native['stdout'] for literal in literals)
        verified_cast_records[relative] = {'sha256': hashlib.sha256(proof_path.read_bytes()).hexdigest(), 'evidenceId': record['evidence_id']}
    report['nativeCastPoint'] = {'profile': cast_point, 'records': verified_cast_records}
    report['cases'].append('original-e00E-castpt-absent-profile-and-SLK-field-reader-to-native-zero-real-cell-default')
    assert force['simulationProfile']['conversion'] == 'native-all-accepted-trees-before-min-count-target-point-spawn'
    assert force['simulationProfile']['nativeSparseTreeQuantityVerified'] is True
    assert wrath['simulationProfile']['damage'] == 'native-soft-real-bits-single-floor-hundredths-Combat-bridge-final-LIFE-pending'
    report['cases'].append('bounded-original-AOcl-raw-bits-clock-packet-proxy-castpt-and-AEfn-all-kill-min-count-target-center-profiles')
    assert len(data['requiredSharedContracts']) >= 2
    assert all(path in combat.resources and combat.store.contains(path) for path in data['resources'])
    assert not data['nativeRuntimeObserved'] and len(data['pendingNativeChecks']) >= 4
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (out / 'source-functions.j').write_text('\n\n'.join(combat.function(name) for name in combat.functions) + '\n')
    report.update(passed=True, resources=data['resources'], source={'members': combat.members, 'functions': combat.functions}, pendingNativeChecks=data['pendingNativeChecks'])
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources'])}))
