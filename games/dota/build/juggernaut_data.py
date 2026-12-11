import hashlib
from pathlib import Path
import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections, slk


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Juggernaut original source changed: ' + pattern)
    return match


def original_sequences(combat, path):
    model = combat.resource(path.replace('\\\\', '\\'))
    data = combat.read(model)
    offset = 4
    sequences = []
    while offset < len(data):
        kind, size = struct.unpack_from('<4sI', data, offset)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Juggernaut original model sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii')
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences.append({'index': len(sequences), 'name': name, 'beginMs': begin, 'endMs': end, 'durationMs': end - begin})
        offset += 8 + size
    if not sequences:
        raise ValueError('Juggernaut original model has no sequence')
    return model, sequences


def original_effect(combat, path, attachment='origin'):
    model, sequence_list = original_sequences(combat, path)
    sequences = {row['name'].lower(): {key: row[key] for key in ['beginMs', 'endMs', 'durationMs']} for row in sequence_list}
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], row.get('Targetattach', 'origin')))
    return result


def label_sound(combat, label):
    row = slk(combat.read(r'UI\SoundInfo\AbilitySounds.slk'))[label]
    paths = [combat.resource(row['DirectoryBase'].rstrip('\\') + '\\' + name) for name in row['FileNames'].split(',')]
    for path in paths:
        combat.read(path)
    return {'paths': paths, 'source': {'label': label, 'buff': 'Boar', 'recipientAnchored': True, 'source': r'UI\SoundInfo\AbilitySounds.slk', 'looping': True, 'is3d': 'WANT3D' in row['Flags'].split(','), 'volume': integer(row['Volume']), 'nativeFields': row}}


