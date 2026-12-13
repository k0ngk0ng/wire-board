import re

from economy_data import integer, rawcode


def require(condition, field):
    if not condition:
        raise ValueError('DotA 6.83d Headshot source mismatch: ' + field)


def read_fields(body, template, field):
    pattern = re.escape(template).replace('%d', r'(\d+)').replace('%f', r'(\d+(?:\.\d+)?)').replace('%s', r'(\w+)')
    rows = list(re.finditer('^' + pattern + '$', body, re.MULTILINE))
    require(len(rows) == 1, field)
    return rows[0].groups()


def attack_trigger(scripts, ability):
    read_fields(scripts['YP1'], 'call UMI(t,EVENT_PLAYER_HERO_SKILL)\ncall TriggerAddCondition(t,Condition(function S63))', 'learn registration')
    learned, level_id = read_fields(scripts['S63'],
                                    'if GetLearnedSkill()==%d and GetUnitAbilityLevel(GetTriggerUnit(),%d)==1 and IsUnitIllusion(GetTriggerUnit())==false then\n'
                                    'set t=CreateTrigger()\nset S5I=GetHandleId(t)\ncall UMI(t,EVENT_PLAYER_UNIT_ATTACKED)\n'
                                    'call TriggerAddCondition(t,Condition(function S53))\ncall SaveUnitHandle(LY,(S5I),(2),(GetTriggerUnit()))', 'first learn')
    require(learned == level_id and rawcode(learned) == ability['id'] == 'A03S', 'ability')
    read_fields(scripts['S53'], 'local unit P7I=(LoadUnitHandle(LY,(GetHandleId(GetTriggeringTrigger())),(2)))\nlocal unit P8I=GetTriggerUnit()', 'attack pair')
    key, value, excluded, chance, timer_key, duration, watch = read_fields(scripts['S53'],
        'if GetAttacker()==P7I and((LoadInteger(LY,(GetHandleId((P7I))),((%d))))==%d)==false and IsUnitType(P8I,UNIT_TYPE_STRUCTURE)==false and GetUnitAbilityLevel(P8I,%d)==0 then\n'
        'if GetRandomReal(0,100)<%d then\ncall SCI(P7I,%d,%f)\nset t=CreateTrigger()\nset S5I=GetHandleId(t)\n'
        'call TriggerRegisterUnitEvent(t,P8I,EVENT_UNIT_DAMAGED)\ncall TriggerRegisterTimerEvent(t,%f,false)\n'
        'call TriggerAddCondition(t,Condition(function S43))\ncall SaveUnitHandle(LY,(S5I),(2),(P7I))\n'
        'call SaveUnitHandle(LY,(S5I),(17),(P8I))\nendif\nendif', 'attack condition and watch')
    active, = read_fields(scripts['SCI'],
                          'call TriggerAddCondition(t,Condition(function SBI))\ncall TriggerRegisterTimerEvent(t,M5I,false)\n'
                          'call SaveInteger(LY,(GetHandleId((SDI))),((S7I)),(%d))\n'
                          'call SaveUnitHandle(LY,(GetHandleId(t)),(14),(SDI))\ncall SaveInteger(LY,(GetHandleId(t)),(33),(S7I))', 'gate set')
    expired, = read_fields(scripts['SBI'],
                           'call SaveInteger(LY,(GetHandleId(((LoadUnitHandle(LY,(S5I),(14)))))),(((LoadInteger(LY,(S5I),(33))))),(%d))\n'
                           'call FlushChildHashtable(LY,(S5I))\ncall S0I(t)', 'gate reset')
    require(key == timer_key and value == active and (int(key), int(active), int(expired)) == (4347, 1, 2), 'gate key and values')
    require((rawcode(excluded), int(chance), integer(duration, 1000), integer(watch, 1000)) == ('A04R', 40, 100, 1500), 'filter, chance and timing')
    read_fields(scripts['S43'],
                'local unit P7I=(LoadUnitHandle(LY,(S5I),(2)))\nlocal unit P8I=(LoadUnitHandle(LY,(S5I),(17)))\n'
                'if GetTriggerEventId()!=EVENT_UNIT_DAMAGED then\ncall FlushChildHashtable(LY,(S5I))\ncall S0I(t)\nelse\n'
                'if GetEventDamageSource()==P7I and GetEventDamage()>0 then\ncall FlushChildHashtable(LY,(S5I))\n'
                'call S0I(t)\ncall S33(P7I,P8I)\nendif\nendif', 'positive damage before cleanup and bonus')
    return {'gateKey': int(key), 'gateActive': int(active), 'gateExpired': int(expired), 'gateMs': integer(duration, 1000),
            'watchMs': integer(watch, 1000), 'excludedMarker': rawcode(excluded)}, int(chance) * 100


