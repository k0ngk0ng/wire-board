import hashlib
import re

from economy_data import integer, rawcode
from hero_data import build_hero
from razor_data import lightning_data
from venomancer_data import buff_data, model_audio, original_effect, unit_data


def required(body, pattern):
    result = re.search(pattern, body)
    if result is None:
        raise ValueError('Undying map binding changed: ' + pattern)
    return result


def ids(body, pattern):
    return [rawcode(value) for value in re.findall(pattern, body)]


def timer(body, name='t', repeat='false'):
    return integer(required(body, rf'TriggerRegisterTimerEvent\({name},([\d.]+),{repeat}\)')[1], 1000)


def damage_profile(body, mode, index=0):
    chunk = body.split('P9I==' + str(mode) + ' then', 1)[1].split('elseif P9I', 1)[0]
    attack_type, damage_type = re.findall(r'UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+),', chunk)[index]
    return {'attack': True, 'ranged': True, 'attackType': attack_type, 'damageType': damage_type, 'p6iMode': mode}


def decay_data(combat, scripts, ability):
    radius = required(scripts['VO4'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+),Condition\(function CE1')
    steal = required(scripts['V14'], r'IMinBJ\(GetHeroStr\(P8I,false\)-(\d+),(\d+)\)')
    damage = required(scripts['V14'], r'P6I\(P7I,P8I,1,(\d+)\*SUI-(\d+)\)')
    for level in ability['levels']:
        level['damage'] = int(damage[1]) * level['rank'] - int(damage[2])
    caster = required(scripts['V14'], r'AddSpecialEffectTarget\("([^"]+)",P7I,"([^"]+)"\)')
    ability.update({
        'radius': sum(map(int, radius.groups())), 'minStrength': int(steal[1]), 'maxSteal': int(steal[2]), 'durationMs': timer(scripts['V14']),
        'excludedHeroes': ids(scripts['V51'], r'id==(\d+)'), 'ancientExceptions': ids(scripts['CI1'], r'C11==(\d+)'),
        'marker': rawcode(required(scripts['CE1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'visualUnit': rawcode(required(scripts['VO4'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1]),
        'effect': original_effect(combat, required(scripts['VO4'], r'AddSpecialEffect\("([^"]+)"')[1]),
        'caster': original_effect(combat, caster[1], caster[2]), 'damageProfile': damage_profile(scripts['P6I'], 1),
        'scriptFunctions': ['SA1', 'V24', 'VO4', 'V14', 'V04', 'V51', 'CE1', 'CI1', 'RKI', 'P6I'],
    })


def rip_data(combat, scripts, ability):
    distance = required(scripts['V74'], r'GetUnitY\(SFI\),(\d+)\+(\d+),Condition\(function D81')
    limit = required(scripts['V74'], r'V84=GetUnitAbilityLevel\(SFI,\d+\)\*(\d+)\+(\d+)')
    required(scripts['V34'], r'if H6I<=H7I then\nset H6I=H6I\+1')
    required(scripts['V74'], r'set H6I=0\nset H7I=V84')
    amount = required(scripts['V54'], r'PAI=(\d+)\+(\d+)\*GetUnitAbilityLevel')
    required(scripts['V64'], re.escape(amount[0]))
    for level in ability['levels']:
        level['count'] = level['rank'] * int(limit[1]) + int(limit[2]) + 1
        level['perUnit'] = int(amount[1]) + int(amount[2]) * level['rank']
    line = required(scripts['V44'], r'UGI\("([^"]+)",.*?GetUnitY\(P8I\),([\d.]+),([\d.]+),([\d.]+),([\d.]+),([\d.]+)\)')
    settings = lightning_data(combat, line[1])
    color = [integer(value, 10000) for value in line.groups()[1:5]]
    settings.update(durationMs=integer(line[6], 1000), scriptColorBasisPoints=color, color=[(value * 255 + 5000) // 10000 for value in color])
    ability.update({
        'radius': sum(map(int, distance.groups())), 'floorHp': int(required(scripts['A41'], r'UNIT_STATE_LIFE\)-d,(\d+)\)')[1]),
        'exempt': rawcode(required(scripts['V54'], r'GetUnitTypeId\(GetEnumUnit\(\)\)!=(\d+)')[1]), 'lightning': settings,
        'damageProfile': damage_profile(scripts['P6I'], 1),
        'scriptFunctions': ['SC1', 'V94', 'V74', 'V64', 'V54', 'V44', 'V34', 'D81', 'A41', 'QDI', 'UGI', 'UFI', 'P6I'],
    })


def tomb_data(combat, scripts, ability):
    scene = scripts['VW4']
    table = combat.tables['AbilityData']
    bodies = ids(scene, r'set P7I=CreateUnit\(GetOwningPlayer\(GetTriggerUnit\(\)\),(\d+),')
    life = required(scene, r'UnitApplyTimedLife\(P7I,(\d+),(\d+)\+(\d+)\*SUI\)')
    area = required(scripts['VG4'], r'GetUnitY\(P7I\),(\d+)\+(\d+)\+(\d+)\*SUI,Condition\(function C81')
    threshold = required(scripts['VA4'], r'CV4<\((\d+)\*H9I\)or CV4/VC4<\(([\d.]+)\+([\d.]+)\*H9I\)')
    for level, ident in zip(ability['levels'], bodies, strict=True):
        rank = level['rank']
        level.update(unitId=ident, durationMs=(int(life[2]) + int(life[3]) * rank) * 1000, radius=int(area[1]) + int(area[2]) + int(area[3]) * rank,
                     lowHp=int(threshold[1]) * rank, lowBasisPoints=integer(threshold[2], 10000) + integer(threshold[3], 10000) * rank)
    zombie = rawcode(required(scripts['VD4'], r'CreateUnit\(H8I,(\d+),')[1])
    strike_id = next(key for key in combat.tables['UnitAbilities'][zombie]['abilList'].split(',') if table[key]['code'] == 'Aven')
    strike = table[strike_id]
    strike_buff = strike['BuffID1'].split(',')[0]
    caster = rawcode(required(scene, r'HAI\[id\]=CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1])
    lust_id = rawcode(required(scene, r'IA1\(HAI\[id\],(\d+)\)')[1])
    lust = table[lust_id]
    skin = combat.ability_func[lust['BuffID1']]
    art = [original_effect(combat, path, skin['Targetattach' + (str(index) if index else '')]) for index, path in enumerate(skin['Targetart'].split(','))]
    angles = re.findall(r'set UJ2=x\+(\d+)\*Cos\((\d+)\*bj_DEGTORAD\)', scene)
    acolyte = rawcode(required(scene, r'VH4=CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1])
    fog = required(scripts['VG4'], r'I41\(VE2,([\d.]+),GetUnitX\(P7I\),GetUnitY\(P7I\),(\d+)\)')
    ability.update({
        'lifeBuff': rawcode(life[1]), 'zombie': zombie, 'acolyte': acolyte, 'caster': caster,
        'spawnMs': timer(scene, repeat='true'), 'pollMs': timer(scripts['VD4'], repeat='true'), 'immediate': 'call TriggerEvaluate(t)' in scene,
        'acolyteAngles': [int(entry[1]) for entry in angles], 'acolyteRadius': int(angles[0][0]),
        'acolyteSequence': required(scene, r'SetUnitAnimation\(VH4,"([^"]+)"')[1], 'sequence': required(scene, r'SetUnitAnimation\(P7I,"([^"]+)"')[1],
        'clearRange': int(required(scene, r'UPI\(x,y,(\d+)\)')[1]), 'margin': int(required(scripts['PTI'], r'PlayableArea\)\+(\d+)')[1]),
        'treeTypes': ids(scripts['RJI'], r'GetDestructableTypeId\(d\)==(\d+)'),
        'fogMs': integer(fog[1], 1000), 'fogRadius': int(fog[2]),
        'cleanupAboveHp': int(required(scripts['VE4'], r'UNIT_STATE_LIFE\)>(\d+)')[1]),
        'hiddenPolls': 1 + len(re.findall(r'LoadBoolean\(LY,\(S5I\),\(\d+\)\)', scripts['VA4'])),
        'strike': {'ability': strike_id, 'buff': strike_buff, 'art': buff_data(combat, strike_buff), 'slowBasisPoints': integer(strike['DataB1'], 10000),
                   'durationMs': integer(strike['HeroDur1'], 1000), 'nativeFlags': integer(strike['DataD1']), 'targetTypes': strike['targs1'].split(',')},
        'lust': {'ability': lust_id, 'buff': lust['BuffID1'], 'durationMs': integer(lust['Dur1'], 1000), 'art': art,
                 'attackBasisPoints': integer(lust['DataA1'], 10000), 'moveBasisPoints': integer(lust['DataB1'], 10000), 'order': combat.ability_func[lust_id]['Order']},
        'soundKey': 'undyingTombstone',
        'scriptFunctions': ['SB1', 'VY4', 'VW4', 'VG4', 'VF4', 'VE4', 'VD4', 'VA4', 'C81', 'I41', 'IO1', 'UPI', 'URI', 'RJI', 'PTI', 'PUI'],
    })
    sound = required(scripts['main'], r'set TF=CreateSound\("([^"]+)",false,true,true,(\d+),(\d+),"([^"]+)"\)')
    sound_path = combat.resource(sound[1].replace('\\\\', '\\'))
    sound_info = {
        'handle': 'TF', 'label': required(scripts['main'], r'SetSoundParamsFromLabel\(TF,"([^"]+)"\)')[1], 'function': 'main/VW4/IO1',
        'is3d': True, 'looping': False, 'stopWhenOutOfRange': True, 'volume': int(required(scripts['IO1'], r'SetSoundVolume\(I11,(\d+)\)')[1]),
        'durationMs': int(required(scripts['main'], r'SetSoundDuration\(TF,(\d+)\)')[1]),
        'channel': int(required(scripts['main'], r'SetSoundChannel\(TF,(\d+)\)')[1]),
        'fadeInMs': int(sound[2]), 'fadeOutMs': int(sound[3]), 'eax': sound[4],
    }
    return {'paths': [sound_path], 'source': sound_info}


def golem_data(combat, scripts, ability, spec):
    table = combat.tables['AbilityData']
    form_id = table[ability['id']]['UnitID1']
    form = build_hero(combat, {**spec, 'id': form_id})
    book = rawcode(required(scripts['VK4'], r'SetPlayerAbilityAvailable\(GetOwningPlayer\(P7I\),(\d+),false')[1])
    if book not in form['nativeAbilityIds']:
        raise ValueError('Undying transform lost the plague spellbook')
    auras = []
    for key in table[book]['DataA1'].split(','):
        data = table[key]
        path = combat.ability_func[key]['Targetart']
        auras.append({'id': key, 'buff': buff_data(combat, data['BuffID1']), 'radius': integer(data['Area1']),
                      'slowBasisPoints': -integer(data['DataA1'], 10000), 'targetTypes': data['targs1'].split(','),
                      'sourceArt': original_effect(combat, path, combat.ability_func[key]['Targetattach']) if path else None})
    amounts = re.findall(r'set a=(\d+)\+(\d+)\*HCI', scripts['VM4'])
    for level in ability['levels']:
        upgraded, normal = [(int(a) + level['rank'] * int(b)) * 100 for a, b in amounts]
        level.update(amplificationBasisPoints=normal, scepterBasisPoints=upgraded)
    scepter = required(scripts['VJ4'], r'ES1\(SWI,FR0\[(\w+)\]\)')[1]
    block = next(block for block in scripts['main'].split('set GO0=GO0+1\n') if 'set ' + scepter + '=GO0\n' in block)
    item = rawcode(required(block, r'set FR0\[GO0\]=(\d+)')[1])
    for code in (spec['id'], form_id):
        unit = int.from_bytes(code.encode('ascii'), 'big')
        required(scripts['ED1'], rf'EE1=={unit} then\nreturn {scepter}\b')
    required(scripts['F9O'], r'GetItemType\(BA1\)==ITEM_TYPE_PERMANENT and EH1\(BA1\).*?\nset FDO=ED1\(B71\)')
    aliases = set(re.findall(r'E81==(\w+)', scripts['EH1']))
    eligible = {item}
    for registration in scripts['main'].split('set GO0=GO0+1\n')[1:]:
        keys = set(re.findall(r'(?m)^set (\w+)=GO0$', registration))
        native = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', registration)
        if native and aliases & keys:
            ident = rawcode(native[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                eligible.add(ident)
    threshold = required(scripts['VM4'], r'if d<(\d+) and GetEventDamage\(\)>(\d+)')
    falloff = required(scripts['VM4'], r'set a=a-(\d+)\*\(\(d-(\d+)\)/\((\d+)-(\d+)\)\)')
    if falloff[2] != falloff[4] or falloff[3] != threshold[1]:
        raise ValueError('Undying plague distance formula changed')
    soul = required(scripts['VM4'], r'IJ1\(GetDyingUnit\(\),P7I,(\d+),"VL4",(\d+),false\)')
    heal = [integer(value, 10000) for value in re.findall(r'UNIT_STATE_MAX_LIFE\)\*([\d.]+)', scripts['VL4'])]
    ability.update({
        'form': form, 'buff': table[ability['id']]['BuffID1'], 'book': book, 'bookHideMs': timer(scripts['VT4'], 't3'), 'auras': auras,
        'scepterItem': item, 'scepterItems': sorted(eligible), 'registerRadius': int(required(scripts['VT4'], r'TriggerRegisterUnitInRange\(t1,P7I,(\d+),')[1]),
        'listenerMs': timer(scripts['VT4'], 't2'), 'damageRadius': int(threshold[1]), 'minimumDamage': int(threshold[2]),
        'fullRadius': int(required(scripts['VM4'], r'if d>(\d+) then')[1]), 'falloffStart': int(falloff[2]), 'falloffBasisPoints': int(falloff[1]) * 100,
        'soul': rawcode(soul[1]), 'soulSpeed': int(soul[2]), 'soulPeriodMs': timer(scripts['IJ1'], repeat='true'),
        'healBasisPoints': heal[1::2], 'scepterHealBasisPoints': heal[::2],
        'etherealMarkers': ids(scripts['P6I'].split('P9I==7 then', 1)[1].split('else', 1)[0], r'GetUnitAbilityLevel\(P8I,(\d+)\)'),
        'universal': damage_profile(scripts['P6I'], 7, 1), 'ethereal': damage_profile(scripts['P6I'], 7),
        'scriptFunctions': ['SD1', 'VR4', 'VT4', 'VS4', 'VM4', 'VL4', 'VK4', 'VJ4', 'IJ1', 'ID1', 'QLI', 'UTI', 'UEI', 'P6I', 'ES1', 'F9O', 'EH1', 'ED1'],
    })


def build_undying(combat):
    before = set(combat.resources)
    names = ('V04 V14 VO4 V24 SA1 V34 V44 V54 V64 V74 V94 SC1 VA4 VD4 VE4 VF4 VG4 VW4 VY4 SB1 VJ4 VK4 VL4 VM4 VS4 VT4 VR4 SD1 '
             'CE1 C81 CI1 D81 IC1 V51 RKI A41 QDI UGI UFI IO1 I41 UPI URI RJI PTI PUI ES1 IJ1 ID1 QLI UTI UEI N1I IA1 P6I F9O EH1 ED1 main')
    scripts = {name: combat.function(name) for name in names.split()}
    keys = combat.tables['UnitAbilities']['H00R']['heroAbilList'].split(',')
    skills = sorted([ident for ident in keys if ident != 'A0NR'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    taverns = {row['type'] for row in combat.scene['units'] if 'H00R' in combat.func.get(row['type'], {}).get('Sellunits', '').split(',')}
    if skills != ['A15S', 'A0R5', 'A15V', 'A15J'] or taverns != {'n0GK'}:
        raise ValueError('Undying original tavern or skills changed')
    spec = {'key': 'undying', 'id': 'H00R', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func['H00R']['Buttonpos'].split(',')))}
    hero = build_hero(combat, spec)
    abilities = {}
    for key, target, script in zip(skills, ['point', 'unit', 'point', 'none'], ['V24', 'V94', 'VY4', 'VR4']):
        if rawcode(required(scripts[script], r'GetSpellAbilityId\(\)==(\d+)')[1]) != key:
            raise ValueError('Mismatched Undying spell listener ' + key)
        data = combat.ability(key)
        profile = combat.ability_func[key]
        data.update(target=target, kind='active', animation=profile.get('Animnames', 'spell'), nativeFunctions=profile, nativeRuntimeObserved=False,
                    targetTypes=[value for value in data['nativeFields']['targs1'].split(',') if value and value != '_'])
        abilities[key] = data
    decay, rip, tomb, golem = [abilities[key] for key in skills]
    decay_data(combat, scripts, decay)
    rip_data(combat, scripts, rip)
    sound = tomb_data(combat, scripts, tomb)
    golem_data(combat, scripts, golem, spec)
    unit_ids = [decay['visualUnit'], tomb['zombie'], tomb['acolyte'], tomb['caster'], golem['soul'], *[r['unitId'] for r in tomb['levels']]]
    units = {ident: unit_data(combat, ident) for ident in unit_ids}
    sounds = model_audio(combat, {path for path in combat.resources - before if path.endswith('.mdx')})
    return {
        'heroSpec': spec, 'abilities': abilities, 'summonedUnits': units,
        'sourceFunctions': {name: hashlib.sha256(body.encode('latin1')).hexdigest() for name, body in scripts.items()},
        'appearance': {'sequences': original_effect(combat, hero['model'])['nativeSequences']},
        'resources': sorted(combat.resources - before), 'modelSoundEvents': sounds,
        'explicitSounds': {tomb['soundKey']: sound}, 'nativeRuntimeObserved': False,
        'pendingNativeChecks': [
            'V14 permanent strength HP rounding and engine hero-illusion semantics',
            'V34 native group iteration order, per-unit target filters and SPLK timing',
            'VG4 native placement, timer ties, Aven stacking and VA4 target reacquisition',
            'Native A17A aura stacking, VS4 first registration and VM4 damage micro-ordering',
        ],
    }
