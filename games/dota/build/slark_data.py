import re

from economy_data import integer, rawcode
from extract import model_dependencies
from lion_data import label_sound as ability_sound, lightning_data
from queen_of_pain_data import label_sound
from venomancer_data import buff_data, model_audio, original_effect


def require(body, pattern):
    result = re.search(pattern, body)
    if not result:
        raise ValueError('Slark source changed: ' + pattern)
    return result


def value(body, pattern, scale=1):
    return integer(require(body, pattern)[1], scale)


def code(body, pattern):
    return rawcode(require(body, pattern)[1])


def original_proxy(combat, body):
    ident = code(body, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')
    proxy = combat.unit(ident)
    proxy['nativeSequences'] = original_effect(combat, proxy['model'])['nativeSequences']
    return proxy


def trigger_period(body):
    return value(body, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000000)


def damage(bodies):
    profile = require(bodies['P6I'], r'P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+),')
    return {'attackType': profile[1], 'damageType': profile[2], 'attack': True, 'ranged': True}


def target_filter(bodies, name):
    source = bodies[name]
    if 'IsUnitType(GetFilterUnit(),UNIT_TYPE_STRUCTURE)==false' not in source or 'IC1(GetFilterUnit())==false' not in source or 'CI1(GetFilterUnit())' not in source:
        raise ValueError('Slark group filter changed')
    return {
        'marker': code(source, r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0'),
        'ancientExceptions': [rawcode(i) for i in re.findall(r'C11==(\d+)', bodies['CI1'])],
    }


def pact_data(combat, bodies, spell):
    pulse, cost = bodies['XV5'], bodies['XZ5']
    if pulse.count('call XZ5(P7I)') != 2 or pulse.index('call EO1(P7I)') < pulse.rindex('call XZ5(P7I)') or 'call DU1(P7I,0,0)' not in pulse:
        raise ValueError('Dark Pact purge sequence changed')
    power = require(bodies['XH5'], r'GetUnitAbilityLevel\(WVI,\d+\)\*(\d+)\)/(\d+)\)')
    life = require(cost, r'GetUnitAbilityLevel\(P7I,\d+\)\*(\d+)\)/(\d+)\nset DH1=DH1/([\d.]+)')
    for level in spell['levels']:
        rank = level['rank']
        level['damageHundredths'] = (rank * integer(power[1]) // integer(power[2])) * 100
        level['selfHundredths'] = (rank * integer(life[1]) // integer(life[2])) * 100 // integer(life[3])
    other = require(bodies['WF1'], r'elseif WG1==(\d+) then\ncall ExecuteFunc\("TM1"\)')[1]
    spell.update({
        'delayMs': value(bodies['XW5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', 1000),
        'periodMs': trigger_period(pulse) // 1000, 'pulses': value(pulse, r'if NPI==(\d+) then'),
        'radius': value(pulse, r'GroupEnumUnitsInRange\(g,x,y,(\d+),Condition\(function CA1'),
        'firstPurge': value(pulse, r'if GetTriggerEvalCount\(t\)==(\d+) then') + 1,
        'lifeRatioBasisPoints': value(cost, r'UNIT_STATE_LIFE\)<=DH1\*([\d.]+)', 10000),
        'paddingHundredths': value(cost, r'UNIT_STATE_LIFE\)/[\d.]+-(\d+)', 100),
        'purgeIds': [rawcode(i) for i in re.findall(r'call EI1\((\d+)\)', bodies['main'])],
        'dynamicIds': [rawcode(i) for i in re.findall(r'set (?:FUI|G0I|GII|G1I)\[\d+\]=(\d+)', bodies['TM1'])],
        'dynamicBuff': code(bodies['DU1'], r'UnitRemoveAbility\(P7I,(\d+)\)'),
        'dynamicHero': code(bodies['ZE1'], r'set DC0\[' + other + r'\]=(\d+)'),
        'proxy': original_proxy(combat, pulse),
        'timedLifeMs': value(pulse, r'UnitApplyTimedLife\(I01,\d+,([\d.]+)\)', 1000),
        'timedLifeBuff': code(pulse, r'UnitApplyTimedLife\(I01,(\d+),'),
        'damageProfile': damage(bodies), 'targetFilter': target_filter(bodies, 'CA1'),
        'integerDivision': {'enemyDivisor': integer(power[2]), 'selfDivisor': integer(life[2]), 'selfRealDivisor': integer(life[3])},
    })


def pounce_data(combat, bodies, spell, hero):
    cast, move, hit, leash = [bodies[name] for name in ['Y95', 'Y85', 'Y75', 'Y65']]
    if 'RKI(GetFilterUnit())==false' not in bodies['D21'] or 'UNIT_TYPE_HERO)==true' not in bodies['D21'] or 'IssueTargetOrder(P7I,"attack",P8I)' not in hit:
        raise ValueError('Pounce D21 or attack issue changed')
    stride = require(move, r'IV1=BA3\+\((\d+)\*\((\d+)\+(\d+)\*(\d+)\)/(\d+)\)\*NPI')
    step = integer(stride[1]) * (integer(stride[2]) + integer(stride[3]) * integer(stride[4])) // integer(stride[5])
    sequence = value(move, r'SetUnitAnimationByIndex\(P7I,(\d+)\)')
    sequences = list(original_effect(combat, hero['model'])['nativeSequences'])
    limits = require(bodies['main'], r'SetCameraBounds\(([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_LEFT\),([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_BOTTOM\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_RIGHT\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_TOP\)')
    margin = value(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')
    if margin != value(bodies['PUI'], r'GetRectMinY\(bj_mapInitialPlayableArea\)\+(\d+)'):
        raise ValueError('Asymmetric Pounce clip margins')
    coefficient = value(hit, r'P6I\(P7I,P8I,1,(\d+)\*SUI\)', 100)
    for rank in spell['levels']:
        rank['damageHundredths'] = coefficient * rank['rank']
    lightning = lightning_data(combat, require(hit, r'AddLightning\("(\w+)",true,')[1])
    color = require(hit, r'SetLightningColor\(UZI,([\d.]+),([\d.]+),([\d.]+),([\d.]+)\)')
    lightning['color'] = [integer(component, 255) for component in color.groups()]
    spell.update({
        'distance': value(cast, r'local real QWI=(\d+)'), 'height': value(move, r'local real YD3=(\d+)'),
        'step': step, 'periodUs': trigger_period(cast), 'sequenceIndex': sequence, 'sequence': sequences[sequence],
        'bounds': [integer(limits[i]) + (margin if i < 3 else -margin) for i in range(1, 5)],
        'radius': value(move, r'GroupEnumUnitsInRange\(g,IV1,IW1,(\d+),Condition\(function D21'),
        'endDistance': value(move, r'if YB3<(\d+)'), 'evaluationLimit': value(move, r'GetTriggerEvalCount\(t\)>(\d+)'),
        'timeScaleMilli': value(move, r'SetUnitTimeScale\(P7I,([\d.]+)\)', 1000),
        'treeHalfExtent': value(move, r'UPI\(GetUnitX\(P7I\),GetUnitY\(P7I\),(\d+)\)'),
        'treeTypes': [rawcode(i) for i in re.findall(r'GetDestructableTypeId\(d\)==(\d+)', bodies['RJI'])],
        'markerAbility': code(move, r'UnitRemoveAbility\(P7I,(\d+)\)'),
        'leashKey': value(move, r'SCI\(P8I,(\d+),'),
        'markerDurationMs': value(move, r'SCI\(P8I,\d+,([\d.]+)\)', 1000),
        'leashRadius': value(leash, r'QNI\(QXI,QYI,QJI,QKI\)>(\d+)'),
        'breakDistance': value(leash, r'if QWI>(\d+)'),
        'leashPeriodUs': trigger_period(hit), 'leashDurationMs': value(leash, r'NPI>\(([\d.]+)/', 1000),
        'lightning': lightning, 'damageProfile': damage(bodies), 'targetFilter': target_filter(bodies, 'D21'),
    })


def shift_data(bodies, spell):
    formula = require(bodies['YI5'], r'SCI\(P7I,(\d+),([\d.]+)-GetUnitAbilityLevel\(GetAttacker\(\),\d+\)\*([\d.]+)\)')
    durations = re.findall(r'set DC1=(\d+)', bodies['XP5'])
    conditions = re.findall(r'IMinBJ\(GetHero(?:Str|Int|Agi)\(P8I,false\)-(\d+),(\d+)\)', bodies['XP5'])
    if len(conditions) != 9 or len(set(conditions)) != 1 or 'GetEventDamageSource()==P7I' not in bodies['XU5']:
        raise ValueError('Essence Shift base attribute rules changed')
    for rank, duration in zip(spell['levels'], durations, strict=True):
        rank['durationMs'] = integer(duration, 1000)
        rank['guardMs'] = integer(formula[2], 1000) - integer(formula[3], 1000) * rank['rank']
    heroes = re.findall(r'set (?:DZ0|DW0|DY0)\[\d+\]=(\d+)', bodies['ZE1']) + re.findall(r'id==(\d+)', bodies['SEI'])
    spell.update({
        'guardKey': integer(formula[1]), 'heroTypes': sorted({rawcode(ident) for ident in heroes}),
        'watchMs': value(bodies['Y05'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', 1000),
        'delayMs': value(bodies['XU5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', 1000),
        'excludedType': code(bodies['Y15'], r'GetUnitTypeId\(GetTriggerUnit\(\)\)!=(\d+)'),
        'minimumBase': integer(conditions[0][0]), 'takePerAttribute': integer(conditions[0][1]),
    })


def dance_data(combat, bodies, spell, hero):
    cast, poll, learn, follow = [bodies[name] for name in ['Y45', 'XY5', 'XL5', 'Y35']]
    table = combat.tables['AbilityData']
    books = [rawcode(i) for i in re.findall(r'SetPlayerAbilityAvailable\(GetOwningPlayer\(GetTriggerUnit\(\)\),(\d+),false\)', learn)]
    for rank, book in zip(spell['levels'], books, strict=True):
        ids = table[book]['DataA1'].split(',')
        speed, regen = [table[i] for i in ids[1:]]
        if table[book]['code'] != 'Aspb' or speed['code'] != 'Aasl' or regen['code'] != 'Aoar' or regen['DataB1'] != '1':
            raise ValueError('Shadow Dance passive spellbook changed')
        rank.update({'book': book, 'abilities': ids, 'moveBasisPoints': integer(speed['DataA1'], 10000), 'regenBasisPoints': integer(regen['DataA1'], 10000)})
    hidden = [rawcode(i) for i in re.findall(r'AH1\(P7I,(\d+),1,d\)', cast)]
    if len(hidden) != 2 or any(table[ident]['code'] != 'Apiv' or table[ident]['DataA1'] != '1' for ident in hidden):
        raise ValueError('Shadow Dance invisibility helpers changed')
    enter = code(cast, r'UnitAddAbility\(P7I,(\d+)\)')
    exit_id = code(follow, r'UnitAddAbility\(P7I,(\d+)\)')
    form = table[enter]['DataA1']
    if table[enter]['UnitID1'] != hero['id'] or table[exit_id]['DataA1'] != hero['id'] or table[exit_id]['UnitID1'] != form:
        raise ValueError('Shadow form pairing changed')
    spell.update({
        'periodMs': trigger_period(learn) // 1000, 'thresholdMs': value(poll, r'if XJ5>([\d.]+) then', 1000),
        'neutralBlockMs': value(poll, r'GW1\+(\d+)', 1000), 'neutralPlayer': value(combat.jass, r'set DO=Player\((\d+)\)'),
        'durationMs': value(cast, r'local real d=([\d.]+)', 1000), 'followUs': trigger_period(cast),
        'hiddenKey': value(cast, r'\(\((\d+)\)\),\(1\)\)'), 'otherHiddenKey': value(bodies['BM1'], r'\(\((\d+)\)\)\)\)==1'),
        'doomBuff': code(poll, r'or GetUnitAbilityLevel\(P7I,(\d+)\)>0 then\nset XK5=0'),
        'invisibilityIds': hidden, 'fadeMs': integer(table[hidden[0]]['HeroDur1'], 1000),
        'enter': enter, 'exit': exit_id, 'form': combat.unit(form), 'proxy': original_proxy(combat, cast),
        'moveBuff': buff_data(combat, speed['BuffID1']), 'regenBuff': buff_data(combat, regen['BuffID1']),
        'abilityDetails': {i: table[i] for i in sorted({*hidden, enter, exit_id, *(i for rank in spell['levels'] for i in rank['abilities'])})},
    })


def build_slark(combat):
    names = 'main QP1 WF1 ZE1 UMI P6I XH5 XZ5 XV5 XW5 XX5 R61 XY5 XL5 XM5 R51 XN5 XS5 XP5 XQ5 XU5 Y05 YI5 Y15 YO5 Y25 R31 Y35 Y45 Y55 R41 Y65 Y75 Y85 Y95 YA5 R71 AH1 AG1 BM1 DU1 EO1 EI1 TM1 IA1 IC1 NKI NYI NXI SCI SBI SEI D21 CA1 CI1 RKI TII PTI PUI QDI QNI UPI N1I URI RJI'.split()
    bodies = {name: combat.function(name) for name in names}
    index = require(bodies['WF1'], r'elseif WG1==(\d+) then\ncall ExecuteFunc\("R31"\)')[1]
    dispatch = bodies['WF1'].split('elseif WG1==' + index + ' then\n')[1].split('elseif')[0]
    if not all('call ExecuteFunc("' + name + '")' in dispatch for name in ('R31', 'R41', 'R51', 'R61', 'R71')):
        raise ValueError('Slark trigger registration changed')
    ident = code(bodies['ZE1'], r'set DC0\[' + index + r'\]=(\d+)')
    hero = combat.unit(ident)
    declared = combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',')
    skills = sorted((i for i in declared if i != 'Aamk'), key=lambda i: integer(combat.ability_func[i]['Buttonpos'].split(',')[0]))
    expected = [code(bodies[fn], r'Get(?:SpellAbilityId|LearnedSkill)\(\)==(\d+)') for fn in ['XX5', 'YA5', 'Y25', 'Y55']]
    if expected != skills:
        raise ValueError('Slark learning slots changed')
    tavern, = [i for i, row in combat.func.items() if ident in row.get('Sellunits', '').split(',')]
    spec = {'key': 'slark', 'id': ident, 'abilities': skills, 'button': list(map(int, combat.func[ident]['Buttonpos'].split(','))), 'tavern': tavern}
    abilities = {i: combat.ability(i) for i in skills}
    for slot, ability in enumerate(abilities.values()):
        ability.update(target='passive' if slot == 2 else 'none', kind='passive' if slot == 2 else 'active', animation=combat.ability_func[skills[slot]].get('Animnames', ''))
    pact, pounce, shift, dance = abilities.values()
    pact_data(combat, bodies, pact)
    pounce_data(combat, bodies, pounce, hero)
    shift_data(bodies, shift)
    dance_data(combat, bodies, dance, hero)
    bank = combat.tables['UnitUI'][ident]['unitSound']
    sounds = {'slark' + event: label_sound(combat, bank + suffix) for event, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    voices = sorted({path for entry in sounds.values() for path in entry['paths']})
    sounds['slarkShadowRegen'] = ability_sound(combat, dance['regenBuff']['nativeFunctions']['Effectsoundlooped'], True)
    roots = {hero['model'], hero['icon'], hero['shadow']['texture'], combat.resource(hero['model'][:-4] + '_portrait.mdx'), pounce['lightning']['texture']}
    for spell in abilities.values():
        roots.update([spell['icon'], spell['researchIcon'], *spell['effects']])
    for art in [pact['proxy'], dance['proxy'], dance['form'], dance['moveBuff'], dance['regenBuff']]:
        roots.update(art[field] for field in ['model', 'icon'] if art.get(field))
    models = set()
    pending = sorted(path for path in roots if path.endswith('.mdx'))
    while pending:
        model = pending.pop()
        if model in models:
            continue
        models.add(model)
        for dependency in model_dependencies(combat.read(model)):
            path = combat.resource(dependency)
            if path:
                roots.add(path)
                if path.endswith('.mdx'):
                    pending.append(path)
    events = model_audio(combat, models)
    for entry in [*events.values(), *sounds.values()]:
        roots.update(entry['paths'])
    pending_native = [
        'Timer quantization, first evaluation and integer-to-real transitions in the native client',
        'Dark Pact negative low-life result clamped to zero, EO1 and DU1 purge ordering and native debuff expiry',
        'Pounce centered collision, group ordering, original map bounds, target order conflicts and height animation restart',
        'Essence Shift real SetHeroStr life clamping, near-death and overlapping native attribute changes',
        'Shadow Dance enemy team visibility, original 10 ms Apiv fade, unit transformation, true sight, aura activation and passive healing cadence',
        'Client MDX timings, sound overlap and PONC lightning geometry',
    ]
    return {'heroSpec': spec, 'abilities': abilities, 'voiceFiles': voices, 'explicitSounds': sounds, 'modelSoundEvents': events, 'resourceModels': sorted(models), 'resources': sorted(roots), 'nativeRuntimeObserved': False, 'pendingNativeChecks': pending_native}
