import re

from economy_data import integer, rawcode


def require(condition, name):
    if not condition:
        raise ValueError('DotA 6.83d experience mismatch: ' + name)


def extract(body, pattern):
    found = re.search(pattern, body, re.MULTILINE)
    require(found, body.splitlines()[0])
    return found.groups()


def registration(scripts):
    main, death = scripts['main'], scripts['OPO']
    require('return true' in scripts['ULI'] and 'exitwhen MLI==16' in scripts['UMI']
            and 'TriggerRegisterPlayerUnitEvent(t,Player(MLI),UNI,Condition(function ULI))' in scripts['UMI'], 'death registration')
    register = 'set t=CreateTrigger()\ncall UMI(t,EVENT_PLAYER_UNIT_DEATH)\n'
    require(register + 'call TriggerAddCondition(t,Condition(function O3O))\ncall TriggerAddAction(t,function OPO)\nset EG=t\n'
            + register + 'call TriggerAddCondition(t,Condition(function ARO))' in main, 'independent death triggers')
    require('if T1I==DO then\nreturn true' in scripts['O2O'], 'neutral killer')
    require('if IsPlayerAlly(AB1,I6O)==false and O2O(AB1)==false then\nset F70=GetTriggerUnit()\ncall ExecuteFunc("OEO")\nendif' in death, 'bonus killer')
    calls = [death.find(call) for call in ['call ExecuteFunc("OEO")', 'set ACO=UN1(AD1,UX1)',
                                          'call IDO(K1[GetPlayerId(GetOwningPlayer(UX1))],AD1)', 'call US1(AD1,UX1)']]
    require(min(calls) >= 0 and calls == sorted(calls), 'killer attribution order')
    neutral, = extract(main, r'^set DO=Player\((\d+)\)$')
    require(int(neutral) == 12, 'neutral owner')
    return int(neutral)


def level_branches(body, count):
    pairs = re.findall(r'^(?:if|elseif) SUI==(\d+) then\nreturn (\d+)$', body, re.MULTILINE)
    require([int(level) for level, _ in pairs] == list(range(1, count + 1)), body.splitlines()[0])
    return [int(value) for _, value in pairs]


def hero_experience_table(rui, misc, rules):
    maximum = int(misc['MaxHeroLevel'])
    thresholds = [int(value) for value in misc['NeedHeroXP'].split(',')]
    require(maximum == rules['maxHeroLevel'] == len(thresholds) + 1 == 25
            and thresholds == rules['heroExperienceThresholds'] and thresholds == sorted(set(thresholds)), 'hero thresholds')
    require(misc['GlobalExperience'] == '0' and misc['HeroExpRange'] == '0.0' and misc['MaxLevelHeroesDrainExp'] == '1', 'native XP')

    hero = [0] + level_branches(rui, 4)
    require('local integer SUI=GetHeroLevel(SFI)' in rui, 'hero level')
    offset, step = extract(rui, r'^else\nreturn(-\d+)\+(\d+)\*SUI\nendif$')
    hero.extend(int(offset) + int(step) * level for level in range(len(hero), maximum + 1))
    return hero


