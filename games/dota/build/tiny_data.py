import hashlib
import re

from economy_data import clean, integer, rawcode
from extract import string_sections
from venomancer_data import buff_data, model_audio, original_effect, unit_data


def require_match(body, pattern):
    found = re.search(pattern, body)
    if found is None:
        raise ValueError('Tiny original source changed: ' + pattern)
    return found


def original_codes(body, pattern):
    return [rawcode(value) for value in re.findall(pattern, body)]


def native_spell(combat, body):
    ability = rawcode(require_match(body, r'call IA1\(I01,(\d+)\)')[1])
    fields = combat.tables['AbilityData'][ability]
    functions = combat.ability_func[ability]
    record = {'ability': ability, 'nativeFields': fields, 'nativeFunctions': functions, 'issued': '"' + functions['Order'] + '"' in body, 'buff': buff_data(combat, fields['BuffID1'])}
    if functions.get('Missileart'):
        record['art'] = original_effect(combat, functions['Missileart'])
        record['speed'] = integer(functions['Missilespeed'])
    return record


def scepter(combat, bodies):
    alias = require_match(bodies['ED1'], r'EE1==1432580716 or EE1==1429221720 then\nreturn (\w+)')[1]
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = set()
    native = []
    for entry in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        names = set(re.findall(r'(?m)^set (\w+)=GO0$', entry))
        raw = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', entry)
        if raw and aliases & names:
            item = rawcode(raw[1])
            if combat.tables['ItemData'][item]['class'] == 'Permanent':
                items.add(item)
            if alias in names:
                native.append(item)
    if len(native) != 1 or native[0] not in items or 'set FDO=ED1(B71)' not in bodies['F9O']:
        raise ValueError('Tiny native Scepter replacement changed')
    form = require_match(bodies['X8O'], r'FR0\[' + alias + r'\]and GetUnitTypeId\(SFI\)==1432580716 then\ncall UnitAddAbility\(SFI,(\d+)\)')
    table = combat.tables['AbilityData']
    alternate = table[rawcode(form[1])]['DataA1']
    range_id = rawcode(require_match(bodies['X8O'][form.end():], r'SetPlayerTechResearched\(GetOwningPlayer\(SFI\),(\d+),1\)')[1])
    weapon_range = integer(combat.tables['UnitWeapons'][alternate]['rangeN1'])
    book = rawcode(require_match(bodies['UN3'], r'call BI1\((\d+)\)')[1])
    if book not in combat.tables['UnitAbilities'][alternate]['abilList'].split(','):
        raise ValueError('Tiny alternate unit has no native cleave book')
    cleave, demolish = table[book]['DataA1'].split(',')
    art = combat.ability_func[cleave]
    return {
        'nativeInventoryItemId': native[0], 'itemIds': sorted(items), 'form': rawcode(form[1]), 'alternate': alternate, 'upgrade': range_id,
        'range': weapon_range, 'properties': combat.func[alternate]['animProps'], 'book': book, 'cleave': cleave, 'demolish': demolish,
        'cleaveBasisPoints': integer(table[cleave]['DataA1'], 10000), 'cleaveRadius': integer(table[cleave]['Area1']),
        'cleaveEffect': original_effect(combat, art['Specialart'], art['Specialattach']), 'structureBasisPoints': integer(table[demolish]['DataB1'], 10000),
        'nativeFields': {key: table[key] for key in [cleave, demolish, rawcode(form[1])]},
    }


