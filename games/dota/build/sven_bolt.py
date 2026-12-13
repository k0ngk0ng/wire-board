import re

from archive import normalize
from economy_data import integer, rawcode
from extract import model_path
from level_up import animation


def require(valid, field):
    if not valid:
        raise ValueError('DotA 6.83d Storm Bolt mismatch: ' + field)


def one(pattern, body, field):
    rows = re.findall(pattern, body, re.MULTILINE)
    require(len(rows) == 1, field)
    return rows[0]


def effect(path):
    return normalize(model_path(path.replace('\\\\', '\\')))


def cast(combat):
    require('elseif WG1==6 then\ncall ExecuteFunc("SQ1")' in combat.function('WF1'), 'hero initialization')
    require('call UMI(t,EVENT_PLAYER_UNIT_SPELL_EFFECT)\ncall UMI(t,EVENT_PLAYER_UNIT_SPELL_CAST)\ncall TriggerAddCondition(t,Condition(function TI3))' in combat.function('SQ1'), 'cast registration')
    spell, path, attachment = one(r'if GetSpellAbilityId\(\)==(\d+) then\nif GetTriggerEventId\(\)==EVENT_PLAYER_UNIT_SPELL_CAST then\ncall DestroyEffect\(AddSpecialEffectTarget\("([^"]+)",GetTriggerUnit\(\),"([^"]+)"\)\)\nelse\ncall T03\(\)', combat.function('TI3'), 'spell dispatch')
    model = effect(path)
    require((rawcode(spell), model, attachment) == ('A190', r'abilities\weapons\bolt\boltimpact.mdx', 'weapon'), 'cast art')
    _, sequence = animation(combat.read(model), 'Stand', False)
    require(sequence['durationMs'] == 800, 'cast sequence')
    return spell, {'model': model, 'attachment': attachment, 'sequence': sequence['sequence'], 'durationMs': sequence['durationMs']}


def flight(combat, spell):
    start = combat.function('T03')
    require(f'local integer SUI=GetUnitAbilityLevel(P7I,{spell})\nlocal unit P8I=GetSpellTargetUnit()' in start, 'target and rank')
    dummy = rawcode(one(r'local unit IG1=CreateUnit\(GetOwningPlayer\(P7I\),(\d+),GetUnitX\(P7I\),GetUnitY\(P7I\),UEI\(GetUnitX\(P7I\),GetUnitY\(P7I\),GetUnitX\(P8I\),GetUnitY\(P8I\)\)\)', start, 'missile owner'))
    require(dummy == 'h07Q', 'missile unit')
    ui, unit = combat.tables['UnitUI'][dummy], combat.tables['UnitData'][dummy]
    projectile = effect(ui['file'])
    flight_row = {'dummy': dummy, 'height': integer(unit['moveHeight']), 'scale': integer(ui['modelScale'])}
    require(unit['movetp'] == 'fly' and (flight_row['height'], flight_row['scale']) == (65, 2), 'missile appearance')
    require('local boolean ZXO=NNI(GetSpellTargetUnit())==false\ncall SaveBoolean(LY,(S5I),(249),(ZXO))' in start, 'launch block')
    require('call SavePlayerHandle(LY,(S5I),(54),(GetOwningPlayer(P7I)))\ncall SaveInteger(LY,(S5I),(30),(NKI(P8I)))\ncall SaveUnitHandle(LY,(S5I),(45),(IG1))\ncall SaveInteger(LY,(S5I),(5),(SUI))' in start, 'saved state')
    block = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)>0', combat.function('NNI'))]
    require(block == ['B0BI', 'BNss', 'B0EV'], 'block indicators')
    timer = one(r'call TriggerRegisterTimerEvent\(t,([\d.]+),true\)\ncall TriggerAddCondition\(t,Condition\(function SU3\)\)', start, 'flight timer')
    step = combat.function('SU3')
    require('local unit P8I=NYI(PCI)' in step and 'local real QJI=GetUnitX(P8I)\nlocal real QKI=GetUnitY(P8I)' in step, 'homing target')
    speed, duration = one(r'local real IH1=(\d+)\*([\d.]+)\nlocal real IZ1=UEI\(x,y,QJI,QKI\)', step, 'step length')
    require(timer == duration and (int(speed), integer(timer, 1000)) == (1000, 35), 'step timing')
    require('local real IV1=x+IH1*Cos(IZ1*bj_DEGTORAD)\nlocal real IW1=y+IH1*Sin(IZ1*bj_DEGTORAD)' in step, 'flight direction')
    require('call SetUnitX(IG1,IV1)\ncall SetUnitY(IG1,IW1)\ncall SetUnitFacing(IG1,IZ1)\nif((LoadInteger' in step, 'movement before dodge')
    require('if UTI(QJI,QKI,IV1,IW1)<=IH1 then\nif ZXO then\ncall SQ3(p,P8I,SUI)\nendif\ncall KillUnit(IG1)\ncall NXI(PCI)\ncall FlushChildHashtable(LY,(S5I))\ncall S0I(t)' in step, 'arrival and disposal')
    require('return SquareRoot(((x1-x2)*(x1-x2))+((y1-y2)*(y1-y2)))' in combat.function('UTI') and 'return bj_RADTODEG*Atan2(y2-y1,x2-x1)' in combat.function('UEI'), 'geometry')
    return {'flight': flight_row, 'projectileSpeed': int(speed), 'projectile': projectile}, {'periodMs': integer(timer, 1000), 'impactSteps': 2, 'blockBuffs': block}


