import re
import struct

from economy_data import clean, integer, rawcode
from extract import slk, string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Zeus original script changed: ' + pattern)
    return match


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    result = {'id': ident, 'attachment': clean(row.get('Targetattach', 'origin'))}
    for source, destination in [('Buffart', 'icon'), ('Targetart', 'model')]:
        if row.get(source):
            result[destination] = combat.resource(row[source])
    return result


def reveal_data(combat, ident, duration_ms):
    balance = combat.tables['UnitBalance'][ident]
    unit = combat.tables['UnitData'][ident]
    ids = combat.tables['UnitAbilities'][ident]['abilList'].split(',')
    detection = [(raw, combat.tables['AbilityData'][raw]) for raw in ids if combat.tables['AbilityData'][raw]['code'] == 'Atru']
    if len(detection) != 1 or balance['sight'] != balance['nsight']:
        raise ValueError('Zeus original reveal definition changed')
    raw, row = detection[0]
    return {'type': ident, 'radius': integer(balance['sight']), 'trueSightRadius': integer(row['Rng1']), 'trueSightAbility': raw, 'durationMs': duration_ms, 'fly': unit['movetp'] == 'fly', 'height': integer(unit['moveHeight']), 'nativeTrueSight': row, 'nativeAbilities': ids}


def effect_clip(combat, effect):
    data = combat.read(effect['model'])
    offset = 4
    while offset < len(data):
        kind, size = struct.unpack_from('<4sI', data, offset)
        if kind == b'SEQS' and size >= 132:
            cursor = offset + 8
            name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
            begin, end = struct.unpack_from('<II', data, cursor + 80)
            effect.update({'sequence': name, 'modelDurationMs': end - begin, 'nativeLifetimeObserved': False})
            return
        offset += 8 + size
    raise ValueError('Zeus original effect has no sequence')