def build_juggernaut(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['VQ3', 'VP3', 'VR3', 'VU3', 'VL3', 'VX3', 'VV3', 'VW3', 'VH3', 'VM3', 'VT3', 'VS3', 'VN3', 'WI3', 'W03', 'XP1', 'XR1', 'XT1', 'D71', 'CA1', 'CI1', 'T2I', 'SCI', 'SBI', 'P6I', 'EF1', 'ED1', 'EH1', 'F9O', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['Nbbc']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_']
        ability['nativeFunctions'] = combat.ability_func[ident]
        ability['nativeRuntimeObserved'] = False
    hero_model = combat.unit('Nbbc')['model']
    _, hero_sequences = original_sequences(combat, hero_model)
    ancient = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    fury = abilities['A05G']
    damage = require_match(bodies['VR3'], r'P6I\(CHI,GetEnumUnit\(\),1,\(([\d.]+)\+([\d.]+)\*CZI\)\*([\d.]+)\)')
    period_ms = integer(require_match(bodies['VQ3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000)
    cleanup_evaluation = integer(require_match(bodies['VP3'], r'if NPI==(\d+) or')[1])
    immunity = require_match(bodies['VQ3'], r'SCI\(GetTriggerUnit\(\),(\d+),([\d.]+)\)')
    for level in fury['levels']:
        rate = integer(damage[1], 100) + integer(damage[2], 100) * level['rank']
        level.update({'damagePerPulseHundredths': rate * integer(damage[3], 1000) // 1000, 'nativeDamage': integer(fury['nativeFields'].get('DataA' + str(level['rank']), 0))})
    fury_checks = ['Native AOww cast-point/10ms instant-order behavior, movement/items/other abilities and ordinary-attack/critical/orb exceptions', 'Native periodic damage scheduling, event/death ordering and overlapping Fury timing', 'Native CA1 unit-center/collision275geometry, air/mechanical/hidden/ancient admission and P6I1 attack/damage/immunity matrix', 'Native BOww spin animation/immunity/purge/death/reapplication versus independent SCI4252timer and source current-rank changes']
    evaluation_counter = {'initial': 0, 'incrementBeforeCondition': True, 'incrementOnExplicitEvaluation': False, 'observed': False, 'staticVerified': True, 'initializationPending': False, 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'counterOffset': 88, 'evidenceIds': ['ev_d3a8dcb33e6aedc3e129efc1eb6ed094dd4eb9577c73c6349bb5992e423f1ad9', 'ev_08522d8a30b7e3b2d3811e65b4bddeba894bcbececea569b2c335c6c017fff60', 'ev_e785d193e19c6e93052d187df08abfe6fbaaa2aa4cb273dc3f9428589540816d', 'ev_57e952a8f1792753ee6dcb2041ecb0cf5225e24e570443b959de51c49c93ed06']}
    fury.update({'target': 'none', 'kind': 'active', 'periodMs': period_ms, 'scriptRadius': integer(require_match(bodies['VP3'], r'GetUnitY\(P7I\),(\d+),Condition')[1]), 'cleanupEvaluation': cleanup_evaluation, 'immediateEvaluate': 'call TriggerEvaluate(t)' in bodies['VQ3'], 'evaluationCounterProfile': evaluation_counter, 'readsCurrentRank': 'GetUnitAbilityLevel(P7I,' in bodies['VP3'], 'damageBaseHundredthsPerSecond': integer(damage[1], 100), 'damagePerRankHundredthsPerSecond': integer(damage[2], 100), 'magicImmunity': {'key': integer(immunity[1]), 'durationMs': integer(immunity[2], 1000), 'activeValue': integer(require_match(bodies['SCI'], r'SaveInteger\(LY,\(GetHandleId\(\(SDI\)\)\),\(\(S7I\)\),\((\d+)\)\)')[1]), 'inactiveValue': integer(require_match(bodies['SBI'], r'\),\((\d+)\)\)\ncall FlushChildHashtable')[1]), 'independentDeathTimer': True}, 'excludedMarker': rawcode(require_match(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'allowedAncientTypes': ancient, 'buff': buff_data(combat, fury['nativeFields']['BuffID1']), 'bodySequence': next(row for row in hero_sequences if 'spin' in row['name'].lower()), 'nativeDamageProfile': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'simulationProfile': {'counterBeforeCondition': True, 'damageEvaluations': cleanup_evaluation, 'scriptEndMs': cleanup_evaluation * period_ms, 'nativeObserved': False}, 'scriptFunctions': ['VQ3', 'VP3', 'VR3', 'VU3', 'XP1', 'SCI', 'SBI', 'CA1', 'CI1', 'P6I'], 'pendingNativeChecks': fury_checks})
    healing = abilities['A047']
    handler = require_match(bodies['WI3'], r'SetUnitAbilityLevelSwapped\((\d+),GetSummonedUnit\(\),GetUnitAbilityLevelSwapped\((\d+),GetSummoningUnit\(\)\)\)')
    aura_id, summoner_id = rawcode(handler[1]), rawcode(handler[2])
    aura = combat.tables['AbilityData'][aura_id]
    ward_ids = [rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetSummonedUnit\(\)\)==(\d+)', bodies['W03'])]
    unit_definitions = {}
    for level, ident in zip(healing['levels'], ward_ids):
        if healing['nativeFields']['UnitID' + str(level['rank'])] != ident:
            raise ValueError('Juggernaut original Healing Ward summon type changed')
        level['unitId'] = ident
        unit = combat.unit(ident)
        native = {name: combat.tables[name][ident] for name in ['UnitBalance', 'UnitWeapons', 'UnitData', 'UnitUI', 'UnitAbilities']}
        unit.update({'nativeFields': native, 'deathMs': integer(native['UnitData']['death'], 1000), 'nativeSequences': original_effect(combat, unit['model'])['nativeSequences'], 'nativeAuraAbility': aura_id, 'nativeRuntimeObserved': False})
        unit_definitions[ident] = unit
    aura_buff = buff_data(combat, aura['BuffID1'])
    healing_checks = ['Native Ahwd summon placement/birth, multiple-ward/refresher limits,25second BTLF/death lifecycle and movable ward control', 'Native WI3current summoner A047level at summon versus captured unit type and native A058initialization', 'Native Aoar max-life2/3/4/5percent pulse/refresh/linger, same-code/fountain stacking, neutral relations and target-class admission', 'Native Boar ANrmTarget recipient attachment/loop/audio versus ward/owner death, invulnerability, purge and source model sequences']
    healing.update({'target': 'point', 'kind': 'active', 'aura': {'ability': aura_id, 'nativeFields': aura, 'radius': integer(aura['Area1']), 'percentage': integer(aura['DataB1']) == 1, 'percentBasisPoints': [integer(aura['DataA' + str(rank)], 10000) for rank in range(1, 5)], 'targetTypes': aura['targs1'].split(','), 'buff': aura_buff, 'soundKey': 'juggernautHealingWard'}, 'summonHandler': {'function': 'WI3', 'filter': 'W03', 'readsCasterAbility': summoner_id, 'setsWardAbility': aura_id, 'currentAtSummon': True}, 'simulationProfile': {'aura': 'live-original-ward-strongest500center-percent-max-life-global-regen-step-profile', 'nativeObserved': False}, 'scriptFunctions': ['WI3', 'W03', 'XT1'], 'pendingNativeChecks': healing_checks})
    dance = abilities['A00K']
    chance_path = Path(__file__).resolve().parents[1] / 'research/native-chance.md'
    chance_doc = chance_path.read_text()
    coefficients = [integer(value) for value in require_match(chance_doc, r'21 个分子为 `([\d,]+)`')[1].split(',')]
    if len(coefficients) != 21:
        raise ValueError('Original native critical static table changed')
    for level in dance['levels']:
        suffix = str(level['rank'])
        chance = integer(dance['nativeFields']['DataA' + suffix], 100)
        if chance % 500:
            raise ValueError('Juggernaut native critical chance no longer matches the original table')
        level.update({'chanceBasisPoints': chance, 'criticalBasisPoints': integer(dance['nativeFields']['DataB' + suffix], 10000), 'coefficientBasisPoints': coefficients[chance // 500], 'neverMiss': dance['nativeFields'].get('DataE' + suffix, '0') == '1'})
    dance_checks = ['Native AOcr complete seed/channel order, attack eligibility/ward/structure/illusion/death/rank/miss lifecycle and counter state', 'Native critical rounding/stacking/orbs/animation/floating text versus AOww suppression and normal attacks during Omnislash']
    dance.update({'target': 'passive', 'kind': 'passive', 'nativeCritical': {'source': 'games/dota/research/native-chance.md', 'sourceSha256': hashlib.sha256(chance_doc.encode()).hexdigest(), 'engineSha256': require_match(chance_doc, r'`([0-9a-f]{64})`')[1], 'tableAddress': '0x6f1d21f0', 'rollAddress': '0x6f1b2ec0', 'counterOffset': '0x84', 'channel': 3, 'drawScale': 8388608, 'counterInitial': 1, 'counterResetOnSuccess': 1, 'comparison': 'less-than-or-equal', 'staticVerified': True, 'nativeObserved': False}, 'scriptFunctions': [], 'pendingNativeChecks': dance_checks})
    omni = abilities['A0M1']
    branch = require_match(bodies['VL3'], r'if SUI==0 then\nset SUI=GetUnitAbilityLevel\(SFI,(\d+)\)\nif SUI==1 then\nset VY3=(\d+)\nelseif SUI==2 then\nset VY3=(\d+)\nelseif SUI==3 then\nset VY3=(\d+)\nendif\nelseif SUI==2 then\nset VY3=(\d+)\nelseif SUI==3 then\nset VY3=(\d+)')
    upgraded_id = rawcode(branch[1])
    upgraded = combat.ability(upgraded_id)
    base_counts = [integer(require_match(bodies['VL3'], r'local integer VY3=(\d+)')[1]), integer(branch[5]), integer(branch[6])]
    upgraded_counts = [integer(branch[index]) for index in [2, 3, 4]]
    for definition, counts in [(omni, base_counts), (upgraded, upgraded_counts)]:
        for level, count in zip(definition['levels'], counts):
            level.update({'slashes': count, 'nativeDamage': integer(definition['nativeFields'].get('DataA' + str(level['rank']), 0))})
    proxy_id = rawcode(require_match(bodies['VL3'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),')[1])
    native_proxy = {name: combat.tables[name][proxy_id] for name in ['UnitBalance', 'UnitWeapons', 'UnitData', 'UnitUI', 'UnitAbilities']}
    declared_model = native_proxy['UnitUI']['file']
    if declared_model != '_':
        raise ValueError('Juggernaut original invisible proxy model changed')
    proxy = {'id': proxy_id, 'model': None, 'declaredModel': declared_model, 'hp': integer(native_proxy['UnitBalance']['HP']), 'sight': {'day': integer(native_proxy['UnitBalance']['sight']), 'night': integer(native_proxy['UnitBalance']['nsight'])}, 'movementType': native_proxy['UnitData']['movetp'], 'nativeAbilityIds': native_proxy['UnitAbilities']['abilList'].split(','), 'collision': integer(native_proxy['UnitBalance']['collision']), 'deathMs': integer(native_proxy['UnitData']['death'], 1000), 'nativeFields': native_proxy}
    damage_range = require_match(bodies['VH3'], r'local real VZ3=GetRandomReal\((\d+),(\d+)\)')
    pose_index = integer(require_match(bodies['VN3'], r'SetUnitAnimationByIndex\(P7I,(\d+)\)')[1])
    hero_number = str(int.from_bytes(b'Nbbc', 'big'))
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + hero_number + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][upgrade_id]['DataA1']]
    if replacement['DataC1'] != 'A0M1,' + upgraded_id:
        raise ValueError('Juggernaut original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    weapon_art = require_match(bodies['VL3'], r'AddSpecialEffectTarget\("([^"]+)",SFI,"([^"]+)"\)')
    jump_art = require_match(bodies['VH3'], r'AddSpecialEffectTarget\("([^"]+)",SFI,"([^"]+)"\)')
    omni_checks = ['Native AHtb350range primary organic/nonancient admission,0damage/10ms ministun/spellblock and zero timer versus impact order', 'Native first0timer/400ms repeat/counter2 cleanup, GroupPickRandomUnit enumeration/distribution and visible450geometry', 'Native GetRandomReal angle/damage f32-to-health quantization,50offset placement and T2Iplayer-owner versus lane/neutral/controlled-unit damage99999', 'Native SetUnitPosition versus4256raw XY, normal attacks/critical/orbs between slashes, new orders and source pathing/invulnerability/opacity overrides', 'Native cast-start model index4pose/10ms timing, Phoenix weapon/Blink chest effects and invisible o00Dcreation/kill/death-sight lifecycle', 'Native caster death/removed target/overlapping casts, unconditionally restored4253/Fury/pathing/invulnerability and Scepter acquisition/loss']
    omni.update({'target': 'unit', 'kind': 'active', 'firstJumpDelayMs': integer(require_match(bodies['VL3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'periodMs': integer(require_match(bodies['VL3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'initialCounter': integer(require_match(bodies['VL3'], r'SaveInteger\(LY,\(S5I\),\(28\),\((\d+)\)\)')[1]), 'searchRadius': integer(require_match(bodies['VW3'], r'GetUnitY\(SFI\),(\d+),Condition')[1]), 'jumpDistance': integer(require_match(bodies['VH3'], r'GetUnitX\(P8I\)\+(\d+)\*Cos')[1]), 'damageRangeHundredths': [integer(damage_range[index], 100) for index in [1, 2]], 'nonPlayerDamageHundredths': integer(require_match(bodies['VH3'], r'set VZ3=(\d+)')[1], 100), 'excludedUnitType': rawcode(require_match(bodies['D71'], r'GetUnitTypeId\(GetFilterUnit\(\)\)!=(\d+)')[1]), 'excludedMarker': fury['excludedMarker'], 'allowedAncientTypes': ancient, 'nativeDamageProfile': {'p6iMode': 2, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}, 'nativeStunBuff': buff_data(combat, omni['nativeFields']['BuffID1']), 'scriptHasNoSpellBlockGuard': 'NNI' not in bodies['VL3'] + bodies['VV3'] + bodies['VH3'], 'disabledAbility': rawcode(require_match(bodies['VL3'], r'SetPlayerAbilityAvailable\(p,(\d+),false\)')[1]), 'opacityByte': integer(require_match(bodies['VL3'], r'SetUnitVertexColor\(SFI,255,255,255,(\d+)\)')[1]), 'nativeIntegerKey': integer(require_match(bodies['VL3'], r'\(\((\d+)\)\),\(1\)\)')[1]), 'rawPositionIntegerKey': integer(require_match(bodies['VH3'], r'\(\((\d+)\)\)\)\)==1')[1]), 'castStartPose': {'delayMs': integer(require_match(bodies['VS3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'animationIndex': pose_index, 'sequenceName': hero_sequences[pose_index]['name']}, 'weaponEffect': original_effect(combat, weapon_art[1], weapon_art[2]), 'jumpEffect': original_effect(combat, jump_art[1], jump_art[2]), 'proxy': proxy, 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'levels': upgraded['levels'], 'itemIds': sorted(set(items)), 'nativeFields': upgraded['nativeFields'], 'replacementFields': replacement, 'heroItemAlias': require_match(bodies['ED1'], r'EE1==' + hero_number + r' then\nreturn (\w+)')[1]}, 'simulationProfile': {'timers': 'zero-timer-next50ms-frame-and400ms-cadence-anchored-to-cast', 'random': 'integer-millidegree-and-hundredth-damage-draws-quantized-fixed256-polar-offset', 'selection': 'uniform-sorted-visible450candidate-array-profile', 'proxy': 'invisible-source-unit-record-flying-sight-and-native-no-reward-death', 'nativeObserved': False}, 'scriptFunctions': ['VL3', 'VX3', 'VV3', 'VW3', 'VH3', 'VM3', 'VT3', 'VS3', 'VN3', 'XR1', 'D71', 'CI1', 'T2I', 'P6I', 'EF1', 'ED1', 'EH1', 'F9O', 'main'], 'pendingNativeChecks': omni_checks})
    ability_bytes = combat.read('war3map.w3a')
    source_objects = {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'bytes': len(ability_bytes), 'sha256': hashlib.sha256(ability_bytes).hexdigest()}, 'unitTables': ['Units\\UnitBalance.slk', 'Units\\UnitWeapons.slk', 'Units\\UnitData.slk', 'Units\\UnitUI.slk', 'Units\\UnitAbilities.slk']}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Nbbc' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Juggernaut original tavern changed')
    profile = combat.func['Nbbc']
    return {'heroSpec': {'key': 'juggernaut', 'id': 'Nbbc', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, profile['Buttonpos'].split(',')))}, 'abilities': abilities, 'summonedUnits': unit_definitions, 'appearance': {'properNames': [clean(value) for value in combat.strings['Nbbc']['Propernames'].split(',')], 'rawHeroAbilityOrder': raw_skills, 'sequences': hero_sequences, 'nativeProfile': profile}, 'sourceObjects': source_objects, 'explicitSounds': {'juggernautHealingWard': label_sound(combat, combat.ability_func[aura_buff['id']]['Effectsoundlooped'])}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': fury_checks + healing_checks + dance_checks + omni_checks}
