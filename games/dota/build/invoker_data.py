import re
import struct

from economy_data import clean, integer, rawcode
from extract import model_dependencies, slk, string_sections
from queen_of_pain_data import label_sound
from shadow_shaman_data import label_sound as loop_sound
from skywrath_mage_data import scepter_data
from venomancer_data import buff_data, model_audio, original_effect


def find(text, pattern):
    match = re.search(pattern, text)
    if not match:
        raise ValueError('Invoker source changed: ' + pattern)
    return match


def number(text, pattern, scale=1):
    return integer(find(text, pattern)[1], scale)


def unit_id(text):
    return rawcode(find(text, r'CreateUnit\(GetOwningPlayer\(\w+\),(\d+)')[1])


def timer(text, scale=1000):
    return number(text, r'TriggerRegisterTimerEvent\(t,([\d.]+),(?:true|false)\)', scale)


def attached(combat, source):
    match = find(source, r'AddSpecialEffectTarget\("([^"]+)",\w+,"([^"]+)"')
    return original_effect(combat, match[1], match[2])


def fields(row, name, scale=1):
    return [integer(row[name + str(index)], scale) for index in range(1, integer(row['levels']) + 1)]


def profile(body, mode):
    match = find(body['P6I'], r'if P9I==' + str(mode) + r' then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(ATTACK_TYPE_\w+),(DAMAGE_TYPE_\w+)')
    return {'attack': True, 'ranged': True, 'attackType': match[1], 'damageType': match[2]}


