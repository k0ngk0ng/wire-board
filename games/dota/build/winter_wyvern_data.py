import csv
import re

from economy_data import clean, integer, rawcode
from extract import string_sections
from hero_data import build_hero
from jakiro_data import original_buff, original_effect, resource_closure


def original(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Winter Wyvern original expression missing: ' + pattern)
    return match


def carrier(combat, ident):
    unit = combat.unit(ident)
    return {**original_effect(combat, unit['model']), 'id': ident, 'height': integer(unit['defaultFlyHeight']), 'scale': unit['modelScale'], 'sight': unit['sight'], 'movementType': unit['movementType']}


def build_winter_wyvern(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Item', 'Common']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = 'WF1 PT1 PR1 PP1 PQ1 PU1 Q01 A86 AE6 B26 BE6 BD6 BC6 BB6 BA6 B36 B96 B86 B56 B46 AY6 AX6 AV6 AZ6 AH6 AF6 IJ1 ID1 UEI UTI AJ6 AK6 AL6 AP6 AR6 AT6 AS6 AM6 AN6 OPO AX1 AW1 AZ1 NNI RKI CI1 IC1 CA1 SCI SBI P6I UPI URI RJI'.split()
    bodies = {name: combat.function(name) for name in names}
    raw = combat.tables['UnitAbilities']['N0M7']['heroAbilList'].split(',')
    if raw != ['Aamk', 'A2LA', 'A2LB', 'A0Z0', 'A2NE']:
        raise ValueError('Winter Wyvern original ability list changed')
    original(bodies['WF1'], r'WG1==109 then\ncall ExecuteFunc\("PT1"\)\ncall ExecuteFunc\("PR1"\)\ncall ExecuteFunc\("PP1"\)\ncall ExecuteFunc\("PQ1"\)\ncall ExecuteFunc\("PU1"\)\ncall ExecuteFunc\("Q01"\)')
    abilities = {ident: combat.ability(ident) for ident in raw[1:]}
    ordered = sorted(abilities, key=lambda ident: abilities[ident]['button'][0])
    taverns = {unit['type'] for unit in combat.scene['units'] if 'N0M7' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Winter Wyvern native tavern changed')
    spec = {'id': 'N0M7', 'key': 'winterWyvern', 'abilities': ordered, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['N0M7']['Buttonpos'].split(',')]}
    hero = build_hero(combat, spec)
    appearance = original_effect(combat, hero['model'])
    for ident, ability in abilities.items():
        functions = combat.ability_func[ident]
        tips = next(csv.reader([combat.ability_strings[ident]['Ubertip']]))
        ability.update({
            'levelDescriptions': [clean(value) for value in tips[:len(ability['levels'])]],
            'target': 'none' if ident == ordered[0] else 'unit', 'targetTypes': [value for value in ability['nativeFields'].get('targs1', '').split(',') if value and value != '_'],
            'animation': functions.get('Animnames', 'spell'), 'nativeFunctions': functions,
        })
    siege, blast, embrace, curse = [abilities[ident] for ident in ordered]
    table = combat.tables['AbilityData']

    def period(name):
        return integer(original(bodies[name], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)

    def effect(name):
        path, attach = original(bodies[name], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"').groups()
        return original_effect(combat, path, attach)

    def radius(name):
        return sum(map(integer, original(bodies[name], r'GetUnitY\(P8I\),(\d+)\+(\d+),Condition\(function CA1\)').groups()))

    def bolt(name):
        ident = rawcode(original(bodies[name], r'UnitAddAbility\(I01,(\d+)\)')[1])
        if 'IssueTargetOrder(I01,"thunderbolt",P8I)' not in bodies[name]:
            raise ValueError('Winter Wyvern dummy order changed')
        return {'stunAbility': ident, 'stunBuff': original_buff(combat, table[ident]['BuffID1']), 'stunTargetTypes': table[ident]['targs1'].split(',')}

    filters = {
        'excludedMarker': rawcode(original(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)')[1]),
        'allowedAncientTypes': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
    }
    forms = []
    book_pairs = re.findall(r'set B66=(\d+)\nset B76=(\d+)', bodies['B56'])
    form_ids = [rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetAttacker\(\)\)==(\d+)', bodies['BA6'])]
    for level, pair, ident in zip(siege['levels'], book_pairs, form_ids, strict=True):
        rank = str(level['rank'])
        book, slow = map(rawcode, pair)
        if siege['nativeFields']['UnitID' + rank] != ident or table[book]['DataA1'] != slow:
            raise ValueError('Winter Wyvern morph or burn book mismatch')
        form = combat.unit(ident)
        form.update({'baseAttackTimeMs': form['attackTimeMs'], 'baseAttackPointMs': form['attackPointMs']})
        forms.append(form)
        level.update({'unitId': ident, 'book': book, 'slowAbility': slow, 'moveBasisPoints': -integer(table[slow]['DataA1'], 10000)})
    sphere = next(value for value in forms[0]['nativeAbilityIds'] if table.get(value, {}).get('code') == 'Asph')
    sphere_fields = combat.ability_func[sphere]
    sight_id = rawcode(original(bodies['BB6'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    sight = combat.tables['UnitBalance'][sight_id]
    if combat.tables['UnitUI'][sight_id]['file'] != '_':
        raise ValueError('Winter Wyvern sight proxy is no longer model-free')
    lock, duration, buff = original(bodies['B56'], r'SCI\(P8I,(\d+),KFI\)[\s\S]*?AX1\(P8I,B66,1,([\d.]+),(\d+)\)').groups()
    universal = original(bodies['P6I'], r'elseif P9I==7 then\nif GetUnitAbilityLevel\(P8I,(\d+)\)>0 or GetUnitAbilityLevel\(P8I,(\d+)\)>0 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,ATTACK_TYPE_HERO,DAMAGE_TYPE_MAGIC,[^\n]+\nelse\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,ATTACK_TYPE_HERO,DAMAGE_TYPE_UNIVERSAL,')
    siege.update({
        'scriptFunctions': ['Q01', 'BE6', 'BB6', 'B36', 'BA6', 'B96', 'B86', 'B56', 'B46', 'BD6', 'BC6'],
        'forms': forms, 'buff': original_buff(combat, siege['nativeFields']['BuffID1']), 'sphere': sphere,
        'effect': original_effect(combat, sphere_fields['Targetart'], sphere_fields['Targetattach']),
        'slowBuff': original_buff(combat, rawcode(buff)), 'burnEffect': effect('B56'),
        'sight': {'id': sight_id, 'periodUs': period('BB6'), 'day': integer(sight['sight']), 'night': integer(sight['nsight']), 'fly': combat.tables['UnitData'][sight_id]['movetp'] == 'fly'},
        'periodUs': period('B56'), 'pulses': integer(original(bodies['B46'], r'GetTriggerEvalCount\(t\)==(\d+)')[1]),
        'lifeBasisPoints': integer(original(bodies['B46'], r'UNIT_STATE_LIFE\)\*([\d.]+)\)')[1], 10000),
        'watchMs': integer(original(bodies['B96'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000),
        'slowMs': integer(duration, 1000), 'lock': integer(lock), 'lockMs': integer(original(combat.jass, r'(?m)^constant real KFI=([\d.]+)$')[1], 1000),
        'treeRadius': integer(original(bodies['BE6'], r'UPI\(GetUnitX\(GetTriggerUnit\(\)\),GetUnitY\(GetTriggerUnit\(\)\),(\d+)\)')[1]),
        'excludedType': rawcode(original(bodies['B56'], r'GetUnitTypeId\(P8I\)!=(\d+)')[1]),
        'magicMarkers': [rawcode(value) for value in universal.groups()],
        'damageProfile': {'p6iMode': 7, 'attackType': 'ATTACK_TYPE_HERO', 'attack': True, 'ranged': True, 'damageType': 'DAMAGE_TYPE_UNIVERSAL'},
    })
    primary_id = rawcode(original(bodies['AX6'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    secondary, speed, disjoint = original(bodies['AH6'], r'IJ1\(K7I,P8I,(\d+),"AF6",(\d+),(\w+)\)').groups()
    book, duration, buff = original(bodies['AF6'], r'AX1\(P8I,(\d+),1,([\d.]+),(\d+)\)').groups()
    slow, art = table[rawcode(book)]['DataA1'].split(',')
    fields = combat.ability_func[art]
    base, step = map(integer, original(bodies['AF6'], r'P6I\(P7I,P8I,1,(\d+)\+(\d+)\*SUI\)').groups())
    original(bodies['AV6'], r'IH1=AW6/\(\(K8I/\.02\)-NPI\)\nif IH1<K9I\*0.02 then')
    for level in blast['levels']:
        level['damageHundredths'] = (base + step * level['rank']) * 100
    blast.update({
        **filters, 'scriptFunctions': ['PP1', 'AY6', 'AX6', 'AV6', 'AZ6', 'AH6', 'IJ1', 'ID1', 'AF6'],
        'primary': carrier(combat, primary_id), 'secondary': carrier(combat, rawcode(secondary)),
        'periodUs': period('AX6'), 'subPeriodUs': period('IJ1'), 'subSpeed': integer(speed), 'disjointable': disjoint == 'true',
        'maximumUs': integer(original(combat.jass, r'(?m)^real K8I=([\d.]+)$')[1], 1000000),
        'minimumSpeed': integer(original(combat.jass, r'(?m)^real K9I=([\d.]+)$')[1]),
        'radius': radius('AZ6'), 'book': rawcode(book), 'slowAbility': slow, 'slowMs': integer(duration, 1000),
        'moveBasisPoints': -integer(table[slow]['DataA1'], 10000), 'slowBuff': original_buff(combat, rawcode(buff)),
        'effectAbility': art, 'effect': original_effect(combat, fields['TargetArt'], fields['Targetattach']),
        'damageProfile': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'attack': True, 'ranged': True, 'damageType': 'DAMAGE_TYPE_FIRE'},
    })
    armor = rawcode(original(bodies['AK6'], r'IA1\(P8I,(\d+)\)')[1])
    fraction, base, initial, gain = original(bodies['AJ6'], r'UNIT_STATE_LIFE\)\+([\d.]+)\*\((\d+)\+GetUnitState\(P8I,UNIT_STATE_MAX_LIFE\)\*\(([\d.]+)\+([\d.]+)\*SUI\)').groups()
    for level in embrace['levels']:
        level['healBasisPoints'] = integer(initial, 10000) + level['rank'] * integer(gain, 10000)
    embrace.update({
        **bolt('AK6'), 'scriptFunctions': ['PT1', 'AL6', 'AK6', 'AJ6'],
        'armorAbility': armor, 'armorHundredths': integer(table[armor]['DataA1'], 100),
        'healPerSecondHundredths': integer(base, 100), 'healFractionBasisPoints': integer(fraction, 10000),
        'periodUs': period('AK6'), 'initialTimerUs': integer(original(bodies['AK6'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000000),
        'evaluations': integer(original(bodies['AJ6'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]) + 1,
        'effect': effect('AK6'), 'attachments': re.findall(r'AddSpecialEffectTarget\("[^"]+",P8I,"([^"]+)"', bodies['AK6']),
    })
    embrace['stunMs'] = integer(table[embrace['stunAbility']]['HeroDur1'], 1000)
    marker, seconds = original(bodies['AN6'], r'SCI\(GetEnumUnit\(\),(\d+),([\d.]+)\)').groups()
    original(bodies['OPO'], r'IsPlayerAlly\(AB1,I6O\)==true and.*\(\(' + marker + r'\)\).*KDI!=null then\nset UX1=KDI')
    misc = {**string_sections(combat.read(r'Units\MiscGame.txt'))['Misc'], **combat.misc}
    base, gain, rate = original(bodies['AT6'], r'NPI==\(([\d.]+)\+([\d.]+)\*SUI\)\*(\d+)').groups()
    curse.update({
        **filters, **bolt('AR6'), 'scriptFunctions': ['PR1', 'AP6', 'AR6', 'AT6', 'AS6', 'AM6', 'AN6', 'OPO'],
        'periodUs': period('AR6'), 'radius': radius('AT6'), 'marker': integer(marker), 'tailMs': integer(seconds, 1000),
        'overhead': effect('AR6'), 'ground': original_effect(combat, original(bodies['AR6'], r'AddSpecialEffect\("([^"]+)"')[1]),
        'orderBuff': rawcode(original(bodies['AT6'], r'GetUnitAbilityLevel\(GetTriggerUnit\(\),(\d+)\)')[1]),
        'exemptOrder': integer(original(bodies['AT6'], r'GetIssuedOrderId\(\)!=(\d+)')[1]),
        'magicImmuneTargetsAllowed': integer(misc['MagicImmunesResistUltimates']) == 0,
    })
    for level in curse['levels']:
        rank = level['rank']
        level['durationMs'] = integer(table[curse['stunAbility']]['HeroDur' + str(rank)], 1000)
        level['evaluations'] = integer(base, integer(rate)) + rank * integer(gain, integer(rate))
        if level['durationMs'] * 1000 != level['evaluations'] * curse['periodUs']:
            raise ValueError('Winter Wyvern curse duration differs between carrier and script')
    models = {path for path in combat.resources - before if path.endswith('.mdx')}
    models.update([hero['model'], hero['portrait'], hero['projectile'], forms[0]['projectile']])
    closure, sounds = resource_closure(combat, models)
    return {
        'heroSpec': spec, 'abilities': abilities, 'appearance': {'sequences': appearance['nativeSequences'], 'rawHeroAbilityOrder': raw},
        'sourceFunctions': {name: combat.functions[name] for name in names}, 'resourceClosure': closure, 'modelSoundDependencies': sounds,
        'explicitSounds': {}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False,
        'pendingNativeChecks': [
            'AEme native transformation delay, six-second HeroDur versus nine-second tooltips and terrain relocation after flying',
            'B36 follower ground sight in dead-owner state and 20 ms updates versus 50 ms simulation',
            'AV6 f32 pursuit, carrier facing, collision, simultaneous primary death and secondary spell-protection events',
            'A2LG dummy admission, AJ6 zero timer, physical damage rounding with 99999 armor and maximum LIFE changes',
            'AT6 manual orders, target selection clearing, immune units, death timing and OPO simultaneous credit priority',
        ],
    }
