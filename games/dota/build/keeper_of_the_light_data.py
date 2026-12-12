import re

from economy_data import clean, integer, rawcode
from extract import model_dependencies, string_sections
from natures_prophet_data import interface_error_sound
from queen_of_pain_data import label_sound
from venomancer_data import buff_data, model_audio, model_free_unit, original_effect


def find(source, expression):
    match = re.search(expression, source)
    if not match:
        raise ValueError('Keeper of the Light source changed: ' + expression)
    return match


def number(source, expression, scale=1):
    return integer(find(source, expression)[1], scale)


def effect(combat, body):
    match = find(body, r'AddSpecialEffectTarget\("([^"]+)",\w+,"([^"]+)"')
    return original_effect(combat, match[1], match[2])


def portrait(combat, definition):
    model = definition['model']
    alt = model[:-4] + '_portrait.mdx'
    return combat.resource(alt) if combat.store.contains(alt) else model


def scepter(combat, functions):
    unit_id = find(functions['Ignis_Main'], r'GetUnitTypeId\(GetTriggerUnit\(\)\)==(\d+)')[1]
    ident = rawcode(find(functions['EF1'], r'if EE1==' + unit_id + r'[^\n]+ then\nreturn (\d+)')[1])
    alias = find(functions['ED1'], r'if EE1==' + unit_id + r'[^\n]+ then\nreturn (\w+)')[1]
    item_ids = set()
    holder = None
    aliases = set(re.findall(r'E81==(\w+)', functions['EH1']))
    for block in functions['main'].split('set GO0=GO0+1\n')[1:]:
        declared = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        row = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if not row:
            continue
        item = rawcode(row[1])
        if alias in declared:
            holder = item
        if declared & aliases and combat.tables['ItemData'][item]['class'] == 'Permanent':
            item_ids.add(item)
    if not holder or holder not in item_ids:
        raise ValueError('Original Keeper of the Light Scepter item missing')
    source, upgraded = combat.tables['AbilityData'][ident]['DataC1'].split(',')
    return {
        'holderItem': holder, 'itemIds': sorted(item_ids), 'upgrade': ident, 'original': source, 'ability': upgraded,
        'passive': rawcode(find(functions['X23'], r'if GetUnitAbilityLevel\(P7I,(\d+)\)==0 then')[1]),
        'visionProxy': rawcode(find(functions['X23'], r'CreateUnit\(GetOwningPlayer\(GetTriggerUnit\(\)\),(\d+)')[1]),
        'periodMs': number(functions['X23'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000),
        'formAbilities': [rawcode(value) for value in re.findall(r'UnitAddAbility\(P7I,(\d+)\)', functions['X23'])],
    }


def illuminate(combat, body, light):
    charge = body['WJ3']
    checks = body['WV3']
    launch = body['WE3']
    heal = body['WC3']
    max_steps = find(checks, r'WW3=(\d+)\+SUI\*(\d+)')
    vision = find(checks, r'UnitApplyTimedLife\(I01,(\d+),([\d.]+)\)')
    ghost = find(checks, r'UnitApplyTimedLife\(ZK3,(\d+),([\d.]+)\)')
    light.update(
        chargePeriodMs=number(charge, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000),
        originOffset=number(charge, r'GetUnitX\(SFI\)\+(\d+)\*Cos'),
        chargeProxy=rawcode(find(charge, r'set I01=CreateUnit\(GetOwningPlayer\(SFI\),(\d+)')[1]),
        spiritProxy=rawcode(find(charge, r'set ZK3=CreateUnit\(GetOwningPlayer\(SFI\),(\d+)')[1]),
        spiritOpacityByte=number(charge, r'SetUnitVertexColor\(ZK3,255,255,255,(\d+)'),
        spiritHideMs=integer(ghost[2], 1000), spiritHideBuff=rawcode(ghost[1]),
        visionProxy=rawcode(find(checks, r'set I01=CreateUnit\(GetOwningPlayer\(I01\),(\d+)')[1]),
        visionStep=number(checks, r'GetUnitX\(I01\)\+(\d+)\*\(T82\)'),
        visionDurationMs=integer(vision[2], 1000), visionBuff=rawcode(vision[1]),
        scaleIncrementPercent=number(checks, r'SetUnitScale\(I01,I2R\(100\+(\d+)\*T82'),
        casterEffect=original_effect(combat, combat.ability_func[light['id']]['Casterart'], combat.ability_func[light['id']]['Casterattach']),
    )
    for level in light['levels']:
        n = level['rank']
        level.update(channelMs=integer(light['nativeFields']['DataA' + str(n)], 1000), chargeSteps=integer(max_steps[1]) + integer(max_steps[2]) * n)
    spell = rawcode(find(launch, r'IA1\(I01,(\d+)\)')[1])
    row = combat.tables['AbilityData'][spell]
    functions = combat.ability_func[spell]
    heal_step = find(heal, r'local real DX1=(\d+)\*([\d.]+)')
    area = find(heal, r'GroupEnumUnitsInRange\(H03,x,y,(\d+)\+(\d+),')
    restore = find(heal, r'set AK=\((\d+)\*SUI\)\*([\d.]+)')
    light['wave'] = {
        'id': spell, 'proxy': rawcode(find(launch, r'CreateUnit\(GetOwningPlayer\(WF3\),(\d+)')[1]),
        'offset': number(launch, r'GetUnitX\(WF3\)-(\d+)\*Cos'),
        'projectile': original_effect(combat, functions['Missileart']), 'speed': integer(functions['Missilespeed']),
        'distance': integer(row['DataC1']), 'initialRadius': integer(row['Area1']), 'finalRadius': integer(row['DataD1']),
        'maximumDamageHundredths': integer(row['DataB1'], 100),
        'damageHundredths': [integer(row['DataA' + str(rank)], 100) for rank in range(1, integer(row['levels']) + 1)],
        'healPeriodMs': number(body['WD3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000),
        'healStepFixed': integer(heal_step[2], integer(heal_step[1]) * 256),
        'healSteps': number(heal, r'if NPI>(\d+) then'), 'healRadius': integer(area[1]) + integer(area[2]),
        'healPerChargeHundredths': integer(restore[2], integer(restore[1], 100)),
    }


def mana_leak(combat, body, leak):
    timer = body['W73']
    drain = [rawcode(value) for value in re.findall(r'return (\d{10})', body['W53'])]
    buffs = [rawcode(value) for value in re.findall(r'return (\d{10})', body['W63'])]
    stun_id = rawcode(find(body['DD1'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    stun = combat.tables['AbilityData'][stun_id]
    thresholds = [(integer(duration, 1000), rank) for duration, rank in re.findall(r'if DC1>=([\d.]+) then\nreturn (\d+)', body['DB1'])]
    duration = find(timer, r'P8I,(\d+)\+([\d.]+)\*SUI\)')
    ticks = find(timer, r'KO2==\(SUI\+(\d+)\)\*(\d+)')
    leak.update(
        periodMs=number(body['W93'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000),
        maxDisplacement=number(timer, r'if d>(\d+) then'),
        drainBasisPointsPerUnit=number(timer, r'local real W83=\(([\d.]+)\)\*d', 10000),
        effectThresholdHundredths=number(timer, r'if W83>(\d+) and', 100),
        effectEvery=number(timer, r'ModuloInteger\(GetTriggerEvalCount\(t\),(\d+)\)'),
        stunBelowHundredths=number(timer, r'UNIT_STATE_MANA\)<(\d+) then', 100),
        effect=effect(combat, body['W93']), drainEffect=effect(combat, timer),
        stunProxy=rawcode(find(body['DD1'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+)')[1]),
        stunAbility=stun_id,
    )
    for level, ability, buff in zip(leak['levels'], drain, buffs, strict=True):
        n = level['rank']
        if combat.tables['AbilityData'][ability]['BuffID1'] != buff:
            raise ValueError('Mana Leak ability and native buff mismatch')
        requested = integer(duration[1], 1000) + n * integer(duration[2], 1000)
        rank = next(key for threshold, key in thresholds if requested >= threshold)
        level.update(
            ticks=(n + integer(ticks[1])) * integer(ticks[2]), drainAbility=ability, buff=buff,
            stunRank=integer(rank), stunBuff=stun.get('BuffID' + rank, stun['BuffID1']),
            stunMs=integer(stun.get('HeroDur' + rank, stun['Dur' + rank]), 1000), unitStunMs=integer(stun['Dur' + rank], 1000),
        )


def spirit_commands(combat, body, spirit, definitions):
    db = combat.tables['AbilityData']
    spirit.update(
        forms=[], dayStart=number(body['PLI'], r'GetTimeOfDay\(\)>([\d.]+)', 400),
        dayEnd=number(body['PLI'], r'GetTimeOfDay\(\)<([\d.]+)', 400),
        buff=buff_data(combat, db[spirit['active']]['BuffID1']),
        ignisRegistered=combat.jass.count('Ignis_Main') > 1,
    )
    alternate = definitions[spirit['scepter']['passive']]
    alternate.update(kind='passive', target='passive', animation='')
    for index, level in enumerate(definitions[spirit['active']]['levels']):
        ident = db[spirit['active']]['UnitID' + str(level['rank'])]
        if db[spirit['scepter']['formAbilities'][index]]['DataA1'] != ident:
            raise ValueError('Permanent Spirit Form unit differs from temporary form')
        form = combat.unit(ident)
        form['portrait'] = portrait(combat, form)
        if not {spirit['recalls'][index], spirit['blinds'][index]}.issubset(form['nativeAbilityIds']):
            raise ValueError('Spirit Form native commands differ from JASS')
        spirit['forms'].append(form)
    recall = definitions[spirit['recalls'][0]]
    help_error = rawcode(find(body['W43'], r'GetObjectName\((\d+)\)')[1])
    lock = find(body['W13'], r'SCI\(P8I,(\d+),([\d.]+)\)')
    burst = re.findall(r'AddSpecialEffect\("([^"]+)"', body['W13'])
    recall.update(
        searchRadius=number(body['W23'], r'GroupEnumUnitsInRange\(g,0,0,(\d+)'),
        damageThresholdHundredths=number(body['W13'], r'GetEventDamage\(\)>(\d+)', 100),
        disableHelpKey=number(body['W43'], r'\((\d+)\)\)\)then'),
        errorText=clean(combat.strings[help_error]['Name']),
        errorDurationMs=number(body['PZI'], r'DisplayTimedTextToPlayer\(PVI,[\d.-]+,[\d.-]+,([\d.]+)', 1000),
        lockKey=integer(lock[1]), lockMs=integer(lock[2], 1000),
        channelEffect=effect(combat, body['W23']), casterEffect=original_effect(combat, burst[0]), targetEffect=original_effect(combat, burst[1]),
    )
    delays = {rawcode(ident): integer(delay, 1000) for ident, delay in re.findall(r'GetSpellAbilityId\(\)==(\d+) then\nset DC1=(\d+)', body['W23'])}
    for ident in spirit['recalls']:
        definitions[ident]['levels'][0]['delayMs'] = delays[ident]
    blind = definitions[spirit['blinds'][0]]
    spell = rawcode(find(body['WP3'], r'IA1\(I01,(\d+)\)')[1])
    row = db[spell]
    blind.update(
        proxy=rawcode(find(body['X03'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]),
        blindProxy=rawcode(find(body['WP3'], r'CreateUnit\(JK,(\d+)')[1]),
        blindAbility=spell, buff=buff_data(combat, row['BuffID1']),
        radius=number(body['X03'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)'),
        delayMs=number(body['X03'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', 1000),
        pushPeriodUs=number(body['WU3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000000),
        pushSteps=number(body['WQ3'], r'if NPI==(\d+) then'),
        pushStepFixed=number(body['WR3'], r'PTI\(x\+(\d+)\*Cos', 256),
        treeRadius=number(body['WR3'], r'UPI\(x,y,(\d+)\)'),
        marginFixed=number(body['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)', 256),
    )
    for index, ident in enumerate(spirit['blinds']):
        n = str(index + 1)
        definitions[ident]['levels'][0].update(durationMs=integer(row['HeroDur' + n], 1000), unitDurationMs=integer(row['Dur' + n], 1000), missBasisPoints=integer(row['DataB' + n], 10000))


def build_keeper_of_the_light(combat):
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['W13', 'W23', 'W33', 'W43', 'W53', 'W63', 'W73', 'W93', 'WA3', 'WB3', 'WC3', 'WD3', 'WE3', 'WJ3', 'WK3', 'WL3', 'WM3', 'WN3', 'WO3', 'WP3', 'WQ3', 'WR3', 'WS3', 'WT3', 'WU3', 'WV3', 'WY3', 'WZ3', 'X03', 'X13', 'X23', 'X33', 'X43', 'XI3', 'Ignis_Main', 'CT1', 'CU1', 'CE1', 'CI1', 'IC1', 'PLI', 'RKI', 'NNI', 'PJI', 'PZI', 'PTI', 'PUI', 'SCI', 'SBI', 'T2I', 'DD1', 'DB1', 'UPI', 'URI', 'UEI', 'ES1', 'AH1', 'AG1', 'EF1', 'ED1', 'EH1', 'XQ1', 'XU1', 'Y01', 'Y11', 'Y21', 'YI1', 'main']
    body = {name: combat.function(name) for name in names}
    hero_id = rawcode(find(body['Ignis_Main'], r'GetUnitTypeId\(GetTriggerUnit\(\)\)==(\d+)')[1])
    hero = combat.unit(hero_id)
    profile = combat.func[hero_id]
    tavern, = [ident for ident, row in combat.func.items() if hero_id in row.get('Sellunits', '').split(',')]
    skills = sorted((ident for ident in combat.tables['UnitAbilities'][hero_id]['heroAbilList'].split(',') if ident != 'A0NR'), key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    upgrade = scepter(combat, body)
    if skills[3] != upgrade['original']:
        raise ValueError('Unexpected Spirit Form learn ability')
    active = rawcode(find(body['X33'], r'IA1\(P7I,(\d+)\)')[1])
    release = rawcode(find(body['WJ3'], r'AH1\(SFI,(\d+)')[1])
    recalls = [rawcode(value) for value in re.findall(r'GetSpellAbilityId\(\)==(\d+)', body['W33'])]
    blinds = [rawcode(value) for value in re.findall(r'GetSpellAbilityId\(\)==(\d+)', body['XI3'])]
    definitions = {ident: combat.ability(ident) for ident in [*skills, active, release, *recalls, *blinds, upgrade['ability'], upgrade['passive']]}
    light, leak, chakra, spirit = [definitions[key] for key in skills]
    spirit.update(scepter=upgrade, active=active, recalls=recalls, blinds=blinds)
    for ident, skill in definitions.items():
        mode = 'unit-or-point' if ident in [skills[0], *recalls] else 'unit' if ident in skills[1:3] else 'point' if ident in blinds else 'none'
        skill.update(target=mode, animation=combat.ability_func[ident].get('Animnames', 'spell').split(',')[0])
        if ident in [*recalls, *blinds, active, upgrade['passive']]:
            skill['description'] = clean(combat.ability_strings[ident]['Ubertip'].split('","')[0])
    for ident, predicate in [(skills[0], 'CT1'), (recalls[0], 'CU1'), (blinds[0], 'CE1')]:
        definitions[ident].update(
            excludedMarker=rawcode(find(body[predicate], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
            allowedAncientTypes=[rawcode(value) for value in re.findall(r'C11==(\d+)', body['CI1'])],
        )
    illuminate(combat, body, light)
    mana_leak(combat, body, leak)
    chakra['effect'] = effect(combat, body['WN3'])
    for level in chakra['levels']:
        level['restoreHundredths'] = level['rank'] * number(body['WS3'], r'(\d+)\*GetUnitAbilityLevel\(SFI', 100)
    spirit_commands(combat, body, spirit, definitions)
    blind = definitions[blinds[0]]
    summoned = {ident: combat.unit(ident) for ident in [light['chargeProxy'], light['spiritProxy'], light['visionProxy'], light['wave']['proxy'], leak['stunProxy'], blind['proxy'], blind['blindProxy']]}
    summoned[upgrade['visionProxy']] = model_free_unit(combat, upgrade['visionProxy'])
    blind['ringEffect'] = original_effect(combat, summoned[blind['proxy']]['model'])
    voice = combat.tables['UnitUI'][hero_id]['unitSound']
    sounds = {'keeperOfTheLight' + event: label_sound(combat, voice + label) for event, label in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    sounds['keeperOfTheLightError'] = interface_error_sound(combat, body['PZI'])
    resources = {hero['model'], hero['icon'], hero['projectile'], portrait(combat, hero), light['wave']['projectile']['model'], spirit['buff']['icon']}
    resources.update(unit['model'] for unit in summoned.values())
    for form in spirit['forms']:
        resources.update([form['model'], form['icon'], form['projectile'], form['portrait']])
    for ability in definitions.values():
        resources.update([ability['icon'], ability['researchIcon'], *ability['effects']])
        resources.update(value['model'] for value in ability.values() if isinstance(value, dict) and 'model' in value)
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
    auxiliary = [
        {'command': 5, 'abilityId': release, 'rankSlot': 0, 'fixedRank': 1, 'cooldownSlot': 5, 'immediateOrder': True},
        {'command': 6, 'abilityId': recalls[0], 'rankSlot': 3, 'fixedRank': 1, 'cooldownSlot': 6},
        {'command': 7, 'abilityId': blinds[0], 'rankSlot': 3, 'fixedRank': 1, 'cooldownSlot': 7},
        {'command': 8, 'abilityId': upgrade['passive'], 'rankSlot': 3, 'cooldownSlot': 8},
    ]
    spec = {'key': 'keeperOfTheLight', 'id': hero_id, 'abilities': skills, 'tavern': tavern, 'button': list(map(int, profile['Buttonpos'].split(','))), 'auxiliaryAbilities': auxiliary}
    return {'heroSpec': spec, 'abilities': definitions, 'summonedUnits': summoned, 'resources': sorted(resources), 'resourceModels': sorted(models), 'modelSoundEvents': events, 'explicitSounds': sounds, 'nativeRuntimeObserved': False, 'pendingNativeChecks': ['ANbf native swept lane, first rank on zero early release and launch timing', 'JASS zero timers deferred one simulation frame, same-time channel completion and half-second trigger order', 'Permanent form on item loss, unregistered Ignis_Main and visibility tick order', 'DD1 native A0X6 rank twenty missing HeroDur uses Dur20', 'A10W native random word consumption and decimal parsing are pending runtime comparison']}