def unit_experience_table(sqi, misc):
    ordinary = level_branches(sqi, 6)
    limit, square, linear, base = extract(sqi, r'^elseif SUI<=(\d+) then\nreturn R2I\(([\d.]+)\*SUI\*SUI\+([\d.]+)\*SUI\+(\d+)\)$')
    require(int(limit) == int(misc['MaxUnitLevel']) == 25 and
            sqi.endswith(f'endif\nreturn R2I({square}*{limit}*{limit}+{linear}*{limit}+{base})\nendfunction'), 'unit cap')
    a, b, c = integer(square, 100), integer(linear, 100), int(base) * 100
    table = [(a * level * level + b * level + c) // 100 for level in range(int(limit) + 1)]
    table[1:len(ordinary) + 1] = ordinary
    return table


def unit_overrides(scripts):
    require('set FF0[FE0]=MSI\nset FG0[FE0]=AYO\nset FE0=FE0+1' in scripts['AXO'], 'override registration')
    require('local integer MSI=GetUnitTypeId(P7I)' in scripts['AKO']
            and 'if FF0[i]==MSI then\nreturn FG0[i]\nendif\nset i=i+1\nendloop\nreturn-1' in scripts['AKO'], 'override lookup')
    calls = re.findall(r'^call AXO\((\d+),(\d+)\)$', scripts['main'], re.MULTILINE)
    table = {rawcode(key): int(value) for key, value in calls}
    require(len(table) == len(calls) == scripts['main'].count('call AXO(') == 20, 'unit overrides')
    factor, = extract(scripts['ALO'], r'local integer AMO=AKO\(P7I\)\nif AMO==-1 then\nif IsUnitType\(P7I,UNIT_TYPE_HERO\)==true then\n'
                      r'set AMO=RUI\(P7I\)\nelse\nset AMO=SQI\(GetUnitLevel\(P7I\)\)\nendif\nendif\n'
                      r'if IsUnitType\(P7I,UNIT_TYPE_SUMMONED\)==true then\nset AMO=R2I\(AMO\*([\d.]+)\)\nendif\nreturn AMO')
    return table, integer(factor, 10000)


def timed_life(scripts, jass):
    calls = re.findall(r'^call UnitApplyTimedLife(?:BJ)?\(.+?,(11\d{8}),.+\)$', jass, re.MULTILINE)
    require(len(calls) == jass.count('call UnitApplyTimedLife') == 139, 'timed life calls')
    buffs = sorted({rawcode(code) for code in calls})
    require(buffs == ['BEfn', 'BTLD', 'BTLF'], 'timed life buffs')
    treant, = extract(scripts['H93'], r'local unit HA3=CreateUnit\(GetOwningPlayer\(P7I\),(\d+),x,y,0\)\ncall UnitApplyTimedLife\(HA3,1111844462,60\)')
    types = {rawcode(treant)}
    for name, source, target, buff, count in [('Y7O', 'YAO', 'Y8O', 'BTLF', 3), ('Y7O', 'YBO', 'Y9O', 'BTLF', 3), ('M6O', 'M9O', 'MAO', 'BTLD', 2)]:
        body = scripts[name]
        ids = re.findall(r'^set ' + source + r'=(\d+)$', body, re.MULTILINE)
        code, = extract(body, r'^call UnitApplyTimedLife\(' + target + r',(\d+),')
        require(f'set {target}=CreateUnit(GetOwningPlayer(P7I),{source},' in body and rawcode(code) == buff and len(ids) == count, name)
        types.update(map(rawcode, ids))
    beasts = re.findall(r'CreateUnit\(T4I,(\d+),x,y,270\)(?:\ncall UnitApplyTimedLife\(I03)?,1112820806,60\)', scripts['I43'])
    require(len(set(beasts)) == 8, 'hawk and boar')
    types.update(map(rawcode, beasts))
    for name, handle, count, times in [('YY4', 'I01', 1, 2), ('VW4', 'P7I', 4, 1), ('J45', 'J15', 3, 1), ('JB5', 'J15', 3, 1)]:
        body = scripts[name]
        ids = set(re.findall(r'^set ' + handle + r'=CreateUnit\(GetOwningPlayer\(.+?\),(\d+),', body, re.MULTILINE))
        require(len(ids) == count and body.count(f'call UnitApplyTimedLife({handle},1112820806,') == times, name)
        types.update(map(rawcode, ids))
    return {'timedLifeBuffs': buffs, 'timedLifeTypes': sorted(types)}


def unit_types(combat, data):
    balance = combat.tables['UnitBalance']
    types = set(data['factionRewards']['bountyByType'])
    types.update(u['type'] for u in combat.scene['units'])
    types.update(u['id'] for u in data['heroes'].values())
    types.update(set(data['summonedUnits']) - {'globalEntry'})
    types.update(data['neutralCamps']['units'])
    types.add(data['roshan']['unit']['id'])
    direct = re.findall(r'\bCreate(?:Unit(?:AtLoc)?|NUnitsAtLoc(?:FacingLocBJ)?)\([^,\n]*,\(?(\d{10})\)?,', combat.jass)
    types.update(map(rawcode, direct))
    proxies = {row['shopProxyId'] for row in data['itemRegistration']['rows']}
    proxies.update(row['unitId'] for row in data['rules']['buyback']['tiers'])
    literals = set(re.findall(r'\b1\d{9}\b', combat.jass))
    for key, row in balance.items():
        if key not in proxies and row.get('isbldg') != '1' and combat.tables['UnitData'][key].get('targType') != 'structure':
            if str(int.from_bytes(key.encode('ascii'), 'big')) in literals:
                types.add(key)

    def collect(value):
        if isinstance(value, list):
            for child in value:
                collect(child)
        elif isinstance(value, dict):
            for child in value.values():
                collect(child)
        elif isinstance(value, str) and len(value) % 5 == 4:
            types.update(key for key in value.split(',') if key in balance and key not in proxies)

    for group in ('heroes', 'abilities', 'heroKits', 'itemCatalog', 'consumables', 'summonedUnits', 'combatFeedback'):
        collect(data[group])
    return types


def unit_data(combat, data, scripts, config):
    overrides, factor = unit_overrides(scripts)
    timed = timed_life(scripts, combat.jass)
    types = unit_types(combat, data) | set(config['ancientExceptions']) | set(overrides) | set(timed['timedLifeTypes'])
    balance, abilities = combat.tables['UnitBalance'], combat.tables['UnitAbilities']
    values = {}
    flags = {name: [] for name in ['heroTypes', 'summonedTypes', 'ancientTypes', 'structureTypes', 'locustTypes', 'bonusBlockedTypes']}
    for key in sorted(types):
        require(key in balance and key in abilities, 'missing unit ' + key)
        row = balance[key]
        require(row['unitBalanceID'] == abilities[key]['unitAbilID'] == key, 'unit lookup ' + key)
        level = int(row.get('level', 0))
        require(0 <= level <= 30 or (key == 'n009' and level == -1), 'unit level ' + key)
        rank = max(0, min(level, len(config['unitByLevel']) - 1))
        values[key] = overrides.get(key, config['unitByLevel'][rank])
        classes = row['type'].lower().split(',')
        spells = abilities[key].get('abilList', '').split(',')
        for field, enabled in [('heroTypes', key[0].isupper()), ('summonedTypes', 'summoned' in classes),
                               ('ancientTypes', 'ancient' in classes), ('structureTypes', row.get('isbldg') == '1'),
                               ('locustTypes', config['locustAbility'] in spells), ('bonusBlockedTypes', config['bonusBlockedAbility'] in spells)]:
            if enabled:
                flags[field].append(key)
    return {'unitByType': values, 'overrides': overrides, 'summonedBasisPoints': factor, **flags, **timed}


def base_filters(scripts):
    death, group = scripts['ARO'], scripts['ASO']
    require('local integer AMO=ALO(ATO)' in death and 'set FZ0=x\nset FV0=y' in death, 'base amount and position')
    locust, = extract(death, r'^if IsUnitIllusion\(ATO\)or GetUnitAbilityLevel\(ATO,(\d+)\)>0 or AMO==0 then\nreturn false$')
    require('if APO==null or IsPlayerAlly(GetOwningPlayer(APO),GetOwningPlayer(ATO))==true or(GetOwningPlayer((APO))==DO)then\nreturn false' in death, 'base killer')
    slots = re.findall(r'^set p=([BC]O)\[(\d+)\]\ncall GroupEnumUnitsOfPlayer\(g,p,Condition\(function ASO\)\)\ncall GroupAddGroup\(g,g2\)$', death, re.MULTILINE)
    require(slots == [(side, str(i)) for side in ['BO', 'CO'] for i in range(1, 6)], 'base player slots')
    require('set NPI=CountUnitsInGroup(g2)\nif NPI>0 then\nset FH0=AMO/NPI\ncall ForGroup(g2,function ANO)' in death
            and 'call AddHeroXP(GetEnumUnit(),FH0,true)' in scripts['ANO'], 'base division')
    require('if(GetOwningPlayer((ATO))==DO)==false or IsUnitType(ATO,UNIT_TYPE_ANCIENT)==true then\nif IsUnitEnemy(P8I,GetOwningPlayer(ATO))==false then' in group,
            'neutral victim')
    require('if IsUnitType(P8I,UNIT_TYPE_HERO)==false or IC1(P8I)then\nreturn false\nendif\nif B81(MSI)then\nreturn false' in group
            and group.count('\nif') == 5 and 'GetUnitTypeId(u)<1 or IsUnitType(u,UNIT_TYPE_DEAD)==true' in scripts['IC1'], 'base receivers')
    require('SquareRoot(((x1-x2)*(x1-x2))+((y1-y2)*(y1-y2)))' in scripts['QNI']
            and 'SquareRoot((QXI-QJI)*(QXI-QJI)+(QYI-QKI)*(QYI-QKI))' in scripts['QLI'], 'center distances')
    radius = extract(group, r'^if QNI\(FZ0,FV0,GetUnitX\(P8I\),GetUnitY\(P8I\)\)>(\d+)\+(\d+) then\nreturn false$')
    far, exception = extract(scripts['IDO'], r'^if QLI\(IEO,IFO\)>(\d+) or\(IC1\(IEO\)and GetUnitTypeId\(IEO\)==(\d+)\)then\n'
                             r'if IsPlayerAlly\(GetOwningPlayer\(IEO\),GetOwningPlayer\(IFO\)\)==false then\ncall AddHeroXP\(IEO,RUI\(IFO\),true\)$')
    excluded = [rawcode(value) for value in re.findall(r'id==(\d+)', scripts['B81'])]
    require(len(excluded) == 4 and rawcode(locust) == 'Aloc', 'base exclusions')
    return {'radius': sum(map(int, radius)), 'radiusInclusive': True, 'distantRadius': int(far), 'distantRadiusExclusive': True,
            'distantDeadType': rawcode(exception), 'locustAbility': rawcode(locust), 'excludedTypes': excluded,
            'slots': [int(slot) for side, slot in slots if side == 'BO'], 'integerDivision': True}


def bonus_filters(scripts):
    group = scripts['D01'].replace('GetFilterUnit()', 'u')
    marker, = extract(group, r'^return IsUnitType\(u,UNIT_TYPE_HERO\)==true and IsUnitEnemy\(GetTriggerUnit\(\),GetOwningPlayer\(u\)\)==true '
                      r'and\(GetUnitAbilityLevel\(u,(\d+)\)==0 and IsUnitType\(u,UNIT_TYPE_STRUCTURE\)==false and IC1\(u\)==false\)'
                      r'and\(IsUnitType\(u,UNIT_TYPE_ANCIENT\)==false or CI1\(u\)\)$')
    excluded = re.findall(r'id==(\d+)', scripts['V51'])
    ancient = re.findall(r'C11==(\d+)', scripts['CI1'])
    require(len(excluded) == 2 and len(ancient) == 8, 'bonus exclusions')
    require(f'if IsUnitType(GetTriggerUnit(),UNIT_TYPE_HERO)==true and GetUnitTypeId(GetTriggerUnit())!={excluded[1]} then' in scripts['O3O']
            and f'if GetUnitTypeId(GetTriggerUnit())=={excluded[0]} and I1O(GetTriggerUnit())then' in scripts['O3O'], 'hero death guard')
    require('if IsUnitType(ORO,UNIT_TYPE_HERO)==true and IsUnitIllusion(ORO)==false '
            + f'and(GetUnitTypeId((ORO))=={excluded[0]})==false and V51(GetUnitTypeId(ORO))==false then' in scripts['OEO'], 'bonus victim')
    require('if V51(GetUnitTypeId(GetEnumUnit()))==false then\nset FC0=FC0+1\nset FD0=FD0+1' in scripts['O5O'], 'bonus counts')
    grant = scripts['O6O']
    require(f'if(GetUnitTypeId((GetEnumUnit()))=={excluded[0]})==false and V51(GetUnitTypeId(GetEnumUnit()))==false then\n'
            'call AddHeroXP(GetEnumUnit(),F90,true)' in grant, 'bonus recipients')
    for key, amount in [('FA0', 'F90'), ('FB0', 'F80'), ('EL0', 'F80'), ('EK0', 'F80')]:
        counter = key + '[GetPlayerId(GetOwningPlayer(GetEnumUnit()))]'
        require(f'set {counter}={counter}+{amount}' in grant, key)
    require('call AA1(GetOwningPlayer(GetEnumUnit()),F80,GetEnumUnit())' in grant
            and 'call SetPlayerState(AB1,PLAYER_STATE_RESOURCE_GOLD,GetPlayerState(AB1,PLAYER_STATE_RESOURCE_GOLD)+AC1)' in scripts['AA1'], 'bonus gold')
    return {'bonusBlockedAbility': rawcode(marker), 'bonusExcludedTypes': list(map(rawcode, excluded)), 'ancientExceptions': list(map(rawcode, ancient))}


def team_values(scripts):
    for name, accumulator, value in [('O7O', 'O8O', 'GetHeroXP(K1[GetPlayerId(p2)])'), ('OCO', 'ODO', 'OAO(p2)')]:
        chunks = ['local integer i=1\nlocal player p2\nloop\nexitwhen i==6']
        for side in ['BO', 'CO']:
            chunks.append(f'set p2={side}[i]\nif IsPlayerAlly(p,p2)then\nset {accumulator}={accumulator}+{value}\nendif')
        chunks.append('set i=i+1\nendloop\nreturn ' + accumulator)
        require('\n'.join(chunks) in scripts[name], name)
    require('return(IsUnitType(GetFilterUnit(),UNIT_TYPE_HERO)==true or CI1(GetFilterUnit()))and IsUnitIllusion(GetFilterUnit())==false' in scripts['O9O'], 'wealth holders')
    wealth = scripts['OAO']
    require('GroupEnumUnitsOfPlayer(g,p,Condition(function O9O))' in wealth and 'set i=0\nloop\nexitwhen i==6\nset BA1=UnitItemInSlot(u,i)' in wealth
            and 'if BA1!=null and GetItemPlayer(BA1)==p then\nset OBO=OBO+(FU0[EB1((BA1))])' in wealth
            and 'set OBO=OBO+GetPlayerState(p,PLAYER_STATE_RESOURCE_GOLD)\nreturn OBO' in wealth, 'wealth total')
    require('if FT0[i]==U9I or FR0[i]==U9I or FQ0[i]==U9I then\nreturn i' in scripts['EB1'], 'wealth price')


def bonus(scripts):
    team_values(scripts)
    body = scripts['OEO']
    radius = extract(body, r'^call GroupEnumUnitsInRange\(g,GetUnitX\(ORO\),GetUnitY\(ORO\),(\d+)\+(\d+),Condition\(function D01\)\)\ncall ForGroup\(g,function O5O\)$')
    shift, = extract(body, r'^set OVO=SUI\nset OWO=GetHeroXP\(ORO\)\nset OXO=O7O\(OHO\)\nset OYO=O7O\(OZO\)\+(\d+)\n'
                     r'set OJO=RMaxBJ\(\(OXO-OYO\)/\(OXO\+OYO\),0\)\nset OKO=OJO\*OWO$')
    gold_shift, cap = extract(body, r'^set OLO=OAO\(GetOwningPlayer\(ORO\)\)\nset OMO=OCO\(OHO\)\nset ONO=OCO\(OZO\)\+(\d+)\n'
                              r'set OSO=RMaxBJ\(RMinBJ\(OMO/ONO-1,(\d+)\),0\)\nset OTO=OSO\*OLO$')
    require(shift == gold_shift and 'set SUI=GetHeroLevel(ORO)' in body and 'set FC0=0\nset FD0=0' in body, 'bonus inputs')
    require('if R0 then\nendif\nset F90=R2I(OFO)\nset F80=R2I(OGO)\ncall ForGroup(g,function O6O)' in body, 'bonus truncation and EM')
    xp = re.findall(r'^(?:if|elseif) FC0==(\d+) then\nset OFO=(\d+)\*OVO\+OKO\*([\d.]+)$', body, re.MULTILINE)
    gold = re.findall(r'^(?:if|elseif) FD0==(\d+) then\nset OGO=(\d+)\+(\d+)\*SUI\+([\d.]+)\*OTO$', body, re.MULTILINE)
    require([n for n, *_ in xp] == [n for n, *_ in gold] == list('12345'), 'bonus brackets')
    return {'radius': sum(map(int, radius)), 'opponentOffset': int(shift), 'goldCapBasisPoints': int(cap) * 10000, 'reliable': True,
            'xpPerLevel': [0] + [int(row[1]) for row in xp], 'xpBasisPoints': [0] + [integer(row[2], 10000) for row in xp],
            'goldBase': [0] + [int(row[1]) for row in gold], 'goldPerLevel': [0] + [int(row[2]) for row in gold],
            'goldBasisPoints': [0] + [integer(row[3], 10000) for row in gold]}


def build_experience(combat, data):
    names = 'main UMI ULI O2O O3O OPO RUI SQI AXO AKO ALO ASO ANO ARO B81 IC1 QNI QLI IDO D01 V51 CI1 O5O O6O OEO O7O O9O OAO EB1 OCO AA1 H93 Y7O M6O I43 YY4 VW4 J45 JB5'.split()
    scripts = {name: combat.function(name) for name in names}
    config = {'schema': 1, 'neutralPlayer': registration(scripts),
              'heroByLevel': hero_experience_table(scripts['RUI'], combat.misc, data['rules']),
              'unitByLevel': unit_experience_table(scripts['SQI'], combat.misc),
              **base_filters(scripts), **bonus_filters(scripts), 'bonus': bonus(scripts), 'easySame': True,
              'sourceFunctions': names, 'nativeRuntimeObserved': False}
    config.update(unit_data(combat, data, scripts, config))
    return config
