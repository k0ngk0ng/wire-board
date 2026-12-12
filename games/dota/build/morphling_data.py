import re

from economy_data import clean, integer, rawcode
from extract import string_sections
from global_entry_data import build_global_entry
from hero_data import build_hero
from jakiro_data import original_effect, projectile_data, resource_closure
from lion_data import error_sound


def checked(body, pattern):
    value = re.search(pattern, body)
    if not value:
        raise ValueError('Morphling original source changed: ' + pattern)
    return value


def adjusted_hero(combat, spec, bodies):
    hero = build_hero(combat, spec)
    item = rawcode(checked(bodies['JS3'], r'CreateItem\((\d+),GetUnitX')[1])
    ability = combat.tables['ItemData'][item]['abilList']
    native = combat.tables['AbilityData'][ability]
    if native['code'] != 'AImi':
        raise ValueError('Morphling one-time life adjustment changed')
    adjustment = integer(native['DataA1'])
    hero['spawnAdjustment'] = {'item': item, 'ability': ability, 'baseHp': hero['baseHp'], 'adjustment': adjustment}
    hero['baseHp'] += adjustment
    hero['hpLevel1Derived'] += adjustment
    hero['hp'] += adjustment
    colors = checked(bodies['JY3'], r'RMaxBJ\((\d+)\+(\d+)\*\(JJ3-JK3\),(\d+)\)')
    hero['tint'] = {'periodMs': integer(checked(bodies['JS3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
                    'base': integer(colors[1]), 'perDifference': integer(colors[2]), 'minimum': integer(colors[3]),
                    'transparency': [integer(value) for value in checked(bodies['JY3'], r'GetRandomReal\(([\d.]+),([\d.]+)\)').groups()]}
    return hero


def waveform_data(combat, bodies, spell):
    start, pulse = bodies['JI3'], bodies['J03']
    damage = checked(pulse, r'set JO=GetUnitAbilityLevel\(PKI,\d+\)\*(\d+)\+(\d+)')
    for level in spell['levels']:
        level['damageHundredths'] = integer(damage[1], 100) * level['rank'] + integer(damage[2], 100)
    bounds = build_global_entry(combat)['rect']['boundsFixed256']
    margin = integer(checked(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1], 256)
    step = checked(pulse, r'IV1=II3\+(\d+)\*([\d.]+)\*Cos')
    attack = checked(bodies['YU3'], r'UnitDamageTarget\(XO,GetEnumUnit\(\),JO,(true|false),(true|false),(\w+),(\w+),')
    spell.update(
        flag=integer(checked(start, r'GetHandleId\(PKI\)\),\((\d+)\),\(true\)')[1]),
        interrupt=rawcode(checked(pulse, r'GetSpellAbilityId\(\)==(\d+)')[1]),
        step=integer(step[2], integer(step[1])), minimumSteps=integer(checked(start, r'/50\),(\d+)\)')[1]),
        radius=sum(integer(value) for value in checked(pulse, r'GroupEnumUnitsInRange\(Z51,IO3,I23,(\d+)\+(\d+)').groups()),
        periodMs=integer(checked(start, r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
        boundsFixed=[value + (margin if index < 2 else -margin) for index, value in enumerate(bounds)],
        excludedAbility=rawcode(checked(bodies['YP3'], r'GetUnitAbilityLevel\(YQ3,(\d+)\)')[1]),
        effect=original_effect(combat, checked(pulse, r'AddSpecialEffect\("([^"]+)"')[1]),
        damageProfile={'attack': attack[1] == 'true', 'ranged': attack[2] == 'true', 'attackType': attack[3], 'damageType': attack[4]},
        scriptFunctions='Y61 YR3 JI3 J03 YP3 YU3 QAI PTI PUI'.split())


def strike_data(combat, bodies, spell):
    strike = bodies['JR3']
    minimum_damage = integer(checked(strike, r'set JQ3=([\d.]+)\n')[1], 10000)
    minimum_stun = integer(checked(strike, r'set K03=([\d.]+)\n')[1], 1000)
    for level in spell['levels']:
        rank = level['rank']
        level.update(baseHundredths=rank * integer(checked(strike, r'set JU3=(\d+)\*SUI')[1], 100),
                     maximumDamageBasisPoints=rank * integer(checked(strike, r'set JQ3=([\d.]+)\*SUI')[1], 10000),
                     maximumStunMs=rank * 1000 + integer(checked(strike, r'local real KO3=([\d.]+)\+SUI')[1], 1000))
    stun = rawcode(checked(bodies['DD1'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    row = combat.tables['AbilityData'][stun]
    tiers = []
    for threshold, rank in re.findall(r'if DC1>=([\d.]+) then\nreturn (\d+)', bodies['DB1']):
        tiers.append({'minimumMs': integer(threshold, 1000), 'rank': integer(rank),
                      'stunMs': integer(row.get('HeroDur' + rank, row['Dur' + rank]), 1000), 'unitStunMs': integer(row['Dur' + rank], 1000)})
    attack = checked(bodies['P6I'], r'if P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,(true|false),(true|false),(\w+),(\w+),')
    text = checked(strike, r',(\d+),P8I,([\d.]+),(\d+),(\d+),(\d+),(\d+)\)')
    spell.update(
        minimumDamageBasisPoints=minimum_damage, minimumStunMs=minimum_stun, tiers=sorted(tiers, key=lambda entry: entry['rank']),
        stunAbility=stun, stunBuff=row['BuffID1'], push=[integer(value) for value in re.findall(r'set IT3=(\d+)\n', strike)],
        treeSquare=integer(checked(strike, r'GetLocationY\(JP3\),(\d+)')[1]),
        excludedType=rawcode(checked(bodies['JT3'], r'GetUnitTypeId\(GetSpellTargetUnit\(\)\)!=(\d+)')[1]),
        missile=projectile_data(combat, spell['id']), impact=original_effect(combat, spell['nativeFunctions']['TargetArt']),
        damageProfile={'p6iMode': 1, 'attack': attack[1] == 'true', 'ranged': attack[2] == 'true', 'attackType': attack[3], 'damageType': attack[4]},
        floatingText={'lifetimeMs': integer(text[1], 1000), 'fontSizeMillionths': integer(text[2], 1000000),
                      'colorRgba': list(map(integer, text.groups()[2:])), 'height': integer(checked(bodies['UYI'], r'SetTextTagPosUnit\(tt,UXI,(\d+)\)')[1]),
                      'velocityMillionths': [integer(value, 1000000) for value in checked(bodies['UYI'], r'SetTextTagVelocity\(tt,([\d.]+),([\d.]+)\)').groups()],
                      'fadeMs': integer(checked(bodies['UYI'], r'SetTextTagFadepoint\(tt,([\d.]+)')[1], 1000), 'visibility': 'source-visible-to-local-or-observer'},
        scriptFunctions='Y81 JT3 JR3 DD1 DB1 NNI UPI UYI P6I'.split())


def morph_data(combat, bodies, agility, strength):
    learn, orders, apply = bodies['JW3'], bodies['JH3'], bodies['JA3']
    first, other = map(integer, re.findall(r'SetHeroAgi\(SFI,GetHeroAgi\(SFI,false\)\+(\d+)', learn))
    manual = integer(checked(orders, r'JA3\(SFI,1,(\d+)\*JV3\)')[1], 100)
    automatic = integer(checked(bodies['JF3'], r'JA3\(SFI,1,([\d.]+)/SUI\)')[1], 100)
    last_rate = 1000 // integer(checked(orders, r'set JV3=([\d.]+)\n')[1], 1000)
    activation = [integer(value) for value in re.findall(r'GetIssuedOrderId\(\)==(\d+)', orders)]
    markers = [rawcode(value) for value in re.findall(r'UnitAddAbility\(SFI,(\d+)\)', orders)]
    for index, spell in enumerate([agility, strength]):
        for level in spell['levels']:
            rank = level['rank']
            rate = last_rate if rank == 4 else rank
            level.update(bonus=first if rank == 1 else other, transfersPerSecond=rate,
                         manualCostHundredths=manual // rate, autoCostHundredths=automatic // rank)
        fields = combat.ability_func[markers[index]]
        spell.update(orders={'manual': activation[index + 4], 'on': activation[index], 'off': activation[index + 2]},
                     visualAbility=markers[index], effect=original_effect(combat, fields['Targetart'], fields['Targetattach']),
                     transfer=integer(checked(apply, r'SetHeroAgi\(SFI,JD3-(\d+),true')[1]),
                     donorFloor=integer(checked(apply, r'JD3>(\d+) and IC1')[1]),
                     manualExcludedOrder=integer(checked(orders, r'and L!=(\d+) and L!=')[1]),
                     scriptFunctions='Y71 JX3 JW3 JH3 JF3 JG3 JA3'.split())


def replicate_data(combat, bodies, replicate, move):
    create, tick = bodies['J63'], bodies['J13']
    original = replicate['nativeFields']
    for level in replicate['levels']:
        suffix = str(level['rank'])
        level.update(outgoingBasisPoints=integer(original['DataA' + suffix], 10000),
                     incomingBasisPoints=integer(original['DataB' + suffix], 10000))
    error = rawcode(checked(bodies['J93'], r'GetObjectName\((\d+)\)')[1])
    color = [integer(value) for value in checked(tick, r'SetTextTagColorBJ\(tt,(\d+),(\d+),(\d+),(\d+)\)').groups()]
    replicate.update(
        buff=original['BuffID1'], returnAbility=move['id'],
        targetKey=integer(checked(bodies['J83'], r'GetHandleId\(SFI\)\),\((\d+)\)')[1]),
        imageKey=integer(checked(create, r'SaveUnitHandle\(LY,\(S5I\),\((\d+)\),\(J23\)')[1]),
        disableKey=integer(checked(bodies['JO3'], r'LoadInteger\(LY,\(GetHandleId\(SFI\)\),\((\d+)\)')[1]),
        availableValue=integer(checked(bodies['JO3'], r'==\((\d+)\)then')[1]),
        periodMs=integer(checked(create, r'TriggerRegisterTimerEvent\(t,(\d+),true')[1], 1000),
        countdown={'lifetimeMs': integer(checked(tick, r'SetTextTagLifespan\(tt,([\d.]+)')[1], 1000),
                   'colorRgba': [min(100, value) * 255 // 100 for value in [*color[:3], 100 - color[3]]],
                   'fadeMs': integer(checked(tick, r'SetTextTagFadepoint\(tt,([\d.]+)')[1], 1000),
                   'fontSizeMillionths': integer(checked(tick, r'SetTextTagText\(tt,I2S\(NPI\),([\d.]+)')[1], 1000000),
                   'height': 0, 'velocityMillionths': [integer(value, 1000000) for value in checked(tick, r'SetTextTagVelocity\(tt,([\d.]+),([\d.]+)').groups()]},
        error={'object': error, 'text': clean(combat.strings[error]['Name']), 'sound': 'morphlingError'},
        scriptFunctions='Y91 J73 J83 J53 J63 J13 JO3 J33 J43 J93 PJI PZI'.split())
    move['effect'] = original_effect(combat, checked(bodies['J43'], r'AddSpecialEffect\("([^"]+)"')[1])


def build_morphling(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = 'WF1 Y51 JN3 JS3 JY3 Y61 YR3 JI3 J03 YP3 YU3 QAI PTI PUI Y71 JX3 JW3 JH3 JF3 JG3 JA3 Y81 JT3 JR3 NNI P6I DD1 DB1 UPI UYI Y91 J73 J83 J53 J63 J13 JO3 J33 J43 J93 PJI PZI'.split()
    bodies = {name: combat.function(name) for name in names}
    raw = combat.tables['UnitAbilities']['O00P']['heroAbilList'].split(',')
    abilities = {key: combat.ability(key) for key in raw if key != 'A0NR'}
    order = sorted(abilities, key=lambda key: abilities[key]['researchButton'][0])
    taverns = {unit['type'] for unit in combat.scene['units'] if 'O00P' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if order != ['A0FN', 'A0G6', 'A0KX', 'A0G8'] or len(taverns) != 1:
        raise ValueError('Morphling command order or tavern changed')
    strength = rawcode(checked(bodies['JW3'], r'IA1\(SFI,(\d+)\)')[1])
    move = rawcode(checked(bodies['J63'], r'IA1\(SFI,\((\d+)\)\)')[1])
    for key in [strength, move]:
        abilities[key] = combat.ability(key)
    for key, entry in abilities.items():
        fields = combat.ability_func[key]
        entry.update(target={'A0FN': 'unit-or-point', 'A0G6': 'unit', 'A0G8': 'unit'}.get(key, 'none'),
                     nativeFunctions=fields, animation=fields.get('Animnames', 'spell').lower(), targetTypes=entry['nativeFields']['targs1'].split(','),
                     researchHotkey=clean(combat.ability_strings[key].get('Researchhotkey', '')))
    auxiliary = [{'command': 5, 'abilityId': order[2], 'rankSlot': 2, 'cooldownSlot': 2, 'immediateOrder': True},
                 {'command': 6, 'abilityId': strength, 'rankSlot': 2, 'cooldownSlot': 5, 'immediateOrder': True},
                 {'command': 7, 'abilityId': move, 'rankSlot': 3, 'cooldownSlot': 6, 'fixedRank': 1}]
    spec = {'id': 'O00P', 'key': 'morphling', 'tavern': next(iter(taverns)), 'abilities': order,
            'button': list(map(int, combat.func['O00P']['Buttonpos'].split(','))), 'auxiliaryAbilities': auxiliary}
    hero = adjusted_hero(combat, spec, bodies)
    wave, strike, agility, replicate = [abilities[key] for key in order]
    waveform_data(combat, bodies, wave)
    strike_data(combat, bodies, strike)
    morph_data(combat, bodies, agility, abilities[strength])
    replicate_data(combat, bodies, replicate, abilities[move])
    pending = [
        'JI3 ShowUnit hide and reveal, current order and disjoint behavior, J03 40ms samples and native pathing restoration',
        'JR3 effect versus native ANab missile timing, damage binary32 cutoffs and A0X6 DD1 stun tier behavior',
        'JA3 permanent stat HP changes, one-time AImi spawn adjustment, manual and autocast overlap, tint transparency and local timer phase',
        'Native AIil command admission, copied stats, placement, J13 float labels and exact A0GC cast point',
        'Original model effect lifetime, audio and hero selection during movement and teleport',
    ]
    for index, ident in enumerate(order):
        abilities[ident]['pendingNativeChecks'] = [pending[index], pending[-1]]
    models = {path for path in combat.resources - before if path.endswith('.mdx')}
    models.update([hero['model'], hero['portrait'], hero['projectile'], wave['effect']['model'], strike['missile']['model'],
                   agility['effect']['model'], abilities[strength]['effect']['model']])
    closure, model_sounds = resource_closure(combat, models)
    return {'heroSpec': spec, 'resolvedHero': hero, 'abilities': abilities, 'summonedUnits': {},
            'appearance': {'sequences': original_effect(combat, hero['model'])['nativeSequences'], 'nativeGraphics': combat.tables['UnitUI']['O00P']},
            'sourceFunctions': {name: combat.functions[name] for name in names}, 'resourceClosure': closure, 'modelSoundDependencies': model_sounds,
            'explicitSounds': {'morphlingError': error_sound(combat, bodies['PZI'])},
            'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': pending}
