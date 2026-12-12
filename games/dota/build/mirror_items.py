import re

from economy_data import integer, rawcode
from extract import string_sections
from jakiro_data import original_effect, projectile_data


def checked(source, pattern):
    match = re.search(pattern, source)
    if not match:
        raise ValueError('Illusion item source changed: ' + pattern)
    return match


def profile(combat, ability):
    row = combat.tables['AbilityData'][ability]
    fields = combat.ability_func[ability]
    split = row['code'] == 'AOmi'
    if not split and row['code'] != 'AIil':
        raise ValueError('Expected native illusion activator: ' + ability)
    buff = row['BuffID1']
    result = {
        'abilityId': ability, 'code': row['code'], 'targetTypes': row['targs1'].split(','), 'buff': buff,
        'castRange': integer(row.get('Rng1', 0)), 'radius': integer(row['Area1']),
        'manaCostHundredths': integer(row.get('Cost1', 0), 100), 'cooldownMs': integer(row.get('Cool1', 0), 1000),
        'durationMs': integer(row['HeroDur1'], 1000), 'unitDurationMs': integer(row['Dur1'], 1000),
        'outgoingBasisPoints': integer(row['DataB1' if split else 'DataA1'], 10000),
        'incomingBasisPoints': integer(row['DataC1' if split else 'DataB1'], 10000),
        'images': integer(row['DataA1']) if split else 1,
        'targetArt': original_effect(combat, fields['Targetart'], fields.get('Targetattach') or 'origin'),
        'death': original_effect(combat, combat.ability_func[buff]['Specialart']),
    }
    if split:
        result.update(splitMs=integer(row['DataD1'], 1000), caster=original_effect(combat, fields['Specialart']),
                      missile=projectile_data(combat, ability))
    result['effects'] = list(dict.fromkeys(value['model'] for value in result.values() if isinstance(value, dict) and value.get('model')))
    return result


def rune_profile(combat):
    entry, activate = combat.function('GOO'), combat.function('G1O')
    rune = rawcode(checked(entry, r'GetItemTypeId\(BA1\)==(\d+) then\ncall G1O\(SFI,BA1\)')[1])
    proxy = rawcode(checked(activate, r'CreateUnit\(GetOwningPlayer\(u\),(\d+),x,y,0\)')[1])
    abilities = checked(activate, r'UNIT_TYPE_MELEE_ATTACKER\)==true then\ncall UnitAddAbility\(I01,(\d+)\)\nelse\ncall UnitAddAbility\(I01,(\d+)\)')
    orders = re.findall(r'IssueTargetOrderById\(I01,(\d+),u\)', activate)
    if rune != 'I007' or not orders or len(set(orders)) != 1:
        raise ValueError('Illusion rune activation changed')
    result = {'id': rune, 'proxy': proxy, 'orderId': integer(orders[0]), 'sourceFunctions': ['GOO', 'G1O']}
    for name, ability in zip(['melee', 'ranged'], abilities.groups()):
        result[name] = profile(combat, rawcode(ability))
        result[name]['images'] = len(orders)
    return result


def manta_fields(combat, item):
    names = 'B11 SCI SBI KQO KPO NMO NLO VBO F71 NNI ERO EPO ETO'.split()
    bodies = {name: combat.function(name) for name in names}
    gate = checked(bodies['B11'], r'SCI\(GetTriggerUnit\(\),(\d+),([\d.]+)\)')
    for key in ['A0B8', 'A1WE']:
        token = str(int.from_bytes(key.encode('ascii'), 'big'))
        if token not in bodies['B11'] or token not in bodies['KQO']:
            raise ValueError('Manta split or shield gate missing: ' + key)
    shield_item = rawcode(checked(bodies['NLO'], r'F71\(P7I,(\d+)\)')[1])
    shield_ability = combat.tables['ItemData'][shield_item]['abilList']
    shield_markers = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])]
    aura, = [value for value in item['passives'] if value['type'] == 'selfSpeedAura']
    if 'E81==VM0 or E81==VN0' not in bodies['NMO'] or 'if ETO(u)==true then' not in bodies['ERO']:
        raise ValueError('Manta inventory aliases changed')
    return {
        'sourceFunctions': names, 'gateKey': integer(gate[1]), 'gateMs': integer(gate[2], 1000),
        'shieldKey': integer(checked(bodies['KPO'], r'GetHandleId\(SFI\)\),\((\d+)\),\(true\)')[1]),
        'shieldMs': integer(checked(bodies['NMO'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000),
        'shieldItem': shield_item, 'shieldAbility': shield_ability, 'shieldMarkers': shield_markers,
        'shieldBuff': combat.tables['AbilityData'][shield_ability]['BuffID1'],
        'rangedTypes': [rawcode(value) for value in re.findall(r'id==(\d+)', bodies['ETO'])],
        'aura': {'ability': aura['abilityId'], 'moveBasisPoints': aura['moveBasisPoints'], 'attackBasisPoints': aura['attackBasisPoints']},
    }


def build_mirror_items(combat, catalog):
    for category in ['Item', 'Common']:
        for ident, row in string_sections(combat.read('Units\\' + category + 'AbilityFunc.txt')).items():
            combat.ability_func.setdefault(ident, row)
    result = {}
    for ident, ability in [('I09F', 'A0B8'), ('I0MU', 'A1WE'), ('I0KS', 'A1ML')]:
        item = catalog[ident]
        if item['abilities'][0] != ability or not item['usable'] or item['nativeAbilities'][ability] != combat.tables['AbilityData'][ability]:
            raise ValueError('Native illusion item identity changed: ' + ident)
        active = profile(combat, ability)
        manta = active['code'] == 'AOmi'
        active.update(type='mirror', family='mirror', kind='manta' if manta else 'wand', target='self' if manta else 'unit',
                      managesVisuals=True, nativeRuntimeObserved=False, sourceFunctions=[],
                      pendingNativeChecks=['Native illusion positioning, attribute and passive inheritance, target admission and damage rounding'])
        if manta:
            active.update(manta_fields(combat, item))
            active['pendingNativeChecks'].append('AOmi dispel classes, timing relative to inventory events, and KQO NLO shield restoration')
        if ident == 'I09F':
            rune = rune_profile(combat)
            active['illusionRune'] = rune
            active['effects'] = list(dict.fromkeys([*active['effects'], *rune['melee']['effects'], *rune['ranged']['effects']]))
            active['sourceFunctions'].extend(rune['sourceFunctions'])
            active['pendingNativeChecks'].append('G1O twin proxy order staggering and measured native 75 second lifetime')
        if not manta:
            active['pendingNativeChecks'].append('A1ML enemy type mask and 80 second ability cooldown differ from the item string')
        result[ident] = active
    return result
