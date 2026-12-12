from decimal import Decimal, ROUND_HALF_UP
import re

from economy_data import clean, integer, rawcode
from extract import model_dependencies, string_sections
from queen_of_pain_data import label_sound
from venomancer_data import buff_data, model_audio, model_free_unit, original_effect


def source_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Night Stalker source changed: ' + pattern)
    return match


def basis_points(value):
    return int((Decimal(value) * 10000).to_integral_value(rounding=ROUND_HALF_UP))


def build_night_stalker(combat):
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for ident, row in string_sections(combat.read('Units\\ItemAbility' + suffix + '.txt')).items():
            destination.setdefault(ident, row)
    names = ['UC4', 'UD4', 'LE1', 'UE4', 'UF4', 'UG4', 'LF1', 'UH4', 'UZ4', 'UV4', 'LG1', 'UW4', 'UX4', 'UJ4', 'UK4', 'LD1', 'PLI', 'IC1', 'IA1', 'ES1', 'ED1', 'EF1', 'EH1', 'F9O', 'CHO', 'HA1', 'IU2', 'ZE1', 'P25', 'main']
    bodies = {name: combat.function(name) for name in names}
    hero_id = 'Udre'
    hero = combat.unit(hero_id)
    profile = combat.func[hero_id]
    declared_skills = combat.tables['UnitAbilities'][hero_id]['heroAbilList'].split(',')
    skills = sorted((ident for ident in declared_skills if ident != 'Aamk'), key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    tavern, = [ident for ident, row in combat.func.items() if hero_id in row.get('Sellunits', '').split(',')]
    specification = {'key': 'nightStalker', 'id': hero_id, 'abilities': skills, 'tavern': tavern, 'button': list(map(int, profile['Buttonpos'].split(',')))}
    abilities = {ident: combat.ability(ident) for ident in skills}
    void, fear, hunter, darkness = [abilities[ident] for ident in skills]
    void['target'] = 'unit'
    void['targetTypes'] = void['nativeFields']['targs1'].split(',')
    void['slows'] = {}
    void['projectileSpeed'] = integer(combat.ability_func[void['id']]['Missilespeed'])
    void['projectile'] = {'model': None, 'speed': void['projectileSpeed']}
    void['effect'] = original_effect(combat, combat.ability_func[void['id']]['TargetArt'])
    void['animation'] = combat.ability_func[void['id']]['Animnames']
    for rank in void['levels']:
        suffix = str(rank['rank'])
        rank['damageHundredths'] = integer(void['nativeFields']['DataA' + suffix], 100)
        rank['stunMs'] = integer(void['nativeFields']['HeroDur' + suffix], 1000)
    proxy_ids = re.findall(r'CreateUnit\(GetOwningPlayer\(GetTriggerUnit\(\)\),(\d+)', bodies['UD4'])
    if len(set(proxy_ids)) != 1 or bodies['UD4'].count('IssueTargetOrder(I01,"slow",GetSpellTargetUnit())') != 2:
        raise ValueError('Void dummy orders changed')
    void['slowProxy'] = combat.unit(rawcode(proxy_ids[0]))
    slow_ids = re.findall(r'call IA1\(I01,(\d+)\)', bodies['UD4'])
    for phase, number in zip(['night', 'day'], slow_ids, strict=True):
        ident = rawcode(number)
        row = combat.tables['AbilityData'][ident]
        void['slows'][phase] = {'id': ident, 'buff': buff_data(combat, row['BuffID1']), 'durationMs': integer(row['Dur1'], 1000), 'heroDurationMs': integer(row['HeroDur1'], 1000), 'moveBasisPoints': basis_points(row['DataA1']), 'attackBasisPoints': basis_points(row['DataB1'])}
    fear_id = rawcode(source_match(bodies['UK4'], r'call UnitAddAbility\(GetTriggerUnit\(\),(\d+)\)')[1])
    native = combat.ability(fear_id)
    row = native['nativeFields']
    native['targetTypes'] = row['targs1'].split(',')
    native['target'] = 'unit'
    native['buff'] = buff_data(combat, row['BuffID1'])
    native['projectileSpeed'] = integer(combat.ability_func[fear_id]['Missilespeed'])
    native['projectile'] = {'model': None, 'speed': native['projectileSpeed']}
    for rank in native['levels']:
        suffix = str(rank['rank'])
        rank.update({'missBasisPoints': basis_points(row['DataB' + suffix]), 'disableFlags': integer(row['DataA' + suffix]), 'unitDurationMs': integer(row['Dur' + suffix], 1000)})
    if 'Cool5' not in row:
        text = clean(combat.ability_strings[fear_id]['Ubertip']).split('This has reduced effect during the day.')[1]
        native['levels'][4]['cooldownMs'] = integer(source_match(text, r'Cooldown: *(\d+) seconds')[1], 1000)
        native['dayCooldownSource'] = 'A08C day Ubertip; native Cool5 absent'
    fear['target'] = 'unit'
    fear['hotkey'] = native['hotkey']
    fear['variants'] = [native]
    fear['castShadow'] = combat.unit(rawcode(source_match(bodies['UF4'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]))
    fear['castShadow']['sequence'] = source_match(bodies['UF4'], r'SetUnitAnimation\(I01,"([^"]+)"\)')[1]
    fear['castShadow']['opacityByte'] = (100 - integer(source_match(bodies['UF4'], r'SetUnitVertexColorBJ\(I01,0,0,0,(\d+)\)')[1])) * 255 // 100
    hunter['target'] = hunter['kind'] = 'passive'
    hunter['hotkey'] = clean(combat.ability_strings[hunter['id']]['Researchhotkey'])
    hunter['nativeAbility'] = rawcode(source_match(bodies['UK4'], r'call IA1\(GetTriggerUnit\(\),(\d+)\)')[1])
    aura = combat.tables['AbilityData'][hunter['nativeAbility']]
    hunter['buff'] = buff_data(combat, aura['BuffID1'])
    hunter['periodMs'] = integer(source_match(bodies['UK4'], r'TriggerRegisterTimerEventPeriodic\(t,([\d.]+)\)')[1], 1000)
    hunter['sightPeriodMs'] = integer(source_match(bodies['UK4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000)
    hunter['sightProxy'] = model_free_unit(combat, rawcode(source_match(bodies['UK4'], r'CreateUnit\(GetOwningPlayer\(GetTriggerUnit\(\)\),(\d+)')[1]))
    hunter['handEffects'] = []
    for ident in re.findall(r'call IA1\(UY4,(\d+)\)', bodies['UJ4']):
        ident = rawcode(ident)
        functions = combat.ability_func[ident]
        hunter['handEffects'].append({'id': ident, 'attachments': [functions['Targetattach'], functions['Targetattach1']], 'effect': original_effect(combat, functions['TargetArt'])})
    for rank in hunter['levels']:
        suffix = str(rank['rank'])
        rank.update({'moveBasisPoints': basis_points(aura['DataA' + suffix]), 'attackBasisPoints': basis_points(aura['DataB' + suffix])})
    item_alias = source_match(bodies['UX4'], r'ES1\(UY4,FR0\[(\w+)\]\)')[1]
    item_block = next(block for block in bodies['main'].split('set GO0=GO0+1\n') if 'set ' + item_alias + '=GO0\n' in block)
    hunter['scepterItem'] = rawcode(source_match(item_block, r'set FR0\[GO0\]=(\d+)')[1])
    if 'set FDO=ED1(B71)' not in bodies['F9O'] or 'set EJ1=UnitAddItemById(B71,FR0[FDO])' not in bodies['F9O']:
        raise ValueError('Original holder-specific Scepter replacement changed')
    declared_aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    item_ids = set()
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        aliases = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if aliases & declared_aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                item_ids.add(ident)
    hunter['scepterInputs'] = sorted(item_ids)
    upgraded_id = rawcode(source_match(bodies['UZ4'], r'if SUI==0 then\nset SUI=GetUnitAbilityLevel\(P7I,(\d+)\)')[1])
    upgrade = combat.ability(upgraded_id)
    daylight = source_match(bodies['PLI'], r'GetTimeOfDay\(\)>([\d.]+) and GetTimeOfDay\(\)<([\d.]+)')
    length = integer(combat.misc['DayLength'], 1000)
    scale = basis_points(source_match(bodies['IU2'], r'SetTimeOfDayScale\(([\d.]+)\)')[1])
    darkness.update({'target': 'none', 'variants': [upgrade], 'scepter': {'ability': upgraded_id, 'item': hunter['scepterItem']}, 'clock': {'periodMs': length * 10000 // scale, 'startHour': integer(source_match(bodies['IU2'], r'SetFloatGameState\(GAME_STATE_TIME_OF_DAY,([\d.]+)\)')[1]), 'dayAfterHour': integer(daylight[1]), 'dayBeforeHour': integer(daylight[2]), 'nativeOverrideSaveAndRestoreStaticallyVerified': True, 'nativeRuntimeObserved': False}, 'cleanupTimerMs': [integer(number, 1000) for number in re.findall(r'set DC1=(\d+)', bodies['UZ4'])], 'enemyVisionReductionMechanismVerified': False})
    voices = { 'nightStalker' + event: label_sound(combat, combat.tables['UnitUI'][hero_id]['unitSound'] + suffix) for event, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')] }
    roots = {hero['model'], combat.resource(hero['model'][:-4] + '_portrait.mdx'), combat.resource(profile['Art']), void['effect']['model'], void['slowProxy']['model'], fear['castShadow']['model'], native['buff']['model'], hunter['buff']['model'], void['slows']['day']['buff']['model']}
    roots.update(item['effect']['model'] for item in hunter['handEffects'])
    roots.update({hunter['buff']['icon'], native['buff']['icon'], void['slows']['day']['buff']['icon']})
    for ability in [*abilities.values(), native, upgrade]:
        roots.update([ability['icon'], ability['researchIcon'], *ability['effects']])
    resources = set(roots)
    models = set()
    pending = sorted(path for path in roots if path.endswith('.mdx'))
    while pending:
        model = pending.pop()
        if model in models:
            continue
        models.add(model)
        for path in model_dependencies(combat.read(model)):
            resolved = combat.resource(path)
            if resolved:
                resources.add(resolved)
                if resolved.endswith('.mdx'):
                    pending.append(resolved)
    events = model_audio(combat, models)
    voice_files = sorted({path for sound in voices.values() for path in sound['paths']})
    resources.update(voice_files)
    for event in events.values():
        resources.update(event['paths'])
    return {'heroSpec': specification, 'abilities': abilities, 'resources': sorted(resources), 'resourceModels': sorted(models), 'voiceFiles': voice_files, 'modelSoundEvents': events, 'explicitSounds': voices, 'nativeRuntimeObserved': False, 'pendingNativeChecks': ['Original-client AIct event ordering, time rounding and render-phase calibration', '25% enemy sight tooltip has no confirmed consumer in UZ4/UH4', 'Native AOae aura apply/release tick, ANdh/AHtb native impact, slow dummy dispatch/dispel and effect overlap', 'Native HUD, original sound/visual playback and original-client comparison', 'Original per-item handle ownership and precise timing of inventory transforms and o01A ownership polling', 'AUGA and AUGS model event labels refer to two morph WAV files absent from supplied MPQs']}
