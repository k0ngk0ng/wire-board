import re


def build_mobility_items(combat, catalog):
    from economy_data import integer, rawcode
    from extract import slk, string_sections
    from global_entry_data import build_global_entry
    from jakiro_data import label_sound
    from venomancer_data import original_effect

    aliases = {name: key for key, item in catalog.items() for name in item['aliases']}
    tables = combat.tables['AbilityData']
    profiles = {**string_sections(combat.read(r'Units\CommonAbilityFunc.txt')), **combat.ability_func, **string_sections(combat.read(r'Units\ItemAbilityFunc.txt'))}
    result = {}
    bodies = {}

    def script(name):
        if name not in bodies:
            bodies[name] = combat.function(name)
        return bodies[name]

    def require(name, pattern):
        found = re.search(pattern, script(name))
        if not found:
            raise ValueError('Missing original mobility item rule ' + name + ' ' + pattern)
        return found

    def number(name, pattern, scale=1):
        return integer(require(name, pattern)[1], scale)

    def register(ident, kind, target, ability, code, names):
        item = catalog[ident]
        row = tables[ability]
        if item['abilities'][0] != ability or row['code'] != code or not item['usable'] or item['perishable']:
            raise ValueError('Unexpected mobility item profile ' + ident)
        functions = names.split()
        for name in functions:
            script(name)
        if ability != 'A14A':
            require(functions[0], r'GetSpellAbilityId\(\)==' + str(int.from_bytes(ability.encode('ascii'), 'big')))
            require('NAO', r'call ' + functions[0] + r'\(\)')
        active = {
            'type': kind, 'target': target, 'abilityId': ability, 'nativeRuntimeObserved': False,
            'cooldownMs': integer(row.get('Cool1', 0), 1000), 'castRange': integer(row.get('Rng1', 0)),
            'manaCostHundredths': integer(row.get('Cost1', 0), 100), 'targetTypes': row['targs1'].split(','),
            'sourceFunctions': functions, 'effects': [], 'managesVisuals': True, 'preserveMotion': target == 'self',
        }
        result[ident] = active
        return active

    def art(active, name, pattern, attach='origin'):
        effect = original_effect(combat, require(name, pattern)[1], attach)
        if effect['model'] not in active['effects']:
            active['effects'].append(effect['model'])
        return effect

    require('NNO', r'call NZO\(\)')
    require('EUO', r'if\(E81==ZM0 or E81==ZL0 or E81==ZN0\)and\(EM1\(u,FR0\[ZM0\],BA1\)!=null')
    cycle = re.findall(r'if E81==(\w+) then\nset FF1=A11\(SWI,AO1\).*?set VK=FD1\(SWI,FR0\[(\w+)\],FF1\)', script('NZO'), re.S)
    if cycle != [('ZL0', 'ZM0'), ('ZM0', 'ZN0'), ('ZN0', 'ZL0')]:
        raise ValueError('Unexpected Power Treads order')
    for before, after in cycle:
        active = register(aliases[before], 'powerTreads', 'self', 'A14A', 'AEfk', 'NZO NNO A11 FD1 EM1')
        active['transformTo'] = aliases[after]
        active['excludedType'] = rawcode(require('NZO', r'GetUnitTypeId\(SWI\)!=(\d+)')[1])

    phase = register('I0GJ', 'phaseBoots', 'self', 'A12W', 'AOwk', 'JUO')
    row = tables[phase['abilityId']]
    sound = profiles[phase['abilityId']]['Effectsound']
    phase.update({
        'durationMs': integer(row['HeroDur1'], 1000), 'moveBasisPoints': integer(row['DataB1'], 10000),
        'fadeMs': integer(row['DataA1'], 1000), 'buffId': row['BuffID1'], 'buffIcon': combat.resource(profiles[row['BuffID1']]['Buffart']),
        'removeBuff': rawcode(require('JUO', r'UnitRemoveAbility\(GetTriggerUnit\(\),(\d+)\)')[1]),
        'soundLabel': sound, 'soundKey': 'itemPhaseBoots', 'explicitSounds': {'itemPhaseBoots': label_sound(combat, sound)},
    })

    travel = register('I06B', 'bootsOfTravel', 'point', 'A231', 'ANto', 'Y3O Y2O YIO Y0O XTO XSO XNO XMO XLO QNI IC1 UPI URI RJI I41 I21 AI1 OU1 A01 OQ1')
    identifiers = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)', script('XSO'))]
    types = [rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetFilterUnit\(\)\)==(\d+)', script('XSO'))]
    for name in ['XMO', 'XLO']:
        types.extend(rawcode(value) for value in re.findall(r'id==(\d+)', script(name)))
    if script('XSO').split('set d=QNI')[0].split('local real d')[1] != script('XNO').split('set d=QNI')[0].split('local real d')[1]:
        raise ValueError('Unexpected Boots of Travel destination predicates')
    splat = require('Y2O', r'CreateUbersplat\(GetUnitX\(SFI\),GetUnitY\(SFI\),"([^"]+)",(\d+),(\d+),(\d+),(\d+),(true|false),(true|false)\)')
    path = r'Splats\UberSplatData.slk'
    row = slk(combat.read(path))[splat[1]]
    hint = require('main', r'set XF=CreateSound\("([^"]+)",false,false,false,(\d+),(\d+),"')
    hint_path = combat.resource(hint[1].replace('\\\\', '\\'))
    ping = require('Y2O', r'PingMinimapEx\(x,y,([\d.]+),(\d+),(\d+),(\d+),(true|false)\)')
    travel.update({
        'channelMs': number('Y2O', r'set YOO=([\d.]+)', 1000),
        'structureRadius': number('XSO', r'd<AK and d<(\d+) and IsUnitType'),
        'searchRadius': number('XTO', r'set AK=(\d+)'), 'visionRadius': number('Y2O', r'I41\(GetOwningPlayer\(SFI\),YOO,x,y,(\d+)\)'),
        'markerKey': number('Y2O', r'GetHandleId\(\(SFI\)\)\),\(\((\d+)\)\),\(1\)'),
        'landingOffset': number('YIO', r'SetUnitX\(SFI,GetUnitX\(P8I\)(-\d+)\)'),
        'treeRadius': number('YIO', r'UPI\(GetUnitX\(P8I\)-1,GetUnitY\(P8I\)-1,(\d+)\)'),
        'excludedAbilities': identifiers, 'markerExceptions': types,
        'excludedPlayer': number('main', r'set EO=Player\((\d+)\)'),
        'pingMs': integer(ping[1], 1000), 'pingColor': [integer(ping[index]) for index in range(2, 5)], 'pingExtra': ping[5] == 'true',
        'excludedType': rawcode(require('XSO', r'GetUnitTypeId\(GetFilterUnit\(\)\)!=(\d+)')[1]),
        'portal': art(travel, 'Y2O', r'\(175\),\(AddSpecialEffectTarget\("([^"]+)",SFI,"origin"'),
        'caster': art(travel, 'Y2O', r'\(176\),\(AddSpecialEffectTarget\("([^"]+)",SFI,"origin"'),
        'arrival': art(travel, 'YIO', r'AddSpecialEffect\("([^"]+)",GetUnitX\(SFI\)'),
        'soundKey': 'itemTravelHint', 'hintRadius': number('Y2O', r'AI1\(SFI,XF,x,y,(\d+)\)'),
        'explicitSounds': {'itemTravelHint': {'paths': [hint_path], 'source': {'function': 'main', 'handle': 'XF', 'ownerOnly': 'GetLocalPlayer()==PVI' in script('OQ1'), 'spatial': False, 'looping': False, 'is3d': False, 'fadeInMs': integer(hint[2]), 'fadeOutMs': integer(hint[3])}}},
        'ubersplat': {
            'id': splat[1], 'texture': combat.resource(row['Dir'] + '\\' + row['file'] + '.blp'), 'scale': integer(row['Scale']),
            'birthUs': integer(row['BirthTime'], 1000000), 'pauseUs': integer(row.get('PauseTime', 0), 1000000),
            'decayUs': integer(row['Decay'], 1000000), 'blendMode': integer(row.get('BlendMode', 0)), 'source': path,
            'createColor': [integer(splat[index]) for index in range(2, 6)], 'forcePaused': splat[6] == 'true', 'noBirthTime': splat[7] == 'true',
            'renderAlways': 'SetUbersplatRenderAlways(AR1,true)' in script('Y2O'),
        },
    })

    force = register('I0HI', 'forceStaff', 'anyUnit', 'A19M', 'ANcl', 'K4O K2O KOO PTI PUI QNI UPI URI RJI SCI SBI P1I')
    movement = require('K2O', r'GetUnitX\(P8I\)\+\((\d+)-i\*(\d+)\)\*Cos')
    marker = require('K2O', r'SCI\(P8I,(\d+),([\d.]+)\)')
    margin = number('PTI', r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)', 256)
    if margin != number('PUI', r'GetRectMinY\(bj_mapInitialPlayableArea\)\+(\d+)', 256):
        raise ValueError('Inconsistent Force Staff margins')
    bounds = build_global_entry(combat)['rect']['boundsFixed256']
    region_ids = re.findall(r'(?m)^call RegionAddRect\(LN,(\w+)\)', script('main'))
    regions = [[integer(v, 256) for v in require('main', r'set ' + key + r'=Rect\(([^)]+)\)')[1].split(',')] for key in region_ids]
    keys = [integer(value) for value in re.findall(r'GetHandleId\(\(P8I\)\)\),\(\((\d+)\)\)', script('KOO'))]
    force.update({
        'excludedType': rawcode(require('K4O', r'GetUnitTypeId\(GetSpellTargetUnit\(\)\)!=(\d+)')[1]),
        'allowGroundItem': 'item' in force['targetTypes'] and 'if GetSpellTargetItem()!=null then\nset P8I=GetTriggerUnit()' in script('K2O'),
        'disableHelpKey': number('K4O', r'GetOwningPlayer\(GetSpellTargetUnit\(\)\)\)\),\((\d+)\)'),
        'periodMs': number('K2O', r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000),
        'distance': integer(movement[1]), 'backoffStep': integer(movement[2]), 'lastBackoff': number('K2O', r'exitwhen K3O or i==(\d+)'),
        'steps': number('KOO', r'GetUnitX\(P8I\)\+d/(\d+)\*Cos'), 'cleanupEvaluation': number('KOO', r'GetTriggerEvalCount\(t\)==(\d+)'),
        'treeRadius': number('KOO', r'UPI\(x,y,(\d+)\)'), 'markerKey': integer(marker[1]), 'markerMs': integer(marker[2], 1000),
        'stopKey': keys[0], 'blockKeys': keys[1:],
        'blockBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(P8I,(\d+)\)', script('KOO'))],
        'regions': regions, 'bounds': [value + (margin if index < 2 else -margin) for index, value in enumerate(bounds)],
        'trail': art(force, 'KOO', r'AddSpecialEffect\("([^"]+)",x,y\)'),
    })
    force['effects'].append(combat.resource(profiles['A19M']['Effectart']))

    ring = register('I0LL', 'soulRing', 'self', 'A1Q8', 'AEfk', 'KNO KLO KHO U5I U4I')
    spark = require('KLO', r'U5I\("([^"]+)",P7I,"([^"]+)",([\d.]+)\)')
    period = number('KLO', r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000)
    evaluation = require('KHO', r'GetTriggerEvalCount\(t\)==(\d+)\*(\d+)')
    count = integer(evaluation[1]) * integer(evaluation[2])
    ring.update({
        'hpCostHundredths': number('KLO', r'UNIT_STATE_LIFE,KMO-(\d+)', 100),
        'minimumHpHundredths': number('KLO', r'UNIT_STATE_LIFE,(\d+)', 100),
        'manaHundredths': number('KLO', r'UNIT_STATE_MANA,KWO\+(\d+)', 100),
        'periodMs': period, 'evaluations': count, 'durationMs': count * period, 'sparkMs': integer(spark[3], 1000),
        'spark': art(ring, 'KLO', r'U5I\("([^"]+)"', spark[2]),
    })
    if number('KLO', r'if KMO>(\d+)', 100) != ring['hpCostHundredths'] + ring['minimumHpHundredths']:
        raise ValueError('Unexpected Soul Ring minimum life')
    return result