def orb_data(combat, body, definitions, skills, ordered):
    q, w, e, invoke = [definitions[key] for key in skills]
    for ability, native, attribute in [(q, 'Str', 'STR'), (w, 'Agi', 'AGI'), (e, 'Int', 'INT')]:
        ability.update(stat=attribute, statBonus=number(body['K04'], r'GetHero' + native + r'\(GetTriggerUnit\(\),false\)\+(\d+)'))
    q.update(periodMs=timer(body['JA4']), healHundredths=number(body['J94'], r'SUI\*(\d+)\)', 100))
    db = combat.tables['AbilityData']
    book, speed = [rawcode(n) for n in re.findall(r'SetUnitAbilityLevel\(SFI,(\d+),JD4\*XO4\)', body['JZ4'])]
    aids = [db[book]['DataA' + str(n)] for n in range(1, integer(db[book]['levels']) + 1)]
    w.update(book=book, moveAbilities=aids, attackAbility=speed, moveBasisPoints=[integer(db[ident]['DataA1'], 10000) for ident in aids], attackBasisPoints=fields(db[speed], 'DataA', 10000))
    attack = rawcode(find(body['JZ4'], r'SetUnitAbilityLevel\(SFI,(\d+),JF4\*X24\)')[1])
    e.update(attackAbility=attack, damageHundredths=fields(db[attack], 'DataA', 100))
    invoke.update(ordered=ordered, recipes={}, orbSets={}, orbVisuals={})
    for wc, qc, ec, index in re.findall(r'if JD4==(\d) and JE4==(\d) and JF4==(\d) then\nset JC4=(\d+)', body['JB4']):
        invoke['recipes']['Q' * int(qc) + 'W' * int(wc) + 'E' * int(ec)] = ordered[int(index) - 1]
    visual_code = body['JV4']
    normal, enhanced = visual_code.split('if EP1(SFI,K70)==null then')[1].split('endif')[0].split('else')
    tables = {}
    for key, section in [('normal', normal), ('scepter', enhanced)]:
        table = {variable: rawcode(value) for variable, value in re.findall(r'set (J\w4)=(\d+)', section)}
        tables[key] = table
        for ident in table.values():
            visual = combat.ability_func[ident]
            invoke['orbVisuals'][ident] = original_effect(combat, visual['Targetart'], visual['Targetattach'])
    for wc, qc, ec, section in re.findall(r'if JD4==(\d) and JE4==(\d) and JF4==(\d) then\n((?:call IA1\(SFI,J\w4\)\n)+)', visual_code):
        variables = re.findall(r'IA1\(SFI,(J\w4)\)', section)
        invoke['orbSets'][qc + wc + ec] = {key: [table[name] for name in variables] for key, table in tables.items()}
    if len(ordered) != 10 or len(invoke['recipes']) != 10 or len(invoke['orbSets']) != 19:
        raise ValueError('Invoker orb sets or slot count changed')
    invoke['excludedMarker'] = rawcode(find(body['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    invoke['allowedAncientTypes'] = [rawcode(value) for value in re.findall(r'C11==(\d+)', body['CI1'])]
    invoke['marginFixed'] = number(body['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)', 256)
    invoke['magicProfile'] = profile(body, 1)
    invoke['pureProfile'] = profile(body, 3)


def cyclone_track(combat, model):
    data = combat.read(model['model'])
    offset = 4
    parent = None
    nodes = {}
    while offset < len(data):
        kind, size = struct.unpack_from('<4sI', data, offset)
        offset += 8
        if kind in (b'HELP', b'ATCH'):
            cursor = offset
            while cursor < offset + size:
                length, = struct.unpack_from('<I', data, cursor)
                if length < 96 or cursor + length > offset + size:
                    raise ValueError('Malformed original cyclone attachment track')
                node = cursor + (4 if kind == b'ATCH' else 0)
                name = data[node + 4:node + 84].partition(b'\0')[0].lower()
                ident, ancestor = struct.unpack_from('<II', data, node + 84)
                if name == b'sprite first ref':
                    parent = ancestor
                if data[node + 96:node + 100] == b'KGTR':
                    count, mode = struct.unpack_from('<II', data, node + 100)
                    if mode == 3:
                        nodes[ident] = [struct.unpack_from('<I9f', data, node + 112 + n * 40) for n in range(count)]
                cursor += length
        offset += size
    if parent not in nodes:
        raise ValueError('Original CycloneTarget sprite motion missing')
    result = []
    for phase in ['birth', 'stand', 'death']:
        sequence = model['nativeSequences'][phase]
        for time, _, _, z, _, _, in_z, _, _, out_z in nodes[parent]:
            if sequence['beginMs'] <= time <= sequence['endMs']:
                result.append({'phase': phase, 'timeMs': time - sequence['beginMs'], 'z': integer(z, 256), 'inZ': integer(in_z, 256), 'outZ': integer(out_z, 256)})
    return result


def storm_data(combat, body, emp, tornado, alacrity, ghost):
    db = combat.tables['AbilityData']
    drain = find(body['X14'], r'set HJI=XO4\*(\d+)\+(\d+)')
    period = timer(body['X74'])
    emp.update(
        proxy=unit_id(body['X74']), burstProxy=unit_id(body['X34']), periodMs=period,
        limit=number(body['X34'], r'local real X54=([\d.]+)', 1000) // period,
        radius=number(body['X14'], r'GetUnitY\(I01\),(\d+),Condition'),
        minimumScaleMilli=number(combat.jass, r'constant real HXI=([\d.]+)', 1000),
        maximumScaleMilli=number(combat.jass, r'constant real HYI=([\d.]+)', 1000),
        burstTimeScaleMilli=number(body['X34'], r'SetUnitTimeScale\(X44,([\d.]+)\)', 1000),
        manaHundredths=[integer(drain[1], 100) * n + integer(drain[2], 100) for n in range(1, 8)],
        damageBasisPoints=number(body['WU4'], r'XI4=X04\*([\d.]+)', 10000),
        refundBasisPoints=number(body['WU4'], r'UNIT_STATE_MANA\)\+X04\*([\d.]+)', 10000),
        guardHundredths=number(body['WU4'], r'XI4\+([\d.]+)', 100),
        cycloneBuffs=[rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', body['PII'])],
    )
    cyclone = rawcode(find(body['XA4'], r'IA1\(I01,(\d+)\)')[1])
    buff, secondary = db[cyclone]['BuffID1'].split(',')
    visual = original_effect(combat, combat.ability_func[buff]['Effectart'])
    travel = find(body['XH4'], r'x\+\((\d+)\+([\d.]+)\*\(LoadInteger')
    radius = find(body['XF4'], r'GroupEnumUnitsInRange\(XG4,x,y,(\d+)\+(\d+)')
    damage = find(body['XA4'], r'PDI\(XC4,P8I,1,(\d+)\+\(XO4\+XO4\+XO4\)\*([\d.]+)')
    tornado.update(
        proxy=unit_id(body['XH4']), spellProxy=unit_id(body['XA4']), periodUs=timer(body['XH4'], 1000000),
        radius=integer(radius[1]) + integer(radius[2]), stepFixed=number(body['XF4'], r'GetUnitX\(I01\)\+(\d+)\*Cos', 256),
        snap=number(body['XF4'], r'QWI<=(\d+)'), limit=number(body['XF4'], r'GetTriggerEvalCount\(t\)>(\d+)'),
        distances=[integer(travel[1]) + n * integer(travel[2]) for n in range(1, 8)],
        damageHundredths=[integer(damage[1], 100) + 3 * n * integer(damage[2], 100) for n in range(1, 8)],
        cycloneAbility=cyclone, buff=buff, alternateBuff=secondary, cyclone=visual,
        heightTrack=cyclone_track(combat, visual), liftMs=fields(db[cyclone], 'HeroDur', 1000),
        unitLiftMs=fields(db[cyclone], 'Dur', 1000), soundKey='invokerCyclone',
    )
    speed, attack = [rawcode(value) for value in re.findall(r'IA1\(P8I,(\d+)\)', body['XY4'])]
    alacrity.update(
        attackAbility=speed, damageAbility=attack, durationMs=timer(body['XY4']),
        attackBasisPoints=fields(db[speed], 'DataA', 10000), damageHundredths=fields(db[attack], 'DataA', 100),
        effect=attached(combat, body['XY4']),
    )
    aura = rawcode(find(body['XM4'], r'IA1\(I01,(\d+)\)')[1])
    ghost.update(
        proxy=unit_id(body['XM4']), aura=aura, radius=integer(db[aura]['Area1']), periodMs=timer(body['XM4']),
        selfBuff=db[ghost['id']]['BuffID1'], buff=buff_data(combat, db[aura]['BuffID1']),
        fadeMs=integer(db[ghost['id']]['DataA1'], 1000),
        moveBasisPoints=fields(db[ghost['id']], 'DataB', 10000),
        slowBasisPoints=fields(db[aura], 'DataA', -10000), soundKey='invokerGhost',
    )


def fire_data(combat, body, blast, meteor):
    db = combat.tables['AbilityData']
    disarm = rawcode(find(body['XP4'], r'IA1\(I01,(\d+)\)')[1])
    radii = [integer(value) for value in re.findall(r'GroupEnumUnitsInRange\(g2,x,y,(\d+),', body['YI4'])]
    steps = find(body['XQ4'], r'MKO=XB4\*(\d+)/(\d+)')
    blast.update(
        proxy=unit_id(body['Y14']), spellProxy=unit_id(body['XP4']),
        periodUs=timer(body['Y14'], 1000000), pushPeriodUs=timer(body['XU4'], 1000000),
        stepFixed=number(body['YI4'], r'set x=x\+(\d+)\*Cos', 256),
        distance=number(body['Y14'], r'GetUnitX\(P7I\)\+(\d+)\*Cos'),
        snap=number(body['YI4'], r'QNI\(x,y,x2,y2\)<(\d+)'),
        limit=number(body['YI4'], r'GetTriggerEvalCount\(t\)>(\d+)'),
        radius=radii[0], endRadius=radii[1], treeRadius=number(body['XQ4'], r'UPI\(x,y,(\d+)\)'),
        pushSteps=[n * integer(steps[1]) // integer(steps[2]) for n in range(1, 8)],
        pushFixed=number(body['XU4'], r'\(193\),\(\((\d+)\)\*1.0', 256),
        pushScaleBasisPoints=number(body['XQ4'], r'RS2\*([\d.]+)', 10000),
        damagePerRank=number(body['XU4'], r'P6I\(P7I,P8I,1,X24\*(\d+)', 100),
        disarm=disarm, disarmMs=fields(db[disarm], 'HeroDur', 1000), unitDisarmMs=fields(db[disarm], 'Dur', 1000),
        disarmFlags=integer(db[disarm]['DataA1']), buff=buff_data(combat, db[disarm]['BuffID1']),
    )
    life = find(body['Y94'], r'UnitApplyTimedLife\(YA4,(\d+),([\d.]+)\)')
    hit = find(body['Y34'], r'return\((\d+)\+X24\*([\d.]+)\)/(\d+)')
    length = find(body['Y44'], r'return (\d+)\+XO4\*([\d.]+)')
    meteor.update(
        fallProxy=unit_id(body['Y94']), rollProxy=unit_id(body['Y84']),
        fallMs=integer(life[2], 1000), timedLifeBuff=rawcode(life[1]), periodMs=timer(body['Y94']),
        fallTimeScaleMilli=number(body['Y94'], r'SetUnitTimeScale\(YA4,([\d.]+)\)', 1000),
        fallTicks=number(body['Y84'], r'NPI=GetTriggerEvalCount\(t\)-(\d+)'),
        stepFixed=number(body['Y84'], r'GetUnitX\(I01\)\+(\d+)\*Cos', 256),
        interval=number(body['Y84'], r'ModuloInteger\(NPI,(\d+)\)'),
        radius=number(body['Y84'], r'GroupEnumUnitsInRange\(g,IV1,IW1,(\d+)'),
        distancesMilli=[integer(length[1], 1000) + n * integer(length[2], 1000) for n in range(1, 8)],
        divisorMilli=number(body['Y84'], r'Y44\(P7I\)/([\d.]+)', 1000),
        damageHundredths=[(integer(hit[1], 100) + n * integer(hit[2], 100)) // integer(hit[3]) for n in range(1, 8)],
        burnPeriodMs=timer(body['Y64']), burnCount=number(body['Y54'], r'if NPI==(\d+)'),
        burnDivisor=number(body['Y74'], r'AK/(\d+)'), burnEffect=attached(combat, body['Y64']),
        explosion=original_effect(combat, find(body['Y84'], r'AddSpecialEffect\("([^"]+)"')[1]),
    )


def forge_data(combat, body, definitions, forge):
    summon = body['YY4']
    ident = unit_id(summon)
    tech = [rawcode(n) for n in re.findall(r'SetPlayerTechResearched\(GetOwningPlayer\(P7I\),(\d+)', summon)]
    if tech != combat.tables['UnitBalance'][ident]['upgrades'].split(','):
        raise ValueError('Forge Spirit tech order differs from the original unit')
    levels = []
    for item in tech:
        row = combat.tables['UpgradeData'][item]
        upgrades = []
        for n in range(integer(row['maxlevel'])):
            values = {}
            for i in ['1', '2', '3', '4']:
                kind = row['effect' + i]
                if kind == 'rarm':
                    values['armorHundredths'] = (n + 1) * integer(combat.tables['UnitBalance'][ident]['defUp'], 100)
                elif kind in ['rhpx', 'ratx', 'rmnx', 'ratr']:
                    field = {'rhpx': 'hp', 'ratx': 'damage', 'rmnx': 'mana', 'ratr': 'range'}[kind]
                    values[field] = integer(row['base' + i]) + n * integer(row['mod' + i])
            upgrades.append(values)
        levels.append(upgrades)
    life = find(summon, r'UnitApplyTimedLife\(I01,(\d+),(\d+)\+(\d+)\*XB4\)')
    melt = rawcode(find(summon, r'SetUnitAbilityLevel\(I01,(\d+),X24')[1])
    armor = rawcode(find(body['YE4'], r'GetUnitAbilityLevel\(P8I,(\d+)\)')[1])
    functions = combat.ability_func[melt]
    definitions[melt] = combat.ability(melt)
    definitions[melt].update(target='unit', animation='attack', description=clean(combat.ability_strings[melt]['Ubertip'].split('","')[0]))
    forge.update(
        unit=ident, effect=attached(combat, summon), tech=tech, exortUpgrades=levels[0], quasUpgrades=levels[1],
        melt=melt, armor=armor, projectile={'model': combat.resource(functions['Missileart']), 'speed': integer(functions['Missilespeed']), 'arcBasisPoints': integer(functions['Missilearc'], 10000)},
        autocast=combat.tables['UnitAbilities'][ident]['auto'] == melt,
        armorMs=timer(body['YE4']), armorHundredths=fields(combat.tables['AbilityData'][armor], 'DataA', 100),
        timedLifeBuff=rawcode(life[1]), doubleAbove=number(summon, r'if XB4>(\d+) and'),
        durationMs=[integer(life[2], 1000) + n * integer(life[3], 1000) for n in range(1, 8)],
    )


def ice_data(combat, body, wall, sun, snap):
    db = combat.tables['AbilityData']
    create = body['YR4']
    aura, damage = [rawcode(value) for value in re.findall(r'SetUnitAbilityLevel\(I01,(\d+)', create)[:2]]
    slows = [rawcode(n) for n in re.findall(r'then\nreturn (\d+)', body['YL4'])]
    duration = find(create, r'local real DC1=([\d.]+)\+([\d.]+)\*XB4')
    wall.update(
        proxy=unit_id(create), periodMs=timer(create), aura=aura, damageAbility=damage, slows=slows,
        pairs=number(create, r'exitwhen i>(\d+)'), distance=number(create, r'GetUnitX\(P7I\)\+(\d+)\*Cos'),
        spacing=number(create, r'QXI\+(\d+)\*i'), timedLifeBuff=rawcode(find(create, r'UnitApplyTimedLife\(I01,(\d+),DC1')[1]),
        radius=number(body['YT4'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)'), lingerMs=timer(body['YS4']),
        durationMs=[integer(duration[1], 1000) + n * integer(duration[2], 1000) for n in range(1, 8)],
        damageHundredths=fields(db[damage], 'DataA', 100), buff=buff_data(combat, db[aura]['BuffID1']),
        slowBasisPoints=[integer(db[ident]['DataA1'], -10000) for ident in slows],
    )
    vision = find(body['JI4'], r'I41\(GetOwningPlayer\(SFI\),([\d.]+),x,y,(\d+)\)')
    power = find(body['JI4'], r'\(3002\)\)\)\*([\d.]+)\+([\d.]+)\+(\d+)')
    sun.update(
        marker=original_effect(combat, find(body['JI4'], r'set s="([^"]+)"')[1]),
        impact=original_effect(combat, find(body['J04'], r'AddSpecialEffect\("([^"]+)"')[1]),
        delayMs=timer(body['JI4']), visionMs=integer(vision[1], 1000), visionRadius=integer(vision[2]),
        radius=number(body['J04'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)'),
        damageHundredths=[integer(power[1], 100) * n + integer(power[2], 100) + integer(power[3], 100) for n in range(1, 8)],
        excludedTypes=[rawcode(value) for name in ['RWI', 'RXI'] for value in re.findall(r'GetUnitTypeId\(SWI\)==(\d+)', body[name])],
    )
    freeze = rawcode(find(body['J24'], r'IA1\(I01,(\d+)\)')[1])
    lock = find(body['J34'], r'S6I\(t,(\d+),([\d.]+)-SUI\*([\d.]+)\)')
    active = find(body['J44'], r'TriggerRegisterTimerEvent\(t,([\d.]+)\+SUI\*([\d.]+),false\)')
    snap.update(
        proxy=unit_id(body['J24']), effect=attached(combat, body['J44']), stun=freeze, stunBuff=db[freeze]['BuffID1'],
        stunMs=integer(db[freeze]['HeroDur1'], 1000), unitStunMs=integer(db[freeze]['Dur1'], 1000),
        thresholdHundredths=number(body['J34'], r'GetEventDamage\(\)>(\d+)', 100),
        damageHundredths=[n * number(body['J24'], r'SUI\*(\d+)', 100) for n in range(1, 8)],
        lockKey=integer(lock[1]), cooldownUs=[integer(lock[2], 1000000) - n * integer(lock[3], 1000000) for n in range(1, 8)],
        durationMs=[integer(active[1], 1000) + n * integer(active[2], 1000) for n in range(1, 8)],
    )


def models_and_sounds(combat, hero, definitions, summoned):
    voice = combat.tables['UnitUI'][hero['id']]['unitSound']
    sounds = {'invoker' + event: label_sound(combat, voice + label) for event, label in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    cyclone = definitions['A0VK']
    sounds['invokerCyclone'] = loop_sound(combat, combat.ability_func[cyclone['buff']]['Effectsoundlooped'])
    sounds['invokerCyclone']['source']['buff'] = cyclone['buff']
    table = r'UI\SoundInfo\AbilitySounds.slk'
    label = combat.ability_func['A0XL']['Effectsound']
    row = slk(combat.read(table))[label]
    sounds['invokerGhost'] = {'paths': [combat.resource(row['DirectoryBase'].rstrip('\\') + '\\' + value) for value in row['FileNames'].split(',')], 'source': {'label': label, 'source': table, 'looping': False, 'is3d': True}}
    portrait = hero['model'][:-4] + '_portrait.mdx'
    resources = {hero['model'], hero['icon'], hero['projectile']}
    if combat.store.contains(portrait):
        resources.add(combat.resource(portrait))
    for unit in summoned.values():
        resources.add(unit['model'])
        if unit['id'] == definitions['A0VO']['unit']:
            resources.update([unit['icon'], unit['projectile']])
    for skill in definitions.values():
        resources.update([skill['icon'], skill['researchIcon'], *skill['effects']])
        resources.update(value['model'] for value in skill.values() if isinstance(value, dict) and 'model' in value)
    resources.update(value['model'] for value in definitions['A21Y']['orbVisuals'].values())
    resources.update(path for item in sounds.values() for path in item['paths'])
    resources.discard(None)
    models = set()
    pending = [path for path in resources if path.endswith('.mdx')]
    while pending:
        model = pending.pop()
        if model in models:
            continue
        models.add(model)
        for dependency in model_dependencies(combat.read(model)):
            path = combat.resource(dependency)
            if path:
                resources.add(path)
                if path.endswith('.mdx'):
                    pending.append(path)
    events = model_audio(combat, models)
    for event in events.values():
        resources.update(event['paths'])
    return {'resources': sorted(resources), 'resourceModels': sorted(models), 'modelSoundEvents': events, 'explicitSounds': sounds}


def build_invoker(combat):
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ('main EF1 ED1 EH1 EP1 SP1 QU1 K14 K04 KI4 J94 J74 JA4 JB4 JT4 JZ4 JV4 FZO XS4 XT4 X94 XV4 XK4 XR4 Y24 YC4 YK4 YQ4 JO4 J64 '
             'X84 X74 X34 X14 WU4 XZ4 XH4 XF4 XE4 XA4 XJ4 XY4 XX4 XW4 XN4 XM4 XL4 YO4 Y14 YI4 Y04 XU4 XQ4 XP4 YB4 Y94 Y84 Y34 Y44 Y74 Y64 Y54 '
             'YJ4 YY4 YX4 YW4 YV4 YZ4 YH4 YG4 YF4 YE4 YD4 YP4 YR4 YT4 YS4 YN4 YM4 YL4 J14 JI4 J04 YU4 J54 J44 J34 J24 '
             'CI1 CA1 CE1 IC1 P6I PTI PUI UPI URI PII RKI RYI RWI RXI PDI PBI I41 I21 S6I S4I').split()
    body = {name: combat.function(name) for name in names}
    hero_id = rawcode(find(body['QU1'], r'GetUnitTypeId\(SFI\)!=(\d+)')[1])
    hero = combat.unit(hero_id)
    profile_row = combat.func[hero_id]
    tavern, = [ident for ident, row in combat.func.items() if hero_id in row.get('Sellunits', '').split(',')]
    skills = sorted(combat.tables['UnitAbilities'][hero_id]['heroAbilList'].split(','), key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    upgraded = rawcode(re.findall(r'GetSpellAbilityId\(\)==(\d+)', body['KI4'])[-1])
    order = {int(index): rawcode(n) for index, n in re.findall(r'set HLI\[(\d+)\]=(\d+)', body['main'])}
    ordered = [order[index] for index in sorted(order)]
    definitions = {ident: combat.ability(ident) for ident in [*skills, upgraded, *ordered]}
    for ident, skill in definitions.items():
        mode = 'none'
        if ident in ordered:
            row = combat.tables['AbilityData'][ident]
            if row['code'] == 'ANcl':
                mode = {0: 'none', 1: 'unit', 2: 'point'}[integer(row.get('DataB1', 0))]
            elif row['code'] == 'AHbz':
                mode = 'point'
            skill['description'] = clean(combat.ability_strings[ident]['Ubertip'].split('","')[0])
        skill.update(target=mode, animation=combat.ability_func[ident].get('Animnames', 'spell').split(',')[0])
    invoke = definitions[skills[3]]
    invoke['scepter'] = scepter_data(combat, body, hero_id, skills[3], upgraded)
    orb_data(combat, body, definitions, skills, ordered)
    emp, tornado, alacrity, ghost, blast, meteor, forge, wall, sun, snap = [definitions[ident] for ident in ordered]
    storm_data(combat, body, emp, tornado, alacrity, ghost)
    fire_data(combat, body, blast, meteor)
    forge_data(combat, body, definitions, forge)
    ice_data(combat, body, wall, sun, snap)
    summoned = {ident: combat.unit(ident) for ident in [emp['proxy'], emp['burstProxy'], tornado['proxy'], tornado['spellProxy'], ghost['proxy'], blast['proxy'], blast['spellProxy'], meteor['fallProxy'], meteor['rollProxy'], forge['unit'], wall['proxy'], snap['proxy']]}
    for ident in [emp['burstProxy'], tornado['proxy'], meteor['fallProxy'], wall['proxy'], forge['unit']]:
        unit = summoned[ident]
        unit['nativeSequences'] = original_effect(combat, unit['model'])['nativeSequences']
    emp['burst'] = original_effect(combat, summoned[emp['burstProxy']]['model'])
    auxiliary = [{'command': index, 'abilityId': ident, 'rankSlot': 3, 'fixedRank': 1, 'cooldownSlot': index} for index, ident in enumerate(ordered, 5)]
    spec = {'key': 'invoker', 'id': hero_id, 'abilities': skills, 'tavern': tavern, 'button': list(map(int, profile_row['Buttonpos'].split(','))), 'auxiliaryAbilities': auxiliary}
    return {'heroSpec': spec, 'abilities': definitions, 'summonedUnits': summoned, **models_and_sounds(combat, hero, definitions, summoned), 'nativeRuntimeObserved': False, 'pendingNativeChecks': ['Exact native priority for two matching Buttonpos declarations and immediate orb orders while moving', 'Cyclone attachment Z key sampling, native collision movement during Blast, and 25/30ms scheduling within 50ms frames', 'Native aura linger, Ice Wall Atdg overlapping emitters, autocast poison projectile and armor debounce', 'Cold Snap first-hit listener order and Bcyc magic immunity interactions']}
