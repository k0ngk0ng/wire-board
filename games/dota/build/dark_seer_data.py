import re

from bloodseeker_data import original_sound
from economy_data import clean, integer, rawcode
from extract import string_sections
from hero_data import build_hero
from jakiro_data import original_buff, original_effect, resource_closure
from lion_data import error_sound


def checked(body, pattern):
    value = re.search(pattern, body)
    if not value:
        raise ValueError('Dark Seer source changed: ' + pattern)
    return value


def scepter_profile(combat, bodies, upgraded):
    hero = int.from_bytes(b'H00N', 'big')
    book = rawcode(checked(bodies['EF1'], rf'EE1=={hero} then\nreturn (\d+)')[1])
    upgrade = combat.tables['AbilityData'][book]['DataA1']
    replacement = combat.tables['AbilityData'][upgrade]
    if replacement['DataC1'] != 'A0QK,A21Q' or 'RZ5(1093685579,1093808465)' not in bodies['P25']:
        raise ValueError('Native Wall of Replica Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    ids = set()
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                ids.add(ident)
    return {'ability': upgraded['id'], 'levels': upgraded['levels'], 'itemIds': sorted(ids),
            'bookAbility': book, 'upgradeAbility': upgrade, 'replacementFields': replacement,
            'heroItemAlias': checked(bodies['ED1'], rf'EE1=={hero} then\nreturn (\w+)')[1]}


def attached_effect(combat, body):
    path, attachment = checked(body, r'AddSpecialEffectTarget\("([^"]+)",GetSpellTargetUnit\(\),"([^"]+)"\)').groups()
    return original_effect(combat, path, attachment)


def vacuum_data(combat, bodies, ability):
    radius = checked(bodies['Z84'], r'local real r=(\d+)\+(\d+)\*SUI\+(\d+)')
    damage = integer(checked(bodies['Z64'], r'P6I\(P7I,P8I,1,SUI\*(\d+)\)')[1], 100)
    for level in ability['levels']:
        level.update(radius=integer(radius[1]) + level['rank'] * integer(radius[2]) + integer(radius[3]),
                     damageHundredths=damage * level['rank'])
    regions = re.findall(r'(?m)^call RegionAddRect\(LN,(\w+)\)', bodies['main'])
    bounds = {name: [integer(value, 256) for value in coords.split(',')] for name, coords in re.findall(r'(?m)^set (\w+)=Rect\(([-\d.,]+)\)$', bodies['main'])}
    text = checked(bodies['PZI'], r'DisplayTimedTextToPlayer\(PVI,([-\d.]+),([-\d.]+),([-\d.]+),"([^"]+)"\+N7I')
    failure = rawcode(checked(bodies['ZA4'], r'GetObjectName\((\d+)\)')[1])
    if 'UQI(x,y)==false' not in bodies['ZA4'] or 'IsPointInRegion(LN,' not in bodies['ZA4']:
        raise ValueError('Vacuum cast restrictions changed')
    ability.update(
        periodMs=integer(checked(bodies['Z74'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
        steps=integer(checked(bodies['Z64'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]) + 1,
        divisor=integer(checked(bodies['Z64'], r'GetUnitX\(P8I\)\+d/(\d+)\*Cos\(a\)')[1]),
        treeSquare=integer(checked(bodies['Z84'], r'UPI\(x,y,(\d+)\)')[1]),
        excludedRegions=[bounds[name] for name in regions],
        excludedAbility=rawcode(checked(bodies['CE1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        allowedAncients=[rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
        blockedBuffs=[rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['Z54'] + bodies['PII'])],
        effect=original_effect(combat, checked(bodies['Z84'], r'AddSpecialEffect\("([^"]+)"')[1]),
        castError={'object': failure, 'text': clean(combat.strings[failure]['Name']), 'durationMs': integer(text[3], 1000),
                   'position': [integer(text[1], 100), integer(text[2], 100)], 'color': list(bytes.fromhex(text[4][2:])), 'sound': 'darkSeerError'},
        scriptFunctions='NR1 ZB4 ZA4 Z94 Z84 Z74 Z64 Z54 CE1 CI1 IC1 PII QNI UPI URI UQI RKI P6I PZI PJI'.split())


def shell_data(combat, bodies, ability):
    formula = checked(bodies['Z24'], r'GRI=([\d.]+)\+([\d.]+)\*GetUnitAbilityLevel')
    for level in ability['levels']:
        level['damageHundredths'] = integer(formula[1], 100) + integer(formula[2], 100) * level['rank']
    ability.update(
        periodMs=integer(checked(bodies['Z34'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
        ticks=integer(checked(bodies['Z24'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]),
        radius=integer(checked(bodies['Z24'], r'GetUnitY\(P8I\),(\d+),Condition\(function CA1')[1]),
        sameHostAfter=integer(checked(bodies['Z24'], r'GetTriggerEvalCount\(t\)>(\d+) and GetTriggerEventId')[1]),
        effect=attached_effect(combat, bodies['Z34']), scriptFunctions='NP1 Z44 Z34 Z24 ZO4 CA1 CI1 IC1 P6I'.split())


def surge_data(combat, bodies, ability):
    duration = checked(bodies['ZD4'], r'GetUnitAbilityLevel\(GetTriggerUnit\(\),\d+\)\*([\d.]+)\+([\d.]+),false')
    for level in ability['levels']:
        if level['durationMs'] != integer(duration[1], 1000) * level['rank'] + integer(duration[2], 1000):
            raise ValueError('Surge cleanup duration differs from Ablo')
        level['moveBasisPoints'] = integer(ability['nativeFields']['DataB' + str(level['rank'])], 10000)
    fields = ability['nativeFunctions']
    ability.update(
        buff=original_buff(combat, ability['nativeFields']['BuffID1']),
        removeBuffs=[rawcode(value) for value in re.findall(r'UnitRemoveAbility\(P8I,(\d+)\)', bodies['ZC4'])],
        effect=attached_effect(combat, bodies['ZD4']),
        autocast={'defaultEnabled': False, 'orderOn': fields['OrderOn'], 'orderOff': fields['OrderOff'], 'icon': combat.resource(fields['Unart'])},
        scriptFunctions='NQ1 ZE4 ZD4 ZC4'.split())


def wall_data(combat, bodies, ability, upgraded):
    create = bodies['ZP4']
    center, detector = [rawcode(value) for value in re.findall(r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+)', create)]
    proxy = rawcode(checked(bodies['ZF4'], r'CreateUnit\(GetOwningPlayer\(ZG4\),(\d+),')[1])
    illusion = rawcode(checked(create, r'SetUnitAbilityLevel\(ZG4,(\d+),SUI\)')[1])
    row = combat.tables['AbilityData'][illusion]
    levels = []
    for rank in range(1, integer(row['levels']) + 1):
        index = str(rank)
        levels.append({'rank': rank, 'outgoingBasisPoints': integer(row['DataA' + index], 10000),
                       'incomingBasisPoints': integer(row['DataB' + index], 10000),
                       'durationMs': integer(row.get('HeroDur' + index, row['HeroDur1']), 1000)})
    for definition in [ability, upgraded]:
        for rank in definition['levels']:
            rank['durationMs'] = integer(checked(create, r'TriggerRegisterTimerEvent\(t,(\d+)\*SUI,false')[1], 1000) * rank['rank']
    geometry = checked(create, r'UJ2=x\+\((\d+)-(\d+)\*i\)\*Cos\(\(ZQ4-(\d+)\)')
    ability.update(
        centerUnit=center, detectorUnit=detector, proxyUnit=proxy,
        detectors=integer(checked(create, r'exitwhen i>(\d+)')[1]) + 1,
        radius=integer(checked(create, r'TriggerRegisterUnitInRange\(t,u,(\d+)')[1]),
        facingOffset=integer(checked(create, r'GetUnitFacing\(SFI\)-(\d+)')[1]),
        first=integer(geometry[1]), spacing=integer(geometry[2]), detectorOffset=integer(geometry[3]),
        excludedTypes=[rawcode(value) for value in re.findall(r'id==(\d+)', bodies['V51'])],
        effect=original_effect(combat, checked(bodies['ZF4'], r'AddSpecialEffect\("([^"]+)"')[1]),
        damageHundredths=integer(checked(bodies['ZF4'], r'P6I\(ZG4,P8I,1,(\d+)\)')[1], 100),
        proxyDurationMs=integer(checked(bodies['ZF4'], r'UnitApplyTimedLife\(ZH4,\d+,([\d.]+)\)')[1], 1000),
        replica={'id': illusion, 'levels': levels, 'nativeFields': row,
                 'opacityByte': integer(checked(bodies['ZX4'], r'SetUnitVertexColor\(IYO,255,255,255,(\d+)\)')[1]),
                 'orderId': integer(checked(bodies['ZF4'], r'IssueTargetOrderById\(ZG4,(\d+),P8I\)')[1]),
                 'scepterOffset': integer(checked(bodies['ZF4'], r'SetUnitAbilityLevel\(ZG4,\d+,(\d+)\+SUI\)')[1])},
        scepter=scepter_profile(combat, bodies, upgraded),
        scriptFunctions='NU1 ZU4 ZP4 ZV4 ZZ4 ZF4 ZX4 ZW4 ZK4 ZJ4 N1I V51 ED1 EH1 EF1 P25'.split())
    units = {ident: combat.unit(ident) for ident in [center, detector, proxy]}
    units[center]['nativeSequences'] = original_effect(combat, units[center]['model'])['nativeSequences']
    return units


def build_dark_seer(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = 'NR1 NP1 NQ1 NU1 Z54 Z64 Z74 Z84 Z94 ZA4 ZB4 Z24 Z34 Z44 ZO4 ZC4 ZD4 ZE4 ZF4 ZP4 ZU4 ZJ4 ZK4 ZV4 ZW4 ZX4 ZZ4 CE1 CA1 IC1 CI1 PII QNI UPI URI UQI V51 N1I IO1 RKI P6I PJI PZI ED1 EF1 EH1 P25 main'.split()
    bodies = {name: combat.function(name) for name in names}
    abilities = {ident: combat.ability(ident) for ident in combat.tables['UnitAbilities']['H00N']['heroAbilList'].split(',') if ident != 'Aamk'}
    order = sorted(abilities, key=lambda key: abilities[key]['button'][0])
    taverns = {unit['type'] for unit in combat.scene['units'] if 'H00N' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if order != ['A0QE', 'A0QG', 'A0R7', 'A0QK'] or len(taverns) != 1:
        raise ValueError('Original Dark Seer command card or tavern changed')
    spec = {'id': 'H00N', 'key': 'darkSeer', 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func['H00N']['Buttonpos'].split(','))), 'abilities': order}
    hero = build_hero(combat, spec)
    upgraded = rawcode(checked(bodies['ZU4'], r'or GetSpellAbilityId\(\)==(\d+)')[1])
    abilities[upgraded] = combat.ability(upgraded)
    pending = [
        'ZA4 terrain and LN edges, Z64 captured offsets and native SetUnitPosition nearest walkable pathing versus fixed grid',
        'Z24 subscription event order and spell effect versus same-instant timer dispatch, ANcl admission and immunity',
        'Native Ablo autocast choice, order priority, speed cap and overlapping ZC4 cleanup',
        'h00P detector registration and unit radii, AIil illusion source stat inheritance, mana, armor, expiry and transparency',
        'Original MDX sequence changes, audio cutoff, effect destruction and auxiliary locust vision',
    ]
    for ident, entry in abilities.items():
        fields = combat.ability_func[ident]
        entry.update(target='unit' if ident in order[1:3] else 'point', nativeFunctions=fields,
                     animation=fields.get('Animnames', 'spell').split(',')[0], targetTypes=entry['nativeFields']['targs1'].split(','))
    vacuum, shell, surge, wall = [abilities[ident] for ident in order]
    fire = checked(bodies['P6I'], r'if P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,(true|false),(true|false),(\w+),(\w+),')
    for damaging in [vacuum, shell, wall]:
        damaging['damageProfile'] = {'p6iMode': 1, 'attack': fire[1] == 'true', 'ranged': fire[2] == 'true',
                                      'attackType': fire[3], 'damageType': fire[4]}
    vacuum_data(combat, bodies, vacuum)
    shell_data(combat, bodies, shell)
    surge_data(combat, bodies, surge)
    summons = wall_data(combat, bodies, wall, abilities[upgraded])
    sounds = {'darkSeerError': error_sound(combat, bodies['PZI'])}
    for index, (ident, function, label) in enumerate(zip(order, ['Z84', 'Z34', 'ZD4', 'ZP4'], ['Vacuum', 'Shell', 'Surge', 'Wall'])):
        variable = checked(bodies[function], r'IO1\((\w+),')[1]
        key = 'darkSeer' + label
        sounds[key] = original_sound(combat, bodies['main'], variable)
        cutoff = re.search(r'SetSoundDistanceCutoff\(' + variable + r',([\d.]+)\)', bodies['main'])
        if cutoff:
            sounds[key]['source']['distanceCutoff'] = integer(cutoff[1])
        abilities[ident].update(soundKey=key, pendingNativeChecks=[pending[index], pending[-1]])
    models = {path for path in combat.resources - before if path.endswith('.mdx')}
    models.update([hero['model'], hero['portrait'], *(unit['model'] for unit in summons.values()), *(abilities[ident]['effect']['model'] for ident in order)])
    closure, model_sounds = resource_closure(combat, models)
    return {'heroSpec': spec, 'abilities': abilities, 'summonedUnits': summons,
            'appearance': {'sequences': original_effect(combat, hero['model'])['nativeSequences'], 'nativeGraphics': combat.tables['UnitUI']['H00N']},
            'sourceFunctions': {name: combat.functions[name] for name in names}, 'resourceClosure': closure,
            'modelSoundDependencies': model_sounds, 'explicitSounds': sounds, 'resources': sorted(combat.resources - before),
            'nativeRuntimeObserved': False, 'pendingNativeChecks': pending}