def dodge(combat):
    require('call UMI(t,EVENT_PLAYER_UNIT_SPELL_EFFECT)\ncall TriggerAddCondition(t,Condition(function B11))' in combat.function('main'), 'dodge registration')
    listener = combat.function('B11')
    spells = [rawcode(value) for value in re.findall(r'GetSpellAbilityId\(\)==(\d+)', listener)]
    require(spells == 'A063 A03O A0B8 A1WE Aibk A2FV A0ME'.split(), 'dodge spells')
    key, duration = one(r' then\ncall SCI\(GetTriggerUnit\(\),(\d+),([\d.]+)\)\nendif', listener, 'dodge window')
    require(int(key) == 4422 and integer(duration, 1000) == 200, 'dodge duration')
    require('call TriggerAddCondition(t,Condition(function SBI))\ncall TriggerRegisterTimerEvent(t,M5I,false)\ncall SaveInteger(LY,(GetHandleId((SDI))),((S7I)),(1))\ncall SaveUnitHandle(LY,(GetHandleId(t)),(14),(SDI))\ncall SaveInteger(LY,(GetHandleId(t)),(33),(S7I))' in combat.function('SCI'), 'dodge begin')
    require('call SaveInteger(LY,(GetHandleId(((LoadUnitHandle(LY,(S5I),(14)))))),(((LoadInteger(LY,(S5I),(33))))),(2))' in combat.function('SBI'), 'dodge end')
    require(f'if((LoadInteger(LY,(GetHandleId((P8I))),(({key}))))==1)==true then\nset ZXO=false\ncall SaveBoolean(LY,(S5I),(249),(ZXO))\nendif' in combat.function('SU3'), 'dodge during flight')
    return {'dodgeKey': int(key), 'dodgeMs': integer(duration, 1000), 'dodgeAbilities': spells}


def splash(combat, projectile):
    burst = combat.function('SQ3')
    dummy = rawcode(one(r'local unit I01=CreateUnit\(p,(\d+),GetUnitX\(P8I\),GetUnitY\(P8I\),0\)', burst, 'damage dummy'))
    radius = int(one(r'set E2I=SUI\nset GK=K1\[GetPlayerId\(p\)\]\ncall GroupEnumUnitsInRange\(g,GetUnitX\(P8I\),GetUnitY\(P8I\),(\d+),Condition\(function CA1\)\)\ncall GroupAddUnit\(g,P8I\)\nset EOI=I01\ncall ForGroup\(g,function SP3\)', burst, 'impact group'))
    require(dummy == 'e00E' and radius == 280, 'impact radius')
    arts = [(effect(path), point) for path, point in re.findall(r'call DestroyEffect\(AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)\)', burst)]
    require(arts == [(projectile, 'origin')] * 2 and projectile == r'abilities\spells\human\stormbolt\stormboltmissile.mdx', 'impact effects')
    marker = rawcode(one(r'return IsUnitEnemy\(GK,GetOwningPlayer\(GetFilterUnit\(\)\)\)and\(GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0 and IsUnitType\(GetFilterUnit\(\),UNIT_TYPE_STRUCTURE\)==false and IC1\(GetFilterUnit\(\)\)==false\)and\(IsUnitType\(GetFilterUnit\(\),UNIT_TYPE_ANCIENT\)==false or CI1\(GetFilterUnit\(\)\)\)', combat.function('CA1'), 'splash filter'))
    require(marker == 'A04R' and 'return GetUnitTypeId(u)<1 or IsUnitType(u,UNIT_TYPE_DEAD)==true' in combat.function('IC1'), 'dead or excluded')
    ancients = [rawcode(value) for value in re.findall(r'C11==(\d+)', combat.function('CI1'))]
    require(ancients == 'n004 n01G n01C n018 e00K e00I e00L e01J'.split(), 'ancient exceptions')
    return radius, {'damageDummy': dummy, 'impactCount': len(arts), 'impactAttachment': arts[0][1], 'excludedMarker': marker, 'allowedAncientTypes': ancients}


