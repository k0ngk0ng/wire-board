import re

from bloodseeker_data import original_sound
from economy_data import clean, integer, rawcode
from extract import string_sections
from hero_data import build_hero
from jakiro_data import original_buff, original_effect, label_sound, resource_closure
from lion_data import error_sound


def checked(body, pattern):
    value = re.search(pattern, body)
    if not value:
        raise ValueError('Pit Lord source changed: ' + pattern)
    return value


def source_abilities(combat, bodies):
    original = combat.tables['UnitAbilities']['N00R']['heroAbilList'].split(',')
    abilities = {key: combat.ability(key) for key in original if key not in ['Aamk', 'AIcd']}
    occupied = {entry['button'][0] for entry in abilities.values()}
    slot, = set(range(4)) - occupied
    passive = combat.ability_func['AIcd']
    combat.ability_func['AIcd'] = {'Buttonpos': f'{slot},2', 'Researchbuttonpos': f'{slot},0', **passive}
    try:
        abilities['AIcd'] = combat.ability('AIcd')
    finally:
        combat.ability_func['AIcd'] = passive
    order = sorted(abilities, key=lambda key: abilities[key]['button'][0])
    taverns = {unit['type'] for unit in combat.scene['units'] if 'N00R' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if 'AIcd' not in original or order != ['A01I', 'A0RA', 'AIcd', 'A0R0'] or len(taverns) != 1:
        raise ValueError('Original Pit Lord command order changed')
    deactivate = rawcode(checked(bodies['ID5'], r'IA1\(P7I,(\d+)\)')[1])
    abilities[deactivate] = combat.ability(deactivate)
    abilities[deactivate]['description'] = clean(combat.ability_strings[deactivate]['Ubertip'].split('","')[0])
    abilities['AIcd'].update(kind='passive', buttonSource='Only free command column when AIcd lacks Buttonpos')
    for key, target in zip([*order, deactivate], ['point', 'point', 'passive', 'unit-or-point', 'none']):
        entry = abilities[key]
        fields = combat.ability_func[key]
        animation = fields.get('Animnames', 'spell')
        entry.update(target=target, nativeFunctions=fields, animation='stand channel' if animation == 'stand,channel' else animation.split(',')[0],
                     targetTypes=entry['nativeFields']['targs1'].split(','), researchHotkey=clean(combat.ability_strings[key].get('Researchhotkey', '')))
    auxiliary = {'command': 5, 'abilityId': deactivate, 'rankSlot': 3, 'fixedRank': 1, 'cooldownSlot': 5, 'immediateOrder': True}
    spec = {'key': 'pitLord', 'id': 'N00R', 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func['N00R']['Buttonpos'].split(','))),
            'abilities': order, 'auxiliaryAbilities': [auxiliary]}
    return abilities, spec


