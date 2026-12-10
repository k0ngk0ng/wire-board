import re

from economy_data import clean, integer, rawcode
from extract import string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Lich original script changed: ' + pattern)
    return match


def buff_data(combat, ident):
    functions = combat.ability_func.get(ident, {})
    result = {'id': ident, 'attachment': clean(functions.get('Targetattach', 'origin'))}
    for source, destination in [('Buffart', 'icon'), ('Targetart', 'model'), ('Specialart', 'specialModel')]:
        if functions.get(source):
            result[destination] = combat.resource(functions[source])
    result['specialAttachment'] = clean(functions.get('Specialattach', 'origin'))
    return result


def raw_ids(body, pattern):
    return [rawcode(value) for value in re.findall(pattern, body)]


def build_lich(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for ident, row in string_sections(combat.read('Units\\CommonAbility' + suffix + '.txt')).items():
            destination.setdefault(ident, row)
    names = ['SA4', 'SB4', 'SE4', 'SF4', 'SG4', 'SJ4', 'SL4', 'SM4', 'SN4', 'SX4', 'SY4', 'SH4', 'SV4', 'SW4', 'C81', 'CI1', 'CU1', 'DO1', 'ALO', 'AKO', 'SQI', 'B81', 'RWI', 'RXI', 'RYI', 'ED1', 'EF1', 'EH1', 'F9O', 'main', 'NNI', 'IC1', 'RKI']
    bodies = {name: combat.function(name) for name in names}
    skill_ids = ['A07F', 'A08R', 'A053', 'A05T']
    abilities = {ident: combat.ability(ident) for ident in skill_ids}
    for ident, ability in abilities.items():
        ability.update({'target': 'unit', 'kind': 'active', 'targetTypes': combat.tables['AbilityData'][ident]['targs1'].split(',')})
        functions = combat.ability_func[ident]
        if functions.get('Orderon'):
            ability['autocast'] = {'onOrder': functions['Orderon'], 'offOrder': functions['Orderoff'], 'onIcon': combat.resource(functions['Art']), 'offIcon': combat.resource(functions['Unart']), 'defaultEnabled': ident in combat.tables['UnitAbilities']['Ulic'].get('auto', '').split(','), 'tooltip': clean(combat.ability_strings[ident].get('Untip', '')), 'nativeSelectionObserved': False}
    nova = abilities['A07F']
    row = combat.tables['AbilityData']['A07F']
    cold = buff_data(combat, row['BuffID1'])
    cold_move = integer(combat.misc['FrostMoveSpeedDecrease'], 10000)
    cold_attack = integer(combat.misc['FrostAttackSpeedDecrease'], 10000)
    nova.update({'coldBuff': cold, 'effect': {'model': combat.resource(combat.ability_func['A07F']['Effectart']), 'attachment': 'origin'}, 'magicImmuneBuffs': raw_ids(bodies['RKI'], r'GetUnitAbilityLevel\(u,(\d+)\)')})
    for level in nova['levels']:
        rank = str(level['rank'])
        level.update({'targetDamage': integer(row['DataB' + rank]), 'novaDamage': integer(row['DataA' + rank]), 'moveSlowBasisPoints': cold_move, 'attackSlowBasisPoints': cold_attack, 'damageType': 'magic'})
    armor = abilities['A08R']
    armor_id = rawcode(require_match(bodies['SF4'], r'call IA1\(P8I,(\d+)\)')[1])
    armor_row = combat.tables['AbilityData'][armor_id]
    slow_id = raw_ids(bodies['SB4'], r'(?:local integer |set )SC4=(\d+)')[-1]
    slow_buff = raw_ids(bodies['SB4'], r'(?:local integer |set )SD4=(\d+)')[-1]
    slow_row = combat.tables['AbilityData'][slow_id]
    shield_ms = integer(require_match(bodies['SF4'], r'local integer DC1=(\d+)')[1], 1000)
    for level in armor['levels']:
        level.update({'armorHundredths': integer(armor_row['DataA' + str(level['rank'])], 100), 'nativeBuffMs': level['durationMs'], 'shieldMs': shield_ms})
    armor.update({'armorAbility': armor_id, 'nativeBuff': buff_data(combat, combat.tables['AbilityData']['A08R']['BuffID1']), 'pollMs': integer(require_match(bodies['SF4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'pollComparison': 'strictlyAfter', 'retaliation': {'ability': slow_id, 'buff': buff_data(combat, slow_buff), 'moveSlowBasisPoints': -integer(slow_row['DataA1'], 10000), 'attackSlowBasisPoints': -integer(slow_row['DataB1'], 10000), 'heroDurationMs': integer(require_match(bodies['SB4'], r'set DC1=([\d.]+)')[1], 1000), 'unitDurationMs': integer(require_match(bodies['SB4'], r'local real DC1=([\d.]+)')[1], 1000), 'expiryStampLeadMs': integer(require_match(bodies['SB4'], r'\+DC1-([\d.]+)')[1], 1000)}, 'unusedRangedSlow': {'ability': 'A2U2', 'nativeFields': combat.tables['AbilityData']['A2U2']}, 'scriptFunctions': ['SA4', 'SB4', 'SE4', 'SF4', 'SG4']})
    ritual = abilities['A053']
    conversion = require_match(bodies['SM4'], r'GetUnitState\(P8I,UNIT_STATE_LIFE\)\*\(SUI\*([\d.]+)\+([\d.]+)\)')
    for level in ritual['levels']:
        level['manaConversionBasisPoints'] = integer(conversion[1], 10000) * level['rank'] + integer(conversion[2], 10000)
    radii = require_match(bodies['SJ4'], r'GetUnitY\(P8I\),(\d+)\+(\d+),Condition')
    overrides = {rawcode(ident): integer(value) for ident, value in re.findall(r'call AXO\((\d+),(\d+)\)', bodies['main'])}
    combat.function('AXO')
    maximum_level = integer(require_match(bodies['SQI'], r'elseif SUI<=(\d+) then')[1])
    early_values = [integer(value) for value in re.findall(r'(?m)^return (\d+)$', bodies['SQI'])]
    levels = [early_values[level - 1] if level <= len(early_values) else (5 * level * level + 17 * level + 28) // 2 for level in range(1, maximum_level + 1)]
    text_id = rawcode(require_match(bodies['SL4'], r'GetObjectName\((\d+)\)')[1])
    ritual.update({'casterEffect': {'model': combat.resource(combat.ability_func['A053']['Casterart']), 'attachment': 'origin'}, 'targetEffect': {'model': combat.resource(combat.ability_func['A053']['TargetArt']), 'attachment': 'origin'}, 'excludedUnitTypes': raw_ids(bodies['RWI'] + '\n' + bodies['RXI'], r'GetUnitTypeId\(SWI\)==(\d+)'), 'experience': {'radius': integer(radii[1]) + integer(radii[2]), 'unitOverrides': overrides, 'levelValues': levels, 'maximumUnitLevel': maximum_level, 'summonedDenominator': 2, 'excludedCountHeroTypes': raw_ids(bodies['B81'], r'id==(\d+)'), 'allowedAncientHeroTypes': raw_ids(bodies['CI1'], r'C11==(\d+)'), 'excludedMarker': rawcode(require_match(bodies['CU1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'awardGuard': 'SY4 checks GetFilterUnit outside the group filter; literal null filter context does not exclude B81 from the award loop.', 'nativeFilterContextObserved': False}, 'manaText': {'label': clean(combat.strings.get(text_id, {}).get('Name', 'Mana')), 'heightThousandths': 30, 'colorPercent': [50, 75, 255, 15], 'velocityThousandths': [0, 35], 'fadeStartMs': 3000, 'lifetimeMs': 2500}, 'scriptFunctions': ['SJ4', 'SL4', 'SM4', 'SN4', 'SX4', 'SY4', 'ALO', 'AKO', 'SQI', 'AXO', 'B81', 'RWI', 'RXI', 'RYI', 'CU1', 'DO1', 'CI1']})
    chain = abilities['A05T']
    native = combat.tables['AbilityData']['A05T']
    damage_ability = rawcode(require_match(bodies['SH4'], r'call IA1\(I01,(\d+)\)')[1])
    damage_row = combat.tables['AbilityData'][damage_ability]
    normal_limit = integer(require_match(bodies['SV4'], r'local integer MKO=(\d+)')[1])
    upgraded_limit = integer(require_match(bodies['SV4'], r'set MKO=(\d+)')[1])
    dummy = rawcode(require_match(bodies['SV4'], r'set WF3=CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    movement = require_match(bodies['SH4'], r'GetUnitX\(WF3\)\+([\d.]+)\*Cos')
    step_ms = integer(require_match(bodies['SV4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000)
    arrival = integer(require_match(bodies['SH4'], r'GetUnitY\(P8I\)\)>(\d+) then')[1])
    for level in chain['levels']:
        rank = str(level['rank'])
        level.update({'damage': integer(damage_row['DataB' + rank]), 'nativeInterruptMs': integer(native['DataA' + rank], 1000), 'durationMs': integer(damage_row['HeroDur' + rank], 1000), 'moveSlowBasisPoints': cold_move, 'attackSlowBasisPoints': cold_attack})
    upgraded_id = rawcode(require_match(bodies['SV4'], r'if GetSpellAbilityId\(\)==(\d+) then')[1])
    upgraded = combat.ability(upgraded_id)
    for level in upgraded['levels']:
        rank = str(level['rank'] + 1)
        level.update({'damage': integer(damage_row['DataB' + rank]), 'nativeInterruptMs': integer(native['DataA' + str(level['rank'])], 1000), 'durationMs': integer(damage_row['HeroDur' + rank], 1000), 'moveSlowBasisPoints': cold_move, 'attackSlowBasisPoints': cold_attack})
    hero_number = int.from_bytes(b'Ulic', 'big')
    upgrade_ability = rawcode(require_match(bodies['EF1'], r'EE1==' + str(hero_number) + r' then\nreturn (\d+)')[1])
    upgrade_native = combat.tables['AbilityData'][upgrade_ability]
    upgrade_effect = combat.tables['AbilityData'][upgrade_native['DataA1']]
    if upgrade_effect['DataC1'] != 'A05T,' + upgraded_id:
        raise ValueError('Lich original Scepter spell replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    scepter_items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                scepter_items.append(ident)
    chain.update({'damageAbility': damage_ability, 'damageTargetTypes': damage_row['targs1'].split(','), 'coldBuff': cold, 'effect': nova['effect'], 'stepMs': step_ms, 'stepDistanceFixed': integer(movement[1], 256), 'arrivalDistanceFixed': arrival * 256, 'pauseTicks': integer(require_match(bodies['SH4'], r'\(720\),\((\d+)\)\)')[1]), 'bounceRadius': integer(require_match(bodies['SH4'], r'GetUnitY\(P8I\),(\d+),Condition')[1]), 'bounceLimit': normal_limit, 'maximumImpacts': normal_limit + 1, 'counterInitial': integer(require_match(bodies['SV4'], r'\(233\),\((\d+)\)\)')[1]), 'limitComparison': 'strictlyGreaterAfterImpact', 'excludedMarker': rawcode(require_match(bodies['C81'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'projectile': {'type': dummy, 'model': combat.resource(combat.tables['UnitUI'][dummy]['file'] + '.mdl'), 'height': integer(combat.tables['UnitData'][dummy]['moveHeight']), 'scale': combat.tables['UnitUI'][dummy]['modelScale']}, 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_ability, 'itemIds': sorted(set(scepter_items)), 'levels': upgraded['levels'], 'bounceLimit': upgraded_limit, 'maximumImpacts': upgraded_limit + 1, 'nativeFields': combat.tables['AbilityData'][upgraded_id], 'replacementFields': upgrade_effect}, 'scriptFunctions': ['SH4', 'SV4', 'SW4', 'C81', 'IC1', 'EF1', 'ED1', 'EH1', 'F9O', 'main']})
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Ulic' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Lich original tavern changed')
    return {'heroSpec': {'key': 'lich', 'id': 'Ulic', 'abilities': skill_ids, 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func['Ulic']['Buttonpos'].split(',')))}, 'abilities': abilities, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': ['Native AUfn/AUsl target admission and dummy cast scheduling', 'Native AUfn primary/area damage event count and ordering', 'AUfu 20 ms carrier buff original visual lifetime', 'Native AUfu/Ainf autocast target selection and activation behavior', 'SY4 GetFilterUnit context and AddHeroXP on B81 unit types', 'Native GroupPickRandomUnit enumeration identity and random distribution']}
