import re

from chen_data import rect_center
from economy_data import integer, rawcode
from global_entry_data import attach_global_entry_profiles, build_global_entry
from natures_prophet_data import original_effect
from skywrath_mage_data import scepter_data


def source(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Original Geomancer source differs at ' + pattern)
    return match


def raw_constant(body):
    return rawcode(source(body, r'return (\d+)')[1])


def buff_art(combat, code):
    row = combat.ability_func[code]
    return original_effect(combat, row['Targetart'], row.get('Targetattach', 'origin'))


def build_net(combat, bodies, net, profile):
    cast, tick, check, apply = (bodies[name] for name in ['LA4', 'L94', 'L64', 'L74'])
    missile = raw_constant(bodies['Trap_Projectile'])
    proxy = rawcode(source(apply, r'CreateUnit\(GetOwningPlayer\(GetEnumUnit\(\)\),(\d+)')[1])
    ability = raw_constant(bodies['Trap_EffectCode'])
    row = combat.tables['AbilityData'][ability]
    marker = row['BuffID1'].split(',')[0]
    if row['code'] != 'Aens' or 'IssueTargetOrder(I01,"ensnare",GetEnumUnit())' not in apply or 'call KillUnit(IG1)' not in tick:
        raise ValueError('Unexpected Earthbind hit effect')
    radius = integer(source(bodies['L84'], r'GroupEnumUnitsInRange\(Z51,x,y,\((\d+)\)')[1])
    if radius != integer(source(bodies['Trap_Radius'], r'return (\d+)')[1]):
        raise ValueError('Earthbind script and radius constant disagree')
    net.update({
        'missile': combat.unit(missile),
        'proxy': combat.unit(proxy),
        'proxyAbility': ability,
        'buff': marker,
        'art': buff_art(combat, marker),
        'rootMs': integer(row['HeroDur1'], 1000),
        'unitRootMs': integer(row['Dur1'], 1000),
        'bounds': profile['rect']['boundsFixed256'],
        'margin': integer(source(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1]),
        'radius': radius,
        'scale': integer(source(cast, r'SetUnitScale\(IG1,(\d+),')[1]),
        'periodMs': integer(source(cast, r'TimerStart\(t,([\d.]+),true,function L94')[1], 1000),
        'step': integer(source(tick, r'GetUnitX\(IG1\)\+(\d+)\*Cos')[1]),
        'arrivalSquared': integer(source(tick, r'\(IW1-QKI\)\*(?:\(IW1-QKI\))<(\d+)')[1]),
        'minimumLifeHundredths': integer(source(check, r'UNIT_STATE_LIFE\)>([\d.]+)')[1], 100),
        'excludedMarker': rawcode(source(check, r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0')[1]),
        'excludedType': rawcode(source(check, r'GetUnitTypeId\(GetFilterUnit\(\)\)!=(\d+)')[1]),
        'hiddenAbilities': [rawcode(code) for code in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)>0', bodies['BU1'])],
        'scriptFunctions': 'NX1 L54 LA4 L94 L84 L64 L74 RKI BU1 PTI PUI'.split()
    })


def build_poof(combat, bodies, poof, unit):
    cast, hit = bodies['L14'], bodies['LI4']
    amounts = source(cast, r'set JO=(\d+)\+GetUnitAbilityLevel\(GetTriggerUnit\(\),\(\d+\)\)\*(\d+)')
    radii = re.findall(r'GroupEnumUnitsInRange\(Z51,[a-zA-Z]+,[a-zA-Z]+,(\d+),QL1\)', cast)
    if len(radii) != 2 or len(set(radii)) != 1 or 'call SetUnitX(P7I,x)' not in cast or 'set P8I=XO' not in cast:
        raise ValueError('Expected two Poof damage regions around a direct position change')
    for rank in poof['levels']:
        rank['damage'] = integer(amounts[1]) + integer(amounts[2]) * rank['rank']
    damage = source(hit, r'UnitDamageTarget\(GetTriggerUnit\(\),GetEnumUnit\(\),JO,(true|false),(true|false),(\w+),(\w+),')
    ground = source(cast, r'AddSpecialEffect\("([^"]+)",QXI,QYI\)')
    art = source(hit, r'AddSpecialEffectTarget\("([^"]+)",GetEnumUnit\(\),"(\w+)"\)')
    animation = integer(source(bodies['L44'], r'SetUnitAnimationByIndex\(GetTriggerUnit\(\),(\d+)\)')[1])
    sequence = list(original_effect(combat, unit['model'])['nativeSequences'])[animation]
    poof.update({
        'radius': integer(radii[0]),
        'groundArt': original_effect(combat, ground[1]),
        'art': original_effect(combat, art[1], art[2]),
        'damageProfile': {'attack': damage[1] == 'true', 'ranged': damage[2] == 'true', 'attackType': damage[3], 'damageType': damage[4]},
        'animationIndex': animation,
        'poofSequence': sequence,
        'animationRepeatMs': integer(source(bodies['L44'], r'TimerStart\(t,([\d.]+),false,function L34')[1], 1000),
        'excludedMarker': rawcode(source(bodies['L04'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0')[1]),
        'minimumLifeHundredths': integer(source(bodies['KT4'], r'UNIT_STATE_LIFE\)>([\d.]+)')[1], 100),
        'scriptFunctions': 'NW1 L24 L44 L34 KR4 KT4 KP4 KQ4 L14 L04 LI4'.split()
    })


def build_division(combat, bodies, unit, divide, upgraded):
    clone_code = rawcode(source(bodies['NT4'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1])
    if clone_code != raw_constant(bodies['Poof_SecondaryUnitCode']) or unit['id'] != raw_constant(bodies['Poof_PrimaryUnitCode']):
        raise ValueError('Unexpected Geomancer main or clone identity')
    clone = combat.unit(clone_code)
    if combat.tables['UnitAbilities'][clone_code]['heroAbilList'] != combat.tables['UnitAbilities'][unit['id']]['heroAbilList']:
        raise ValueError('Geomancer clone skills differ')
    clone['castPointMs'] = integer(combat.tables['UnitWeapons'][clone_code]['castpt'], 1000)
    inventory = next(code for code in clone['nativeAbilityIds'] if combat.tables['AbilityData'][code]['code'] == 'AInv')
    book = rawcode(source(bodies['NW1'], r'SetPlayerAbilityAvailable\(BO\[i\],(\d+),false')[1])
    resistance = combat.tables['AbilityData'][book]['DataA1']
    damage = integer(combat.tables['AbilityData'][resistance]['DataE1'], 10000)
    if book not in clone['nativeAbilityIds'] or book not in unit['nativeAbilityIds'] or combat.tables['AbilityData'][resistance]['code'] != 'AIdd':
        raise ValueError('Geomancer spell resistance book changed')
    prioritized = re.findall(r'UnitAddItem\(MV4,CreateItem\(\(FR0\[(\w+)\]\)', bodies['MZ4'])
    boots = {}
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        names = set(re.findall(r'(?m)^set (\w+)=GO0$', block)) & set(prioritized)
        if names:
            item = rawcode(source(block, r'(?m)^set FR0\[GO0\]=(\d+)$')[1])
            boots.update({name: item for name in names})
    timers = [integer(value, 1000) for value in re.findall(r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', bodies['NS4'])]
    keys = [integer(value) for value in re.findall(r'LoadUnitHandle\(LY,\(LF4\),\((\d+)\)\)', bodies['LD4'])]
    scales = re.findall(r'GetUnitAbilityLevel\(AD1,\d+\)==\d or GetUnitAbilityLevel\(AD1,\d+\)==\d then\nset AAO=([\d.]+)', bodies['OPO'])
    centers = re.findall(r'set I2O=GetRectCenter\((\w+)\)', bodies['I5O'])
    if centers != ['S3', 'O4'] or 'call IOO(AD1,I2O)' not in bodies['I5O']:
        raise ValueError('Original Geomancer team revival centers changed')
    if len(timers) != 2 or len(keys) != 5 or len(scales) != 3 or len(set(scales)) != 1 or 'call NT4(GK,true)' not in bodies['X9O'] or 'call NT4(GetTriggerUnit(),false)' not in bodies['NR4']:
        raise ValueError('Original Meepo synchronization, respawn or Scepter changed')
    divide.update({
        'clone': clone,
        'ownerKey': keys[0],
        'cloneKeys': keys[1:],
        'xpMs': timers[0],
        'skillsMs': integer(source(bodies['NN4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
        'attributesMs': timers[1],
        'respawnBasisPoints': integer(scales[0], 10000),
        'respawnCenters': [rect_center(bodies['main'], name) for name in reversed(centers)],
        'sharedStatsBasisPoints': integer(source(bodies['LD4'], r'if Z0I then\nset LX4=([\d.]+)')[1], 10000),
        'inventoryAbility': inventory,
        'inventorySlots': integer(combat.tables['AbilityData'][inventory]['DataA1']),
        'bootPriority': [boots[name] for name in prioritized],
        'resistance': {'book': book, 'ability': resistance, 'damageTakenBasisPoints': damage},
        'scepter': scepter_data(combat, bodies, unit['id'], divide['id'], upgraded),
        'scriptFunctions': 'K14 K24 NR4 NT4 N84 N74 N44 NS4 LL4 LD4 NM4 NC4 NB4 NN4 MZ4 MT4 MG4 MF4 X9O IOO NDO NFO OPO'.split()
    })


def build_meepo(combat):
    before = set(combat.resources)
    names = 'WF1 NW1 NX1 Trap_CastCode Trap_EffectCode Trap_Projectile Trap_Radius L54 LA4 L94 L84 L64 L74 RKI BU1 PTI PUI Poof_RawCode Poof_SecondaryUnitCode Poof_PrimaryUnitCode L24 L44 L34 KR4 KT4 KP4 KQ4 L14 L04 LI4 K14 K24 NR4 NT4 N84 N74 N44 NS4 LL4 LD4 NM4 NC4 NB4 NN4 MZ4 MT4 MG4 MF4 X9O I5O IOO NDO NFO OPO EF1 ED1 EH1 X8O main'.split()
    bodies = {name: combat.function(name) for name in names}
    points = combat.tables['UnitData']['H00I']['points']
    triggers = re.findall(r'call ExecuteFunc\("(\w+)"\)', bodies['WF1'].split('elseif WG1==' + points + ' then\n')[1].split('elseif')[0])
    if triggers != ['NW1', 'NX1'] or 'call ExecuteFunc("K24")' not in bodies['K14']:
        raise ValueError('Original Geomancer registration changed')
    raw = combat.tables['UnitAbilities']['H00I']['heroAbilList'].split(',')
    skills = sorted((code for code in raw if code != 'Aamk'), key=lambda code: integer(combat.ability_func[code]['Buttonpos'].split(',')[0]))
    upgraded = rawcode(re.findall(r'GetLearnedSkill\(\)==(\d+)', bodies['NR4'])[1])
    if skills != ['A0NB', 'A0N8', 'A0N7', 'A0MW'] or upgraded != 'A27C':
        raise ValueError('Unexpected Geomancer ability identities')
    abilities = {code: combat.ability(code) for code in [*skills, upgraded]}
    for ability, target in zip(abilities.values(), ['point', 'unit-or-point', 'passive', 'passive', 'passive'], strict=True):
        ability['kind'] = 'passive' if target == 'passive' else 'active'
        ability['target'] = target
        ability['animation'] = combat.ability_func[ability['id']].get('Animnames', 'spell')
    unit = combat.unit('H00I')
    combat.resource(unit['model'][:-4] + '_portrait.mdx')
    profile = build_global_entry(combat)
    net, poof, strike, divide = (abilities[code] for code in skills)
    build_net(combat, bodies, net, profile)
    build_poof(combat, bodies, poof, unit)
    build_division(combat, bodies, unit, divide, upgraded)
    poison = strike['nativeFields']
    if poison['code'] != 'Aven':
        raise ValueError('Geostrike ability changed')
    buff = poison['BuffID1'].split(',')[0]
    strike.update({'buff': buff, 'art': buff_art(combat, buff)})
    for rank in strike['levels']:
        index = str(rank['rank'])
        rank.update({'damagePerSecond': integer(poison['DataA' + index]), 'moveSlowBasisPoints': integer(poison['DataB' + index], 10000), 'stackFlags': integer(poison['DataD' + index])})
    taverns = {entry['type'] for entry in combat.scene['units'] if 'H00I' in combat.func.get(entry['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Unexpected Geomancer tavern')
    spec = {'key': 'meepo', 'id': 'H00I', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['H00I']['Buttonpos'].split(',')]}
    kit = {'heroSpec': spec, 'abilities': abilities, 'hasScepterUpgrade': True, 'explicitSounds': {}, 'nativeRuntimeObserved': False, 'pendingNativeChecks': [
        'AHbz channel admission and Aens projectile service versus explicit L94 and L84 scripted net hit timing',
        'Poof animation index and cancellation, nearest unit group tie order and position resolution',
        'Aven damage phase, armor and dispel matrix and stacking flags with multiple attack modifiers',
        'Hero experience awards around remote copies, full hero targeting in third-party abilities, shared stat timing and boot interaction',
        'Native simultaneous deaths, resurrection ordering and reduced respawn interaction with other death effects'
    ]}
    attach_global_entry_profiles(kit, profile)
    kit['resources'] = sorted(combat.resources - before)
    return kit