def build_tiny(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ('UV3 UW3 UX3 UY3 UJ3 UK3 UL3 UM3 JW1 UN3 UP3 UQ3 UU3 II4 I14 JZ1 IO4 I24 I34 JX1 I44 I54 I64 I74 JV1 '
             'WF1 IA1 BI1 IC1 CI1 CZ1 RWI RXI RYI RNI QLI QNI UEI UPI P6I C8O PJI ES1 ED1 EH1 F9O X8O main').split()
    bodies = {name: combat.function(name) for name in names}
    for name in ['JW1', 'JZ1', 'JX1', 'JV1']:
        if 'call ExecuteFunc("' + name + '")' not in combat.jass:
            raise ValueError('Missing Tiny initialization ' + name)
    raw = combat.tables['UnitAbilities']['Ucrl']['heroAbilList'].split(',')
    skills = sorted([key for key in raw if key != 'Aamk'], key=lambda key: integer(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    if skills != ['A0LL', 'A0BZ', 'A19Q', 'A0CY']:
        raise ValueError('Tiny button assignment changed')
    abilities = {key: combat.ability(key) for key in skills}
    for index, (key, ability) in enumerate(abilities.items()):
        functions = combat.ability_func[key]
        ability.update({'target': ['point', 'unit', 'passive', 'passive'][index], 'kind': 'passive' if index >= 2 else 'active', 'targetTypes': ability['nativeFields']['targs1'].split(','), 'nativeFunctions': functions, 'nativeRuntimeObserved': False, 'animation': functions.get('Animnames', 'spell')})
    avalanche, toss, exterior, grow = (abilities[key] for key in skills)
    fire = {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True, 'p6iMode': 1}
    if 'UnitDamageTarget(P7I,P8I,PAI,true,true,ATTACK_TYPE_NORMAL,DAMAGE_TYPE_FIRE' not in bodies['P6I']:
        raise ValueError('Tiny P6I 1 damage type changed')
    hero = combat.unit('Ucrl')
    sequences = original_effect(combat, hero['model'])['nativeSequences']
    portrait = hero['model'][:-4] + '_portrait.mdx'
    if combat.store.contains(portrait):
        combat.resource(portrait)
    proxy_ids = {rawcode(require_match(bodies[name], r'CreateUnit\(GetOwningPlayer\(\w+\),(\d+),')[1]) for name in ['I64', 'I54', 'IO4']}
    if len(proxy_ids) != 1:
        raise ValueError('Tiny native proxies diverged')
    proxy = unit_data(combat, next(iter(proxy_ids)))
    rockets, stomp = (native_spell(combat, bodies[name]) for name in ['I64', 'I54'])
    airborne_key = integer(require_match(bodies['I44'], r'\(\((\d+)\)\)\)\)==1')[1])
    if str(airborne_key) not in bodies['UJ3'] or str(airborne_key) not in bodies['UK3']:
        raise ValueError('Tiny airborne markers changed')
    extra = dict(re.findall(r'if SUI==(\d+) then\nset FII=(\d+)', bodies['I54']))
    for level in avalanche['levels']:
        rank = str(level['rank'])
        fields = rockets['nativeFields']
        period = integer(fields['DataB' + rank], 1000000)
        level.update({'damageHundredths': integer(fields['DataA' + rank], 100), 'extraHundredths': integer(extra[rank], 100), 'stunMs': integer(fields['HeroDur' + rank], 1000), 'unitStunMs': integer(fields['Dur' + rank], 1000), 'rocketPulses': integer(fields['DataF' + rank], 1000000) // period, 'rocketPeriodUs': period, 'missiles': integer(fields['DataC' + rank]), 'damageCapHundredths': integer(fields['DataD' + rank], 100)})
    radius = require_match(bodies['I54'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+),Condition\(function I44')
    avalanche.update({
        'rockets': rockets, 'stomp': stomp, 'proxy': proxy, 'airborneKey': airborne_key, 'extraRadius': integer(radius[1]) + integer(radius[2]), 'damageProfile': fire,
        'periodUs': integer(require_match(bodies['I64'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000),
        'evaluations': integer(require_match(bodies['I54'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]) + 1,
        'immediate': 'call TriggerEvaluate(t)' in bodies['I64'],
    })
    pickup, flight = bodies['UK3'], bodies['UJ3']
    formula = require_match(flight, r'P6I\(SFI,P7I,1,\(([\d.]+)\+([\d.]+)\*GetUnitAbilityLevel\(SFI,\d+\)\)\*(\d+)\*GetUnitAbilityLevel')
    ripple = require_match(flight, r'TerrainDeformationRippleBJ\(([\d.]+),true,l,([\d.]+),([\d.]+),([\d.]+),(\d+),([\d.]+)\)')
    messages = original_codes(bodies['UL3'], r'GetObjectName\((\d+)\)')
    for level in toss['levels']:
        level['damageHundredths'] = integer(formula[3], 100) * level['rank']
    toss.update({
        'airborneKey': airborne_key, 'damageProfile': fire, 'messages': dict(zip(['rune', 'candidate', 'owner'], [clean(combat.strings[key]['Name']) for key in messages])),
        'excludedMarker': rawcode(require_match(bodies['UX3'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'excludedTargets': original_codes(bodies['RWI'] + bodies['RXI'], r'GetUnitTypeId\(SWI\)==(\d+)'),
        'ancientExceptions': original_codes(bodies['CI1'], r'C11==(\d+)'), 'heightExceptions': original_codes(bodies['RNI'], r'GetUnitTypeId\(u\)==(\d+)'),
        'runeIds': original_codes(bodies['C8O'], r'i==(\d+)'), 'grabRadius': integer(require_match(bodies['UY3'], r'GetUnitY\(SFI\),(\d+),Condition\(function UX3')[1]),
        'randomSelection': 'GroupPickRandomUnit(g)' in bodies['UY3'], 'followRadius': integer(require_match(flight, r'QNI\(x0,y0,x2,y2\)>(\d+)')[1]),
        'periodUs': integer(require_match(pickup, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000),
        'evaluations': integer(require_match(flight, r'if NPI<(\d+) then')[1]), 'apex': integer(require_match(flight, r'set RT2=\(NPI-(\d+)\)')[1]),
        'heightPeak': integer(require_match(flight, r'SetUnitFlyHeight\(P7I,(\d+)-RT2')[1]), 'treeRadius': integer(require_match(flight, r'UPI\(x2,y2,(\d+)\)')[1]),
        'buildingDivisor': integer(require_match(bodies['UV3'], r'EQI/(\d+)')[1]), 'baseBasisPoints': integer(formula[1], 10000), 'growBasisPoints': integer(formula[2], 10000),
        'flight': original_effect(combat, require_match(pickup, r'AddSpecialEffectTarget\("([^"]+)"')[1]),
        'landing': original_effect(combat, require_match(flight, r'AddSpecialEffect\("([^"]+)"')[1]),
        'animationIndex': integer(require_match(pickup, r'SetUnitAnimationByIndex\(SFI,(\d+)\)')[1]),
        'ripple': {'durationMs': integer(ripple[1], 1000), 'startRadius': integer(ripple[2]), 'endRadius': integer(ripple[3]), 'depth': integer(ripple[4]), 'count': integer(ripple[5]), 'waveWidth': integer(ripple[6])},
    })
    if not avalanche['immediate'] or not toss['randomSelection']:
        raise ValueError('Tiny timer or passenger selection changed')
    chance = require_match(bodies['IO4'], r'GetRandomInt\(1,100\)<=\((\d+)\+SUI\*(\d+)\)and QLI\(P7I,P8I\)<(\d+)')
    bolt = native_spell(combat, bodies['IO4'])
    for level in exterior['levels']:
        rank = str(level['rank'])
        fields = bolt['nativeFields']
        level.update({'chancePercent': integer(chance[1]) + level['rank'] * integer(chance[2]), 'armorHundredths': integer(exterior['nativeFields']['DataC' + rank], 100), 'damageHundredths': integer(fields['DataA' + rank], 100), 'stunMs': integer(fields['HeroDur' + rank], 1000), 'unitStunMs': integer(fields['Dur' + rank], 1000)})
    exterior.update({'rangeExclusive': integer(chance[3]), 'bolt': bolt})
    growth = bodies['I14']
    dummy = unit_data(combat, rawcode(require_match(growth, r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+)')[1]))
    upgrade = rawcode(require_match(growth, r'SetPlayerTechResearched\(GetOwningPlayer\(I04\),(\d+)')[1])
    tech = combat.tables['UpgradeData'][upgrade]
    scale = require_match(growth, r'SetUnitScale\(I04,([\d.]+)\+([\d.]+)\*SUI')
    auras = original_codes(growth, r'call IA1\(I01,(\d+)\)')
    for level in grow['levels']:
        rank = level['rank']
        ability = auras[rank - 1]
        fields = combat.tables['AbilityData'][ability]
        if fields['targs1'] != 'hero,player' or fields['code'] != 'AOae' or tech['effect1'] != 'ratx' or tech['effect2'] != 'rmvx':
            raise ValueError('Tiny native growth aura or tech changed')
        level.update({
            'damage': integer(tech['base1']) + integer(tech['mod1']) * (rank - 1), 'moveSpeed': integer(tech['base2']) + integer(tech['mod2']) * (rank - 1),
            'attackSlowBasisPoints': -integer(fields['DataB1'], 10000), 'aura': ability, 'buff': buff_data(combat, fields['BuffID1']),
            'modelScaleBasisPoints': (integer(scale[1], 10000) + integer(scale[2], 10000) * rank) * 10000 // integer(hero['modelScale'], 10000),
        })
    grow.update({'proxy': dummy, 'upgrade': upgrade, 'tech': tech, 'scepter': scepter(combat, bodies), 'refreshMs': integer(require_match(growth, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000)})
    taverns = [key for key, row in combat.func.items() if 'Ucrl' in row.get('Sellunits', '').split(',')]
    if len(taverns) != 1:
        raise ValueError('Tiny tavern membership changed')
    sounds = model_audio(combat, {path for path in combat.resources - before if path.endswith('.mdx')})
    return {
        'heroSpec': {'key': 'tiny', 'id': 'Ucrl', 'abilities': skills, 'tavern': taverns[0], 'button': [integer(value) for value in combat.func['Ucrl']['Buttonpos'].split(',')]},
        'abilities': abilities, 'summonedUnits': {proxy['id']: proxy, dummy['id']: dummy}, 'explicitSounds': {}, 'modelSoundEvents': sounds,
        'appearance': {'nativeSequences': sequences, 'rawHeroAbilityOrder': raw}, 'sourceFunctions': {name: hashlib.sha256(body.encode('latin1')).hexdigest() for name, body in bodies.items()},
        'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False,
        'pendingNativeChecks': [
            'ANcs first rocket phase, exact missile spread and impact, collision radius, stun overlap and A10J without an explicit order',
            'GroupPickRandomUnit native ordering, unit death and stacked PauseUnit, flight subframes and animation index, original rune targeting',
            'Native AHtb launch latency and effect visibility at zero range, immunity and target filters',
            'Original AOae overlap, timing of U01X form changes, upgrade sequence, Scepter removal and cleave geometry',
        ],
    }
