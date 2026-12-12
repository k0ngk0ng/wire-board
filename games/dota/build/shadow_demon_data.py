import re

from bloodseeker_data import original_sound
from economy_data import clean, integer, rawcode
from extract import string_sections
from global_entry_data import build_global_entry
from hero_data import build_hero
from jakiro_data import original_buff, original_effect, resource_closure
from lion_data import error_sound


def checked(body, pattern):
    value = re.search(pattern, body)
    if not value:
        raise ValueError('Shadow Demon source changed: ' + pattern)
    return value


def damage_profile(body, mode):
    match = checked(body, rf'if P9I=={mode} then\ncall UnitDamageTarget\(P7I,P8I,PAI,(true|false),(true|false),(\w+),(\w+),')
    return {'p6iMode': mode, 'attack': match[1] == 'true', 'ranged': match[2] == 'true', 'attackType': match[3], 'damageType': match[4]}


def scepter_profile(combat, bodies, upgraded, charges):
    hero = int.from_bytes(b'E02H', 'big')
    book = rawcode(checked(bodies['EF1'], rf'EE1=={hero} then\nreturn (\d+)')[1])
    upgrade = combat.tables['AbilityData'][book]['DataA1']
    replacement = combat.tables['AbilityData'][upgrade]
    if replacement['DataC1'] != 'A2XI,' + upgraded:
        raise ValueError('Demonic Purge replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    native_alias = checked(bodies['ED1'], rf'EE1=={hero} then\nreturn (\w+)')[1]
    aliases.add(native_alias)
    ids = set()
    native = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                ids.add(ident)
            if native_alias in registered:
                native.append(ident)
    if len(native) != 1 or native[0] not in ids or 'F01(GetManipulatedItem())==' + native_alias not in bodies['MJ5']:
        raise ValueError('Demonic Purge item alias changed')
    level = checked(bodies['MZ5'], r'SaveInteger\(LY,\(GetHandleId\(P7I\)\),\((\d+)\),\((\d+)\)\)')
    return {'ability': upgraded, 'itemIds': sorted(ids), 'nativeInventoryItemId': native[0], 'heroItemAlias': native_alias,
            'bookAbility': book, 'upgradeAbility': upgrade, 'replacementFields': replacement,
            'chargeIds': charges, 'nativeKey': integer(level[1]), 'maximum': integer(level[2]),
            'periodMs': integer(checked(bodies['MZ5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
            'rechargeSteps': integer(checked(bodies['MH5'], r'set NPI=(\d+)')[1])}


def unit_effect(combat, body):
    path, point = checked(body, r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)').groups()
    return original_effect(combat, path, point)


def disruption_data(combat, bodies, spell):
    start, finish = bodies['M85'], bodies['M75']
    viewer = rawcode(checked(start, r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+)')[1])
    balance = combat.tables['UnitBalance'][viewer]
    ghost = rawcode(checked(finish, r'IA1\(I01,(\d+)\)')[1])
    native = combat.tables['AbilityData'][ghost]
    buff = native['BuffID1']
    orders = re.findall(r'IssueTargetOrderById\(I01,(\d+),P8I\)', finish)
    levels = []
    for level in spell['levels']:
        n = str(level['rank'])
        levels.append({'rank': level['rank'], 'durationMs': integer(native['HeroDur' + n], 1000),
                       'outgoingBasisPoints': integer(native['DataA' + n], 10000), 'incomingBasisPoints': integer(native['DataB' + n], 10000)})
    error = rawcode(checked(bodies['M95'], r'GetObjectName\((\d+)\)')[1])
    text = checked(bodies['PZI'], r'DisplayTimedTextToPlayer\(PVI,([-\d.]+),([-\d.]+),([-\d.]+),"([^"]+)"\+N7I')
    spell.update(
        durationMs=integer(checked(start, r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000),
        viewer={'id': viewer, 'sight': {'day': integer(balance['sight']), 'night': integer(balance['nsight'])},
                'fly': combat.tables['UnitData'][viewer]['movetp'] == 'fly',
                'durationMs': integer(checked(start, r'UnitApplyTimedLife\(I01,\d+,([\d.]+)')[1], 1000)},
        effect=original_effect(combat, checked(start, r'AddSpecialEffect\("([^"]+)"')[1]),
        images={'id': ghost, 'nativeFields': native, 'buff': buff, 'levels': levels, 'count': len(orders), 'orderId': integer(orders[0])},
        imageDeath=original_effect(combat, combat.ability_func[buff]['Specialart']), soundKey='shadowDemonImages',
        disableHelpKey=integer(checked(bodies['M95'], r'GetOwningPlayer\(GetSpellTargetUnit\(\)\)\)\),\((\d+)\)')[1]),
        hiddenKey=integer(checked(start, r'GetHandleId\(\(P8I\)\)\),\(\((\d+)\)\)')[1]),
        targetKey=integer(checked(start, r'GetHandleId\(P7I\)\),\((\d+)\),\(P8I\)')[1]),
        castError={'object': error, 'text': clean(combat.strings[error]['Name']), 'durationMs': integer(text[3], 1000),
                   'position': [integer(text[1], 100), integer(text[2], 100)], 'color': list(bytes.fromhex(text[4][2:])), 'sound': 'shadowDemonError'},
        scriptFunctions='RX1 M95 M85 M75 M55 IO1 PJI PZI NNI'.split())


def catcher_data(combat, bodies, spell):
    body = bodies['MB5']
    formula = checked(bodies['MA5'], r'\(([\d.]+)\+([\d.]+)\*SUI\)\*GetEventDamage')
    for level in spell['levels']:
        level['bonusBasisPoints'] = integer(formula[1], 10000) + level['rank'] * integer(formula[2], 10000)
    spell.update(
        effect=original_effect(combat, checked(body, r'AddSpecialEffect\("([^"]+)"')[1]),
        curse=unit_effect(combat, body), radius=integer(checked(body, r'GroupEnumUnitsInRange\(g,x,y,(\d+)')[1]),
        durationMs=integer(checked(body, r'TriggerRegisterTimerEvent\(t,(\d+),false')[1], 1000),
        minimumHundredths=integer(checked(bodies['MA5'], r'GetEventDamage\(\)>(\d+)')[1], 100),
        damageProfile=damage_profile(bodies['P6I'], 3), scriptFunctions='RY1 MC5 MB5 MA5 CE1 IC1 CI1 RKI P6I'.split())


def floating_text(body, arguments):
    lifetime, size, red, green, blue, alpha = arguments
    return {'lifetimeMs': integer(lifetime, 1000), 'fontSizeMillionths': integer(size, 1000000),
            'colorRgba': list(map(integer, [red, green, blue, alpha])),
            'height': integer(checked(body, r'SetTextTagPosUnit\(tt,UXI,(\d+)')[1]),
            'fadeMs': integer(checked(body, r'SetTextTagFadepoint\(tt,([\d.]+)')[1], 1000),
            'velocityMillionths': [integer(value, 1000000) for value in checked(body, r'SetTextTagVelocity\(tt,([\d.]+),([\d.]+)').groups()],
            'visibility': 'source-visible-to-local-or-observer'}


def poison_data(combat, bodies, spell, release):
    start, move, hit, finish = [bodies[name] for name in ['M35', 'M25', 'M15', 'M05']]
    formula = checked(finish, r'PAI=\((\d+)\+SUI\*(\d+)\)\*Pow\(2,IMinBJ\(NPI,(\d+)\)-1\)')
    for level in spell['levels']:
        level['stackHundredths'] = integer(formula[1], 100) + level['rank'] * integer(formula[2], 100)
    marks = re.findall(r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)', hit)
    bounds = build_global_entry(combat)['rect']['boundsFixed256']
    margin = integer(checked(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1], 256)
    text_args = r'call UYI\([^\n]+,(\d+),P8I,([\d.]+),(\d+),(\d+),(\d+),(\d+)\)'
    spell.update(
        missile=rawcode(checked(start, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]), release=release,
        step=integer(checked(move, r'GetUnitX\(IG1\)\+\((\d+)\)\*Cos')[1]),
        periodMs=integer(checked(start, r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
        endEvaluation=integer(checked(move, r'if NPI==(\d+)')[1]),
        radius=sum(integer(value) for value in checked(move, r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+)').groups()),
        boundsFixed=[value + (margin if index < 2 else -margin) for index, value in enumerate(bounds)],
        impactHundredths=integer(checked(hit, r'P6I\(P7I,P8I,1,(\d+)')[1], 100),
        stackLimit=integer(formula[3]), excessHundredths=integer(checked(finish, r'IMaxBJ\(NPI-\d+,0\)\*(\d+)')[1], 100),
        stackKey=integer(checked(finish, r'local integer NPI=\(LoadInteger\(LY,\(GetHandleId\(P8I\)\),\((\d+)\)')[1]),
        expiresKey=integer(checked(finish, r'local real MI5=\(LoadReal\(LY,\(GetHandleId\(P8I\)\),\((\d+)\)')[1]),
        durationMs=integer(checked(hit, r'TimerGetElapsed\(M\)\)\+(\d+)')[1], 1000),
        periodCheckMs=integer(checked(hit, r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
        heroMark=original_effect(combat, *marks[0]), unitMark=original_effect(combat, *marks[1]),
        excludedAbility=rawcode(checked(bodies['CE1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        allowedAncients=[rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
        damageProfile=damage_profile(bodies['P6I'], 1),
        stackText=floating_text(bodies['UYI'], checked(hit, text_args).groups()),
        releaseText=floating_text(bodies['UYI'], checked(finish, text_args).groups()),
        scriptFunctions='RW1 M45 M35 M25 MO5 M15 M05 CE1 PTI PUI UYI P6I'.split())


def purge_data(combat, bodies, abilities, spell, normal, upgraded, charges):
    begin, end = bodies['ME5'], bodies['MD5']
    form = abilities[normal]
    row = form['nativeFields']
    multiplier, base, step = [integer(number) for number in checked(end, r'P6I\(P7I,P8I,1,(\d+)\*\((\d+)\+(\d+)\*SUI\)').groups()]
    for level in form['levels']:
        n = str(level['rank'])
        level.update(damageHundredths=multiplier * (base + step * level['rank']) * 100,
                     movementSteps=integer(row['DataA' + n]), attackSteps=integer(row['DataB' + n]),
                     unitPauseMs=integer(row.get('DataD' + n, 0), 1000), heroPauseMs=integer(row.get('DataE' + n, 0), 1000))
    spell.update(
        normalAbility=normal, buff=original_buff(combat, row['BuffID1']),
        scepter=scepter_profile(combat, bodies, upgraded, charges),
        proxy=rawcode(checked(begin, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]),
        periodMs=integer(checked(begin, r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
        evaluations=integer(checked(end, r'if NPI==(\d+)')[1]), damageProfile=damage_profile(bodies['P6I'], 1),
        scriptFunctions='RJ1 MF5 ME5 MD5 MJ5 MZ5 MG5 MH5 NNI ED1 EF1 EH1 P6I'.split())


def build_shadow_demon(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = 'RX1 RY1 RW1 RJ1 M95 M85 M75 M55 MB5 MA5 MC5 M35 M25 MO5 M15 M05 M45 ME5 MF5 MD5 MJ5 MZ5 MG5 MH5 ED1 EF1 EH1 CE1 IC1 CI1 NNI RKI UYI PTI PUI P6I PJI PZI IO1 main'.split()
    bodies = {name: combat.function(name) for name in names}
    abilities = {ident: combat.ability(ident) for ident in combat.tables['UnitAbilities']['E02H']['heroAbilList'].split(',') if ident != 'Aamk'}
    order = sorted(abilities, key=lambda key: abilities[key]['button'][0])
    taverns = {unit['type'] for unit in combat.scene['units'] if 'E02H' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if order != ['A1S8', 'A1SB', 'A1S4', 'A2XI'] or len(taverns) != 1:
        raise ValueError('Original Shadow Demon command order changed')
    release = rawcode(checked(bodies['M35'], r'IA1\(P7I,(\d+)\)')[1])
    upgraded = rawcode(checked(bodies['MZ5'], r'local integer SUI=GetUnitAbilityLevel\(P7I,(\d+)\)')[1])
    normal = rawcode(checked(bodies['MZ5'], r'UnitRemoveAbility\(P7I,(\d+)\)')[1])
    charges = [rawcode(value) for value in re.findall(r'set XEI\[\d+\]=(\d+)', bodies['RJ1'])]
    for ident in [release, normal, upgraded, *charges]:
        abilities[ident] = combat.ability(ident)
    for ident, entry in abilities.items():
        fields = combat.ability_func[ident]
        entry.update(target='none' if ident == release else 'point' if ident in order[1:3] else 'unit', nativeFunctions=fields,
                     animation=fields.get('Animnames', 'spell'), targetTypes=entry['nativeFields']['targs1'].split(','),
                     researchHotkey=clean(combat.ability_strings[ident].get('Researchhotkey', '')))
    abilities[release]['description'] = clean(combat.ability_strings[release]['Ubertip'].split('","')[0])
    abilities[charges[0]].update(kind='passive', target='passive')
    spec = {'key': 'shadowDemon', 'id': 'E02H', 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func['E02H']['Buttonpos'].split(','))),
            'abilities': order, 'auxiliaryAbilities': [{'command': 5, 'abilityId': release, 'rankSlot': 2, 'cooldownSlot': 5, 'fixedRank': 1}]}
    hero = build_hero(combat, spec)
    disrupt, catcher, poison, purge = [abilities[key] for key in order]
    disruption_data(combat, bodies, disrupt)
    catcher_data(combat, bodies, catcher)
    poison_data(combat, bodies, poison, release)
    purge_data(combat, bodies, abilities, purge, normal, upgraded, charges)
    sounds = {'shadowDemonImages': original_sound(combat, bodies['main'], checked(bodies['M75'], r'IO1\((\w+),')[1]),
              'shadowDemonError': error_sound(combat, bodies['PZI'])}
    pending = [
        'Disruption native AOcl targeting, hide and pause ordering, vision, AIil image placement and copied damage inheritance',
        'Random native group order, removed-handle 673 ownership and P6I mode 3 resistance context',
        'Poison PTI/PUI edge samples, ShowUnit group admission, strict elapsed comparison, release command cast point and UYI motion',
        'Aprg temporary effects, positive dispel eligibility, movement and attack step interpolation, missing hero Prg5 field, Scepter item removal and XEI proxy timing',
        'Native timing of original models, death effects and positional MirrorImage audio',
    ]
    for index, ident in enumerate(order):
        abilities[ident]['pendingNativeChecks'] = [pending[index], pending[-1]]
    summons = {ident: combat.unit(ident) for ident in [poison['missile'], purge['proxy']]}
    missile = summons[poison['missile']]
    missile['nativeSequences'] = poison['heroMark']['nativeSequences']
    models = {path for path in combat.resources - before if path.endswith('.mdx')}
    models.update([hero['model'], hero['portrait'], hero['projectile'], missile['model'], disrupt['effect']['model'], disrupt['imageDeath']['model'],
                   catcher['effect']['model'], catcher['curse']['model'], purge['buff']['model']])
    closure, model_sounds = resource_closure(combat, models)
    return {'heroSpec': spec, 'abilities': abilities, 'summonedUnits': summons,
            'appearance': {'sequences': original_effect(combat, hero['model'])['nativeSequences'], 'nativeGraphics': combat.tables['UnitUI']['E02H']},
            'sourceFunctions': {name: combat.functions[name] for name in names}, 'resourceClosure': closure,
            'modelSoundDependencies': model_sounds, 'explicitSounds': sounds, 'resources': sorted(combat.resources - before),
            'nativeRuntimeObserved': False, 'pendingNativeChecks': pending}
