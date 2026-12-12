import csv
import math
import re

from economy_data import clean, integer, rawcode
from extract import slk, string_sections
from global_entry_data import build_global_entry
from hero_data import build_hero
from jakiro_data import original_buff, original_effect, resource_closure
from lion_data import lightning_data


def source(body, expression):
    found = re.search(expression, body)
    if not found:
        raise ValueError('Phoenix original source expression missing: ' + expression)
    return found


def carrier(combat, ident):
    unit = combat.unit(ident)
    return {**original_effect(combat, unit['model']), 'id': ident, 'height': integer(unit['defaultFlyHeight']), 'scale': unit['modelScale'], 'sight': unit['sight']['day']}


def upgrade(combat, bodies, advanced):
    unit = int.from_bytes(b'E02F', 'big')
    book = rawcode(source(bodies['EF1'], rf'EE1=={unit} then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][book]['DataA1']
    fields = combat.tables['AbilityData'][replacement]
    if fields['DataC1'] != 'A1RK,A2YR':
        raise ValueError('Phoenix Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = set()
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.add(ident)
    return {
        'ability': advanced['id'], 'bookAbility': book, 'upgradeAbility': replacement, 'itemIds': sorted(items),
        'replacementFields': fields, 'heroItemAlias': source(bodies['ED1'], rf'EE1=={unit} then\nreturn (\w+)')[1],
    }


def sound(combat, main, variable):
    body, loop, spatial = source(main, r'set ' + variable + r'=CreateSound\("([^"]+)",(\w+),(\w+),').groups()
    label = source(main, r'SetSoundParamsFromLabel\(' + variable + r',"([^"]+)"')[1]
    duration = integer(source(main, r'SetSoundDuration\(' + variable + r',(\d+)')[1])
    path = combat.resource(body.replace('\\\\', '\\'))
    combat.read(path)
    return {'paths': [path], 'source': {'label': label, 'source': 'scripts\\war3map.j', 'durationMs': duration, 'looping': loop == 'true', 'is3d': spatial == 'true', 'volume': 127, 'pitchMilli': 1000}}


def build_phoenix(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Item', 'Common']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = 'WF1 RC1 RD1 RE1 RF1 RG1 RH1 RZ1 RV1 YQ5 YP5 YN5 YM5 YL5 YK5 LT5 LS5 LY5 LX5 LV5 LZ5 LG5 LF5 LE5 LD5 JR5 JN5 JL5 JK5 J65 J45 JO5 JI5 J05 YU5 JC5 JB5 JA5 J95 J85 J75 CE1 CA1 CT1 CI1 BJ1 RKI BH1 BE1 BG1 PII TLI SCI SBI UPI I41 P6I QGI QFI QNI PTI PUI BT1 BP1 AP1 AT1 DU1 EA1 ED1 EF1 EH1 main'.split()
    bodies = {name: combat.function(name) for name in names}
    raw = combat.tables['UnitAbilities']['E02F']['heroAbilList'].split(',')
    if raw != ['A0NR', 'A1YX', 'A1RK', 'A1YY', 'A1RJ']:
        raise ValueError('Phoenix native ability list changed')
    registration = source(bodies['WF1'], r'WG1==51 then\n((?:call ExecuteFunc[^\n]*\n)+)')[1]
    if re.findall(r'ExecuteFunc\("(\w+)"\)', registration) != ['RC1', 'RD1', 'RE1', 'RF1', 'RG1', 'RH1', 'RZ1', 'RV1']:
        raise ValueError('Phoenix registration changed')
    helpers = [
        rawcode(source(bodies['YP5'], r'IA1\(P7I,(\d+)\)')[1]),
        rawcode(source(bodies['LS5'], r'IA1\(P7I,(\d+)\)')[1]),
        *[rawcode(value) for value in re.findall(r'IA1\(P7I,(\d+)\)', bodies['LD5'])],
        rawcode(source(bodies['JC5'], r'GetSpellAbilityId\(\)==(\d+)')[1]),
    ]
    auxiliary = []
    for index, ident in enumerate(helpers):
        command = index + 5
        descriptor = {'command': command, 'abilityId': ident, 'rankSlot': [0, 1, 2, 2, 3][index], 'cooldownSlot': command if command != 9 else 3}
        if command != 9:
            descriptor['fixedRank'] = 1
        if command == 8:
            descriptor['immediateOrder'] = True
        auxiliary.append(descriptor)
    abilities = {ident: combat.ability(ident) for ident in [*raw[1:], *helpers]}
    ordered = sorted(raw[1:], key=lambda ident: abilities[ident]['button'][0])
    taverns = {unit['type'] for unit in combat.scene['units'] if 'E02F' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Phoenix tavern changed')
    spec = {'id': 'E02F', 'key': 'phoenix', 'abilities': ordered, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['E02F']['Buttonpos'].split(',')], 'auxiliaryAbilities': auxiliary}
    hero = build_hero(combat, spec)
    appearance = original_effect(combat, hero['model'])
    for ident, mode in zip([*ordered, *helpers], ['point', 'none', 'point', 'none', 'none', 'point', 'none', 'none', 'unit'], strict=True):
        entry = abilities[ident]
        functions = combat.ability_func[ident]
        text = combat.ability_strings[ident]
        tips = next(csv.reader([text['Ubertip']]))
        entry.update({
            'levelDescriptions': [clean(value) for value in tips[:len(entry['levels'])]], 'target': mode,
            'targetTypes': [value for value in entry['nativeFields'].get('targs1', '').split(',') if value and value != '_'],
            'animation': functions.get('Animnames', 'spell'), 'nativeFunctions': functions,
        })
        if ident == helpers[3]:
            entry['off'] = {'icon': combat.resource(functions['Unart']), 'name': clean(text['Untip']), 'description': clean(text['Unubertip'])}
    dive, spirits, ray, nova = [abilities[ident] for ident in ordered]
    table = combat.tables['AbilityData']
    filters = {
        'excludedMarker': rawcode(source(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)')[1]),
        'allowedAncientTypes': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
    }
    damage = {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}

    def hit_radius(name):
        return sum(map(integer, source(bodies[name], r',(\d+)\+(\d+),Condition\(function C[A-Z]1\)').groups()))

    def period(name):
        return integer(source(bodies[name], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)

    def marker_types(name):
        return [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(\(?\w+\)?,\(?(\d+)\)?\)', bodies[name])]

    def attached(name):
        path, attach = source(bodies[name], r'AddSpecialEffectTarget\("([^"]+)",\w+(?:\(\))?,"([^"]+)"').groups()
        if name == 'YM5':
            declared = path.replace('\\\\', '\\').lower()
            if not combat.store.contains(declared):
                return {'missingOriginal': declared, 'attachment': attach}
        return original_effect(combat, path, attach)

    def ground(name):
        return original_effect(combat, source(bodies[name], r'AddSpecialEffect\("([^"]+)"')[1])

    def damage_parts(name):
        return map(integer, source(bodies[name], r'P6I\(P7I,P8I,1,(\d+)\*SUI-(\d+)\)').groups())

    bounds = build_global_entry(combat)['rect']['boundsFixed256']
    margin = integer(source(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1])
    step, base = damage_parts('YK5')
    for level in dive['levels']:
        level['damageHundredths'] = (step * level['rank'] - base) * 100
    slow = rawcode(source(bodies['YL5'], r'IA1\(P8I,(\d+)\)')[1])
    markers = re.findall(r'SCI\(P7I,(\d+),([\d.]+)\)', bodies['YP5'])
    length = integer(source(bodies['YN5'], r'YT5=(\d+)/2\*Cos')[1])
    width = integer(source(bodies['YN5'], r'YR5=(\d+)/2\*Sin')[1])
    last = integer(source(bodies['YN5'], r'NPI>(\d+) or BH1')[1])
    divisor = integer(source(bodies['YN5'], r'I2R\(NPI\)/(\d+)')[1])
    samples = []
    for index in range(last + 2):
        angle = (1 - index / divisor) * math.pi
        samples.append([round((1 + math.cos(angle)) * length * 128), round(math.sin(angle) * width * 128), round((angle - math.pi / 2) * 1000)])
    dive.update({
        **filters, 'scriptFunctions': ['RC1', 'YQ5', 'YP5', 'YN5', 'YM5', 'YL5', 'YK5'],
        'boundsFixed256': bounds, 'margin': margin, 'periodUs': period('YP5'), 'length': length, 'width': width, 'lastSample': last,
        'samples': samples, 'radius': hit_radius('YN5'), 'damageProfile': damage,
        'lifeCostBasisPoints': integer(source(bodies['YP5'], r'UNIT_STATE_LIFE\)\*([\d.]+)')[1], 10000),
        'markers': [integer(value[0]) for value in markers], 'markerMs': integer(markers[0][1], 1000),
        'opacityByte': integer(source(bodies['YP5'], r'SetUnitVertexColor\(P7I,255,255,255,(\d+)\)')[1]),
        'burnPeriodUs': period('YL5'), 'pulses': integer(source(bodies['YK5'], r'GetTriggerEvalCount\(t\)==(\d+)')[1]),
        'slowAbility': slow, 'buff': original_buff(combat, table[slow]['BuffID1']), 'moveBasisPoints': -integer(table[slow]['DataA1'], 10000),
        'impact': attached('YM5'), 'burn': attached('YL5'), 'cancel': helpers[0], 'rootMarkers': marker_types('BE1'), 'disableMarkers': marker_types('BG1') + marker_types('PII'),
        'trees': [integer(value) for value in re.findall(r'UPI\(x,y,(\d+)\)', bodies['YN5'])],
        'treeFrequency': integer(source(bodies['YN5'], r'ModuloInteger\(NPI,(\d+)\)')[1]),
    })
    step, base = damage_parts('LF5')
    books = [rawcode(value) for value in re.findall(r'set LH5=(\d+)', bodies['LG5'])]
    for level, book in zip(spirits['levels'], books, strict=True):
        penalty = table[book]['DataA1']
        level.update({'book': book, 'penalty': penalty, 'attackBasisPoints': -integer(table[penalty]['DataA1'], 10000), 'damageHundredths': (step * level['rank'] - base) * 100})
    orbit = re.findall(r'set L[JKLM]5=CreateUnit\(GetOwningPlayer\(P7I\),(\d+)', bodies['LS5'])
    if len(set(orbit)) != 1:
        raise ValueError('Fire Spirit types changed')
    base, gain, fraction, multiplier = [integer(value, 1000) for value in source(bodies['LY5'], r'set S83=([\d.]+)\+\(([\d.]+)-([\d.]+)\)\*([\d.]+)').groups()]
    spirits.update({
        **filters, 'scriptFunctions': ['RF1', 'LT5', 'LS5', 'LY5', 'LX5', 'LV5', 'LZ5', 'LG5', 'LF5'],
        'periodUs': period('LS5'), 'flightPeriodUs': period('LX5'), 'count': len(orbit), 'carrier': carrier(combat, rawcode(orbit[0])),
        'lifeCostBasisPoints': integer(source(bodies['LS5'], r'UNIT_STATE_LIFE\)\*([\d.]+)')[1], 10000),
        'orbitRadius': integer(source(bodies['LY5'], r'PTI\(QXI\+(\d+)\*Cos')[1]), 'orbitMs': integer(source(bodies['LY5'], r'JC3=-1\*360\*0.02/(\d+)')[1], 1000),
        'scaleMilli': base + (gain - fraction) * multiplier // 1000, 'lastSample': integer(source(bodies['LY5'], r'LN5=(\d+)')[1]),
        'warningBefore': integer(source(bodies['LY5'], r'NPI>\(LN5-(\d+)\)')[1]), 'soundBefore': integer(source(bodies['LY5'], r'NPI==\(LN5-(\d+)\)')[1]),
        'step': integer(source(bodies['LV5'], r'local real r=(\d+)')[1]), 'arrivalSteps': integer(source(bodies['LV5'], r'QKI\)<r\*(\d+)')[1]),
        'radius': hit_radius('LZ5'), 'impact': ground('LZ5'), 'burn': attached('LG5'), 'burnPeriodUs': period('LG5'),
        'burnMs': integer(source(bodies['LG5'], r'TimerGetElapsed\(M\)\)\+(\d+)')[1], 1000),
        'ticksPerPulse': integer(source(bodies['LF5'], r'ModuloInteger\(GetTriggerEvalCount\(t\),(\d+)\)')[1]),
        'skipPenaltyTypes': [rawcode(value) for value in re.findall(r'id==(\d+)', bodies['BJ1'])], 'damageProfile': damage, 'launch': helpers[1],
    })
    ray_books = [rawcode(value) for value in re.findall(r'set JM5=(\d+)', bodies['JL5'])]
    step, base = map(integer, source(bodies['JR5'], r'X9I=\((\d+)\*X6I\+(\d+)\)').groups())
    for level, book in zip(ray['levels'], ray_books, strict=True):
        level.update({'book': book, 'marker': table[book]['DataA1'], 'baseHundredths': (base + step * level['rank']) * 100, 'maxLifeBasisPoints': level['rank'] * 100})
    splat_path = r'Splats\UberSplatData.slk'
    splat = slk(combat.read(splat_path))['SRAY']
    color = source(bodies['JR5'], r'CreateUbersplat\(x,y,"SRAY",(\d+),(\d+),(\d+),(\d+),(true|false),(true|false)\)')
    lightning = re.findall(r'AddLightning\("([^"]+)"', bodies['LD5'])
    source(bodies['LD5'], r'call TriggerEvaluate\(t\)')
    sight_ms, sight = source(bodies['JR5'], r'I41\(GetOwningPlayer\(P7I\),([\d.]+),x,y,(\d+)\)').groups()
    ray.update({
        **filters, 'scriptFunctions': ['RG1', 'LE5', 'LD5', 'JR5', 'JN5', 'JL5', 'JK5', 'AP1'],
        'periodUs': period('LD5'), 'durationMs': integer(source(bodies['JR5'], r'NPI>=([\d.]+)/\.02')[1], 1000),
        'length': integer(source(combat.jass, r'(?m)^constant real X2I=(\d+)$')[1]), 'spacing': integer(source(bodies['JR5'], r'exitwhen i\*(\d+)>X2I')[1]),
        'widthOffsets': [integer(source(combat.jass, rf'(?m)^constant real X{i}I=(\d+)$')[1]) for i in [3, 4, 5]],
        'radius': hit_radius('JR5'), 'ticksPerPulse': integer(source(bodies['JR5'], r'ModuloInteger\(NPI,(\d+)\)')[1]),
        'moveStep': integer(source(bodies['JR5'], r'local real LC5=(\d+)')[1]), 'turnDegrees': integer(source(bodies['JR5'], r'set LA5=(\d+)')[1]),
        'initialTurnDegrees': integer(source(bodies['JR5'], r'L95==true then\nset LA5=(\d+)')[1]), 'initialTurnSteps': integer(source(bodies['JR5'], r'if NPI<(\d+)')[1]),
        'lifeDrainBasisPoints': integer(source(bodies['JR5'], r'UNIT_STATE_LIFE\)\*([\d.]+)\*0.02')[1], 10000),
        'healBasisPoints': integer(source(bodies['JN5'], r'\+PAI\*([\d.]+)\)')[1], 10000),
        'damageProfile': {'p6iMode': 3, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': True},
        'sight': integer(sight), 'sightMs': integer(sight_ms, 1000), 'counterSight': integer(source(bodies['JN5'], r'GetUnitY\(X7I\),(\d+)')[1]),
        'markerMs': integer(source(bodies['JL5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000),
        'markerBuff': original_buff(combat, table[ray['levels'][0]['marker']]['BuffID1']),
        'marker': integer(source(bodies['LD5'], r'\(\((4312)\)\)')[1]), 'silenceMarkers': marker_types('TLI'), 'end': helpers[2], 'movement': helpers[3],
        'lightningCount': len(lightning), 'lightning': lightning_data(combat, lightning[0]), 'targetEffect': attached('JN5'), 'endpointEffect': ground('JR5'),
        'splatMs': integer(source(bodies['JR5'], r'AP1\(AR1,(\d+)\)')[1], 1000),
        'ubersplat': {
            'id': splat['Name'], 'texture': combat.resource(splat['Dir'] + '\\' + splat['file'] + '.blp'), 'scale': integer(splat['Scale']),
            'birthUs': integer(splat['BirthTime'], 1000000), 'pauseUs': integer(splat['PauseTime'], 1000000), 'decayUs': integer(splat['Decay'], 1000000),
            'blendMode': integer(splat.get('BlendMode', 0)), 'nativeFields': splat, 'source': splat_path, 'renderAlways': True,
            'createColor': [integer(color[index]) for index in range(1, 5)], 'forcePaused': color[5] == 'true', 'noBirthTime': color[6] == 'true', 'finishCalled': False,
        },
    })
    eggs = [rawcode(value) for value in re.findall(r'set J15=CreateUnit\(GetOwningPlayer\(P7I\),(\d+)', bodies['J45'])]
    if eggs != [rawcode(value) for value in re.findall(r'set J15=CreateUnit\(GetOwningPlayer\(P7I\),(\d+)', bodies['JB5'])]:
        raise ValueError('Supernova Scepter carrier mismatch')
    summoned = {ident: combat.unit(ident) for ident in eggs}
    for unit in summoned.values():
        unit['nativeSequences'] = original_effect(combat, unit['model'])['nativeSequences']
    blocks = {}
    for ident in summoned[eggs[0]]['nativeAbilityIds']:
        row = table.get(ident, {})
        if row.get('code') != 'Assk':
            continue
        category = 'hero' if 'hero' in row['targs1'].split(',') else 'other'
        blocks[category] = {'ability': ident, 'minimum': integer(row.get('DataB1', 0), 100), 'reduction': integer(row['DataC1'], 100), 'nativeFields': row}
    stun = rawcode(source(bodies['JO5'], r'IA1\(I01,(\d+)\)')[1])
    base, gain = map(integer, source(bodies['YU5'], r'P6I\(P7I,P8I,1,(\d+)\+(\d+)\*WSI\)').groups())
    for spell in [nova, abilities[helpers[4]]]:
        for level, egg in zip(spell['levels'], eggs, strict=True):
            level.update({'egg': egg, 'damageHundredths': (base + gain * level['rank']) * 100, 'stunMs': integer(table[stun]['HeroDur' + str(level['rank'])], 1000)})
    descend, duration = [integer(value, 1000) for value in re.findall(r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', bodies['J45'])]
    burst, attach, seconds = source(bodies['YU5'], r'U5I\("([^"]+)",P8I,"([^"]+)",([\d.]+)\)').groups()
    item, aura_id = [rawcode(value) for value in source(bodies['J45'], r'EA1\(P7I,(\d+)\)then\ncall UnitAddAbility\(J55,(\d+)\)').groups()]
    aura = table[aura_id]
    nova.update({
        'aura': {'item': item, 'ability': aura_id, 'radius': integer(aura['Area1']), 'damageHundredths': integer(aura['DataA1'], 100), 'buff': original_buff(combat, aura['BuffID1'])},
        'birthMs': appearance['nativeSequences']['birth']['durationMs'],
        **filters, 'scriptFunctions': ['RZ1', 'J65', 'J45', 'JI5', 'JO5', 'J05', 'YU5', 'RV1', 'JC5', 'JB5', 'J95', 'JA5', 'J85', 'J75'],
        'durationMs': duration, 'descendMs': descend, 'descentRate': integer(source(bodies['JO5'], r'SetUnitFlyHeight\(J15,0,(\d+)\)')[1]),
        'timedLifeMs': integer(source(bodies['J45'], r'UnitApplyTimedLife\(J15,\d+,([\d.]+)\)')[1], 1000),
        'pulseMs': period('J45') // 1000, 'radius': hit_radius('J05'), 'treeRadius': integer(source(bodies['J45'], r'UPI\(x,y,(\d+)')[1]),
        'stunAbility': stun, 'stunRadius': integer(table[stun]['Area1']), 'stunBuff': original_buff(combat, table[stun]['BuffID1']),
        'marker': integer(source(bodies['J45'], r'\(\((4326)\)\)')[1]), 'damageBlock': blocks, 'damageProfile': damage,
        'removeAbility': rawcode(source(bodies['JO5'], r'UnitRemoveBuffs\(P7I,true,true\)\ncall UnitRemoveAbility\(P7I,(\d+)\)')[1]),
        'eggRemoval': rawcode(source(bodies['J45'], r'UnitRemoveAbility\(J15,(\d+)\)')[1]),
        'ground': carrier(combat, rawcode(source(bodies['J45'], r'set J25=CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])),
        'sun': carrier(combat, rawcode(source(bodies['J45'], r'ZK3=CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])),
        'attachment': attached('J45'), 'explosion': ground('JO5'), 'pulseEffect': original_effect(combat, burst, attach),
        'pulseEffectMs': integer(seconds, 1000), 'stomp': original_effect(combat, combat.ability_func[stun]['Casterart']),
        'birthSequence': list(appearance['nativeSequences'])[integer(source(bodies['JO5'], r'SetUnitAnimationByIndex\(P7I,(\d+)')[1])],
        'scepter': upgrade(combat, bodies, abilities[helpers[4]]),
    })
    explicit = {key: sound(combat, bodies['main'], variable) for key, variable in [('phoenixSun', 'BF'), ('phoenixRebirth', 'CF'), ('phoenixRay', 'JF'), ('phoenixWarning', 'KF')]}
    models = {path for path in combat.resources - before if path.endswith('.mdx')}
    models.update([hero['model'], hero['portrait'], hero['projectile']])
    closure, sounds = resource_closure(combat, models)
    return {
        'heroSpec': spec, 'abilities': abilities, 'summonedUnits': summoned,
        'appearance': {'sequences': appearance['nativeSequences'], 'rawHeroAbilityOrder': raw},
        'sourceFunctions': {name: combat.functions[name] for name in names}, 'resourceClosure': closure, 'modelSoundDependencies': sounds,
        'explicitSounds': explicit, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False,
        'pendingNativeChecks': [
            '20 ms substeps on a 50 ms match, f32 trajectory, ground pathing and native order timing while diving',
            'A1Z2 channel point target, orbit launch phase on concurrent spell effects and late-warning carrier tint',
            'SRAY missing BlendMode cell, native lightning camera offsets, spline timing and explicit trigger phase',
            'Supernova Assk armor order, illusion QGI health threshold and same-frame 6 s pulse, stomp and timed-life ordering',
            'Scepter reaction to active Phoenix skills, allied seat selection, repeated purges and Radiance proxy aura phase',
        ],
    }
