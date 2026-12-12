import re

from economy_data import integer, rawcode
from global_entry_data import attach_global_entry_profiles, build_global_entry
from natures_prophet_data import original_effect
from skywrath_mage_data import scepter_data


def source(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Original Chen script differs at ' + pattern)
    return match


def rect_center(body, name):
    values = [integer(value) for value in source(body, r'(?m)^set ' + name + r'=Rect\(([^)]+)\)')[1].split(',')]
    return [(values[0] + values[2]) // 2, (values[1] + values[3]) // 2]


def damage_text(bodies):
    call = source(bodies['AL3'], r'UYI\(I2S\(R2I\(DH1\)\),([\d.]+),P8I,([\d.]+),(\d+),(\d+),(\d+),(\d+)\)')
    body = bodies['UYI']
    if 'SetTextTagColor(tt,r,g,b,a)' not in body or 'IsUnitVisible(UXI,GetLocalPlayer())' not in body:
        raise ValueError('Original Test of Faith text mapping changed')
    return {
        'lifetimeMs': integer(call[1], 1000),
        'fontSizeMillionths': integer(call[2], 1000000),
        'colorRgba': [integer(value) for value in call.groups()[2:]],
        'height': integer(source(body, r'SetTextTagPosUnit\(tt,UXI,(\d+)\)')[1]),
        'velocityMillionths': [integer(value, 1000000) for value in source(body, r'SetTextTagVelocity\(tt,([\d.]+),([\d.]+)\)').groups()],
        'fadeMs': integer(source(body, r'SetTextTagFadepoint\(tt,([\d.]+)\)')[1], 1000),
        'visibility': 'source-visible-to-local-or-observer'
    }


def build_penitence(combat, bodies, ability):
    script = bodies['B13']
    coefficient = source(script, r'GetEventDamage\(\)\*\(([\d.]+)\+([\d.]+)\*SUI\)')
    duration = integer(source(bodies['B23'], r'TriggerRegisterTimerEvent\(t,(\d+)\+SUI,false\)')[1])
    packet = source(bodies['P6I'], r'elseif P9I==3 then\ncall UnitDamageTarget\(P7I,P8I,PAI,(true|false),(true|false),(\w+),(\w+),')
    if 'DisableTrigger(t)\ncall P6I(GetEventDamageSource(),GetTriggerUnit(),3,BO3)\ncall EnableTrigger(t)' not in script:
        raise ValueError('Original Penitence damage listener changed')
    fields = ability['nativeFields']
    for rank in ability['levels']:
        index = str(rank['rank'])
        rank.update({
            'damageBasisPoints': integer(coefficient[1], 10000) + rank['rank'] * integer(coefficient[2], 10000),
            'moveSlowBasisPoints': integer(fields['DataC' + index], 10000),
            'watchMs': 1000 * (duration + rank['rank']),
            'unitDurationMs': integer(fields['Dur' + index], 1000)
        })
    art = source(bodies['B23'], r'AddSpecialEffectTarget\("([^"]+)",P7I,"(\w+)"\)')
    buff = combat.ability_func[fields['BuffID1']]
    profile = combat.ability_func[ability['id']]
    ability.update({
        'thresholdHundredths': integer(source(script, r'GetEventDamage\(\)>(\d+)')[1], 100),
        'damageProfile': {'attack': packet[1] == 'true', 'ranged': packet[2] == 'true', 'attackType': packet[3], 'damageType': packet[4]},
        'projectile': {'model': combat.resource(profile['Missileart']), 'speed': integer(profile['Missilespeed']), 'arcBasisPoints': integer(profile['Missilearc'], 10000), 'homing': profile.get('MissileHoming') == '1'},
        'casterArt': original_effect(combat, art[1], art[2]),
        'buff': fields['BuffID1'],
        'art': original_effect(combat, buff['Targetart'], buff['Targetattach']),
        'attachments': [buff['Targetattach' + (str(i) if i else '')] for i in range(integer(buff['Targetattachcount']))],
        'scriptFunctions': 'X41 B33 B23 B13 P6I'.split()
    })


def build_faith(combat, bodies, faith, recall):
    cast = bodies['AL3']
    limits = source(cast, r'GetRandomInt\((\d+)\*AK3,(\d+)\*AK3\)')
    packet = source(cast, r'UnitDamageTargetBJ\(AW3,P8I,DH1,(\w+),(\w+)\)')
    library = combat.read(r'scripts\Blizzard.j').decode('latin1')
    function = source(library, r'function UnitDamageTargetBJ takes [\s\S]*?endfunction')[0]
    flags = source(function, r'UnitDamageTarget\(whichUnit, target, amount, (true|false), (true|false), whichAttack, whichDamage')
    for rank in faith['levels']:
        rank.update({'minimum': integer(limits[1]) * rank['rank'], 'maximum': integer(limits[2]) * rank['rank']})
    hit = source(cast, r'AddSpecialEffectTargetUnitBJ\("(\w+)",P8I,"([^"]+)"\)')
    faith.update({
        'damageProfile': {'attack': flags[1] == 'true', 'ranged': flags[2] == 'true', 'attackType': packet[1], 'damageType': packet[2]},
        'floatingText': damage_text(bodies),
        'art': original_effect(combat, hit[2], hit[1]),
        'scriptFunctions': 'X71 AH3 AL3 AN3 NNI UYI'.split()
    })
    delay = integer(source(bodies['AY3'], r'TriggerRegisterTimerEvent\(t,(\d+)-AK3,false\)')[1])
    for rank in recall['levels']:
        rank['delayMs'] = 1000 * (delay - rank['rank'])
    target = source(bodies['AY3'], r'AddSpecialEffectTarget\("([^"]+)",u,"(\w+)"\)')
    marker = source(bodies['AV3'], r'SCI\(u,(\d+),(\d+)\)')
    if 'SetUnitPosition(u,GetUnitX(AW3),GetUnitY(AW3))' not in bodies['AV3'] or 'SetUnitPositionLoc(P8I,AM3)' not in cast:
        raise ValueError('Original Test of Faith return branches changed')
    recall.update({
        'art': original_effect(combat, target[1], target[2]),
        'cancelSpells': [rawcode(code) for code in re.findall(r'IB1==(\d+)', bodies['E31'])],
        'destinations': [rect_center(bodies['main'], name) for name in re.findall(r'set AM3=GetRectCenter\((\w+)\)', cast)],
        'preventMarker': rawcode(source(bodies['AV3'], r'GetUnitAbilityLevel\(u,(\d+)\)==0')[1]),
        'preventKey': integer(source(bodies['AV3'], r'GetHandleId\(u\)\),\((\d+)\)')[1]),
        'transportKey': integer(marker[1]),
        'markerMs': integer(marker[2], 1000),
        'scriptFunctions': 'X71 AH3 AN3 AL3 AY3 AV3 E31 TII SCI SBI AZ3'.split()
    })


def build_persuasion(combat, bodies, ordinary, upgraded):
    proxy = rawcode(source(bodies['AU3'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),GetUnitX\(P8I\)')[1])
    charm = rawcode(source(bodies['AU3'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    table = combat.tables['AbilityData']
    profile = combat.ability_func[charm]
    marks = re.findall(r'if\(AK3==(\d+)\)then\nset AR3=(\d+)\ncall IA1\(AQ3,(\d+)\)', bodies['AP3'])
    if table[charm]['code'] != 'ANch' or profile['Order'] != 'charm' or 'IssueTargetOrder(I01,"charm",P8I)' not in bodies['AU3'] or 'GroupPickRandomUnit(Z51)' not in bodies['AT3'] or 'call KillUnit(GB2)' not in bodies['AT3']:
        raise ValueError('Unexpected Holy Persuasion proxy or group cap')
    for ability in [ordinary, upgraded]:
        for rank, (index, capacity, ability_id) in zip(ability['levels'], marks, strict=True):
            life = rawcode(ability_id)
            if table[life]['code'] != 'AIml' or integer(index) != rank['rank']:
                raise ValueError('Holy Persuasion life bonus order changed')
            rank.update({'maxLevel': integer(table[charm]['DataA' + index]), 'lifeAbility': life, 'lifeBuff': table[life]['BuffID1'], 'capacity': integer(capacity), 'bonusLife': integer(table[life]['DataA1'])})
    maximum = min(rank['maxLevel'] for rank in ordinary['levels'])
    common = re.findall(r'IA1\(AQ3,(\d+)\)', bodies['AP3'].split('endif')[-1])
    excluded = [rawcode(code) for code in re.findall(r'GetUnitTypeId\(SWI\)==(\d+)', bodies['RWI'] + bodies['RXI'])]
    excluded.append(rawcode(source(bodies['AZ3'], r'GetUnitTypeId\(GetFilterUnit\(\)\)!=(\d+)')[1]))
    ordinary.update({
        'proxy': combat.unit(proxy),
        'castAbility': charm,
        'nativeAbilities': [rawcode(code) for code in common],
        'excludedTypes': excluded,
        'highLevels': {key: integer(row['level']) for key, row in combat.tables['UnitBalance'].items() if integer(row.get('level', 1)) > maximum},
        'art': original_effect(combat, profile['Targetart'], profile['Targetattach']),
        'scepter': {'ability': upgraded['id']},
        'scriptFunctions': 'X61 BI3 B03 AU3 AS3 AP3 AT3 AZ3 NNI RYI RWI RXI QSI IA1'.split()
    })


def build_chen(combat):
    before = set(combat.resources)
    names = 'WF1 X41 B33 B23 B13 P6I X51 B43 B53 B63 X61 BI3 B03 AU3 AS3 AP3 AT3 AZ3 RYI RWI RXI QSI IA1 X71 AH3 AN3 AL3 AY3 AV3 E31 TII SCI SBI NNI UYI EF1 EH1 ED1 P25 U81 main'.split()
    bodies = {name: combat.function(name) for name in names}
    points = combat.tables['UnitData']['H00A']['points']
    triggers = re.findall(r'call ExecuteFunc\("(\w+)"\)', bodies['WF1'].split('elseif(WG1==' + points + ')then\n')[1].split('elseif')[0])
    if triggers != ['X41', 'X51', 'X61', 'X71']:
        raise ValueError('Original Chen trigger dispatch changed')
    raw = combat.tables['UnitAbilities']['H00A']['heroAbilList'].split(',')
    skills = sorted((code for code in raw if code != 'Aamk'), key=lambda code: integer(combat.ability_func[code]['Buttonpos'].split(',')[0]))
    recall = rawcode(source(bodies['AN3'], r'IA1\(GetTriggerUnit\(\),(\d+)\)')[1])
    aliases = [rawcode(re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies[name])[1]) for name in ['B03', 'B43']]
    if skills != ['A0KM', 'A0LV', 'A28T', 'A0LT'] or aliases != ['A2YN', 'A1CS'] or recall != 'A2MC':
        raise ValueError('Original Holy Knight command positions or aliases changed')
    abilities = {code: combat.ability(code) for code in [*skills, recall, *aliases]}
    for code, ability in abilities.items():
        ability['target'] = 'none' if code in [skills[3], aliases[1]] else 'unit'
        ability['animation'] = combat.ability_func[code].get('Animnames', 'spell').split(',')[0]
    penitence, faith, persuade, hand = (abilities[code] for code in skills)
    build_penitence(combat, bodies, penitence)
    build_faith(combat, bodies, faith, abilities[recall])
    build_persuasion(combat, bodies, persuade, abilities[aliases[0]])
    scepter = scepter_data(combat, bodies, 'H00A', skills[3], aliases[1])
    if combat.tables['AbilityData'][scepter['upgrade']]['DataD1'] != skills[2] + ',' + aliases[0]:
        raise ValueError('Missing second Holy Knight Scepter replacement')
    formula = source(bodies['B63'], r'GetUnitStateSwap\(UNIT_STATE_LIFE,GB2\)\+(\d+)\+\((\d+)\*AK3\)')
    for code in [skills[3], aliases[1]]:
        for rank in abilities[code]['levels']:
            rank['heal'] = integer(formula[1]) + integer(formula[2]) * rank['rank']
    art = source(bodies['B63'], r'AddSpecialEffectTargetUnitBJ\("(\w+)",GB2,"([^"]+)"\)')
    global_profile = build_global_entry(combat)
    hand.update({
        'scepter': scepter,
        'heroThresholdHundredths': integer(source(bodies['B53'], r'UNIT_STATE_LIFE\)>(\d+)')[1], 100),
        'excludedType': rawcode(source(bodies['B63'], r'GetUnitTypeId\(GB2\)!=(\d+)')[1]),
        'heroBounds': global_profile['rect']['boundsFixed256'],
        'art': original_effect(combat, art[2], art[1]),
        'scriptFunctions': 'X51 B43 B53 B63 U81 ED1 EF1 EH1'.split()
    })
    unit = combat.unit('H00A')
    combat.resource(unit['model'][:-4] + '_portrait.mdx')
    taverns = {entry['type'] for entry in combat.scene['units'] if 'H00A' in combat.func.get(entry['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Unexpected Holy Knight tavern')
    spec = {'key': 'chen', 'id': 'H00A', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['H00A']['Buttonpos'].split(',')], 'auxiliaryAbilities': [{'command': 5, 'abilityId': recall, 'rankSlot': 1, 'cooldownSlot': 5}]}
    kit = {'heroSpec': spec, 'abilities': abilities, 'hasScepterUpgrade': True, 'explicitSounds': {}, 'nativeRuntimeObserved': False, 'pendingNativeChecks': [
        'ANdh missile hit, spell shield and two-hand attachment behavior independent of B13 trigger timing',
        'AV3 interruption matrix, ally Disable Help setting and native position resolution around a blocked destination',
        'Native ANch immunity matrix and AIml current HP adjustment, controlled neutral commands and zero-delay AT3 group order',
        'Original native cast, attachment death and random-stream timing relative to the platform frame'
    ]}
    attach_global_entry_profiles(kit, global_profile)
    kit['resources'] = sorted(combat.resources - before)
    return kit
