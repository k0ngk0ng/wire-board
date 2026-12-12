import re

from economy_data import integer, rawcode
from extract import string_sections
from global_entry_data import attach_global_entry_profiles, build_global_entry
from natures_prophet_data import original_effect
from skywrath_mage_data import scepter_data


def source(body, pattern):
    result = re.search(pattern, body)
    if not result:
        raise ValueError('Original Enchantress script differs at ' + pattern)
    return result


def original_buff(combat, code):
    profile = combat.ability_func[code]
    return original_effect(combat, profile['Targetart'], profile.get('Targetattach', 'origin'))


def impetus_damage(bodies):
    packet = source(bodies['P6I'], r'elseif P9I==3 then\ncall UnitDamageTarget\(P7I,P8I,PAI,(true|false),(true|false),(\w+),(\w+),')
    return {'attack': packet[1] == 'true', 'ranged': packet[2] == 'true', 'attackType': packet[3], 'damageType': packet[4]}


def impetus_text(bodies):
    call = source(bodies['FH3'], r'UYI\("\+"\+I2S\(R2I\(d\)\),([\d.]+),GetTriggerUnit\(\),([\d.]+),(\d+),(\d+),(\d+),(\d+)\)')
    body = bodies['UYI']
    if 'SetTextTagColor(tt,r,g,b,a)' not in body or 'SetTextTagLifespan(tt,M5I)' not in body or 'IsUnitVisible(UXI,GetLocalPlayer())' not in body:
        raise ValueError('Impetus combat text mapping changed')
    return {
        'lifetimeMs': integer(call[1], 1000),
        'fontSizeMillionths': integer(call[2], 1000000),
        'colorRgba': [integer(value) for value in call.groups()[2:]],
        'height': integer(source(body, r'SetTextTagPosUnit\(tt,UXI,(\d+)\)')[1]),
        'velocityMillionths': [integer(value, 1000000) for value in source(body, r'SetTextTagVelocity\(tt,([\d.]+),([\d.]+)\)').groups()],
        'fadeMs': integer(source(body, r'SetTextTagFadepoint\(tt,([\d.]+)\)')[1], 1000),
        'visibility': 'source-visible-to-local-or-observer'
    }


def upgrade_profile(combat, bodies, skills, upgraded):
    profile = scepter_data(combat, bodies, 'Emoo', skills[3], upgraded)
    upgrade = rawcode(source(bodies['X8O'], r'FR0\[KL0\]and GetUnitTypeId\(SFI\)==1164799855 then\ncall SetPlayerTechResearched\(GetOwningPlayer\(SFI\),(\d+),1\)')[1])
    row = combat.tables['UpgradeData'][upgrade]
    if row['effect1'] != 'ratr' or upgrade != combat.tables['UnitBalance']['Emoo']['upgrades'] or profile['holderItem'] != 'I0MP':
        raise ValueError('Unexpected Enchantress Scepter range upgrade')
    return {'itemIds': [profile['holderItem'], *(value for value in profile['itemIds'] if value != profile['holderItem'])], 'ability': profile['ability'], 'book': profile['book'], 'replacement': profile['upgrade'], 'upgrade': upgrade, 'bonusRange': integer(row['base1'])}