def fire_data(combat, bodies, fire, sounds):
    proxy = rawcode(checked(bodies['IL5'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),x,y,0\)')[1])
    spell = rawcode(checked(bodies['IL5'], r'IA1\(I01,(\d+)\)')[1])
    row = combat.tables['AbilityData'][spell]
    if row['code'] != 'ANrf' or not re.fullmatch(r'function IJ5 takes nothing returns nothing\s+endfunction', bodies['IJ5'].strip()):
        raise ValueError('Firestorm native spell or IJ5 changed')
    for level in fire['levels']:
        n = str(level['rank'])
        level.update(waves=integer(row['DataA' + n]), waveHundredths=integer(row['DataB' + n], 100),
                     shards=integer(row['DataC' + n]), buildingBasisPoints=integer(row['DataD' + n], 10000),
                     burnHundredths=integer(row['DataE' + n], 100), capHundredths=integer(row['DataF' + n], 100),
                     periodMs=integer(row['Cast' + n], 1000), burnMs=integer(row['Dur' + n], 1000), radius=integer(row['Area' + n]))
    visual = combat.ability_func[row['EfctID1']]
    fire.update(proxy=proxy, proxyAbility=spell, nativeProxy=row, proxyOrder=checked(bodies['IL5'], r'IssuePointOrder\(I01,"([^"]+)"')[1],
                effect=original_effect(combat, visual['Effectart']), burn=original_buff(combat, row['BuffID1'].split(',')[0]),
                emptyAllyChecks=integer(checked(bodies['IK5'], r'GetTriggerEvalCount\(t\)==(\d+)')[1]),
                allyRadius=integer(checked(bodies['IK5'], r'GetUnitY\(I01\),(\d+),Condition\(function CT1')[1]),
                soundKey='pitLordWave', loopKey='pitLordLoop', scriptFunctions='S51 IM5 IL5 IK5 IJ5 CT1'.split())
    sounds[fire['soundKey']] = label_sound(combat, visual['Effectsound'])
    sounds[fire['loopKey']] = label_sound(combat, visual['Effectsoundlooped'])
    sounds[fire['loopKey']]['source']['looping'] = True


def pit_data(combat, bodies, pit, sounds):
    order = bodies['IO5']
    proxy = rawcode(checked(order, r'CreateUnit\(GetOwningPlayer\(GetEnumUnit\(\)\),(\d+)')[1])
    root = rawcode(checked(order, r'IA1\(I01,(\d+)\)')[1])
    data = combat.tables['AbilityData'][root]
    for level in pit['levels']:
        n = str(level['rank'])
        level.update(rootMs=integer(data['HeroDur' + n], 1000), unitRootMs=integer(data['Dur' + n], 1000))
    init, check = bodies['I35'], bodies['I25']
    limit = integer(checked(combat.jass, r'constant real ZLI=(\d+)')[1])
    attack = checked(bodies['P6I'], r'if P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,(true|false),(true|false),(\w+),(\w+),')
    pit.update(proxy=proxy, rootAbility=root, nativeRoot=data, rootOrder=checked(order, r'IssueTargetOrder\(I01,"([^"]+)"')[1],
               roots=[original_buff(combat, ident) for ident in data['BuffID1'].split(',')],
               markers=integer(checked(init, r'local integer JF2=(\d+)')[1]),
               markerRadius=integer(checked(combat.jass, r'constant real ZMI=(\d+)')[1]),
               radius=integer(checked(check, r'GroupEnumUnitsInRange\(DY1,x,y,(\d+)')[1]),
               effect=original_effect(combat, checked(init, r'local string fx="([^"]+)"')[1]),
               periodMs=integer(checked(init, r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
               checks=limit * integer(checked(check, r'GetTriggerEvalCount\(t\)>ZLI\*(\d+)')[1]) + 1,
               damageHundredths=integer(checked(order, r'P6I\(ZNI,GetEnumUnit\(\),1,(\d+)\)')[1], 100),
               damageProfile={'p6iMode': 1, 'attack': attack[1] == 'true', 'ranged': attack[2] == 'true', 'attackType': attack[3], 'damageType': attack[4]},
               excludedAbility=rawcode(checked(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
               allowedAncients=[rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
               soundKey='pitLordPit', scriptFunctions='S41 I65 I35 I25 IO5 CA1 CI1 IC1 P6I IO1'.split())
    variable = checked(init, r'IO1\((\w+),')[1]
    sounds[pit['soundKey']] = original_sound(combat, bodies['main'], variable)
    sounds[pit['soundKey']]['source']['distanceCutoff'] = integer(checked(bodies['main'], r'SetSoundDistanceCutoff\(' + variable + r',([\d.]+)\)')[1])


def aura_data(combat, bodies, aura):
    body = bodies['OZ5']
    base, scale = checked(body, r'TriggerRegisterTimerEvent\(t,(\d+)\+SUI\*(\d+),false').groups()
    for level in aura['levels']:
        level.update(damageBasisPoints=integer(aura['nativeFields']['DataA' + str(level['rank'])], 10000),
                     bonusMs=integer(base, 1000) + integer(scale, 1000) * level['rank'])
    damage_ids = [rawcode(value) for value in re.findall(r'set BS\[\d+\]=(\d+)', bodies['main'])]
    hero_bonus, unit_bonus = [integer(amount) for amount in re.findall(r'set EB2=(\d+)', body)]
    fields = aura['nativeFunctions']
    aura.update(buff=original_buff(combat, aura['nativeFields']['BuffID1']),
                caster=original_effect(combat, fields['Targetart'], fields['Targetattach']),
                deathRadius=sum(integer(value) for value in checked(body, r'IsUnitInRange\(P7I,IFO,(\d+)\+(\d+)\)').groups()),
                excludedTypes=[rawcode(checked(body, r'GetUnitTypeId\(IFO\)!=(\d+)')[1]), *[rawcode(value) for value in re.findall(r'id==(\d+)', bodies['V51'])]],
                nativeKey=integer(checked(body, r'SaveInteger\(LY,\(GetHandleId\(P7I\)\),\((\d+)\)')[1]),
                periodMs=integer(checked(bodies['OW5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
                damageAbilities=[{'id': key, 'amount': integer(combat.tables['AbilityData'][key]['DataA1'])} for key in damage_ids],
                heroBonus=hero_bonus, unitBonus=unit_bonus, scriptFunctions='S91 OX5 OW5 OZ5 OH5 OV5 G21 V51'.split())


def rift_data(combat, bodies, rift):
    start, watch, end = bodies['ID5'], bodies['I75'], bodies['IA5']
    base = integer(checked(start, r'TriggerRegisterTimerEvent\(t,(\d+)-GetUnitAbilityLevel')[1])
    limits = [integer(value) for value in re.findall(r'R2O=(\d+)', watch)]
    for level in rift['levels']:
        rank = level['rank']
        level.update(delayMs=(base - rank) * 1000, followLimit=limits[rank % len(limits)])
    names = ['direct', 'point', 'release', 'target', 'caster']
    codes = [rawcode(value) for value in re.findall(r'GetObjectName\((\d+)\)', bodies['IE5'] + start + end)]
    errors = {name: {'object': ident, 'text': clean(combat.strings[ident]['Name'])} for name, ident in zip(names, dict.fromkeys(codes))}
    text = checked(bodies['PZI'], r'DisplayTimedTextToPlayer\(PVI,([-\d.]+),([-\d.]+),([-\d.]+),"([^"]+)"\+N7I')
    players = [integer(checked(bodies['main'], r'set ' + key + r'\[0\]=Player\((\d+)\)')[1]) for key in re.findall(r'==(\w+)\[0\]', bodies['C92'])]
    path, attachment = checked(start, r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)').groups()
    gate = checked(bodies['I85'], r'SCI\(GetEnumUnit\(\),(\d+),(\d+)\)')
    rift.update(searchRadius=integer(checked(bodies['IC5'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)')[1]),
                radius=integer(checked(bodies['I95'], r'GetUnitY\(P7I\),(\d+),Condition\(function CU1')[1]),
                followMs=integer(checked(start, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
                showAfter=integer(checked(watch, r'elseif NPI>(\d+) then')[1]),
                followUnit=rawcode(checked(start, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]),
                errorStyle={'durationMs': integer(text[3], 1000), 'position': [integer(text[1], 100), integer(text[2], 100)],
                            'color': list(bytes.fromhex(text[4][2:])), 'sound': 'pitLordError'},
                errors=errors, cameraKey=integer(gate[1]), cameraGateMs=integer(gate[2], 1000), factionPlayers=players,
                effect=original_effect(combat, path, attachment),
                portal=original_effect(combat, checked(bodies['I95'], r'AddSpecialEffect\("([^"]+)"')[1]),
                arrival=original_effect(combat, checked(bodies['I85'], r'AddSpecialEffect\("([^"]+)"')[1]),
                scriptFunctions='S21 IF5 IE5 IG5 ID5 IC5 IB5 IA5 I75 I95 I85 C92 CU1 SCI SBI PZI PJI'.split())


def build_pit_lord(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = 'S51 IM5 IL5 IK5 IJ5 CT1 S41 I65 I35 I25 IO5 S91 OX5 OW5 OZ5 OH5 OV5 G21 S21 IF5 IE5 IG5 ID5 IC5 IB5 IA5 I75 I95 I85 C92 CU1 SCI SBI CA1 CI1 IC1 V51 P6I PZI PJI IO1 main'.split()
    bodies = {name: combat.function(name) for name in names}
    abilities, spec = source_abilities(combat, bodies)
    hero = build_hero(combat, spec)
    fire, pit, aura, rift = [abilities[key] for key in spec['abilities']]
    pending = [
        'ANrf A262 first rain impact, terrain scatter, BNrd refresh phase, burn admission and A01I placeholder native effect',
        'Aens projectile, magic immune and air admission, CA1 sample alignment, hidden e00E proxy and GraveMarker tracks',
        'AIcd missing Buttonpos fallback, native AOac pulse, residual duration and base damage rounding before G21 bonuses',
        'Dark Rift non-faction selection failure, cancellation and overlapping unit spells, moving anchor, portal timing and SetUnitPosition grouping',
        'Per-actor native pan, exact h098 visibility clock and locust sight, positional audio and asset lifetimes',
    ]
    sounds = {'pitLordError': error_sound(combat, bodies['PZI'])}
    fire_data(combat, bodies, fire, sounds)
    pit_data(combat, bodies, pit, sounds)
    aura_data(combat, bodies, aura)
    rift_data(combat, bodies, rift)
    for index, key in enumerate(spec['abilities']):
        abilities[key]['pendingNativeChecks'] = [pending[index], pending[-1]]
    summons = {ident: combat.unit(ident) for ident in sorted({fire['proxy'], pit['proxy'], rift['followUnit']})}
    follow = summons[rift['followUnit']]
    follow['nativeSequences'] = original_effect(combat, follow['model'])['nativeSequences']
    models = {path for path in combat.resources - before if path.endswith('.mdx')}
    models.update([hero['model'], hero['portrait'], follow['model'], fire['effect']['model'], fire['burn']['model'], pit['effect']['model'],
                   pit['roots'][0]['model'], aura['caster']['model'], aura['buff']['model'], rift['effect']['model'], rift['arrival']['model'], rift['portal']['model']])
    closure, model_sounds = resource_closure(combat, models)
    return {'heroSpec': spec, 'abilities': abilities, 'summonedUnits': summons,
            'appearance': {'sequences': original_effect(combat, hero['model'])['nativeSequences'], 'nativeGraphics': combat.tables['UnitUI']['N00R']},
            'sourceFunctions': {name: combat.functions[name] for name in names}, 'resourceClosure': closure,
            'modelSoundDependencies': model_sounds, 'explicitSounds': sounds, 'resources': sorted(combat.resources - before),
            'nativeRuntimeObserved': False, 'pendingNativeChecks': pending}
