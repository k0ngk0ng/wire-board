import re

from economy_data import clean, integer, rawcode
from extract import string_sections
from global_entry_data import attach_global_entry_profiles, build_global_entry
from natures_prophet_data import original_effect


def source(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Original Lone Druid script differs at ' + pattern)
    return match


def packet(body, mode):
    found = source(body, r'if P9I==' + str(mode) + r' then\ncall UnitDamageTarget\(P7I,P8I,PAI,(true|false),(true|false),(\w+),(\w+),')
    return {'attack': found[1] == 'true', 'ranged': found[2] == 'true', 'attackType': found[3], 'damageType': found[4]}


def attached(combat, code):
    fields = combat.ability_func[code]
    return [original_effect(combat, path, fields.get('Targetattach' + (str(index) if index else ''), 'origin')) for index, path in enumerate(fields['Targetart'].split(','))]


def inventory(combat, bodies, bears):
    ability = next(code for code in bears[0]['nativeAbilityIds'] if combat.tables['AbilityData'][code]['code'] == 'AInv')
    slots = integer(combat.tables['AbilityData'][ability]['DataA1'])
    transfer = [integer(slot) for slot in re.findall(r'UnitRemoveItemFromSlot\(TD3,(\d+)\)', bodies['TC3'])]
    if transfer != list(range(slots)) or not all(ability in bear['nativeAbilityIds'] for bear in bears):
        raise ValueError('Spirit Bear inventory transfer count changed')
    excluded = source(bodies['EUO'], r'if\(E81==(\w+)\)and\(RXI\(u\)or B61\(u\)\)then')[1]
    transform = source(bodies['EUO'], r'if B61\(u\)and E81==(\w+) then[\s\S]*?UnitAddItemById\(u,FR0\[(\w+)\]\)')
    dropped = re.findall(r'EB1\(AO1\)==(\w+)', bodies['F41'])
    ids = {}
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        names = re.findall(r'(?m)^set (\w+)=GO0$', block)
        code = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if names and code:
            ids.update({name: rawcode(code[1]) for name in names})
    keys = re.findall(r'LoadUnitHandle\(LY,\(S5I\),\((\d+)\)\)', bodies['TC3'])
    return {
        'ability': ability,
        'slots': slots,
        'excludedItems': [ids[excluded]],
        'dropItems': [ids[name] for name in dropped],
        'transform': {'from': ids[transform[1]], 'to': ids[transform[2]]},
        'holder': rawcode(source(bodies['RI3'], r'CreateUnit\(GetOwningPlayer\(GetTriggerUnit\(\)\),(\d+),x,y,0\)')[1]),
        'bearKey': integer(keys[1]),
        'holderKey': integer(keys[0]),
        'deathHalfSize': integer(source(bodies['RO3'], r'RectFromCenterSizeBJ\(BFO,([\d.]+),')[1]) // 2,
        'scriptFunctions': 'B61 EUO TC3 RI3 R03 R13 F41 RO3'.split()
    }


def entangle(combat, bodies):
    roll = source(bodies['TR3'], r'GetRandomInt\((\d+),(\d+)\)<(\d+)')
    attack = source(bodies['TR3'], r'SCI\(P7I,(\d+),([\d.]+)\)')
    lock = source(bodies['TN3'], r'SCI\(P7I,(\d+),([\d.]+)\)')
    code = rawcode(source(bodies['TN3'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    row = combat.tables['AbilityData'][code]
    marker = rawcode(source(bodies['T63'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)>0')[1])
    if row['code'] != 'Aens' or set(row['BuffID1'].split(',')) != {marker} or 'GetEventDamageSource()==P7I' not in bodies['TS3'] or 'local unit ZOO=GetTriggerUnit()' not in bodies['T93']:
        raise ValueError('Spirit Bear entangle trigger or marker changed')
    return {
        'unitTypes': [rawcode(code) for code in re.findall(r'GetUnitTypeId\(P7I\)!=(\d+)', bodies['TR3'])],
        'rollMinimum': integer(roll[1]),
        'rollMaximum': integer(roll[2]),
        'threshold': integer(roll[3]),
        'attackLockKey': integer(attack[1]),
        'attackLockMs': integer(attack[2], 1000),
        'procLockKey': integer(lock[1]),
        'procLockMs': integer(lock[2], 1000),
        'watchMs': integer(source(bodies['TT3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000),
        'ability': code,
        'buff': marker,
        'heroMs': integer(row['HeroDur1'], 1000),
        'unitMs': integer(row['Dur1'], 1000),
        'art': attached(combat, marker)[0],
        'radius': integer(source(bodies['T83'], r'GetUnitY\(ZOO\),(\d+),Condition\(function T63\)')[1]),
        'pulseMs': integer(source(bodies['T93'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
        'damage': integer(source(bodies['T73'], r'P6I\(E3I,GetEnumUnit\(\),2,(\d+)\)')[1]),
        'damageProfile': packet(bodies['P6I'], 2),
        'excludedMarker': rawcode(source(bodies['T63'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0')[1]),
        'allowedAncients': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
        'scriptFunctions': 'TR3 TT3 TS3 TN3 T93 T83 T63 T73 SCI SBI P6I CI1'.split()
    }


def build_summon(combat, bodies, summon, ability):
    types = [rawcode(code) for code in re.findall(r'CreateNUnitsAtLoc\(1,(\d+),', bodies['TW3'])]
    if types[1:] != [rawcode(code) for code in re.findall(r'CreateNUnitsAtLoc\(1,(\d+),', bodies['TE3'])]:
        raise ValueError('Replacement and summon Spirit Bear aliases disagree')
    bears = [combat.unit(code) for code in types]
    ratio = source(bodies['RO3'], r'GetHeroXP\(Z2O\)/\((\d+)-\((\d+)\*GetUnitAbilityLevel')
    for rank in summon['levels']:
        rank['xpDivisor'] = integer(ratio[1]) - rank['rank'] * integer(ratio[2])
    distance = source(bodies['TQ3'], r'>=\((\d+)\*(\d+)\)')
    demolish = next(code for code in bears[-1]['nativeAbilityIds'] if combat.tables['AbilityData'][code]['code'] == 'ANde')
    row = combat.tables['AbilityData'][demolish]
    if row['targs1'] != 'enemy,structure' or integer(row['DataA1']) != 100:
        raise ValueError('Unexpected Spirit Bear Demolish target profile')
    art = source(bodies['TW3'], r'AddSpecialEffectTargetUnitBJ\("(\w+)",bj_lastCreatedUnit,"([^"]+)"\)')
    proxy = rawcode(source(bodies['TN3'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    bounds = source(bodies['TK3'], r'GetRandomReal\((\d+),(\d+)\)\*Cos\(GetRandomReal\((\d+),(\d+)\)\)')
    summon.update({
        'bears': bears,
        'proxy': combat.unit(proxy),
        'returnAbility': ability,
        'returnOffset': [integer(value) for value in bounds.groups()],
        'returnKey': integer(source(bodies['T33'], r'GetHandleId\(\(ZOO\)\)\),\(\((\d+)\)\)')[1]),
        'damageThresholdHundredths': integer(source(bodies['T33'], r'GetEventDamage\(\)>(\d+)')[1], 100),
        'damageLockMs': integer(source(bodies['T33'], r'T43\+(\d+)<')[1], 1000),
        'damagePollMs': integer(source(bodies['T53'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
        'attackDistance': integer(distance[1]),
        'leashSquared': integer(distance[1]) * integer(distance[2]),
        'deathLossBasisPoints': integer(source(bodies['RO3'], r'P6I\(GetKillingUnit\(\),Z2O,3,([\d.]+)\*GetUnitState')[1], 10000),
        'deathDamageProfile': packet(bodies['P6I'], 3),
        'demolish': {'ability': demolish, 'multiplierBasisPoints': integer(row['DataB1'], 10000)},
        'entangle': entangle(combat, bodies),
        'inventory': inventory(combat, bodies, bears),
        'art': original_effect(combat, art[2], art[1]),
        'invalidResummon': clean(combat.strings[rawcode(source(bodies['TY3'], r'GetObjectName\((\d+)\)')[1])]['Name']),
        'scriptFunctions': 'J21 TP3 TQ3 J31 TZ3 TW3 TV3 TY3 J41 TJ3 TK3 J51 TA3 TE3 TB3 TC3 T33 T53 T2I J71 TU3 RO3 J81 TL3 TM3'.split()
    })


def build_synergy(combat, bodies, abilities, synergy):
    upgrades = [rawcode(value) for value in re.findall(r'SetPlayerTechResearched\(GetOwningPlayer\(GetTriggerUnit\(\)\),(\d+)', bodies['TH3'])]
    bear, form = (combat.tables['UpgradeData'][code] for code in upgrades)
    if (bear['effect1'], bear['effect2'], form['effect1']) != ('ratx', 'rmvx', 'rhpx'):
        raise ValueError('Original Synergy technologies changed')
    synergy.update({'bearUpgrade': upgrades[0], 'formUpgrade': upgrades[1], 'scriptFunctions': ['J61', 'TG3', 'TH3']})
    rabids = [rawcode(value) for value in re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['T23'])]
    for rank in synergy['levels']:
        level = rank['rank']
        if synergy['nativeFields']['DataC' + str(level)] != ','.join(rabids[level - 1:level + 1]):
            raise ValueError('Original Rabid upgrade chain differs')
        rank.update({'extraDamage': integer(bear['base1']) + (level - 1) * integer(bear['mod1']), 'extraSpeed': integer(bear['base2']) + (level - 1) * integer(bear['mod2']), 'extraLife': integer(form['base1']) + (level - 1) * integer(form['mod1'])})
    proxies = [rawcode(value) for value in re.findall(r'IA1\(I01,(\d+)\)', bodies['TO3'])]
    for code, proxy in zip(rabids, proxies, strict=True):
        ability = abilities[code]
        data = combat.tables['AbilityData'][proxy]
        for rank in ability['levels']:
            index = str(rank['rank'])
            rank.update({'durationMs': integer(data['Dur' + index], 1000), 'attackBasisPoints': integer(data['DataA' + index], 10000), 'moveBasisPoints': integer(data['DataB' + index], 10000), 'scaleBonusBasisPoints': integer(data['DataC' + index], 10000)})
        ability.update({'proxyAbility': proxy, 'buff': data['BuffID1']})
    base = abilities[rabids[0]]
    base.update({'aliases': rabids, 'arts': attached(combat, base['buff']), 'scriptFunctions': 'JO1 T13 T23 TO3'.split()})


def build_lone_druid(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for code, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(code, row)
    names = 'WF1 JO1 T13 T23 TO3 J21 TP3 TQ3 J31 TZ3 TW3 TV3 TY3 J41 TJ3 TK3 J51 TA3 TE3 TB3 TC3 T33 T53 T2I J61 TG3 TH3 J71 TU3 RO3 J81 TL3 TM3 TR3 TT3 TS3 TN3 T93 T83 T63 T73 SCI SBI P6I CI1 B61 EUO RI3 R03 R13 F41 main'.split()
    bodies = {name: combat.function(name) for name in names}
    points = combat.tables['UnitData']['N01O']['points']
    triggers = re.findall(r'call ExecuteFunc\("(\w+)"\)', bodies['WF1'].split('elseif(WG1==' + points + ')then\n')[1].split('elseif')[0])
    if triggers != ['JO1', 'J21', 'J31', 'J41', 'J51', 'J61', 'J71', 'J81']:
        raise ValueError('Original Syllabear initialization changed')
    raw = combat.tables['UnitAbilities']['N01O']['heroAbilList'].split(',')
    skills = sorted((code for code in raw if code != 'A0NR'), key=lambda code: integer(combat.ability_func[code]['Buttonpos'].split(',')[0]))
    if skills != ['A0A5', 'A1EF', 'A0A8', 'A0AG']:
        raise ValueError('Original Lone Druid command positions changed')
    unit = combat.unit('N01O')
    combat.resource(unit['model'][:-4] + '_portrait.mdx')
    sequences = original_effect(combat, unit['model'])['nativeSequences']
    rabids = [rawcode(value) for value in re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['T23'])]
    recall = rawcode(source(bodies['TJ3'], r'GetSpellAbilityId\(\)==(\d+)')[1])
    forms = [combat.unit(combat.tables['AbilityData'][skills[3]]['UnitID' + str(index)]) for index in range(1, 4)]
    cries = [next(code for code in form['nativeAbilityIds'] if combat.tables['AbilityData'][code]['code'] == 'ANbr') for form in forms]
    abilities = {code: combat.ability(code) for code in [*skills, *rabids[1:], recall, *cries]}
    for code, ability in abilities.items():
        ability['target'] = 'passive' if code == skills[2] else 'none'
        ability['kind'] = 'passive' if code == skills[2] else 'active'
        ability['animation'] = combat.ability_func[code].get('Animnames', 'spell').replace(',', ' ')
    build_summon(combat, bodies, abilities[skills[0]], recall)
    build_synergy(combat, bodies, abilities, abilities[skills[2]])
    form = abilities[skills[3]]
    if form['nativeFields']['code'] != 'Abrf' or 'stand alternate' not in sequences or 'attack alternate - 2' not in sequences:
        raise ValueError('Missing Lone Druid native alternate sequences')
    for rank, alternate in zip(form['levels'], forms, strict=True):
        profile = combat.func[alternate['id']]
        if alternate['animationProperties'] != ['alternateex'] or profile['Boneprops'] != 'alternate' or profile['Attachmentlinkprops'] != 'alternate':
            raise ValueError('True Form animation profile differs')
        alternate['animationProperties'].append(profile['Boneprops'])
        alternate['baseAttackTimeMs'] = alternate['attackTimeMs']
        alternate['baseAttackPointMs'] = alternate['attackPointMs']
        alternate['castPointMs'] = integer(combat.tables['UnitWeapons'][alternate['id']]['castpt'], 1000)
        rank.update({'bonusLife': alternate['hp'] - unit['hp'], 'bonusArmor': alternate['armor'] - unit['armor']})
    form.update({'forms': forms, 'battleCry': cries, 'morphMs': sequences['morph']['durationMs'], 'reverseMs': sequences['morph alternate']['durationMs'], 'unicon': combat.resource(combat.ability_func[skills[3]]['Unart']), 'unname': clean(combat.ability_strings[skills[3]]['Untip'].split(',')[0])})
    for code in cries:
        cry = abilities[code]
        row = cry['nativeFields']
        cry['levels'][0].update({'damage': integer(row['DataA1']), 'armor': integer(row['DataB1'])})
        cry.update({'buff': row['BuffID1'], 'art': attached(combat, row['BuffID1'])[0], 'casterArt': original_effect(combat, combat.ability_func[code]['Casterart'])})
    taverns = {entry['type'] for entry in combat.scene['units'] if 'N01O' in combat.func.get(entry['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Unexpected Lone Druid tavern')
    spec = {'key': 'loneDruid', 'id': 'N01O', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['N01O']['Buttonpos'].split(',')], 'auxiliaryAbilities': [{'command': 5, 'abilityId': cries[0], 'rankSlot': 3, 'fixedRank': 1, 'cooldownSlot': 5}]}
    kit = {'heroSpec': spec, 'abilities': abilities, 'hasScepterUpgrade': False, 'explicitSounds': {}, 'nativeRuntimeObserved': False, 'pendingNativeChecks': [
        'Spirit Bear original replacement life rounding, null killer XP penalty and game-clock origin for T33',
        'RI3 item enumeration order and normal mode storage, special X0 mode excluded from this match profile',
        'Native Aens arrival, resistance and root attack prevention, T83 and expiration tick ordering',
        'Ablo double issue on a single proxy, appearance scale and Rabid overlap under Synergy upgrades',
        'Abrf transformation timing, cast interruption, attached animation choices and Battle Cry cooldown after reverse transformation'
    ]}
    attach_global_entry_profiles(kit, build_global_entry(combat))
    kit['resources'] = sorted(combat.resources - before)
    return kit
