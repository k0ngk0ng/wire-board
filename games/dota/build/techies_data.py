import re

from bloodseeker_data import original_sound
from combat_data import clean, sound_events
from combat_feedback_data import original_sequences
from economy_data import integer, rawcode
from extract import string_sections
from hero_data import build_hero


def find(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Goblin Techies original script changed: ' + pattern)
    return match


def model(combat, name, attachment='origin'):
    path = combat.resource(name.replace('\\\\', '\\'))
    body = combat.read(path)
    sequences = {value['name']: value for value in original_sequences(body)}
    first = next(key for key in ['birth','stand','death'] if key in sequences)
    return {'model': path, 'sequence': first, 'attachment': attachment, 'nativeSequences': sequences,
            'modelDurationMs': sequences[first]['durationMs'], 'soundEvents': sorted(sound_events(body))}


def ward(combat, summons, unit):
    if unit not in summons:
        value = combat.unit(unit)
        body = combat.read(value['model'])
        value['nativeSequences'] = {item['name']: item for item in original_sequences(body)}
        summons[unit] = value
    return summons[unit]


def script_profile(body, mode):
    pair = find(body, r'P9I==' + str(mode) + r' then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+)')
    return {'attackType': pair[1], 'damageType': pair[2], 'attack': True, 'ranged': True, 'origin': 'script'}


def land_data(combat, bodies, spell, summons):
    formula = find(bodies['QY3'], r'set ENI=(\d+)\+(\d+)\*SUI')
    rows = combat.tables['AbilityData']
    for rank in spell['levels']:
        ident = spell['nativeFields']['UnitID' + str(rank['rank'])]
        unit = ward(combat, summons, ident)
        death = next(key for key in unit['nativeAbilityIds'] if rows.get(key, {}).get('code') == 'Adda')
        rank.update({'unit': ident, 'deathAbility': death, 'deathDurationMs': integer(rows[death]['Dur1'], 1000),
                     'damageHundredths': 100 * (int(formula[1]) + int(formula[2]) * rank['rank'])})
    native = rows['Amin']
    ids = [rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetFilterUnit\(\)\)==(\d+)', bodies['QN3'])]
    if ids != [rank['unit'] for rank in spell['levels']]:
        raise ValueError('Goblin Techies Land Mines group changed')
    spell.update({
        'activationMs': integer(native['DataA1'], 1000), 'fadeMs': integer(native['DataB1'], 1000),
        'captureRadius': integer(native['Rng1']), 'maxPlaced': int(find(bodies['QR3'], r'if\(QQ3>(\d+)\)then')[1]),
        'specialMs': integer(find(bodies['QR3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
        'specialRadius': int(find(bodies['QT3'], r'GetUnitY\(QJ3\),(\d+)')[1]),
        'specialTypes': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetFilterUnit\(\)\)==(\d+)', bodies['QS3'])],
        'inner': int(find(bodies['QW3'], r'local real QX3=(\d+)')[1]),
        'structureInner': int(find(bodies['QW3'], r'set QX3=(\d+)')[1]),
        'radius': sum(map(int, find(bodies['QY3'], r'GetUnitY\(QJ3\),(\d+\+\d+)')[1].split('+'))),
        'outerDivisor': int(find(bodies['QW3'], r'set PAI=PAI/(\d+)')[1]),
        'excludedMarker': rawcode(find(bodies['CV1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)')[1]),
        'effect': model(combat, find(bodies['QT3'], r'AddSpecialEffect\("([^"]+)"')[1]),
        'damageProfile': script_profile(bodies['P6I'], 2),
        'scriptFunctions': ['JB1','QM3','QN3','QR3','QT3','QS3','QY3','QW3','CV1','P6I'],
        'simulationProfile': {'activation': 'native Amin ground admission and separate QT3 periodic special types', 'cap': 'oldest living instance of this player'},
        'pendingNativeChecks': ['Original Amin transition and Adda default zero fields', 'Native ward targeting classes and enter-rect order', 'Original timer ordering for same-frame placement and death'],
    })


def stasis_data(combat, spell, summons):
    fields = spell['nativeFields']
    for rank in spell['levels']:
        index = str(rank['rank'])
        unit = fields['UnitID' + index]
        ward(combat, summons, unit)
        rank.update({'unit': unit, 'durationMs': integer(fields['Dur' + index], 1000), 'stunMs': integer(fields['DataD' + index], 1000)})
    buff = fields['BuffID1']
    art = combat.ability_func[buff]
    spell.update({
        'activationMs': integer(fields['DataA1'], 1000), 'captureRadius': integer(fields['DataB1']), 'radius': integer(fields['DataC1']),
        'fadeMs': integer(combat.tables['AbilityData']['Apiv']['Dur1'], 1000), 'buff': buff,
        'effect': model(combat, art['Targetart'], art['Targetattach']),
        'simulationProfile': {'timing': 'native Asta DataA activation, Dur ward lifetime, DataD stun'},
        'pendingNativeChecks': ['Native Asta first scan and nearby ward interactions', 'Native HeroDur versus DataD on hero targets', 'Fade, reveal and alternate model timing'],
    })


def squad_data(combat, bodies, spell):
    pairs = re.findall(r'set U33=(\d+)\nset U43=(\d+)', bodies['U23'])
    for rank, pair in zip(spell['levels'], pairs, strict=True):
        rank['damageHundredths'] = integer(pair[0], 100)
        rank['outerHundredths'] = integer(pair[1], 100)
    spell.update({
        'responseRadius': int(find(bodies['Q23'], r',x,y\)<(\d+)')[1]), 'orderId': int(find(bodies['Q33'], r'GetIssuedOrderId\(\)==(\d+)')[1]),
        'radius': int(find(bodies['U23'], r'GetUnitY\(P7I\),(\d+)')[1]), 'inner': int(find(bodies['UO3'], r'if QWI>(\d+)')[1]),
        'excludedMarker': rawcode(find(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)')[1]),
        'ancientExceptions': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
        'damageProfile': script_profile(bodies['P6I'], 2),
        'respawnBasisPoints': integer(find(bodies['OPO'], r'if OQO==true and GetUnitTypeId\(AD1\)==\d+ then\nset A8O=([\d.]+)')[1], 10000),
        'effect': model(combat, combat.ability_func[spell['id']]['EffectArt']), 'soundKey': 'techiesSquadOrder',
        'scriptFunctions': ['JC1','Q53','Q43','Q33','Q23','JD1','U53','U23','UO3','CA1','CI1','OPO','I3O','I7O'],
        'simulationProfile': {'target': '852040 point or unit order, two collision radii plus one half-cell for native contact', 'settlement': 'U23 at effect time followed by OPO self death'},
        'pendingNativeChecks': ['Native Asds contact, command cancellation and attack response', 'Non-script tree or structure behavior from missing Asds damage fields', 'Original death order when combined with other native revive causes'],
    })


def scepter(combat, bodies, ident, ability, upgraded):
    number = str(int.from_bytes(ident.encode('ascii'), 'big'))
    book = rawcode(find(bodies['EF1'], r'EE1==' + number + r' then\nreturn (\d+)')[1])
    rows = combat.tables['AbilityData']
    if rows[rows[book]['DataA1']]['DataC1'] != ability + ',' + upgraded['id']:
        raise ValueError('Original Techies Scepter upgrade changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    alias = find(bodies['ED1'], r'EE1==' + number + r' then\nreturn (\w+)')[1]
    items = []
    native = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        names = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        row = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if not row:
            continue
        item = rawcode(row[1])
        if names & aliases and combat.tables['ItemData'][item]['class'] == 'Permanent':
            items.append(item)
        if alias in names:
            native.append(item)
    if len(native) != 1 or native[0] not in items:
        raise ValueError('Original Techies Scepter item missing')
    return {'ability': upgraded['id'], 'itemIds': sorted(set(items)), 'book': book, 'nativeItemId': native[0], 'levels': upgraded['levels']}


def remote_data(combat, bodies, spells, spec, focus, summons):
    ident = spec['abilities'][3]
    spell = spells[ident]
    upgraded_id = rawcode(find(bodies['Q63'], r'or GetLearnedSkill\(\)==(\d+)')[1])
    upgraded = combat.ability(upgraded_id)
    upgraded.update({'target': 'point', 'nativeRuntimeObserved': False})
    spells[upgraded_id] = upgraded
    units = [rawcode(value) for value in re.findall(r'QG3\(GetOwningPlayer\(GetTriggerUnit\(\)\),(\d+),x,y\)', bodies['QH3'])]
    for definition in [spell, upgraded]:
        for rank in definition['levels']:
            unit = definition['nativeFields']['UnitID' + str(rank['rank'])]
            if unit not in units:
                raise ValueError('Original Techies remote ward missing')
            rank['unit'] = unit
            ward(combat, summons, unit)
    row_ids = [rawcode(value) for value in re.findall(r'if\(GetSpellAbilityId\(\)==(\d+)\)then', bodies['QH3'])]
    for unit, key, function in zip(units, row_ids[:len(units)], ['QB3','QC3','QD3','QE3'], strict=True):
        if key not in summons[unit]['nativeAbilityIds']:
            raise ValueError('Original individual remote spell changed')
        summons[unit]['detonateAbility'] = key
        action = combat.ability(key)
        action.update({'target': 'none', 'nativeRuntimeObserved': False,
                       'damageHundredths': integer(find(bodies[function], r'GetEnumUnit\(\),([\d.]+),ATTACK_TYPE_NORMAL')[1], 100)})
        spells[key] = action
    path = find(bodies['QH3'], r'U7I\("([^"]+)",x,y,(\d+)\)')
    vision = find(bodies['QH3'], r'I41\(GetOwningPlayer\(GetTriggerUnit\(\)\),(\d+),x,y,(\d+)\)')
    spell.update({
        'scepter': scepter(combat, bodies, spec['id'], ident, upgraded), 'units': units, 'focus': focus,
        'fadeMs': integer(combat.tables['AbilityData']['Apiv']['Dur1'], 1000),
        'radius': int(find(bodies['QH3'], r'GroupEnumUnitsInRange\(Z51,x,y,(\d+)')[1]),
        'visionMs': integer(vision[1], 1000), 'visionRadius': int(vision[2]),
        'excludedMarker': rawcode(find(bodies['Q93'], r'GetUnitAbilityLevelSwapped\((\d+),')[1]),
        'effect': model(combat, path[1]), 'effectMs': integer(path[2], 1000),
        'damageProfile': script_profile(bodies['P6I'], 1),
        'scriptFunctions': ['Q63','Q73','J91','Q83','Q93','QA3','QB3','QC3','QD3','QE3','QG3','QH3','QZ3','QV3','JA1','U7I','U6I','IDO','OPO'],
        'pendingNativeChecks': ['Native AOwd placement and fade', 'QH3 spell cast and simultaneous QV3 death ordering', 'Original ward damage credit and omitted item fields'],
    })
    spells[focus].update({
        'radius': int(find(bodies['QG3'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)')[1]),
        'description': clean(combat.ability_strings[focus]['Ubertip'].split('","')[0]),
        'scriptFunctions': ['Q73','Q83','QH3','QG3','QF3','QA3'],
        'pendingNativeChecks': ['Original group enumeration and LocustSwarm native command admission'],
    })


def build_techies(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common','Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = 'main ZE1 WF1 Q23 Q33 Q43 Q53 JC1 Q63 Q73 J91 Q83 Q93 QA3 QB3 QC3 QD3 QE3 QF3 QG3 QH3 QZ3 QV3 JA1 QW3 QY3 QK3 QL3 QM3 QN3 QS3 QT3 QR3 JB1 UO3 U23 U53 JD1'.split()
    names += 'CA1 CI1 CV1 IC1 QLI P6I U7I U6I I41 IO1 OPO I3O I7O IDO RUI ED1 EF1 EH1 F9O'.split()
    bodies = {key: combat.function(key) for key in names}
    index = find(bodies['WF1'], r'elseif\(WG1==(\d+)\)then\ncall ExecuteFunc\("J91"\)\ncall ExecuteFunc\("JA1"\)\ncall ExecuteFunc\("JB1"\)\ncall ExecuteFunc\("JC1"\)\ncall ExecuteFunc\("JD1"\)')[1]
    ident = rawcode(find(bodies['ZE1'], r'set DC0\[' + index + r'\]=(\d+)')[1])
    skills = sorted([key for key in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if key != 'A0NR'], key=lambda key: int(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    focus = rawcode(find(bodies['Q73'], r'IA1\(GetTriggerUnit\(\),(\d+)\)')[1])
    taverns = {unit['type'] for unit in combat.scene['units'] if ident in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if ident != 'H00K' or len(taverns) != 1 or len(skills) != 4:
        raise ValueError('Original Goblin Techies hero registration changed')
    spec = {'key': 'techies', 'id': ident, 'abilities': skills, 'button': list(map(int, combat.func[ident]['Buttonpos'].split(','))),
            'tavern': next(iter(taverns)), 'auxiliaryAbilities': [{'command': 5, 'abilityId': focus, 'rankSlot': 3, 'cooldownSlot': 5, 'fixedRank': 1}]}
    build_hero(combat, spec)
    spells = {}
    for key, mode in zip([*skills, focus], ['point','point','unit-or-point','point','point'], strict=True):
        row = combat.ability(key)
        row.update({'target': mode, 'nativeRuntimeObserved': False, 'kind': 'active',
                    'targetTypes': [value for value in row['nativeFields']['targs1'].split(',') if value != '_']})
        spells[key] = row
    summons = {}
    land_data(combat, bodies, spells[skills[0]], summons)
    stasis_data(combat, spells[skills[1]], summons)
    squad_data(combat, bodies, spells[skills[2]])
    remote_data(combat, bodies, spells, spec, focus, summons)
    sounds = {'techiesSquadOrder': original_sound(combat, bodies['main'], 'ZE'), 'techiesRemoteKill': original_sound(combat, bodies['main'], 'WC')}
    for key, variable in [('techiesSquadOrder','ZE'),('techiesRemoteKill','WC')]:
        sounds[key]['source']['channel'] = int(find(bodies['main'], r'SetSoundChannel\(' + variable + r',(\d+)\)')[1])
    resources = combat.resources - before
    for unit in summons.values():
        resources.update([unit['model'], unit['icon']])
        if unit['shadow']:
            resources.add(unit['shadow']['texture'])
        if unit.get('detonateAbility'):
            resources.add(spells[unit['detonateAbility']]['icon'])
    resources.add(spells[focus]['icon'])
    for sound in sounds.values():
        resources.update(sound['paths'])
    pending = [item for spell in spells.values() for item in spell.get('pendingNativeChecks', [])]
    return {'heroSpec': spec, 'abilities': spells, 'summonedUnits': summons, 'explicitSounds': sounds,
            'resources': sorted(resources), 'nativeRuntimeObserved': False, 'pendingNativeChecks': pending}