def damage_and_slow(scripts, profile):
    old_key, ident, key, duration, kind, factor, reduction, timer, extra, book, marker, hidden = read_fields(scripts['S33'],
        'local real Z7O=(LoadReal(LY,(GetHandleId(P7I)),(%d)))\nlocal integer SUI=GetUnitAbilityLevel(P7I,%d)\n'
        'call SaveReal(LY,(GetHandleId(P7I)),(%d),(((TimerGetElapsed(M))+%f)*1.0))\n'
        'call P6I(P7I,P8I,%d,%d*SUI-%d)\nif BJ1(P8I)==false then\nset t=CreateTrigger()\nset S5I=GetHandleId(t)\n'
        'call TriggerRegisterTimerEvent(t,%f+%f,false)\ncall TriggerRegisterDeathEvent(t,P8I)\n'
        'call TriggerAddCondition(t,Condition(function S23))\ncall SaveUnitHandle(LY,(S5I),(2),(P8I))\n'
        'call IA1(P8I,%d)\ncall IA1(P8I,%d)\ncall SetPlayerAbilityAvailable(GetOwningPlayer(P8I),%d,false)\nendif', 'damage and target bookkeeping')
    require((rawcode(ident), int(kind), int(factor), int(reduction)) == ('A03S', 2, 25, 10), 'bonus formula')
    attack, ranged, attack_type, damage_type = read_fields(scripts['P6I'],
        f'elseif P9I=={kind} then\ncall UnitDamageTarget(P7I,P8I,PAI,%s,%s,%s,%s,WEAPON_TYPE_WHOKNOWS)', 'damage profile')
    require((attack, ranged, attack_type, damage_type) == ('true', 'true', 'ATTACK_TYPE_HERO', 'DAMAGE_TYPE_NORMAL'), 'hero physical')
    target_key, removed, buff, other, zero_key = read_fields(scripts['S23'],
        'local unit P7I=(LoadUnitHandle(LY,(S5I),(2)))\nlocal real Z7O=(LoadReal(LY,(GetHandleId(P7I)),(%d)))\n'
        'if GetTriggerEventId()==EVENT_WIDGET_DEATH or Z7O<(TimerGetElapsed(M))then\n'
        'call UnitRemoveAbility(P7I,%d)\ncall UnitRemoveAbility(P7I,%d)\ncall UnitRemoveAbility(P7I,%d)\n'
        'call SaveReal(LY,(GetHandleId(P7I)),(%d),((0)*1.0))\nendif\ncall FlushChildHashtable(LY,(S5I))\ncall S0I(t)', 'slow removal')
    require(old_key == key == target_key == zero_key == '827', 'timer handles')
    require(book == hidden == removed and marker == other and (rawcode(book), rawcode(marker), rawcode(buff)) == ('A2YK', 'A2YM', 'B0HD'), 'slow aliases')
    require(duration == timer and (integer(duration, 1000), integer(extra, 1000)) == (500, 10), 'removal clock')
    codes = re.findall(r'\bid==(\d+)', scripts['BJ1'])
    read_fields(scripts['BJ1'], 'local integer id=GetUnitTypeId(u)\nreturn ' + ' or '.join('id==' + code for code in codes), 'unit filter')
    exceptions = [rawcode(code) for code in codes]
    require(exceptions == 'n027 u014 u015 u016 u01D u01E u01F u017 u019 u018 u01A u01B u01C'.split(), 'slow exclusions')
    profile.update(timeKey=int(key), removeMs=integer(timer, 1000) + integer(extra, 1000), excludedSlows=exceptions,
                   book=rawcode(book), marker=rawcode(marker), buff=rawcode(buff),
                   damageProfile={'attack': True, 'ranged': True, 'attackType': attack_type, 'damageType': damage_type, 'origin': 'script'})
    return int(factor), int(reduction), integer(duration, 1000)


def attach_headshot(combat, ability):
    scripts = {name: combat.function(name) for name in 'YP1 S63 S53 SCI SBI S43 S33 P6I BJ1 S23'.split()}
    profile, chance = attack_trigger(scripts, ability)
    factor, reduction, duration = damage_and_slow(scripts, profile)
    table = combat.tables['AbilityData']
    book, marker, passive = table[profile['book']], table[profile['marker']], table[ability['id']]
    require(book['code'] == 'Aspb' and book['DataA1'] == 'A2YL' and marker['code'] == 'AIde', 'book and marker')
    profile['aura'] = book['DataA1']
    aura = table[profile['aura']]
    require(aura['code'] == 'Aasl' and aura['targs1'] == 'self' and aura['BuffID1'] == profile['buff'], 'aura targets')
    require(all(int(entry['levels']) == 1 for entry in (aura, book, marker)), 'auxiliary levels')
    move, attack = (-integer(aura[field], 10000) for field in ['DataA1', 'DataB1'])
    require(move == attack == 10000, 'slow magnitude')
    require(passive['code'] == 'AHbh' and int(passive['levels']) == len(ability['levels']) == 4, 'passive ranks')
    for level in ability['levels']:
        require(integer(passive['DataA' + str(level['rank'])], 100) == chance, 'passive chance')
        level.update(damage=level['rank'] * factor - reduction, chanceBasisPoints=chance, moveSlowBasisPoints=move,
                     attackSlowBasisPoints=attack, durationMs=duration, damageType='physical')
    ability.update(scriptFunctions=list(scripts), headshot=profile)
