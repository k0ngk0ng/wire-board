import hashlib
import re

from economy_data import clean, integer, rawcode
from extract import string_sections
from global_entry_data import build_global_entry
from venomancer_data import buff_data, model_audio, model_free_unit, original_effect, unit_data


def require_match(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Spirit Breaker original source changed: ' + pattern)
    return match


def scepter(combat, bodies, upgraded):
    hero = str(int.from_bytes(b'O00J', 'big'))
    book = rawcode(require_match(bodies['EF1'], r'EE1==' + hero + r' then\nreturn (\d+)')[1])
    table = combat.tables['AbilityData']
    replacement = table[table[book]['DataA1']]
    if replacement['DataC1'] != 'A0G4,' + upgraded['id']:
        raise ValueError('Nether Strike replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    native_alias = require_match(bodies['ED1'], r'EE1==' + hero + r' then\nreturn (\w+)')[1]
    items = set()
    native = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if item and registered & aliases:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.add(ident)
            if native_alias in registered:
                native.append(ident)
    if len(native) != 1 or native[0] not in items or 'set FDO=ED1(B71)' not in bodies['F9O']:
        raise ValueError('Spirit Breaker inventory replacement changed')
    area = integer(require_match(bodies['E35'], r'GetUnitY\(P7I\),(\d+),Condition\(function CA1\)')[1])
    return {'ability': upgraded['id'], 'levels': upgraded['levels'], 'bookAbility': book, 'nativeInventoryItemId': native[0], 'itemIds': sorted(items), 'area': area, 'areaOrigin': 'caster-after-transport'}


def aura_book(combat, body):
    table = combat.tables['AbilityData']
    book = rawcode(require_match(body, r'call IA1\([^,]+,(\d+)\)')[1])
    fields = table[book]
    levels = []
    for rank in range(1, integer(fields['levels']) + 1):
        ability = fields['DataA' + str(rank)]
        row = table[ability]
        if row['code'] != 'AUau' or row['targs1'] != 'air,ground,friend,self,vuln,invu':
            raise ValueError('Empowering Haste aura carrier changed')
        levels.append({'ability': ability, 'basisPoints': integer(row['DataA1'], 10000), 'radius': integer(row['Area1']), 'lingerMs': integer(row['Dur1'], 1000), 'buff': buff_data(combat, row['BuffID1'])})
    return {'book': book, 'levels': levels}


def bolt(combat, body, pattern):
    ability = rawcode(require_match(body, pattern)[1])
    row = combat.tables['AbilityData'][ability]
    if row['code'] != 'AHtb' or combat.ability_func[ability]['Order'] != 'thunderbolt':
        raise ValueError('Spirit Breaker original stun order changed')
    return {'ability': ability, 'owner': 'target', 'buff': buff_data(combat, row['BuffID1']), 'nativeFields': row, 'nativeFunctions': combat.ability_func[ability]}


def build_spirit_breaker(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ('DF5 DG5 DH5 DZ5 DV5 DW5 LQ1 DX5 DY5 DJ5 DK5 DN5 LU1 DS5 DT5 DR5 DP5 DQ5 DU5 E05 EI5 E15 LP1 EO5 E25 E35 E45 E65 E75 E85 E95 EA5 M01 '
             'P6I PTI PUI URI UPI RJI SCI SBI BH1 BG1 BE1 PII CI1 CA1 IC1 NNI QNI QLI IA1 EF1 EH1 ED1 F9O main').split()
    bodies = {name: combat.function(name) for name in names}
    for name in ['LP1', 'LQ1', 'LU1', 'M01']:
        if 'call ExecuteFunc("' + name + '")' not in combat.jass:
            raise ValueError('Missing Spirit Breaker trigger entry ' + name)
    raw_skills = combat.tables['UnitAbilities']['O00J']['heroAbilList'].split(',')
    skills = sorted([ability for ability in raw_skills if ability != 'Aamk'], key=lambda ability: integer(combat.ability_func[ability]['Buttonpos'].split(',')[0]))
    if skills != ['A1P8', 'A30F', 'A0G5', 'A0G4']:
        raise ValueError('Spirit Breaker button assignment changed')
    upgraded_id = rawcode(require_match(bodies['E65'], r'if SUI==0 then\nset SUI=GetUnitAbilityLevel\(P7I,(\d+)\)')[1])
    abilities = {ident: combat.ability(ident) for ident in [*skills, upgraded_id]}
    for ident, ability in abilities.items():
        ability.update({'nativeFunctions': combat.ability_func[ident], 'targetTypes': ability['nativeFields']['targs1'].split(','), 'nativeRuntimeObserved': False})
    charge, haste, bash, strike = (abilities[ident] for ident in skills)
    fire = {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True, 'p6iMode': 1}
    if 'UnitDamageTarget(P7I,P8I,PAI,true,true,ATTACK_TYPE_NORMAL,DAMAGE_TYPE_FIRE' not in bodies['P6I']:
        raise ValueError('Spirit Breaker P6I 1 profile changed')
    charge_stun = bolt(combat, bodies['E05'], r'UnitAddAbility\(I01,(\d+)\)')
    bash_stun = bolt(combat, bodies['DK5'], r'IA1\(I01,(\d+)\)')
    dummy_id = rawcode(require_match(bodies['DK5'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+),')[1])
    dummy = unit_data(combat, dummy_id)
    speed = require_match(bodies['E05'], r'JC3=\((\d+)\+(\d+)\*SUI\)\*([\d.]+)')
    for level in charge['levels']:
        rank = level['rank']
        level['chargeSpeed'] = integer(speed[1]) + integer(speed[2]) * rank
        level['stunMs'] = integer(charge_stun['nativeFields']['HeroDur' + str(rank)], 1000)
        level['unitStunMs'] = integer(charge_stun['nativeFields']['Dur' + str(rank)], 1000)
    sight = model_free_unit(combat, rawcode(require_match(bodies['EI5'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1]))
    if sight['nativeFields']['UnitUI']['file'] != '_' or 'Aloc' not in sight['nativeAbilityIds']:
        raise ValueError('Charge sight carrier has unexpected model')
    placeholder = rawcode(require_match(bodies['EI5'], r'call IA1\(P7I,(\d+)\)')[1])
    marker = require_match(bodies['EI5'], r'set fx="([^"]+)"')[1]
    trail = require_match(bodies['EI5'], r'AddSpecialEffectTarget\("([^"]+)",P7I,"origin"')[1]
    period_us = integer(require_match(bodies['EI5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)
    if integer(speed[3], 1000000) != period_us:
        raise ValueError('Charge step and timer changed')
    charge.update({
        'kind': 'active', 'target': 'unit', 'animation': 'walk', 'stun': charge_stun, 'proxy': dummy, 'sight': sight, 'periodUs': period_us,
        'maxDurationUs': integer(require_match(bodies['EI5'], r'TimerGetElapsed\(M\)\)\+(\d+)')[1], 1000000),
        'recoveryMs': integer(require_match(bodies['DT5'], r'TriggerRegisterTimerEvent\(t,(\d+),false\)')[1], 1000),
        'arrivalExclusive': integer(require_match(bodies['E05'], r'if d<(\d+) then')[1]),
        'contactRadius': integer(require_match(bodies['E05'], r'GroupEnumUnitsInRange\(g,x,y,(\d+),Condition\(function CA1\)')[1]),
        'retargetRadius': integer(require_match(bodies['DU5'], r'GetUnitY\(P8I\),(\d+),Condition\(function DQ5\)')[1]),
        'excludedMarker': rawcode(require_match(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'ancientExceptions': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
        'cancelBuffs': sorted(set(rawcode(value) for key in ['BG1', 'BE1', 'PII'] for value in re.findall(r'\b(\d{10})\b', bodies[key]))),
        'treeRadii': [integer(value) for value in re.findall(r'UPI\(GetUnitX\(P7I\),GetUnitY\(P7I\),(\d+)\)', bodies['E05'])],
        'placeholder': {'id': placeholder, 'icon': combat.resource(combat.ability_func[placeholder]['Art']), 'description': clean(combat.ability_strings[placeholder]['Ubertip'].split(',')[0])},
        'timeScaleMilli': integer(require_match(bodies['EI5'], r'SetUnitTimeScale\(P7I,([\d.]+)\)')[1], 1000),
        'opacityByte': integer(require_match(bodies['EI5'], r'SetUnitVertexColor\(P7I,255,255,255,(\d+)\)')[1]),
        'trail': original_effect(combat, trail), 'marker': original_effect(combat, marker, 'overhead'),
        'allowedOrders': [integer(number) for number in re.findall(r'id==(\d+)', bodies['DP5'])],
    })
    phases = {name: aura_book(combat, bodies[function]) for name, function in [('normal', 'DV5'), ('boosted', 'DH5'), ('weakened', 'DG5')]}
    aura = combat.ability_func[phases['normal']['levels'][0]['ability']]
    haste.update({
        'kind': 'active', 'target': 'none', 'animation': 'spell', 'phases': phases,
        'boostMs': integer(require_match(bodies['DH5'], r'TriggerRegisterTimerEvent\(t,(\d+),false\)')[1], 1000),
        'weakenMs': integer(require_match(bodies['DG5'], r'TriggerRegisterTimerEvent\(t,(\d+),false\)')[1], 1000),
        'aura': original_effect(combat, aura['Targetart'], aura['Targetattach']),
    })
    damage_formula = require_match(bodies['DK5'], r'GetUnitMoveSpeed\(P7I\)\*\(([\d.]+)\+([\d.]+)\*SUI\)')
    duration = require_match(bodies['DK5'], r'\(12\),\((\d+)\+(\d+)\*SUI\)\)')
    for level in bash['levels']:
        rank = level['rank']
        level['damageBasisPoints'] = integer(damage_formula[1], 10000) + rank * integer(damage_formula[2], 10000)
        level['stunMs'] = integer(bash_stun['nativeFields']['HeroDur' + str(rank)], 1000)
        level['unitStunMs'] = integer(bash_stun['nativeFields']['Dur' + str(rank)], 1000)
        level['evaluations'] = integer(duration[1]) + rank * integer(duration[2])
    speed_book = rawcode(require_match(bodies['DY5'], r'IA1\(P7I,(\d+)\)')[1])
    row = combat.tables['AbilityData'][combat.tables['AbilityData'][speed_book]['DataA1']]
    gate = require_match(bodies['DK5'], r'SCI\(P7I,(\d+),([\d.]+)\)')
    regions = re.findall(r'(?m)^call RegionAddRect\(LN,(\w+)\)', bodies['main'])
    bounds = build_global_entry(combat)['rect']['boundsFixed256']
    margin = integer(require_match(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1], 256)
    bash.update({
        'kind': 'passive', 'target': 'passive', 'stun': bash_stun, 'damageProfile': fire,
        'chancePercent': integer(require_match(bodies['DN5'], r'GetRandomInt\(1,100\)<=(\d+)')[1]),
        'excludedType': rawcode(require_match(bodies['DN5'], r'GetUnitTypeId\(GetTriggerUnit\(\)\)!=(\d+)')[1]),
        'blockedBuff': rawcode(require_match(bodies['DK5'], r'GetUnitAbilityLevel\(P7I,(\d+)\)==0')[1]),
        'speedBook': speed_book, 'speedBuff': buff_data(combat, row['BuffID1']), 'speedBasisPoints': integer(row['DataA1'], 10000),
        'speedMs': integer(require_match(combat.jass, r'constant real VWI=(\d+)')[1], 1000),
        'gateKey': integer(gate[1]), 'gateUs': integer(gate[2], 1000000),
        'periodUs': integer(require_match(bodies['DK5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000),
        'stepFixed': integer(require_match(bodies['DK5'], r'\(193\),\(\((\d+)\)\*1.0\)\)')[1], 256),
        'decayAfter': integer(require_match(bodies['DJ5'], r'if NPI>(\d+) then')[1]),
        'decayBasisPoints': integer(require_match(bodies['DJ5'], r'RS2\*([\d.]+)')[1], 10000),
        'treeRadius': integer(require_match(bodies['DJ5'], r'UPI\(x,y,(\d+)\)')[1]),
        'excludedRegions': [[integer(value, 256) for value in require_match(bodies['main'], r'set ' + name + r'=Rect\(([^)]+)\)')[1].split(',')] for name in regions],
        'boundsFixed': [value + (margin if index < 2 else -margin) for index, value in enumerate(bounds)],
        'flak': original_effect(combat, require_match(bodies['DJ5'], r'AddSpecialEffect\("([^"]+)",x,y')[1]),
        'weapon': original_effect(combat, require_match(bodies['DK5'], r'AddSpecialEffectTarget\("([^"]+)",P7I,"weapon"')[1], 'weapon'),
    })
    damage_formula = require_match(bodies['E45'], r'P6I\(P7I,P8I,1,(\d+)\+(\d+)\*SUI\)')
    upgraded = abilities[upgraded_id]
    for ability in [strike, upgraded]:
        ability.update({'kind': 'active', 'target': 'unit', 'animation': 'spell morph'})
        for level in ability['levels']:
            level['damageHundredths'] = integer(damage_formula[1], 100) + level['rank'] * integer(damage_formula[2], 100)
    strike.update({
        'damageProfile': fire, 'scepter': scepter(combat, bodies, upgraded),
        'periodUs': integer(require_match(bodies['E65'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000),
        'impactEvaluation': integer(require_match(bodies['E45'], r'if NPI==(\d+) then')[1]),
        'endEvaluation': integer(require_match(bodies['E45'], r'or NPI==(\d+)')[1]),
        'abortDistance': integer(require_match(bodies['E45'], r'or d>(\d+) then')[1]),
        'offset': integer(require_match(bodies['E45'], r'GetUnitX\(P8I\)\+(\d+)\*Cos')[1]),
        'shareMs': integer(require_match(bodies['E95'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)\ncall TriggerAddCondition\(t,Condition\(function E85')[1], 1000),
        'effect': original_effect(combat, strike['nativeFunctions']['Effectart']),
    })
    hero = combat.unit('O00J')
    portrait = hero['model'][:-4] + '_portrait.mdx'
    if combat.store.contains(portrait):
        combat.resource(portrait)
    taverns = [ident for ident, row in combat.func.items() if 'O00J' in row.get('Sellunits', '').split(',')]
    if len(taverns) != 1:
        raise ValueError('Spirit Breaker tavern membership changed')
    checks = [
        'ANcl effect and issue-order scheduling, generic item cancellation exceptions and native cleanup order',
        'Exact native 20ms, 10ms and 1ms callback phases within a 50ms frame, float positions, region and tree boundaries',
        'A1WQ and A0GS omitted fields, ally bolt immunity, randomized attack admission and same-frame target ordering',
        'AUau native linger and spellbook overlap, Aasl stacking, hidden marker visibility, ANcl vision sharing and inventory transitions',
        'Original W3 model and emitter lifetime, local ping and native sound mixing',
    ]
    sounds = model_audio(combat, {path for path in combat.resources - before if path.endswith('.mdx')})
    return {
        'heroSpec': {'key': 'spiritBreaker', 'id': 'O00J', 'abilities': skills, 'tavern': taverns[0], 'button': [integer(value) for value in combat.func['O00J']['Buttonpos'].split(',')]},
        'abilities': abilities, 'summonedUnits': {dummy_id: dummy}, 'explicitSounds': {}, 'modelSoundEvents': sounds,
        'appearance': {'nativeSequences': original_effect(combat, hero['model'])['nativeSequences'], 'rawHeroAbilityOrder': raw_skills},
        'sourceFunctions': {name: hashlib.sha256(body.encode('latin1')).hexdigest() for name, body in bodies.items()},
        'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': checks,
    }