def damage(combat, statuses):
    duration, branch, coefficient, constant = one(r'call DD1\(EOI,GetEnumUnit\(\),([\d.]+)\)\ncall P6I\(EOI,GetEnumUnit\(\),(\d+),E2I\*(\d+)\+(\d+)\)', combat.function('SP3'), 'damage and stun')
    require((branch, int(coefficient), int(constant)) == ('1', 75, 25), 'damage formula')
    fields = one(r'if P9I==' + branch + r' then\ncall UnitDamageTarget\(P7I,P8I,PAI,(\w+),(\w+),(\w+),(\w+),WEAPON_TYPE_WHOKNOWS\)', combat.function('P6I'), 'damage flags')
    require(fields == ('true', 'true', 'ATTACK_TYPE_NORMAL', 'DAMAGE_TYPE_FIRE'), 'damage class')
    profile = {'origin': 'script', 'attack': fields[0] == 'true', 'ranged': fields[1] == 'true', 'attackType': fields[2], 'damageType': fields[3]}
    dummy, spell, order = one(r'local unit I01=CreateUnit\(GetOwningPlayer\(P8I\),(\d+),GetUnitX\(P8I\),GetUnitY\(P8I\),0\)\nlocal integer SUI=DB1\(DC1\)\ncall UnitAddAbility\(I01,(\d+)\)\ncall SetUnitAbilityLevel\(I01,\2,SUI\)\ncall IssueTargetOrder\(I01,"(\w+)",P8I\)', combat.function('DD1'), 'stun order')
    ident = rawcode(spell)
    require((rawcode(dummy), ident, order) == ('e00E', 'A0X6', 'thunderbolt'), 'stun source')
    levels = re.findall(r'(?:if|elseif) DC1>=([\d.]+) then\nreturn (\d+)', combat.function('DB1'))
    milliseconds = integer(duration, 1000)
    rank = next((int(level) for seconds, level in levels if milliseconds >= integer(seconds, 1000)), None)
    require((milliseconds, rank) == (2000, 12), 'stun level')
    row, key = combat.tables['AbilityData'][ident], str(rank)
    buff = next((row['BuffID' + str(i)] for i in range(rank, 0, -1) if row.get('BuffID' + str(i))), None)
    require(buff == 'BPSE' and row['code'] == 'AHtb' and integer(row['DataA' + key], 1000) == 0, 'stun buff')
    status = statuses[buff]
    require(status['ability'] == ident and status['abilityLevel'] == rank, 'status registration')
    require(milliseconds == status['durationMs'] == status['heroDurationMs'] == integer(row['Dur' + key], 1000) == integer(row['HeroDur' + key], 1000), 'stun duration')
    targets = row['targs' + key].split(',')
    require(targets == 'air debris enemies friend ground neutral organic'.split(), 'stun targets')
    return buff, milliseconds, int(coefficient), int(constant), {'stunTargets': targets, 'damageProfile': profile}


def attach_sven_bolt(combat, data):
    spell, art = cast(combat)
    ability = data['abilities'][rawcode(spell)]
    native = combat.tables['AbilityData']['A190']
    require(native['code'] == 'ANcl' and native['levels'] == '4' and len(ability['levels']) == 4, 'native ability')
    targets = native['targs1'].split(',')
    require(targets == 'air ground debris enemy neutral organic'.split() and native['DataF1'] == 'acidbomb', 'cast targets')
    metadata, timing = flight(combat, spell)
    radius, area = splash(combat, metadata['projectile'])
    buff, stun_ms, coefficient, constant, impact = damage(combat, data['statuses'])
    config = {'castEffect': art, 'targetTypes': targets, **timing, **dodge(combat), **area, **impact}
    levels = []
    for rank, entry in enumerate(ability['levels'], 1):
        key = str(rank)
        require(entry['rank'] == rank and native['targs' + key].split(',') == targets and native['Area' + key] == '255' and native['DataF' + key] == native['DataF1'], 'level ' + key)
        require(integer(native['Cost' + key]) == entry['mana'] and integer(native['Cool' + key], 1000) == entry['cooldownMs'] and integer(native['Rng' + key]) == entry['castRange'], 'cost and range ' + key)
        levels.append({**entry, 'damage': coefficient * rank + constant, 'stunMs': stun_ms, 'aoe': radius, 'damageType': 'magic'})
    effects = list(ability['effects'])
    for path in (metadata['projectile'], art['model']):
        model = combat.resource(path)
        if model not in effects:
            effects.append(model)
    ability.update({**metadata, 'order': native['DataF1'], 'scriptFunctions': ['T03', 'SU3', 'SQ3', 'SP3'], 'stunBuff': buff, 'effects': effects, 'levels': levels, 'stormBolt': config})
