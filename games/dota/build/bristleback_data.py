import hashlib
import re

from economy_data import clean, integer, rawcode
from extract import model_dependencies
from global_entry_data import build_global_entry
from hero_data import build_hero
from queen_of_pain_data import label_sound
from ursa_data import damage_group
from venomancer_data import buff_data, model_audio, original_effect


def source_value(body, pattern, scale=1):
    result = re.search(pattern, body)
    if result is None:
        raise ValueError('Bristleback original script changed: ' + pattern)
    return integer(result[1], scale)


def build_bristleback(combat):
    shared_resources = combat.resources
    combat.resources = set()
    try:
        return build_bristleback_fields(combat)
    finally:
        shared_resources.update(combat.resources)
        combat.resources = shared_resources


def build_bristleback_fields(combat):
    names = ('Warpath_AbilityCode Warpath_EffectCode Warpath_SprayCode Warpath_GooCode OI3 O13 OO3 O23 O33 O43 O83 OA3 OB3 WU1 OC3 OD3 OE3 OH3 OZ3 OV3 X11 OW3 OX3 OY3 OJ3 OK3 OL3 X01 OS3 OT3 OR3 OP3 OQ3 A23 XI1 UDI NNI QCI QBI QAI Q9I G21 IA1 Q1I AF2 AG2 WF1 main').split()
    bodies = {name: combat.function(name) for name in names}
    registration_order = [name for name in re.findall(r'ExecuteFunc\("([^"]+)"\)', bodies['WF1']) if name in ('WU1', 'X01', 'XI1', 'X11')]
    unit_id = 'H008'
    unit_ids = combat.tables['UnitAbilities'][unit_id]['heroAbilList'].split(',')
    slots = sorted((ident for ident in unit_ids if ident != 'Aamk'), key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    tavern = rawcode(source_value(bodies['main'], r'set E80=CreateUnit\(T4I,(\d+)'))
    if unit_id not in combat.func[tavern]['Sellunits'].split(','):
        raise ValueError('Bristleback is missing from original E80 tavern')
    spec = {'key': 'bristleback', 'id': unit_id, 'abilities': slots, 'tavern': tavern, 'button': [int(v) for v in combat.func[unit_id]['Buttonpos'].split(',')]}
    hero = build_hero(combat, spec)
    abilities = {ident: combat.ability(ident) for ident in slots}
    goo, spray, back, war = [abilities[ident] for ident in slots]
    for index, definition in enumerate([goo, spray, back, war]):
        native = combat.ability_func[definition['id']]
        definition['nativeFunctions'] = native
        definition['kind'] = 'active' if index < 2 else 'passive'
        definition['target'] = ['unit', 'none', 'passive', 'passive'][index]
        definition['animation'] = native.get('Animnames', '')
        definition['hotkey'] = clean(combat.ability_strings[definition['id']].get('Researchhotkey', ''))
    goo['targetTypes'] = goo['nativeFields']['targs1'].split(',')
    goo['blockIndicators'] = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)>0', bodies['NNI'])]
    goo['proxyId'] = rawcode(source_value(bodies['OL3'], r'CreateNUnitsAtLocFacingLocBJ\(1,(\d+)'))
    acid_id = rawcode(source_value(bodies['OK3'], r'IncUnitAbilityLevel\(GetEnumUnit\(\),(\d+)'))
    acid = combat.ability(acid_id)
    acid_row = acid['nativeFields']
    acid_functions = combat.ability_func[acid_id]
    acid['buff'] = buff_data(combat, acid_row['BuffID1'])
    acid['projectile'] = {'visual': original_effect(combat, acid_functions['Missileart']), 'speed': integer(acid_functions['Missilespeed']), 'homing': integer(acid_functions['MissileHoming']) == 1}
    per_cast = [int(value) for value in re.findall(r' - -(\d+) armor', goo['description'])]
    if len(per_cast) != 4:
        raise ValueError('Missing original Goo armor tooltip ranks')
    count_cap = source_value(bodies['OJ3'], r'GetUnitUserData\(GetEnumUnit\(\)\)==(\d+)')
    goo['stackCap'] = count_cap
    for level in acid['levels']:
        rank = level['rank']
        field = 'DataC' + str(rank)
        group, offset = divmod(rank - 1, count_cap)
        level.update({'moveSlowBasisPoints': -integer(acid_row['DataA' + str(rank)], 10000), 'armorHundredths': -integer(acid_row.get(field, per_cast[group] * (1 + offset)), 100), 'armorFieldPresent': field in acid_row, 'unitDurationMs': integer(acid_row['Dur' + str(rank)], 1000)})
    goo['acid'] = acid
    spray['radius'] = source_value(bodies['OV3'], r'GetUnitY\(PKI\),(\d+),Condition')
    spray['durationMs'] = source_value(bodies['OV3'], r'TriggerRegisterTimerEvent\(t,(\d+),false\)', 1000)
    spray['cap'] = source_value(bodies['OE3'], r'\*SUI\),(\d+)\)')
    spray['stackBase'] = source_value(bodies['OE3'], r'OG3\*\((\d+)\+')
    spray['stackPerProxyRank'] = source_value(bodies['OE3'], r'\+(\d+)\*SUI')
    spray['proxyId'] = rawcode(source_value(bodies['OV3'], r'CreateUnit\(GetOwningPlayer\(PKI\),(\d+)'))
    spray['excludedMarker'] = rawcode(source_value(bodies['OD3'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)!=1'))
    spray['effect'] = original_effect(combat, spray['nativeFunctions']['Effectart'])
    spray['missile'] = original_effect(combat, spray['nativeFunctions']['Missileart'])
    spray['missile']['speed'] = integer(spray['nativeFunctions']['Missilespeed'])
    spray['missile']['arcBasisPoints'] = integer(spray['nativeFunctions']['MissileArc'], 10000)
    for level in spray['levels']:
        level['baseDamage'] = source_value(bodies['OV3'], r'set JO=GetUnitAbilityLevel\(PKI,\d+\)\*(\d+)') * level['rank']
    back['angles'] = [int(value) for value in re.findall(r'RM2<=(\d+)', bodies['OQ3'])]
    back['triggerDamage'] = source_value(bodies['OP3'], r'E01\+PAI>(\d+)')
    back['minimumLife'] = source_value(bodies['OQ3'], r'UNIT_STATE_LIFE\)>(\d+)')
    back['minimumDamage'] = source_value(bodies['OQ3'], r'PAI>(\d+)')
    back['doom'] = rawcode(source_value(bodies['OQ3'], r'GetUnitAbilityLevel\(OU3,(\d+)\)==0'))
    factors = re.findall(r'\*([\d.]+)\+([\d.]+)\)\*PAI', bodies['OQ3'])
    for level in back['levels']:
        for side, (factor, base) in zip(['rear', 'side'], factors, strict=True):
            level[side + 'BasisPoints'] = integer(base, 10000) + integer(factor, 10000) * level['rank']
            level[side + 'BaseBasisPoints'] = integer(base, 10000)
            level[side + 'PerRankBasisPoints'] = integer(factor, 10000)
    war['proxyId'] = rawcode(source_value(bodies['OB3'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+)'))
    aura_id = rawcode(source_value(bodies['Warpath_EffectCode'], r'return (\d+)'))
    aura = combat.ability(aura_id)
    war['aura'] = aura
    aura['buff'] = buff_data(combat, aura['nativeFields']['BuffID1'])
    for level in aura['levels']:
        field = 'DataA' + str(level['rank'])
        level['moveFieldPresent'] = field in aura['nativeFields']
        level['moveBasisPoints'] = integer(aura['nativeFields'].get(field, 0), 10000)
    war['durationMs'] = source_value(bodies['O83'], r'TriggerRegisterTimerEvent\(t,(\d+)', 1000)
    cap_base = source_value(bodies['O83'], r'QBI\(O53,0,(\d+)\+SUI')
    damages = re.findall(r'O73=O63\*(\d+)', bodies['O83'])
    offsets = re.findall(r'return a\+(\d+)', bodies['O13'])
    for level, damage, offset in zip(war['levels'], damages, offsets, strict=True):
        level.update({'cap': cap_base + level['rank'], 'damagePerStack': int(damage), 'auraOffset': int(offset)})
    tooltip_speeds = re.findall(r'Damage/(\d+)% MS Stack', war['description'])
    for tier, value in zip(war['levels'], tooltip_speeds, strict=True):
        for count in range(1, tier['cap'] + 1):
            level = aura['levels'][tier['auraOffset'] + count - 1]
            if not level['moveFieldPresent']:
                level['moveBasisPoints'] = count * integer(value, 100)
    war['damageGroup'] = damage_group(combat, 'G21', 'BS', bodies)
    units = {ident: combat.unit(ident) for ident in [goo['proxyId'], spray['proxyId'], war['proxyId']]}
    units[spray['proxyId']]['globalEntryProfile'] = build_global_entry(combat)
    for definition in [goo, spray, war]:
        definition['proxy'] = units[definition['proxyId']]
    sound = combat.tables['UnitUI'][unit_id]['unitSound']
    acks = {key: label_sound(combat, sound + label) for key, label in [('bristlebackSelect', 'What'), ('bristlebackMove', 'Yes'), ('bristlebackAttack', 'YesAttack'), ('bristlebackReady', 'Ready')]}
    dependencies = {}
    pending = [path for path in combat.resources if path.endswith('.mdx')]
    while pending:
        path = pending.pop()
        if path in dependencies:
            continue
        deps = [combat.resource(child) for child in model_dependencies(combat.read(path))]
        dependencies[path] = deps
        pending.extend(child for child in deps if child.endswith('.mdx'))
    events = model_audio(combat, dependencies)
    rank_clamp = {'sha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'entryVa': '0x6f3c71b0', 'fileOffset': 3961365, 'minimumRank': 1, 'evidenceIds': ['ev_eae65cba4446566af9965eac974a093178ea8ce4da2fc56501694136fe4a9af2', 'ev_a8c67991ff2241f3bbde019c9504331e64d5ee67b870b3330a361faf488d4379'], 'observedInNativeMatch': False}
    back['automaticMinimumRank'] = rank_clamp['minimumRank']
    checks = [
        'Native ANab projectile admission/disjoint, same-player proxy enumeration including dying proxies, duration refresh and omitted DataC8/10/14 armor; preview uses original H008 Researchubertip for those three values',
        'Native AEfk DataA/B/C missing on A0GP, 700-radius target selection, additional native damage, missile count, launch/impact timing and model sequence',
        'Native GetEventDamage real bits, GetUnitState/SetUnitState LIFE words/clamp, Atan2 and GetUnitFacing turning; preview uses current integer hundredths and milliradian facing from the match',
        'OR3 zero requested rank clamps to one by static 1.26 binding. Native immediate-order admission, AEfk attack target enumeration and effect-versus-SetUnitState queue still require execution',
        'AOae omitted DataA18 uses original rank3 tooltip 5% per stack, target player-owned heroes, refresh/linger and corpse/death behavior; native aura acquisition and same-time JASS timer order',
    ]
    contracts = {
        'directionalDamage': {'script': ['OT3','OQ3','OP3','OR3','UDI'], 'phase': 'after defense, before outer LIFE subtraction, at original trigger registration position', 'reads': ['damage source unit kind and XY', 'victim XY and live native facing', 'current victim LIFE and maximum property', 'exact defended GetEventDamage float32 word', 'current A0M3 rank and BNdo presence'], 'writes': ['store positive f32 key278 before OR3', 'issue original e00E order on strict threshold', 're-read live LIFE after OR3 and apply native maximum-capped SetUnitState'], 'simulation': 'onBeforeLifeDamage with frame coordinates, milli-radian facing and capped hundredth LIFE; fall back from absent exact defended word to world hundredths', 'originalRuntimeVerified': False},
        'proxySpells': {'script':['OL3','OK3','OR3','OV3','OE3'], 'phase':'cast admission, cost, order target, native SPELL_EFFECT, independent native effect and independent script damage', 'abilities':['A0GP','A0FZ'], 'reads':['owner participant, proxy rawcode and rank', 'Aloc/visibility/global-entry state', 'SLK rank data and missing native defaults'], 'simulation':'original spawned units and shared spell-effect broadcast; frame timing and target trajectories are previews', 'originalRuntimeVerified':False},
        'aura':{'script':['OB3','OI3','O83','O43','O33'], 'reads':['proxy e00X valid unit handle and owner', 'A0EF AOae field level and player-owned hero relation'], 'writes':['per-source B04M acquisition/refresh/removal on native pulse independent of G21 stat update'], 'simulation':'frame immediate owner-hero aura projection', 'originalRuntimeVerified':False},
    }
    return {'heroSpec': spec, 'registrationOrder': registration_order, 'nativeContracts': contracts, 'nativeRankClamp': rank_clamp, 'hero': hero, 'abilities': abilities, 'summonedUnits': units, 'sourceFunctions': {name: hashlib.sha256(body.encode('latin1')).hexdigest() for name, body in bodies.items()}, 'sounds': {key: record['paths'] for key, record in acks.items()}, 'soundSources': {key: record['source'] for key, record in acks.items()}, 'modelSoundEvents': events, 'explicitSounds': {key: acks[key] for key in ['bristlebackAttack', 'bristlebackReady']}, 'modelDependencies': dependencies, 'resources': sorted(combat.resources), 'pendingNativeChecks': checks, 'nativeRuntimeObserved': False, 'releaseReady': False}