def build_enchantress(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for code, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(code, row)
    names = 'WF1 XW1 F83 F93 XH1 FL3 FY3 FK3 FJ3 QSI IA1 XZ1 FE3 FD3 FB3 FA3 IC1 CI1 XV1 FX3 FW3 FV3 FZ3 FH3 FG3 FF3 UYI P6I X8O ED1 EH1 EF1 P25 main'.split()
    bodies = {name: combat.function(name) for name in names}
    points = combat.tables['UnitData']['Emoo']['points']
    triggers = re.findall(r'call ExecuteFunc\("(\w+)"\)', bodies['WF1'].split('elseif(WG1==' + points + ')then\n')[1].split('elseif')[0])
    if triggers != ['XH1', 'XZ1', 'XV1', 'XW1']:
        raise ValueError('Original Aiushtha trigger dispatch changed')
    raw = combat.tables['UnitAbilities']['Emoo']['heroAbilList'].split(',')
    skills = sorted((code for code in raw if code != 'Aamk'), key=lambda code: integer(combat.ability_func[code]['Buttonpos'].split(',')[0]))
    orbs = [rawcode(number) for number in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['FG3'])]
    if skills != ['A0DW', 'A0DX', 'A01B', 'A0DY'] or orbs != ['A0DY', 'A1WB'] or 'call RZ5(1093682265,1093752642)' not in bodies['P25']:
        raise ValueError('Original Enchantress commands or Scepter alias changed')
    abilities = {code: combat.ability(code) for code in [*skills, orbs[1]]}
    passive, enchant, attendants, impetus, upgraded = abilities.values()
    for ability, target in zip(abilities.values(), ['passive', 'unit', 'none', 'unit', 'unit'], strict=True):
        ability['kind'] = 'passive' if target == 'passive' else 'active'
        ability['target'] = target
        profile = combat.ability_func[ability['id']]
        if 'Orderon' in profile:
            ability['autocast'] = {'on': profile['Orderon'], 'off': profile['Orderoff']}
    if 'EVENT_PLAYER_UNIT_ATTACKED' not in bodies['XW1'] or 'EVENT_PLAYER_UNIT_SPELL_EFFECT' not in bodies['XW1'] or 'IssueTargetOrder(I01,"acidbomb",P8I)' not in bodies['F93']:
        raise ValueError('Untouchable trigger source changed')
    proxy = rawcode(source(bodies['F93'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),GetUnitX\(P8I\),GetUnitY\(P8I\),0\)')[1])
    code = rawcode(source(bodies['F93'], r'IA1\(I01,\((\d+)\)\)')[1])
    acid = combat.tables['AbilityData'][code]
    if acid['code'] != 'ANab' or acid['targs1'] != 'air,enemies,ground,neutral,organic':
        raise ValueError('Unexpected Untouchable effect')
    for rank in passive['levels']:
        index = str(rank['rank'])
        rank.update({'attackSlowBasisPoints': -integer(acid['DataB' + index], 10000), 'durationMs': integer(acid['HeroDur' + index], 1000), 'unitDurationMs': integer(acid['Dur' + index], 1000)})
    passive.update({'proxy': combat.unit(proxy), 'castAbility': code, 'buff': acid['BuffID1'], 'art': original_buff(combat, acid['BuffID1']), 'scriptFunctions': 'XW1 F83 F93'.split()})
    slow = enchant['nativeFields']
    life = source(bodies['FK3'], r'UnitApplyTimedLife\(P8I,(\d+),(\d+)\)')
    if slow['code'] != 'Aslo' or 'SetUnitOwner(P8I,GetOwningPlayer(P7I),true)' not in bodies['FK3'] or 'call QSI(P8I)' not in bodies['FK3'] or 'UNIT_STATE_MAX_MANA' not in bodies['QSI']:
        raise ValueError('Unexpected Enchant ownership or mana transfer')
    for rank in enchant['levels']:
        index = str(rank['rank'])
        rank.update({'moveSlowBasisPoints': integer(slow['DataA' + index], 10000), 'unitDurationMs': integer(slow['Dur' + index], 1000)})
    enchant.update({
        'buff': rawcode(source(bodies['FJ3'], r'UnitRemoveAbility\(P8I,(\d+)\)')[1]),
        'art': original_buff(combat, slow['BuffID1']),
        'casterArt': original_effect(combat, combat.ability_func[skills[1]]['Casterart']),
        'removeSlowMs': integer(source(bodies['FK3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000),
        'nativeAbilities': [rawcode(code) for code in re.findall(r'IA1\(P8I,(\d+)\)', bodies['FK3'])],
        'excludedTypes': [rawcode(code) for code in re.findall(r'GetUnitTypeId\(u\)!=(\d+)', bodies['FY3'])],
        'lifeMs': integer(life[2], 1000),
        'lifeBuff': rawcode(life[1]),
        'scriptFunctions': 'XH1 FL3 FY3 FK3 FJ3 IA1 QSI'.split()
    })
    swarm = attendants['nativeFields']
    formula = source(bodies['FD3'], r'exitwhen i>\((\d+)\+(\d+)\*GetUnitAbilityLevel\(P7I,(\d+)\)\)')
    if swarm['code'] != 'AUls' or rawcode(formula[3]) != skills[2] or 'GroupPickRandomUnit(g)' not in bodies['FB3'] or 'UNIT_STATE_MAX_LIFE' not in bodies['FA3']:
        raise ValueError('Unexpected Nature’s Attendants controller')
    for rank in attendants['levels']:
        index = str(rank['rank'])
        count = integer(formula[1]) + rank['rank'] * integer(formula[2])
        if count != integer(swarm['DataA' + index]) or swarm['UnitID' + index] != swarm['UnitID1']:
            raise ValueError('Original AUls count and scripted healers differ')
        rank.update({'count': count, 'intervalMs': integer(swarm['DataB' + index], 1000)})
    attendants.update({
        'wisp': combat.unit(swarm['UnitID1']),
        'radius': integer(source(bodies['FB3'], r'GetUnitY\(P7I\),(\d+),Condition\(function FA3\)')[1]),
        'periodMs': integer(source(bodies['FD3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
        'pulses': integer(source(bodies['FB3'], r'if QX2>(\d+) then')[1]) + 1,
        'heal': integer(source(bodies['FB3'], r'GetUnitState\(WH1,UNIT_STATE_LIFE\)\+(\d+)')[1]),
        'excludedMarker': rawcode(source(bodies['FA3'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'allowedAncientTypes': [rawcode(code) for code in re.findall(r'C11==(\d+)', bodies['CI1'])],
        'scriptFunctions': 'XZ1 FE3 FD3 FB3 FA3 CI1 IC1'.split()
    })
    coefficient = source(bodies['FH3'], r'set d=\(([\d.]+)\+([\d.]+)\*I2R\(FG3\(GetEventDamageSource\(\)\)\)\)\*IT3')
    marker = rawcode(source(bodies['FH3'], r'UnitRemoveAbility\(GetTriggerUnit\(\),(\d+)\)')[1])
    if 'P6I(GetEventDamageSource(),GetTriggerUnit(),3,d)' not in bodies['FH3'] or 'IsUnitIllusion(P7I)==false' not in bodies['FZ3']:
        raise ValueError('Original Impetus damage listener changed')
    for orb in [impetus, upgraded]:
        profile = combat.ability_func[orb['id']]
        if orb['nativeFields']['code'] != 'AEpa' or set(orb['nativeFields']['BuffID1'].split(',')) != {marker} or any('OrderId("' + value + '")' not in bodies['FV3'] for value in orb['autocast'].values()):
            raise ValueError('Unexpected Impetus orders or buff marker')
        for rank in orb['levels']:
            rank['damageBasisPoints'] = integer(coefficient[1], 10000) + rank['rank'] * integer(coefficient[2], 10000)
        orb.update({
            'animation': profile['Animnames'],
            'buff': marker,
            'art': original_buff(combat, marker),
            'distanceCap': integer(source(bodies['FH3'], r'GetUnitY\(GetEventDamageSource\(\)\)\),(\d+)\)')[1]),
            'projectile': {'model': combat.resource(profile['Missileart']), 'speed': integer(profile['Missilespeed']), 'arcBasisPoints': integer(profile['Missilearc'], 10000), 'homing': profile['MissileHoming'] == '1'},
            'floatingText': impetus_text(bodies),
            'damageProfile': impetus_damage(bodies),
            'scriptFunctions': 'XV1 FX3 FW3 FV3 FZ3 FH3 FG3 FF3 UYI P6I X8O'.split()
        })
    impetus['scepter'] = upgrade_profile(combat, bodies, skills, upgraded['id'])
    unit = combat.unit('Emoo')
    combat.resource(unit['model'][:-4] + '_portrait.mdx')
    taverns = {entry['type'] for entry in combat.scene['units'] if 'Emoo' in combat.func.get(entry['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Unexpected Enchantress tavern')
    spec = {'key': 'enchantress', 'id': 'Emoo', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['Emoo']['Buttonpos'].split(',')]}
    kit = {'heroSpec': spec, 'abilities': abilities, 'hasScepterUpgrade': True, 'explicitSounds': {}, 'nativeRuntimeObserved': False, 'pendingNativeChecks': [
        'Untouchable proxy timing against the first attack swing and native immunity and dispel interactions',
        'Aslo target priority during automatic casting, 10ms cleanup phase, and converted neutral ability commands',
        'AUls native steering, return and retirement of individual u00I units versus the independent FB3 healing callbacks',
        'AEpa and B03U placement, simultaneous attack modifiers, R00J item removal and exact native binary32 distance truncation'
    ]}
    attach_global_entry_profiles(kit, build_global_entry(combat))
    kit['resources'] = sorted(combat.resources - before)
    return kit
