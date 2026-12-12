import hashlib
import re

from economy_data import integer, rawcode
from hero_data import build_hero
from venomancer_data import model_audio, original_effect, unit_data


def required(body, pattern):
    result = re.search(pattern, body)
    if result is None:
        raise ValueError('Chaos Knight source field changed: ' + pattern)
    return result


def visual_tag(body, font, color, lifetime):
    velocity = required(body, r'SetTextTagVelocity\(tt,([\d.]+),([\d.]+)\)')
    return {
        'height': int(required(body, r'SetTextTagPosUnit\(tt,\w+,(\d+)\)')[1]),
        'velocityMillionths': [integer(v, 1000000) for v in velocity.groups()],
        'fontSizeMillionths': integer(font, 1000000),
        'fadeMs': integer(required(body, r'SetTextTagFadepoint\(tt,([\d.]+)\)')[1], 1000),
        'lifetimeMs': integer(lifetime, 1000),
        'colorRgba': [int(v) for v in color],
        'visibility': 'target-visible-to-local-or-observer',
        'permanent': False,
    }


def build_chaos_knight(combat):
    before = set(combat.resources)
    functions = 'GK4 GL4 GM4 KZ1 GP4 GQ4 GR4 GS4 GT4 GU4 H04 KG1 HO4 H14 HI4 KH1 B11 G21 QNI UEI SCI SBI IA1 UYI P6I main'.split()
    scripts = {name: combat.function(name) for name in functions}
    raw = combat.tables['UnitAbilities']['U00A']['heroAbilList'].split(',')
    skills = sorted([key for key in raw if key != 'Aamk'], key=lambda key: integer(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    taverns = [row['type'] for row in combat.scene['units'] if 'U00A' in combat.func.get(row['type'], {}).get('Sellunits', '').split(',')]
    if skills != ['A055', 'A0RW', 'A03N', 'A03O'] or set(taverns) != {'n0GK'}:
        raise ValueError('Chaos Knight native identities changed')
    for skill, function in [('A055', 'GK4'), ('A0RW', 'GP4'), ('A0RW', 'H04'), ('A03O', 'HO4')]:
        if rawcode(required(scripts[function], r'GetSpellAbilityId\(\)==(\d+)')[1]) != skill:
            raise ValueError('Wrong skill binding for ' + function)
    spec = {'key': 'chaosKnight', 'id': 'U00A', 'abilities': skills, 'button': [int(v) for v in combat.func['U00A']['Buttonpos'].split(',')], 'tavern': taverns[0]}
    hero = build_hero(combat, spec)
    table = combat.tables['AbilityData']
    abilities = {}
    for key, target in zip(skills, ['unit', 'unit', 'passive', 'none']):
        ability = combat.ability(key)
        profile = combat.ability_func[key]
        ability.update({'kind': 'passive' if target == 'passive' else 'active', 'target': target, 'targetTypes': [name for name in table[key]['targs1'].split(',') if name and name != '_'], 'nativeFunctions': profile, 'nativeRuntimeObserved': False, 'animation': profile.get('Animnames', 'spell').replace(',', ' ')})
        abilities[key] = ability
    bolt, rift, critical, phantasm = [abilities[key] for key in skills]
    for rank in bolt['levels']:
        chunk = scripts['GM4'].split('if SUI==' + str(rank['rank']) + ' then\n', 1)[1].split('elseif SUI==', 1)[0]
        minimum, maximum = map(int, required(chunk, r'set GN4=GetRandomInt\((\d+),(\d+)\)').groups())
        bands = [[int(n) for n in values] for values in re.findall(r'if GN4==(\d+) then\nset PAI=GetRandomReal\((\d+),(\d+)\)', chunk)]
        if [entry[0] for entry in bands] != list(range(minimum, maximum + 1)):
            raise ValueError('Chaos Bolt random outcome table changed')
        rank['bands'] = bands
    proxy_id = rawcode(required(scripts['GM4'], r'CreateUnit\(GetOwningPlayer\(PKI\),(\d+),')[1])
    stun_id = rawcode(required(scripts['GM4'], r'IA1\(I01,(\d+)\)')[1])
    stun = table[stun_id]
    art = combat.ability_func[bolt['id']]
    if integer(combat.ability_func[stun_id]['Missilespeed']) != integer(art['Missilespeed']):
        raise ValueError('Chaos Bolt missile timing mismatch')
    blue = required(scripts['GL4'], r'UYI\(I2S\(DC1\),DC1,P8I,([\d.]+),(\d+),(\d+),(\d+),(\d+)\)')
    red = required(scripts['GL4'], r'SetTextTagColor\(tt,(\d+),(\d+),(\d+),(\d+)\)')
    packet = required(scripts['P6I'], r'P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+),')
    bolt.update({
        'projectile': {'model': combat.resource(art['Missileart']), 'speed': integer(art['Missilespeed']), 'arcBasisPoints': integer(art['Missilearc'], 10000)},
        'proxyId': proxy_id, 'stunId': stun_id, 'buffId': stun['BuffID1'], 'stunFields': stun,
        'stunOrder': required(scripts['GM4'], r'IssueTargetOrder\(I01,"(\w+)",P8I\)')[1],
        'stunDurationsMs': [integer(stun['HeroDur' + str(i)], 1000) for i in range(1, 5)],
        'watchMs': integer(required(scripts['GM4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000),
        'stunText': visual_tag(scripts['UYI'], blue[1], blue.groups()[1:], 1),
        'damageText': visual_tag(scripts['GL4'], required(scripts['GL4'], r'SetTextTagText\(tt,.*?,([\d.]+)\)')[1], red.groups(), required(scripts['GL4'], r'SetTextTagLifespan\(tt,([\d.]+)\)')[1]),
        'damageProfile': {'attack': True, 'ranged': True, 'attackType': packet[1], 'damageType': packet[2], 'p6iMode': 1},
        'scriptFunctions': ['GK4', 'GL4', 'GM4', 'KZ1', 'UYI', 'P6I'],
    })
    points = required(scripts['GR4'], r'GetRandomReal\(QWI\*([\d.]+),QWI\*([\d.]+)\)')
    bonus = required(scripts['GR4'], r'G21\(P7I,(\d+)\+(\d+)\*SUI\)')
    flag = required(scripts['GR4'], r'SCI\(P8I,(\d+),([\d.]+)\)')
    for rank in rift['levels']:
        rank['bonusDamage'] = int(bonus[1]) + int(bonus[2]) * rank['rank']
    bits = []
    for index, literal in re.findall(r'(?m)^set BS\[(\d+)\]=(\d+)$', combat.jass):
        ident = rawcode(literal)
        value = integer(table[ident]['DataA1'])
        if int(index) != len(bits) or value != 1 << int(index):
            raise ValueError('Chaos Knight G21 ability bit mismatch')
        bits.append({'id': ident, 'bonus': value})
    unit_id = rawcode(required(combat.jass, r'integer GKI=(\d+)')[1])
    visual_unit = unit_data(combat, unit_id)
    sound = required(scripts['main'], r'set CC=CreateSound\("([^"]+)",false,true,true,(\d+),(\d+),"([^"]+)"\)')
    sound_path = combat.resource(sound[1].replace('\\\\', '\\'))
    sound_info = {
        'label': required(scripts['main'], r'SetSoundParamsFromLabel\(CC,"([^"]+)"\)')[1],
        'handle': 'CC', 'function': 'main/GQ4/GR4', 'is3d': True, 'looping': False, 'stopWhenOutOfRange': True,
        'durationMs': int(required(scripts['main'], r'SetSoundDuration\(CC,(\d+)\)')[1]),
        'pitchMilli': integer(required(scripts['main'], r'SetSoundPitch\(CC,([\d.]+)\)')[1], 1000),
        'fadeInMs': int(sound[2]), 'fadeOutMs': int(sound[3]), 'eax': sound[4],
        'volumePercent': int(required(scripts['GR4'], r'PlaySoundOnUnitBJ\(CC,(\d+),')[1]),
    }
    rift.update({
        'percentBasisPoints': [integer(v, 10000) for v in points.groups()],
        'offset': int(required(scripts['GR4'], r'\(d-(\d+)\)')[1]),
        'copyRadius': int(required(scripts['GR4'], r'GroupEnumUnitsInRange\(g,QXI,QYI,(\d+),')[1]),
        'excludedType': rawcode(required(scripts['GR4'], r'GetUnitTypeId\(P8I\)!=(\d+)')[1]),
        'flag': int(flag[1]), 'flagMs': integer(flag[2], 1000), 'bits': bits, 'effectUnit': unit_id,
        'bonusMs': integer(required(scripts['GR4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000),
        'castEffectMs': integer(required(scripts['GU4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000),
        'soundKey': 'chaosKnightRift',
        'special': original_effect(combat, rift['nativeFunctions']['SpecialArt']),
        'scriptFunctions': ['GP4', 'GQ4', 'GR4', 'GS4', 'GT4', 'GU4', 'H04', 'KG1', 'G21', 'QNI', 'UEI', 'SCI', 'SBI'],
    })
    for level in critical['levels']:
        n = str(level['rank'])
        level.update({'chanceBasisPoints': integer(critical['nativeFields']['DataA' + n], 100), 'criticalBasisPoints': integer(critical['nativeFields']['DataB' + n], 10000), 'neverMiss': bool(integer(critical['nativeFields'].get('DataE' + n, 0)))})
    attachment = combat.ability_func['A00R']
    critical.update({'weapon': original_effect(combat, attachment['Targetart'], attachment['Targetattach']), 'nativeAbility': 'A00R'})
    row = phantasm['nativeFields']
    for level in phantasm['levels']:
        n = str(level['rank'])
        level.update({'images': integer(row['DataA' + n]), 'outgoingBasisPoints': integer(row['DataB' + n], 10000), 'incomingBasisPoints': integer(row['DataC' + n], 10000), 'splitMs': integer(row['DataD' + n], 1000)})
    if str(int.from_bytes(phantasm['id'].encode('ascii'), 'big')) not in scripts['B11']:
        raise ValueError('Chaos Knight missing original B11 disjoint')
    disjoint = required(scripts['B11'], r'SCI\(GetTriggerUnit\(\),(\d+),([\d.]+)\)')
    extra_id = rawcode(required(scripts['HI4'], r'IA1\(I01,(\d+)\)')[1])
    extra = table[extra_id]
    art = combat.ability_func[phantasm['id']]
    chance = required(scripts['H14'], r'GetRandomInt\((\d+),(\d+)\)==(\d+)')
    phantasm.update({
        'buffId': row['BuffID1'], 'disjointKey': int(disjoint[1]), 'disjointMs': integer(disjoint[2], 1000),
        'caster': original_effect(combat, art['Specialart']), 'targetArt': original_effect(combat, art['Targetart']),
        'death': original_effect(combat, combat.ability_func[row['BuffID1']]['Specialart']),
        'missile': {**original_effect(combat, art['Missileart']), 'speed': integer(art['Missilespeed'])},
        'extra': {
            'ability': extra_id, 'buffId': extra['BuffID1'], 'proxyId': proxy_id,
            'orderId': int(required(scripts['HI4'], r'IssueTargetOrderById\(I01,(\d+),P7I')[1]),
            'delayMs': integer(required(scripts['H14'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000),
            'random': [int(v) for v in chance.groups()],
            'durationMs': integer(extra['HeroDur1'], 1000), 'aoe': integer(extra['Area1']),
            'outgoingBasisPoints': integer(extra['DataA1'], 10000), 'incomingBasisPoints': integer(extra['DataB1'], 10000),
        },
        'scriptFunctions': ['HO4', 'H14', 'HI4', 'KH1', 'B11', 'SCI', 'SBI'],
    })
    sounds = model_audio(combat, {p for p in combat.resources - before if p.endswith('.mdx')})
    return {
        'heroSpec': spec, 'abilities': abilities, 'summonedUnits': {unit_id: visual_unit},
        'appearance': {'sequences': original_effect(combat, hero['model'])['nativeSequences']},
        'resources': sorted(combat.resources - before), 'modelSoundEvents': sounds,
        'explicitSounds': {'chaosKnightRift': {'paths': [sound_path], 'source': sound_info}},
        'sourceFunctions': {key: hashlib.sha256(body.encode('latin1')).hexdigest() for key, body in scripts.items()},
        'nativeRuntimeObserved': False,
        'pendingNativeChecks': [
            'GM4 real random quantization, native A055 and A04U admission and first impact ordering',
            'GQ4 original sound pitch, displacement rounding and 4405 timer ties',
            'AOmi image collision layout, inheritance, native PRD seed and AIil lifetime',
        ]
    }