def build_zeus(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['CH4', 'CX4', 'CY4', 'CZ4', 'CM4', 'CN4', 'CS4', 'CJ4', 'CK4', 'CL4', 'CD4', 'CE4', 'CF4', 'CG4', 'JT1', 'JR1', 'JP1', 'JQ1', 'WF1', 'UUI', 'PDI', 'PBI', 'AU1', 'AQ1', 'V51', 'RKI', 'NNI', 'IC1', 'CI1', 'P6I', 'ED1', 'EF1', 'EH1', 'F9O', 'main', 'StaticField_RawCode', 'StaticField_ArcLightningCode', 'StaticField_LightningCode', 'StaticField_WrathOfGodCode', 'StaticField_WrathOfGod2Code']
    bodies = {name: combat.function(name) for name in names}
    skills = ['A020', 'A2WQ', 'A0N5', 'A29G']
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_']
    lightning = {}
    for ident, row in slk(combat.read(r'Splats\LightningData.slk')).items():
        if ident in ['CLPB', 'CLSB']:
            lightning[ident] = {'type': ident, 'texture': combat.resource(row['Dir'].rstrip('\\') + '\\' + row['file']), 'segmentLength': integer(row['AvgSegLen']), 'width': integer(row['Width']), 'noiseBasisPoints': integer(row['NoiseScale'], 10000), 'uvScaleBasisPoints': integer(row['TexCoordScale'], 10000), 'color': [integer(row[channel]) for channel in ['R', 'G', 'B', 'A']], 'durationMs': integer(row['Duration'], 1000), 'nativeFields': row}
    if len(lightning) != 2:
        raise ValueError('Zeus original lightning types changed')
    blocked = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['RKI'])]
    immune_buffs = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['RKI'])]
    excluded_marker = rawcode(require_match(bodies['CX4'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    arc = abilities['A020']
    damage_ability = rawcode(require_match(bodies['CN4'], r'call IA1\(I01,(\d+)\)')[1])
    row = combat.tables['AbilityData'][damage_ability]
    functions = combat.ability_func[damage_ability]
    for level in arc['levels']:
        rank = str(level['rank'])
        level.update({'damage': integer(row['DataA' + rank]), 'targets': integer(row['DataB' + rank])})
    dummy = rawcode(require_match(bodies['CN4'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    follow_period = integer(require_match(bodies['CN4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000)
    follow_count = integer(require_match(bodies['CM4'], r'GetTriggerEvalCount\(t\)>(\d+)')[1])
    arc.update({'target': 'unit', 'kind': 'active', 'nativeDamageAbility': damage_ability, 'nativeDamageFields': row, 'outerNativeDamage': integer(combat.tables['AbilityData']['A020'].get('DataA1', 0)), 'outerNativeTargets': integer(combat.tables['AbilityData']['A020']['DataB1']), 'speed': integer(functions['Missilespeed']), 'damageLossBasisPoints': integer(row.get('DataC1', 0), 10000), 'projectile': combat.resource(functions['Missileart']), 'impactEffect': {'model': combat.resource(functions['Targetart']), 'attachment': 'origin'}, 'lightning': lightning, 'proxy': {'type': dummy, 'followPeriodMs': follow_period, 'followMs': (follow_count + 1) * follow_period, 'followCountComparison': 'strictlyGreater', 'lifetimeMs': integer(require_match(bodies['CN4'], r'UnitApplyTimedLife\(I01,\d+,([\d.]+)\)')[1], 1000)}, 'nativeTimingPending': True, 'simulationProfile': {'initialHit': 'distance-over-missile-speed', 'hopTiming': 'distance-over-missile-speed', 'selection': 'nearest-unvisited', 'nativeObserved': False}, 'scriptFunctions': ['CS4', 'CN4', 'CM4', 'JQ1']})
    bolt = abilities['A2WQ']
    damage = require_match(bodies['CK4'], r'local real PAI=(\d+)\+SUI\*(\d+)')
    extra = integer(require_match(bodies['CK4'], r'if SUI>=(\d+) then')[1])
    increment = integer(require_match(bodies['CK4'], r'set PAI=PAI\+(\d+)')[1])
    for level in bolt['levels']:
        level['damage'] = integer(damage[1]) + integer(damage[2]) * level['rank'] + (increment if level['rank'] >= extra else 0)
    stun_id = rawcode(require_match(bodies['UUI'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    stun_row = combat.tables['AbilityData'][stun_id]
    search = require_match(bodies['CK4'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+),Condition')
    bolt_dummy = rawcode(require_match(bodies['CK4'], r'set I01=CreateUnit\(GetOwningPlayer\(P7I\),(\d+),x,y')[1])
    bolt_duration = integer(require_match(bodies['CK4'], r'UnitApplyTimedLife\(I01,\d+,([\d.]+)\)')[1], 1000)
    visual_ability = rawcode(require_match(bodies['CK4'], r'call IA1\(I01,(\d+)\)')[1])
    visual_row = combat.tables['AbilityData'][visual_ability]
    visual_functions = combat.ability_func[visual_ability]
    bolt.update({'target': 'unit-or-point', 'kind': 'active', 'groundSearchRadius': integer(search[1]) + integer(search[2]), 'groundTargetHeroOnly': True, 'groundTargetRequiresVisibility': False, 'groundAllowedAncientTypes': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])], 'groundBlockedAbilityIds': blocked, 'excludedMarker': excluded_marker, 'damageDelayMs': integer(require_match(bodies['CK4'], r'PDI\(P7I,P8I,1,PAI,([\d.]+)\)')[1], 1000), 'stun': {'ability': stun_id, 'durationMs': integer(stun_row['HeroDur1'], 1000), 'buff': buff_data(combat, stun_row['BuffID1']), 'nativeFields': stun_row}, 'reveal': reveal_data(combat, bolt_dummy, bolt_duration), 'nativeVisualAbility': visual_ability, 'lightning': lightning, 'impactEffect': {'model': combat.resource(visual_functions['Targetart']), 'attachment': 'origin'}, 'emptyPointHelperType': rawcode(require_match(bodies['CK4'], r'set P8I=CreateUnit\(GetOwningPlayer\(P7I\),(\d+),x,y')[1]), 'nativeTimingPending': True, 'scriptFunctions': ['CL4', 'CK4', 'CJ4', 'UUI', 'PDI', 'PBI', 'AU1', 'AQ1', 'JP1']})
    field = abilities['A0N5']
    fraction = require_match(bodies['CZ4'], r'local real CW4=([\d.]+)\+([\d.]+)\*GetUnitAbilityLevel')
    for level in field['levels']:
        level['currentHealthBasisPoints'] = integer(fraction[1], 10000) + integer(fraction[2], 10000) * level['rank']
    field_effect = require_match(bodies['CZ4'], r'AddSpecialEffectTarget\("([^"]+)",GetEnumUnit\(\),"([^"]+)"\)')
    registration = require_match(bodies['WF1'], r'elseif\(WG1==2\)then\n([\s\S]*?)elseif')
    order = re.findall(r'ExecuteFunc\("(JT1|JR1|JP1|JQ1)"\)', registration[1])
    field.update({'target': 'passive', 'kind': 'passive', 'currentHealth': True, 'nonlethalClamp': False, 'radius': integer(require_match(bodies['CY4'], r'GroupEnumUnitsInRange\(Z51,x,y,(\d+),QL1\)')[1]), 'effect': {'model': combat.resource(field_effect[1].replace('\\\\', '\\')), 'attachment': field_effect[2]}, 'excludedMarker': excluded_marker, 'triggerAbilityIds': [rawcode(value) for value in re.findall(r'GetSpellAbilityId\(\)==\((\d+)\)', bodies['CH4'])], 'registrationOrder': order, 'nativeDamageProfile': {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': True}, 'nativeImmunityObserved': False, 'simulationBlocksSpellImmunity': True, 'nativeDispatcherOrderObserved': False, 'scriptFunctions': ['CH4', 'CX4', 'CY4', 'CZ4', 'JT1', 'WF1']})
    wrath = abilities['A29G']
    normal_offset = integer(require_match(bodies['CF4'], r'GetUnitAbilityLevel\(GetTriggerUnit\(\),1093810503\)\+(\d+)')[1])
    upgraded_offset = integer(require_match(bodies['CF4'], r'GetUnitAbilityLevel\(GetTriggerUnit\(\),1093810504\)\+(\d+)')[1])
    for level in wrath['levels']:
        level['damage'] = integer(visual_row['DataA' + str(level['rank'] + normal_offset)])
    upgraded_id = rawcode(require_match(bodies['CG4'], r'or GetSpellAbilityId\(\)==(\d+)')[1])
    upgraded = combat.ability(upgraded_id)
    for level in upgraded['levels']:
        level['damage'] = integer(visual_row['DataA' + str(level['rank'] + upgraded_offset)])
    hero_number = int.from_bytes(b'Hmbr', 'big')
    upgrade_ability = rawcode(require_match(bodies['EF1'], r'EE1==' + str(hero_number) + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][upgrade_ability]['DataA1']]
    if replacement['DataC1'] != 'A29G,' + upgraded_id:
        raise ValueError('Zeus original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    wrath_dummy = rawcode(require_match(bodies['CE4'], r'CreateUnit\(GetOwningPlayer\(FKI\),(\d+),x,y')[1])
    wrath_duration = integer(require_match(bodies['CE4'], r'UnitApplyTimedLife\(RMI,\d+,([\d.]+)\)')[1], 1000)
    wrath.update({'target': 'none', 'kind': 'active', 'excludedHeroTypes': [rawcode(value) for value in re.findall(r'id==(\d+)', bodies['V51'])], 'enumeratesDeadHeroes': 'IC1' not in bodies['CD4'], 'reveal': reveal_data(combat, wrath_dummy, wrath_duration), 'nativeVisualAbility': visual_ability, 'nativeDamageFields': visual_row, 'nativeDetectionTimingObserved': False, 'simulationRequiresExistingDetection': True, 'lightning': lightning, 'impactEffect': bolt['impactEffect'], 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_ability, 'levels': upgraded['levels'], 'itemIds': sorted(set(items)), 'replacementFields': replacement}, 'nativeTimingPending': True, 'scriptFunctions': ['CD4', 'CE4', 'CF4', 'CG4', 'V51', 'JR1', 'EF1', 'ED1', 'EH1', 'F9O', 'main']})
    common = {'blockedAbilityIds': blocked, 'immuneBuffs': immune_buffs, 'excludedMarker': excluded_marker}
    for ability in abilities.values():
        ability['admission'] = common
    for effect in [arc['impactEffect'], bolt['impactEffect'], field['effect']]:
        effect_clip(combat, effect)
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Hmbr' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Zeus original tavern changed')
    profile = combat.func['Hmbr']
    appearance = {'animationProperties': profile.get('animProps', '').split(), 'properNames': [clean(name) for name in combat.strings['Hmbr']['Propernames'].split(',')], 'nativeProfile': profile}
    return {'heroSpec': {'key': 'zeus', 'id': 'Hmbr', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, profile['Buttonpos'].split(',')))}, 'abilities': abilities, 'lightning': lightning, 'appearance': appearance, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': ['Native AOcl first/hop timing, target selection, visibility and proxy damage attribution', 'Native Static Field damage immunity and event/action ordering', 'Native new-dummy true sight/vision activation versus Wrath target admission', 'Native cast point plus ability Cast field timing', 'Native lightning noise/UV animation and effect lifecycle', 'Native proper-name pool selection and alternate portrait/animation observation']}
