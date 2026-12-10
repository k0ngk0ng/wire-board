import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Axe original script changed: ' + pattern)
    return match


def original_effect(combat, path, attachment):
    declared = path.replace('\\\\', '\\')
    model = combat.resource(declared.strip())
    data = combat.read(model)
    offset = 4
    sequences = {}
    while offset < len(data):
        kind, size = struct.unpack_from('<4sI', data, offset)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Axe original effect sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Axe original effect has no sequence')
    first = next(iter(sequences))
    return {'model': model, 'declaredModel': declared, 'attachment': attachment, 'sequence': first, 'modelDurationMs': sequences[first]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def scripted_effect(combat, body, occurrence=0):
    values = re.findall(r'AddSpecialEffectTarget\("([^"]+)",[^,]+,"([^"]+)"\)', body)
    path, attachment = values[occurrence]
    return original_effect(combat, path, attachment)


def buff_data(combat, ident):
    row = combat.ability_func[ident]
    result = {'id': ident}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    path = row.get('Targetart', row.get('TargetArt'))
    if path:
        result.update(original_effect(combat, path, clean(row.get('Targetattach', 'origin'))))
    return result


def build_axe(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['DS4', 'DM4', 'DL4', 'DY4', 'DN4', 'DJ4', 'DT4', 'DV4', 'DF4', 'DG4', 'DX4', 'DW4', 'DZ4', 'DH4', 'CA1', 'DQ4', 'DP4', 'DR4', 'K31', 'C71', 'E04', 'EI4', 'DU4', 'AX1', 'AW1', 'AZ1', 'CR1', 'OE1', 'OD1', 'SCI', 'SBI', 'NNI', 'RKI', 'RLI', 'T2I', 'P6I', 'EF1', 'EH1', 'ED1', 'F9O', 'main', 'CullingBlade_RawCode', 'CI1', 'IC1', 'IA1', 'UMI', 'ULI', 'NTI', 'NSI', 'S0I']
    bodies = {name: combat.function(name) for name in names}
    skill_ids = ['A0I6', 'A0S1', 'A0C6', 'A0E2']
    abilities = {ident: combat.ability(ident) for ident in skill_ids}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_']
    marker = rawcode(require_match(bodies['DY4'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    ancient = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    shields = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])]
    immunity = {'abilities': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['RKI'])], 'nativeIntegerKey': integer(require_match(bodies['RKI'], r'\(\((\d+)\)\)')[1])}
    call = abilities['A0I6']
    armor = rawcode(require_match(bodies['DS4'], r'call IA1\(SFI,(\d+)\)')[1])
    period = integer(require_match(bodies['DS4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000)
    duration = require_match(bodies['DM4'], r'NPI==\((\d+)\+(\d+)\*SUI\)')
    for level in call['levels']:
        level.update({'durationMs': (integer(duration[1]) + integer(duration[2]) * level['rank']) * period, 'armorHundredths': integer(combat.tables['AbilityData'][armor]['DataA' + str(level['rank'])], 100)})
    excluded = re.findall(r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0', bodies['DY4'])
    row = combat.ability_func['A0I6']
    call.update({'target': 'none', 'kind': 'active', 'radius': integer(require_match(bodies['DS4'], r'GetUnitY\(SFI\),(\d+),Condition')[1]), 'periodMs': period, 'armorAbility': armor, 'nativeArmorFields': combat.tables['AbilityData'][armor], 'excludedMarker': marker, 'excludedBuffs': [rawcode(value) for value in excluded[1:]], 'allowedAncientTypes': ancient, 'internalOrderBypass': integer(require_match(bodies['DM4'], r'GetIssuedOrderId\(\)!=(\d+)')[1]), 'effect': scripted_effect(combat, bodies['DN4']), 'casterEffect': original_effect(combat, row['Casterart'], row['Casterattach']), 'fixedInitialGroup': True, 'restorePreviousOrder': False, 'sharedArmorRemoval': 'every-call-cleanup-removes-the-shared-ability', 'scriptFunctions': ['DS4', 'DM4', 'DL4', 'DY4', 'DN4', 'DJ4', 'DT4']})
    hunger = abilities['A0S1']
    damage = [integer(value) for value in re.findall(r'set PAI=(\d+)\nset DC1=10', bodies['DF4'])]
    if len(damage) != 4:
        raise ValueError('Axe original Battle Hunger ranks changed')
    container = rawcode(require_match(bodies['DG4'], r'call IA1\(P8I,(\d+)\)')[1])
    slow_id = combat.tables['AbilityData'][container]['DataA1']
    slow_row = combat.tables['AbilityData'][slow_id]
    for level in hunger['levels']:
        level['damage'] = damage[level['rank'] - 1]
    speed_levels = []
    for ident in re.findall(r'call SetPlayerAbilityAvailable\(GetOwningPlayer\(P7I\),(\d+),false\)', bodies['DW4']):
        container_id = rawcode(ident)
        ability_id = combat.tables['AbilityData'][container_id]['DataA1']
        speed_row = combat.tables['AbilityData'][ability_id]
        speed_levels.append({'containerAbility': container_id, 'ability': ability_id, 'moveBasisPoints': integer(speed_row['DataA1'], 10000), 'nativeFields': speed_row})
    hunger.update({'target': 'unit', 'kind': 'active', 'periodMs': integer(require_match(bodies['DG4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'ticks': integer(require_match(bodies['DF4'], r'set DC1=(\d+)')[1]), 'containerAbility': container, 'slowAbility': slow_id, 'slowBasisPoints': -integer(slow_row['DataA1'], 10000), 'buff': slow_row['BuffID1'], 'buffData': buff_data(combat, slow_row['BuffID1']), 'effect': scripted_effect(combat, bodies['DG4'], 1), 'initialEffect': scripted_effect(combat, bodies['DG4']), 'spellBlockBuffs': shields, 'excludedMarker': marker, 'allowedAncientTypes': ancient, 'nativeDamageProfile': {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'finalDamageAttemptAfterCleanup': True, 'evaluationProfile': {'createdSpellEffectCount': 0, 'nativeRuntimeObserved': False, 'counterIncrementBeforeCondition': True, 'currentCreationEventObserved': False}, 'speed': {'periodMs': integer(require_match(bodies['DW4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'center': [0, 0], 'radius': integer(require_match(bodies['DZ4'], r'GroupEnumUnitsInRange\(g,0,0,(\d+),Condition')[1]), 'buff': combat.tables['AbilityData'][speed_levels[0]['ability']]['BuffID1'], 'levels': speed_levels, 'countsAllSources': True}, 'scriptFunctions': ['DV4', 'DF4', 'DG4', 'DX4', 'DW4', 'DZ4', 'DH4', 'CA1', 'RLI', 'T2I']})
    helix = abilities['A0C6']
    helix_row = combat.tables['AbilityData']['A0C6']
    formula = require_match(bodies['DR4'], r'\)\*(\d+)\+(\d+)\)')
    cooldown = require_match(bodies['DP4'], r'SCI\(SFI,(\d+),([\d.]+)-([\d.]+)\*')
    coefficient = require_match(bodies['DP4'], r'GetRandomReal\(0,100\)<\(NPI\+1\)\*([\d.]+)')[1]
    for level in helix['levels']:
        level.update({'damage': integer(formula[1]) * level['rank'] + integer(formula[2]), 'procCooldownMs': integer(cooldown[2], 1000) - integer(cooldown[3], 1000) * level['rank']})
    aura = buff_data(combat, helix_row['BuffID1'])
    aura['nativeWhitespaceObserved'] = False
    helix.update({'target': 'passive', 'kind': 'passive', 'buff': helix_row['BuffID1'], 'aura': aura, 'nativeAuraFields': helix_row, 'nativeAuraManaRegenHundredths': integer(helix_row['DataA1'], 100), 'trigger': 'attackStart', 'radius': integer(require_match(bodies['DP4'], r'GetUnitY\(SFI\),(\d+),Condition')[1]), 'prd': {'coefficientMillionths': integer(coefficient, 10000), 'drawScale': 1000, 'strictComparison': 'lessThan', 'failureKey': integer(require_match(bodies['DP4'], r'local integer NPI=\(LoadInteger\(LY,\(GetHandleId\(SFI\)\),\((\d+)\)')[1]), 'cooldownKey': integer(cooldown[1]), 'nativeRandomObserved': False}, 'siegeMarkerExceptions': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetFilterUnit\(\)\)==(\d+)', bodies['C71'])], 'excludedMarker': marker, 'nativeDamageProfile': {'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}, 'effect': scripted_effect(combat, bodies['DR4']), 'animation': require_match(bodies['DP4'], r'SetUnitAnimation\(SFI,"([^"]+)"\)')[1], 'animationResetMs': integer(require_match(bodies['DP4'], r'OE1\(SFI,([\d.]+)\)')[1], 1000), 'scriptFunctions': ['DQ4', 'DP4', 'DR4', 'K31', 'C71', 'OE1', 'OD1', 'SCI', 'SBI']})
    culling = abilities['A0E2']
    normal_thresholds = re.findall(r'local integer E[O23]4=(\d+)', bodies['EI4'])
    upgraded_thresholds = re.findall(r'set E[O23]4=(\d+)', bodies['EI4'])
    upgraded_id = rawcode(require_match(bodies['E04'], r'or GetSpellAbilityId\(\)==(\d+)')[1])
    upgraded = combat.ability(upgraded_id)
    for ranks, thresholds, ident in [(culling['levels'], normal_thresholds, 'A0E2'), (upgraded['levels'], upgraded_thresholds, upgraded_id)]:
        for level in ranks:
            level.update({'damage': integer(combat.tables['AbilityData'][ident]['DataA' + str(level['rank'])]), 'threshold': integer(thresholds[level['rank'] - 1])})
    hero_number = int.from_bytes(b'Opgh', 'big')
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + str(hero_number) + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][upgrade_id]['DataA1']]
    if replacement['DataC1'] != 'A0E2,' + upgraded_id:
        raise ValueError('Axe original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    buff_container = rawcode(require_match(bodies['DU4'], r'AX1\(GetEnumUnit\(\),(\d+),1,FQI,')[1])
    buff_ids = combat.tables['AbilityData'][buff_container]['DataA1'].split(',')
    speed_row = combat.tables['AbilityData'][buff_ids[0]]
    auxiliary = combat.ability_func[buff_ids[1]]
    sound = require_match(bodies['main'], r'set FC=CreateSound\("([^"]+)",false,true,true,(\d+),(\d+),"([^"]+)"\)')
    sound_path = combat.resource(sound[1].replace('\\\\', '\\'))
    combat.read(sound_path)
    culling.update({'target': 'unit', 'kind': 'active', 'animation': combat.ability_func['A0E2']['Animnames'], 'spellBlockBuffs': shields, 'executeDamage': integer(require_match(bodies['EI4'], r'UnitDamageTarget\(I01,P8I,([\d.]+),true,false,')[1]), 'executeProxy': rawcode(require_match(bodies['EI4'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),')[1]), 'removeAbilities': [rawcode(require_match(bodies['EI4'], r'UnitRemoveAbility\(P8I,(\d+)\)')[1])], 'nativeExecuteDamageProfile': {'attackType': 'ATTACK_TYPE_MELEE', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': False}, 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'levels': upgraded['levels'], 'itemIds': sorted(set(items)), 'replacementFields': replacement}, 'allyBuff': {'radius': integer(require_match(bodies['EI4'], r'GetUnitY\(SFI\),(\d+),Condition')[1]), 'durationMs': integer(require_match(bodies['EI4'], r'set FQI=(\d+)')[1], 1000), 'scepterDurationMs': integer(re.findall(r'set FQI=(\d+)', bodies['EI4'])[1], 1000), 'containerAbility': buff_container, 'ability': buff_ids[0], 'auxiliaryAbility': buff_ids[1], 'moveBasisPoints': integer(speed_row['DataA1'], 10000), 'attackBasisPoints': integer(speed_row['DataB1'], 10000), 'buff': buff_data(combat, speed_row['BuffID1']), 'auxiliaryEffect': original_effect(combat, auxiliary['TargetArt'], auxiliary['Targetattach']), 'nativeFields': speed_row, 'allowedAncientTypes': ancient, 'excludedMarker': marker}, 'targetEffect': scripted_effect(combat, bodies['EI4']), 'casterEffect': scripted_effect(combat, bodies['EI4'], 1), 'sound': {'path': sound_path, 'volume': integer(require_match(bodies['EI4'], r'PlaySoundOnUnitBJ\(FC,(\d+),')[1]), 'fadeInMs': integer(sound[2]), 'fadeOutMs': integer(sound[3]), 'eax': sound[4], 'looping': False, 'is3d': True, 'stopWhenOutOfRange': True}, 'nativeDamageOrderingObserved': False, 'scriptFunctions': ['E04', 'EI4', 'DU4', 'AX1', 'AW1', 'AZ1', 'CR1', 'EF1', 'EH1', 'ED1', 'F9O', 'main', 'CullingBlade_RawCode']})
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Opgh' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Axe original tavern changed')
    profile = combat.func['Opgh']
    explicit_sounds = {'axeCulling': {'paths': [sound_path], 'source': {'function': 'main', 'handle': 'FC', **culling['sound']}}}
    return {'explicitSounds': explicit_sounds, 'heroSpec': {'key': 'axe', 'id': 'Opgh', 'abilities': skill_ids, 'tavern': next(iter(taverns)), 'button': list(map(int, profile.get('Buttonpos', '0,0').split(',')))}, 'abilities': abilities, 'appearance': {'animationProperties': profile.get('animProps', '').split(), 'properNames': [clean(name) for name in combat.strings['Opgh']['Propernames'].split(',')], 'nativeProfile': profile}, 'magicImmunity': immunity, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': ['Native Call order admission, visibility/pathing and internal FSI/order851973 exemptions', 'Native Aasl aura refresh, positive speed stacking, purge and death cleanup/retry behavior', 'Native Hunger trigger creation-event subscription and fast reapplication event ordering', 'Native CommandAuraTarget trailing-space path and AHab 0.01 mana regeneration/aura application', 'Native GetRandomReal distribution and fixed-point PRD threshold quantization', 'Native Culling AOcl ultimate admission versus immunity, script/native damage ordering and execute proxy attribution', 'Native Aegis/Reincarnation buff removal and invisible-ability versus buff distinction', 'Native spin animation precedence, short-effect lifetime and 3D FlareTarget2 audio behavior']}
